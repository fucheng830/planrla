import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection } from '@/modules/database/connection.js';
import { initializeDatabase } from '@/modules/database/init-db.js';
import { sessionsDb } from '@/modules/database/repositories/sessions.db.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'sessions-parent-ops-'));
  process.env.DATABASE_PATH = path.join(tempDirectory, 'auth.db');
  closeConnection();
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

const seed = (id: string, project = '/workspace/tree-proj'): void => {
  sessionsDb.createAppSession(id, 'claude', project);
};

test('deriveSession 落 parent+kind,getSessionsByProjectPath 返回两字段', async () => {
  await withIsolatedDatabase(() => {
    seed('parent-1');
    const childId = sessionsDb.deriveSession({
      provider: 'claude',
      projectPath: '/workspace/tree-proj',
      parentSessionId: 'parent-1',
      deriveKind: 'manual',
    });
    assert.ok(childId);

    const rows = sessionsDb.getSessionsByProjectPath('/workspace/tree-proj');
    const childRow = rows.find((r) => r.session_id === childId);
    assert.equal(childRow?.parent_session_id, 'parent-1');
    assert.equal(childRow?.derive_kind, 'manual');
  });
});

test('deriveSession 父不存在 → 抛 SESSION_PARENT_NOT_FOUND', async () => {
  await withIsolatedDatabase(() => {
    assert.throws(
      () => sessionsDb.deriveSession({
        provider: 'claude',
        projectPath: '/workspace/tree-proj',
        parentSessionId: 'ghost',
        deriveKind: 'manual',
      }),
      /SESSION_PARENT_NOT_FOUND/,
    );
  });
});

test('deriveSession 父子跨项目 → 抛 SESSION_PARENT_PROJECT_MISMATCH', async () => {
  await withIsolatedDatabase(() => {
    seed('p-x', '/workspace/proj-x');
    assert.throws(
      () => sessionsDb.deriveSession({
        provider: 'claude',
        projectPath: '/workspace/proj-y',
        parentSessionId: 'p-x',
        deriveKind: 'manual',
      }),
      /SESSION_PARENT_PROJECT_MISMATCH/,
    );
  });
});

test('setSessionParent 覆盖写;父 id 不存在静默置 NULL', async () => {
  await withIsolatedDatabase(() => {
    seed('base-1');
    seed('base-2');
    sessionsDb.setSessionParent('base-1', 'base-2', 'kanban');
    let row = sessionsDb.getSessionById('base-1');
    assert.equal(row?.parent_session_id, 'base-2');
    // 父不存在 → 置 NULL(REQ-062 补链竞态要用)
    sessionsDb.setSessionParent('base-1', 'ghost-id', 'kanban');
    row = sessionsDb.getSessionById('base-1');
    assert.equal(row?.parent_session_id, null);
  });
});

test('deleteSessionById 断链:删父后子 parent 置 NULL', async () => {
  await withIsolatedDatabase(() => {
    seed('dad');
    const kidId = sessionsDb.deriveSession({
      provider: 'claude',
      projectPath: '/workspace/tree-proj',
      parentSessionId: 'dad',
      deriveKind: 'manual',
    });
    sessionsDb.deleteSessionById('dad');
    const row = sessionsDb.getSessionById(kidId);
    assert.ok(row, 'child must survive parent delete');
    assert.equal(row?.parent_session_id, null);
  });
});

test('deriveKind 非法值拒绝(白名单 a2a/kanban/manual)', async () => {
  await withIsolatedDatabase(() => {
    seed('kdad');
    assert.throws(
      () => sessionsDb.deriveSession({
        provider: 'claude',
        projectPath: '/workspace/tree-proj',
        parentSessionId: 'kdad',
        deriveKind: 'bogus' as never,
      }),
      /INVALID_DERIVE_KIND/,
    );
  });
});
