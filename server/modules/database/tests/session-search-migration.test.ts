import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, getConnection } from '@/modules/database/connection.js';
import { initializeDatabase } from '@/modules/database/init-db.js';
import { appConfigDb } from '@/modules/database/repositories/app-config.js';
import { runMigrations } from '@/modules/database/migrations.js';

/** 与 sessions.db.integration.test.ts 相同的隔离模式。 */
async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'req059-mig-'));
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

const LEGACY_SESSION_SEARCH_DDL = `
CREATE VIRTUAL TABLE IF NOT EXISTS session_search USING fts5(
  content,
  session_id UNINDEXED,
  provider UNINDEXED,
  project_path UNINDEXED,
  tokenize = 'trigram'
);
`;

test('全新库：session_search 已是多行结构，phase = multi', async () => {
  await withIsolatedDatabase(() => {
    const db = getConnection();
    const cols = db.prepare('PRAGMA table_info(session_search)').all() as Array<{ name: string }>;
    assert.ok(cols.some((c) => c.name === 'block_no'), '新库主表应含 block_no');
    assert.ok(cols.some((c) => c.name === 'session_id'));
    assert.equal(appConfigDb.get('session_search.phase'), 'multi');
    // state 表已创建
    assert.ok(
      (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='session_search_state'").all() as unknown[]).length > 0,
    );
  });
});

test('旧单行表升级：建影子 v2 + phase = migrating，旧表保持旧列', async () => {
  await withIsolatedDatabase(() => {
    const db = getConnection();
    // 模拟旧库：删掉新结构主表，重建为旧单行结构，phase 重置
    db.exec('DROP TABLE session_search');
    db.exec(LEGACY_SESSION_SEARCH_DDL);
    appConfigDb.set('session_search.phase', 'single');
    // 旧库插入一行数据，验证迁移不动旧表内容
    db.prepare("INSERT INTO session_search(content, session_id, provider, project_path) VALUES ('legacy text', 's1', 'claude', '/p')").run();

    // 重跑迁移（验证幂等与新分支；复用当前连接）
    runMigrations(db);

    assert.equal(appConfigDb.get('session_search.phase'), 'migrating');
    const cols = db.prepare('PRAGMA table_info(session_search)').all() as Array<{ name: string }>;
    assert.ok(!cols.some((c) => c.name === 'block_no'), '旧主表不应被动');
    const v2cols = db.prepare('PRAGMA table_info(session_search_v2)').all() as Array<{ name: string }>;
    assert.ok(v2cols.some((c) => c.name === 'block_no'), '影子表应有 block_no');
    const row = db.prepare("SELECT content FROM session_search WHERE session_id = 's1'").get() as { content: string };
    assert.equal(row.content, 'legacy text');
    assert.ok(
      (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='session_search_state'").all() as unknown[]).length > 0,
    );
  });
});

test('迁移幂等：重跑不改变 phase 与表结构', async () => {
  await withIsolatedDatabase(() => {
    const db = getConnection();
    const before = appConfigDb.get('session_search.phase');
    runMigrations(db);
    assert.equal(appConfigDb.get('session_search.phase'), before);
    const cols = db.prepare('PRAGMA table_info(session_search)').all() as Array<{ name: string }>;
    assert.ok(cols.some((c) => c.name === 'block_no'));
  });
});
