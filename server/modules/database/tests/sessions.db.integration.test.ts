import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection } from '@/modules/database/connection.js';
import { initializeDatabase } from '@/modules/database/init-db.js';
import { projectsDb } from '@/modules/database/repositories/projects.db.js';
import { sessionsDb } from '@/modules/database/repositories/sessions.db.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'sessions-db-'));
  const databasePath = path.join(tempDirectory, 'auth.db');

  closeConnection();
  process.env.DATABASE_PATH = databasePath;
  await initializeDatabase();

  try {
    await runTest();
  } finally {
    closeConnection();
    if (previousDatabasePath === undefined) {
      delete process.env.DATABASE_PATH;
    } else {
      process.env.DATABASE_PATH = previousDatabasePath;
    }
    await rm(tempDirectory, { recursive: true, force: true });
  }
}

test('createSession skips sessions from unregistered and archived project paths', async () => {
  await withIsolatedDatabase(() => {
    const unregisteredPath = '/workspace/unregistered';
    assert.equal(sessionsDb.createSession('unknown-session', 'claude', unregisteredPath), null);
    assert.equal(sessionsDb.getSessionById('unknown-session'), null);
    assert.equal(projectsDb.getProjectPath(unregisteredPath), null);

    const archivedPath = '/workspace/archived';
    const archivedProject = projectsDb.createProjectPath(archivedPath).project;
    assert.ok(archivedProject);
    sessionsDb.createAppSession('pending-session', 'claude', archivedPath);
    projectsDb.updateProjectIsArchivedById(archivedProject.project_id, true);

    assert.equal(sessionsDb.findLatestPendingAppSession('claude', archivedPath), null);
    assert.equal(sessionsDb.createSession('archived-session', 'claude', archivedPath), null);
    assert.equal(sessionsDb.getSessionById('pending-session')?.provider_session_id, null);
    assert.equal(sessionsDb.getSessionById('archived-session'), null);
    assert.equal(projectsDb.getProjectById(archivedProject.project_id)?.isArchived, 1);
  });
});

test('session archive queries hide archived rows from active project views', async () => {
  await withIsolatedDatabase(() => {
    projectsDb.createProjectPath('/workspace/demo-project');
    sessionsDb.createSession('session-active', 'claude', '/workspace/demo-project', 'Active Session');
    sessionsDb.createSession('session-archived', 'claude', '/workspace/demo-project', 'Archived Session');
    sessionsDb.updateSessionIsArchived('session-archived', true);

    const activeSessions = sessionsDb.getAllSessions();
    const archivedSessions = sessionsDb.getArchivedSessions();
    const activeProjectSessions = sessionsDb.getSessionsByProjectPath('/workspace/demo-project');
    const allProjectSessions = sessionsDb.getSessionsByProjectPathIncludingArchived('/workspace/demo-project');

    assert.deepEqual(activeSessions.map((session) => session.session_id), ['session-active']);
    assert.deepEqual(archivedSessions.map((session) => session.session_id), ['session-archived']);
    assert.deepEqual(activeProjectSessions.map((session) => session.session_id), ['session-active']);
    assert.deepEqual(
      allProjectSessions.map((session) => session.session_id).sort(),
      ['session-active', 'session-archived'],
    );
    assert.equal(sessionsDb.countSessionsByProjectPath('/workspace/demo-project'), 1);
  });
});

test('createSession upsert preserves archived state (86d19687 防止归档会话被意外翻回)', async () => {
  await withIsolatedDatabase(() => {
    projectsDb.createProjectPath('/workspace/demo-project');
    sessionsDb.createSession('session-reused', 'claude', '/workspace/demo-project', 'First Name');
    sessionsDb.updateSessionIsArchived('session-reused', true);

    // 同一 provider session 再次 createSession（upsert）：名称更新，但归档状态保持——
    // 86d19687 之前硬编码 isArchived=0 会把已归档会话意外翻回未归档。
    sessionsDb.createSession('session-reused', 'claude', '/workspace/demo-project', 'Updated Name');

    const activeSessions = sessionsDb.getAllSessions();
    const archivedSessions = sessionsDb.getArchivedSessions();
    const restoredSession = sessionsDb.getSessionById('session-reused');

    // 归档状态保留：仍只在归档列表里，活动列表不含
    assert.equal(activeSessions.length, 0);
    assert.equal(archivedSessions.length, 1);
    assert.equal(archivedSessions[0]?.session_id, 'session-reused');
    // 名称已更新
    assert.equal(restoredSession?.custom_name, 'Updated Name');
    assert.equal(restoredSession?.isArchived, 1);
  });
});

test('repository reads normalize SQLite UTC timestamps to ISO strings', async () => {
  await withIsolatedDatabase(() => {
    sessionsDb.createAppSession('session-timezone', 'claude', '/workspace/demo-project');

    const row = sessionsDb.getSessionById('session-timezone');
    assert.ok(row?.created_at.endsWith('Z'));
    assert.ok(row?.updated_at.endsWith('Z'));
    assert.match(row?.created_at ?? '', /^\d{4}-\d{2}-\d{2}T/);
    assert.match(row?.updated_at ?? '', /^\d{4}-\d{2}-\d{2}T/);
  });
});

test('kanban worktree cwds are attributed to the real project root', async () => {
  await withIsolatedDatabase(() => {
    projectsDb.createProjectPath('/workspace/deepseek-harness');
    sessionsDb.createSession(
      'session-worktree',
      'claude',
      '/workspace/deepseek-harness/.worktree/kanban/1-d295bf21',
      'Worktree Session',
    );
    // The session lands under the real project…
    assert.deepEqual(
      sessionsDb.getSessionsByProjectPath('/workspace/deepseek-harness').map((s) => s.session_id),
      ['session-worktree'],
    );
    // …and the worktree path itself never becomes a project.
    assert.equal(sessionsDb.countSessionsByProjectPath('/workspace/deepseek-harness/.worktree/kanban/1-d295bf21'), 0);
  });
});
