// REQ-065b: 旧 worker 会话名一次性迁移——名册锚(provider_session_id)匹配 project_agents,
// 命中则 custom_name = agents.name。幂等:有名跳过,锚缺失跳过。
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb, projectAgentsDb, projectsDb, getConnection } from '@/modules/database/index.js';
import { migrateWorkerRosterNames } from '@/modules/database/migrations.js';

const SEED_PROJECT_PATH = 'C:' + String.fromCharCode(92) + 'tmp' + String.fromCharCode(92) + 'proj'; // C:\tmp\proj,避开转义陷阱

function seedWorkerSession(input: { providerSessionId: string; parentSessionId: string | null; deriveKind: string | null; customName: string | null }): string {
  const db = getConnection();
  const sessionId = `sess-${input.providerSessionId.slice(0, 6)}-${Math.random().toString(36).slice(2, 6)}`;
  db.prepare(
    `INSERT INTO sessions (session_id, provider, provider_session_id, custom_name, project_path, jsonl_path, isArchived, parent_session_id, derive_kind, created_at, updated_at)
     VALUES (?, 'claude', ?, ?, '${SEED_PROJECT_PATH}', NULL, 0, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
  ).run(sessionId, input.providerSessionId, input.customName, input.parentSessionId, input.deriveKind);
  return sessionId;
}

test('迁移:锚命中改名 / 有名跳过 / 锚缺失跳过 / 重复运行幂等', async () => {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'req065b-mig-'));
  process.env.DATABASE_PATH = path.join(tempDirectory, 'auth.db');
  closeConnection();
  await initializeDatabase();
  try {
    // initializeDatabase 已跑 runMigrations(含 migrateWorkerRosterNames 一次);
    // 本测试手工造数据后再显式调 migrateWorkerRosterNames 验证行为与幂等。
    projectsDb.createProjectPath(SEED_PROJECT_PATH);
    projectAgentsDb.create({ projectId: projectsDb.getProjectPath(SEED_PROJECT_PATH)!.project_id, name: '1号员工', description: '', prompt: 'p', tools: null, model: null });
    // 锚:project_agents.provider_session_id 手工补(create 不含该字段)
    getConnection().prepare('UPDATE project_agents SET provider_session_id = ? WHERE name = ?').run('native-1', '1号员工');

    const renamed = seedWorkerSession({ providerSessionId: 'native-1', parentSessionId: 'root-x', deriveKind: 'manual', customName: null });
    const alreadyNamed = seedWorkerSession({ providerSessionId: 'native-1', parentSessionId: 'root-x', deriveKind: 'manual', customName: '手动命名' });
    const noAnchor = seedWorkerSession({ providerSessionId: 'native-404', parentSessionId: 'root-x', deriveKind: 'manual', customName: null });
    const notWorker = seedWorkerSession({ providerSessionId: 'native-2', parentSessionId: null, deriveKind: null, customName: null });

    migrateWorkerRosterNames(getConnection());

    assert.equal(sessionsDb.getSessionById(renamed)?.custom_name, '1号员工', '锚命中的旧 worker 应改名');
    assert.equal(sessionsDb.getSessionById(alreadyNamed)?.custom_name, '手动命名', '已有名字不覆盖');
    assert.equal(sessionsDb.getSessionById(noAnchor)?.custom_name, null, '锚缺失保持 NULL');
    assert.equal(sessionsDb.getSessionById(notWorker)?.custom_name, null, '非 manual 派生不动');

    // 幂等:重跑不炸不变
    migrateWorkerRosterNames(getConnection());
    assert.equal(sessionsDb.getSessionById(renamed)?.custom_name, '1号员工');
  } finally {
    closeConnection();
    if (previousDatabasePath === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previousDatabasePath;
    await rm(tempDirectory, { recursive: true, force: true });
  }
});
