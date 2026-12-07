// REQ-100: bots/bot_memory_audit/project_bot_bindings 三表 + sessions.bot_id 列，迁移幂等。
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase } from '@/modules/database/index.js';
import { getConnection } from '@/modules/database/connection.js';
import { projectsDb } from '@/modules/database/repositories/projects.db.js';
import { sessionsDb } from '@/modules/database/repositories/sessions.db.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const prev = process.env.DATABASE_PATH;
  const dir = await mkdtemp(path.join(tmpdir(), 'bots-migrations-'));
  process.env.DATABASE_PATH = path.join(dir, 'auth.db');
  closeConnection();
  await initializeDatabase();
  try {
    await runTest();
  } finally {
    closeConnection();
    if (prev === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = prev;
    await rm(dir, { recursive: true, force: true });
  }
}

test('迁移建齐三表且幂等：bots / bot_memory_audit / project_bot_bindings', async () => {
  await withIsolatedDatabase(async () => {
    const db = getConnection();
    const tableNames = (db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('bots','bot_memory_audit','project_bot_bindings')"
    ).all() as Array<{ name: string }>).map((r) => r.name).sort();
    assert.deepEqual(tableNames, ['bot_memory_audit', 'bots', 'project_bot_bindings']);
    // 再跑一次迁移验证幂等（initializeDatabase 内部已含 runMigrations，二次执行不抛错即幂等）
    await initializeDatabase();
  });
});

test('sessions 表带 bot_id 列（可空，默认 NULL）', async () => {
  await withIsolatedDatabase(async () => {
    const project = projectsDb.createProjectPath('C:\\workspace\\bots-mig');
    sessionsDb.createAppSession('sess-1', 'claude', project.project!.project_path);
    const db = getConnection();
    const row = db.prepare('SELECT session_id, bot_id FROM sessions WHERE session_id = ?').get('sess-1') as { bot_id: string | null };
    assert.equal(row.bot_id, null);
    db.prepare('UPDATE sessions SET bot_id = ? WHERE session_id = ?').run('bot-1', 'sess-1');
    const updated = db.prepare('SELECT bot_id FROM sessions WHERE session_id = ?').get('sess-1') as { bot_id: string | null };
    assert.equal(updated.bot_id, 'bot-1');
  });
});
