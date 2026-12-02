import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, getConnection } from '@/modules/database/connection.js';
import { initializeDatabase } from '@/modules/database/init-db.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'sessions-parent-'));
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

test('sessions 表迁移后带 parent_session_id / derive_kind 列且默认 NULL', async () => {
  await withIsolatedDatabase(() => {
    const columns = (getConnection().prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>)
      .map((c) => c.name);
    assert.ok(columns.includes('parent_session_id'), 'parent_session_id column missing');
    assert.ok(columns.includes('derive_kind'), 'derive_kind column missing');

    const row = getConnection()
      .prepare('SELECT parent_session_id, derive_kind FROM sessions LIMIT 1')
      .get() as { parent_session_id: string | null; derive_kind: string | null } | undefined;
    // 空表 get() 返回 undefined;有行时两列必须为 NULL
    if (row) {
      assert.equal(row.parent_session_id, null);
      assert.equal(row.derive_kind, null);
    }
  });
});

test('迁移幂等:二次 initializeDatabase 不报错不加列', async () => {
  await withIsolatedDatabase(async () => {
    await closeConnection();
    await initializeDatabase(); // 第二次跑迁移
    const columns = (getConnection().prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>)
      .map((c) => c.name);
    assert.equal(columns.filter((c) => c === 'parent_session_id').length, 1);
    assert.equal(columns.filter((c) => c === 'derive_kind').length, 1);
  });
});
