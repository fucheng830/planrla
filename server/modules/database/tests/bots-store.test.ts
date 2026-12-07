// REQ-100: bots 索引/审计/绑定三 repo + sessions.bot_id 关联。隔离库。
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, getConnection, initializeDatabase, botsDb, botMemoryAuditDb, projectBotBindingsDb, projectsDb  } from '@/modules/database/index.js';
import { sessionsDb } from '@/modules/database/repositories/sessions.db.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const prev = process.env.DATABASE_PATH;
  const dir = await mkdtemp(path.join(tmpdir(), 'bots-store-'));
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

test('bots: upsert 索引镜像 + getById + list', async () => {
  await withIsolatedDatabase(() => {
    botsDb.upsert({ id: 'bot-1', name: '管家', description: null, defaultProvider: 'claude', defaultModel: null });
    botsDb.upsert({ id: 'bot-1', name: '管家v2', description: 'desc', defaultProvider: 'claude', defaultModel: null });
    assert.equal(botsDb.getById('bot-1')!.name, '管家v2');
    assert.equal(botsDb.list().length, 1);
    botsDb.remove('bot-1');
    assert.equal(botsDb.getById('bot-1'), null);
  });
});

test('bot_memory_audit: propose → approve(终态) / reject(终态),list 过滤 status', async () => {
  await withIsolatedDatabase(() => {
    const id = botMemoryAuditDb.propose({ botId: 'bot-1', content: 'owner 偏好中文', rationale: '会话中确认', originProjectId: 'p-1' });
    assert.equal(botMemoryAuditDb.listPending('bot-1').length, 1);
    botMemoryAuditDb.decide(id, 'approved');
    assert.equal(botMemoryAuditDb.listPending('bot-1').length, 0);
    assert.equal(botMemoryAuditDb.listAll('bot-1').length, 1);
    assert.equal(botMemoryAuditDb.getById(id)!.status, 'approved');
    assert.ok(botMemoryAuditDb.getById(id)!.decided_at);
    const id2 = botMemoryAuditDb.propose({ botId: 'bot-1', content: '被拒行', rationale: null, originProjectId: 'p-1' });
    botMemoryAuditDb.decide(id2, 'rejected');
    assert.equal(botMemoryAuditDb.getById(id2)!.status, 'rejected');
  });
});

test('project_bot_bindings: 一项目一 root 绑定(重复绑定=换绑) + getBotForProject', async () => {
  await withIsolatedDatabase(() => {
    projectBotBindingsDb.bind({ projectId: 'p-1', botId: 'bot-1' });
    assert.equal(projectBotBindingsDb.getBotForProject('p-1'), 'bot-1');
    projectBotBindingsDb.bind({ projectId: 'p-1', botId: 'bot-2' });
    assert.equal(projectBotBindingsDb.getBotForProject('p-1'), 'bot-2');
    projectBotBindingsDb.unbind('p-1');
    assert.equal(projectBotBindingsDb.getBotForProject('p-1'), null);
  });
});

test('sessions: assignBotId + getBotIdForSession 往返', async () => {
  await withIsolatedDatabase(() => {
    const project = projectsDb.createProjectPath('C:\\workspace\\bots-sess');
    sessionsDb.createAppSession('sess-1', 'claude', project.project!.project_path);
    assert.equal(sessionsDb.getBotIdForSession('sess-1'), null);
    sessionsDb.assignBotId('sess-1', 'bot-1');
    assert.equal(sessionsDb.getBotIdForSession('sess-1'), 'bot-1');
    sessionsDb.assignBotId('sess-1', null);
    assert.equal(sessionsDb.getBotIdForSession('sess-1'), null);
  });
});

test('sanity: 连接可用(getConnection)', () => {
  const db = getConnection();
  assert.ok(db.prepare('SELECT 1 AS one').get());
});
