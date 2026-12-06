#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import Database from 'better-sqlite3';

const USAGE = `Usage: node server/scripts/archive-auto-projects.js --db <database-file> --all-auto [--keep <projectId-or-projectPath> ...] [--apply]

Without --apply this command only prints the projects that would be archived.
Each --keep value must match an existing project id or project path.`;

function normalizeProjectPath(value) {
  const trimmed = value.trim();
  const isWindowsPath = /^(?:[a-zA-Z]:[\\/]|\\\\)/.test(trimmed);
  const normalized = isWindowsPath
    ? path.win32.normalize(trimmed)
    : path.posix.normalize(trimmed);
  return isWindowsPath ? normalized.toLowerCase() : normalized;
}

export function parseArgs(argv) {
  let dbPath = null;
  let allAuto = false;
  let apply = false;
  let help = false;
  const keepValues = [];

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--db') {
      const value = argv[++index];
      if (!value || value.startsWith('--')) throw new Error('--db requires a database file path');
      dbPath = value;
    } else if (argument === '--keep') {
      const value = argv[++index];
      if (!value || value.startsWith('--')) throw new Error('--keep requires a project id or path');
      keepValues.push(value);
    } else if (argument === '--all-auto') {
      allAuto = true;
    } else if (argument === '--apply') {
      apply = true;
    } else if (argument === '--help' || argument === '-h') {
      help = true;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }

  if (help) return { dbPath, allAuto, apply, keepValues, help };
  if (!dbPath) throw new Error('--db is required');
  if (!allAuto) throw new Error('--all-auto is required to confirm the archive scope');
  return { dbPath, allAuto, apply, keepValues, help };
}

function resolveKeepIds(projects, keepValues) {
  const keepIds = new Set();
  const unknownValues = [];

  for (const rawValue of keepValues) {
    const value = rawValue.trim();
    if (!value) {
      unknownValues.push(rawValue);
      continue;
    }

    const idMatch = projects.find((project) => project.project_id === value);
    if (idMatch) {
      keepIds.add(idMatch.project_id);
      continue;
    }

    const normalizedValue = normalizeProjectPath(value);
    const pathMatches = projects.filter(
      (project) => normalizeProjectPath(project.project_path) === normalizedValue,
    );
    if (pathMatches.length > 0) {
      for (const project of pathMatches) keepIds.add(project.project_id);
    } else {
      unknownValues.push(value);
    }
  }

  if (unknownValues.length > 0) {
    throw new Error(`Unknown --keep value(s): ${unknownValues.join(', ')}`);
  }
  return keepIds;
}

export async function runArchive({ dbPath, keepValues = [], apply = false }) {
  if (!dbPath) throw new Error('dbPath is required');
  const resolvedDbPath = path.resolve(dbPath);
  if (!existsSync(resolvedDbPath)) throw new Error(`Database file does not exist: ${resolvedDbPath}`);

  const db = new Database(resolvedDbPath, { fileMustExist: true });
  db.pragma('busy_timeout = 5000');
  try {
    const projects = db.prepare(
      'SELECT project_id, project_path, isArchived FROM projects ORDER BY rowid ASC',
    ).all();
    const keepIds = resolveKeepIds(projects, keepValues);
    const candidates = projects.filter(
      (project) => Number(project.isArchived ?? 0) === 0 && !keepIds.has(project.project_id),
    ).map(({ project_id, project_path }) => ({ project_id, project_path }));

    if (!apply || candidates.length === 0) {
      return {
        dryRun: !apply,
        candidates,
        archivedCount: 0,
        backupPath: null,
      };
    }

    const backupPath = `${resolvedDbPath}.pre-auto-archive-${Date.now()}-${randomUUID()}.bak`;
    await db.backup(backupPath);

    const archiveTargets = db.transaction((rows) => {
      const update = db.prepare(
        'UPDATE projects SET isArchived = 1 WHERE project_id = ? AND COALESCE(isArchived, 0) = 0',
      );
      let archivedCount = 0;
      for (const project of rows) {
        archivedCount += update.run(project.project_id).changes;
      }
      return archivedCount;
    });
    const archivedCount = archiveTargets(candidates);
    return { dryRun: false, candidates, archivedCount, backupPath };
  } finally {
    db.close();
  }
}

async function main(argv) {
  try {
    const options = parseArgs(argv);
    if (options.help) {
      process.stdout.write(`${USAGE}\n`);
      return;
    }

    const result = await runArchive(options);
    if (result.dryRun) {
      process.stdout.write(`DRY RUN: ${result.candidates.length} active project(s) would be archived.\n`);
    } else {
      process.stdout.write(`Archived ${result.archivedCount} project(s).\nBackup: ${result.backupPath ?? '(not needed)'}\n`);
    }
    for (const project of result.candidates) {
      process.stdout.write(`- ${project.project_id}\t${project.project_path}\n`);
    }
    if (result.dryRun) process.stdout.write('No database changes made. Pass --apply to archive these projects.\n');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n${USAGE}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
