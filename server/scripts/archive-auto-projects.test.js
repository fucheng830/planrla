import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import Database from 'better-sqlite3';

import { parseArgs, runArchive } from './archive-auto-projects.js';

async function makeDatabase() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'archive-auto-projects-'));
  const dbPath = path.join(directory, 'app.db');
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE projects (
      project_id TEXT PRIMARY KEY,
      project_path TEXT NOT NULL UNIQUE,
      isArchived INTEGER NOT NULL DEFAULT 0
    );
  `);
  const insert = db.prepare('INSERT INTO projects (project_id, project_path, isArchived) VALUES (?, ?, ?)');
  insert.run('keep-by-id', '/workspace/keep-id', 0);
  insert.run('keep-by-path', 'C:\\workspace\\KeepPath', 0);
  insert.run('archive-me', '/workspace/archive-me', 0);
  insert.run('already-archived', '/workspace/already-archived', 1);
  db.close();
  return { directory, dbPath };
}

test('parseArgs requires an explicit DB path and --all-auto and accepts repeated keep values', () => {
  assert.throws(() => parseArgs([]), /--db/);
  assert.throws(() => parseArgs(['--db', 'app.db']), /--all-auto/);
  assert.deepEqual(parseArgs([
    '--db', 'app.db', '--all-auto', '--keep', 'keep-by-id', '--keep', 'C:\\workspace\\KeepPath',
  ]), {
    dbPath: 'app.db',
    allAuto: true,
    apply: false,
    keepValues: ['keep-by-id', 'C:\\workspace\\KeepPath'],
    help: false,
  });
});

test('dry-run reports candidates without mutating the database or creating a backup', async () => {
  const { directory, dbPath } = await makeDatabase();
  try {
    const result = await runArchive({
      dbPath,
      keepValues: ['keep-by-id', 'c:\\WORKSPACE\\keeppath'],
      apply: false,
    });
    assert.equal(result.dryRun, true);
    assert.deepEqual(result.candidates.map((row) => row.project_id), ['archive-me']);

    const db = new Database(dbPath, { readonly: true });
    try {
      assert.equal(db.prepare('SELECT isArchived FROM projects WHERE project_id = ?').get('archive-me').isArchived, 0);
    } finally {
      db.close();
    }
    assert.deepEqual(await readdir(directory), ['app.db']);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('apply backs up before archiving non-whitelisted active projects and is idempotent', async () => {
  const { directory, dbPath } = await makeDatabase();
  try {
    const result = await runArchive({
      dbPath,
      keepValues: ['keep-by-id', 'C:\\workspace\\KeepPath'],
      apply: true,
    });
    assert.equal(result.dryRun, false);
    assert.equal(result.archivedCount, 1);
    assert.ok(result.backupPath);

    const backup = new Database(result.backupPath, { readonly: true });
    try {
      assert.equal(backup.prepare('SELECT isArchived FROM projects WHERE project_id = ?').get('archive-me').isArchived, 0);
    } finally {
      backup.close();
    }

    const current = new Database(dbPath, { readonly: true });
    try {
      assert.equal(current.prepare('SELECT isArchived FROM projects WHERE project_id = ?').get('archive-me').isArchived, 1);
      assert.equal(current.prepare('SELECT isArchived FROM projects WHERE project_id = ?').get('keep-by-id').isArchived, 0);
      assert.equal(current.prepare('SELECT isArchived FROM projects WHERE project_id = ?').get('keep-by-path').isArchived, 0);
    } finally {
      current.close();
    }

    const secondRun = await runArchive({
      dbPath,
      keepValues: ['keep-by-id', 'C:\\workspace\\KeepPath'],
      apply: true,
    });
    assert.equal(secondRun.archivedCount, 0);
    assert.equal(secondRun.backupPath, null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('unknown whitelist values are rejected before backup or mutation', async () => {
  const { directory, dbPath } = await makeDatabase();
  try {
    await assert.rejects(
      runArchive({ dbPath, keepValues: ['/workspace/typo'], apply: true }),
      /Unknown --keep value/,
    );
    assert.deepEqual(await readdir(directory), ['app.db']);
    const db = new Database(dbPath, { readonly: true });
    try {
      assert.equal(db.prepare('SELECT isArchived FROM projects WHERE project_id = ?').get('archive-me').isArchived, 0);
    } finally {
      db.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
