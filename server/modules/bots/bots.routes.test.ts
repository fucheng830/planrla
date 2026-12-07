// REQ-100: /api/bots REST——CRUD(文件+索引)/绑定/审计/批准(写 MEMORY.md)。
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import express from 'express';
import request from 'supertest';

import { closeConnection, initializeDatabase, botMemoryAuditDb, projectBotBindingsDb, projectsDb, sessionsDb  } from '@/modules/database/index.js';

import { createBotsRouter } from './bots.routes.js';
import { readBotMemory, setBotsRoot } from './bot-files.js';

async function withIsolated(run: (app: express.Express) => Promise<void>): Promise<void> {
  const prevDb = process.env.DATABASE_PATH;
  const dir = await mkdtemp(path.join(tmpdir(), 'bots-routes-'));
  process.env.DATABASE_PATH = path.join(dir, 'auth.db');
  setBotsRoot(path.join(dir, 'bots'));
  closeConnection();
  await initializeDatabase();
  // 模拟已登录用户(路由不真做鉴权,鉴权在挂载层)
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as typeof req & { user: { id: number } }).user = { id: 1 }; next(); });
  app.use('/api/bots', createBotsRouter());
  try {
    await run(app);
  } finally {
    setBotsRoot(null);
    closeConnection();
    if (prevDb === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
}

test('POST /api/bots 建目录+索引;GET 列表;PUT 改名;DELETE 清索引+目录', async () => {
  await withIsolated(async (app) => {
    const created = (await request(app).post('/api/bots').send({ name: '管家', description: 'demo', defaultProvider: 'claude' })).body;
    const botId = created.data.id;
    assert.ok(botId);
    const list = (await request(app).get('/api/bots')).body;
    assert.equal(list.data.bots.length, 1);
    assert.equal(list.data.bots[0].name, '管家');
    await request(app).put(`/api/bots/${botId}`).send({ name: '管家2' });
    const after = (await request(app).get('/api/bots')).body;
    assert.equal(after.data.bots[0].name, '管家2');
    await request(app).delete(`/api/bots/${botId}`);
    const empty = (await request(app).get('/api/bots')).body;
    assert.equal(empty.data.bots.length, 0);
  });
});

test('POST /api/bots/projects/:projectId/binding 绑定 root bot+session;解绑置 null', async () => {
  await withIsolated(async (app) => {
    const project = projectsDb.createProjectPath('C:\\workspace\\bind-test');
    const projectId = project.project!.project_id;
    sessionsDb.createAppSession('sess-1', 'claude', project.project!.project_path);
    projectsDb.setProjectMainAgent(project.project!.project_path, 'sess-1');
    const bot = (await request(app).post('/api/bots').send({ name: 'b' })).body.data;

    // 绑定(带 sessionId 顺带挂 session.bot_id)
    await request(app).post(`/api/bots/projects/${projectId}/binding`).send({ botId: bot.id, sessionId: 'sess-1' });
    assert.equal(projectBotBindingsDb.getBotForProject(projectId), bot.id);
    assert.equal(sessionsDb.getBotIdForSession('sess-1'), bot.id);
    // 换绑另一个 Bot
    const bot2 = (await request(app).post('/api/bots').send({ name: 'b2' })).body.data;
    await request(app).post(`/api/bots/projects/${projectId}/binding`).send({ botId: bot2.id, sessionId: 'sess-1' });
    assert.equal(projectBotBindingsDb.getBotForProject(projectId), bot2.id);
    // 解绑
    await request(app).delete(`/api/bots/projects/${projectId}/binding`);
    assert.equal(projectBotBindingsDb.getBotForProject(projectId), null);
    assert.equal(sessionsDb.getBotIdForSession('sess-1'), null);
  });
});

test('批准流程:GET pending → POST approve → MEMORY.md 出现该行 + 审计 approved', async () => {
  await withIsolated(async (app) => {
    const bot = (await request(app).post('/api/bots').send({ name: 'b' })).body.data;
    const auditId = botMemoryAuditDb.propose({ botId: bot.id, content: 'owner 偏好中文', rationale: null, originProjectId: null });
    const pending = (await request(app).get(`/api/bots/${bot.id}/memory-audit?status=pending`)).body;
    assert.equal(pending.data.requests.length, 1);
    await request(app).post(`/api/bots/${bot.id}/memory-approve/${auditId}`);
    const memory = await readBotMemory(bot.id);
    assert.ok(memory!.includes('owner 偏好中文'));
    assert.equal(botMemoryAuditDb.getById(auditId)!.status, 'approved');
    // 拒绝路径
    const auditId2 = botMemoryAuditDb.propose({ botId: bot.id, content: '被拒', rationale: null, originProjectId: null });
    await request(app).post(`/api/bots/${bot.id}/memory-reject/${auditId2}`);
    assert.equal(botMemoryAuditDb.getById(auditId2)!.status, 'rejected');
    const memory2 = await readBotMemory(bot.id);
    assert.ok(!memory2!.includes('被拒'));
  });
});

test('重复批准同一 auditId 不重复写 MEMORY 行(幂等)', async () => {
  await withIsolated(async (app) => {
    const bot = (await request(app).post('/api/bots').send({ name: 'b' })).body.data;
    const auditId = botMemoryAuditDb.propose({ botId: bot.id, content: '唯一行', rationale: null, originProjectId: null });
    await request(app).post(`/api/bots/${bot.id}/memory-approve/${auditId}`);
    await request(app).post(`/api/bots/${bot.id}/memory-approve/${auditId}`);
    const memory = await readBotMemory(bot.id);
    assert.equal((memory!.match(/唯一行/g) ?? []).length, 1);
  });
});

// item65: 侧边栏 Bots 区——GET bindings 返回该 Bot 绑定的项目(root session 链接)。
test('GET /api/bots/:botId/bindings 返回绑定项目+rootSession;未绑定返回空数组', async () => {
  await withIsolated(async (app) => {
    const bot = (await request(app).post('/api/bots').send({ name: '管家' })).body.data;
    // 未绑定 → 空
    const empty = (await request(app).get(`/api/bots/${bot.id}/bindings`)).body;
    assert.deepEqual(empty.data.bindings, []);

    const project = projectsDb.createProjectPath('C:\\workspace\\bind-list-test', '清单项目');
    const projectId = project.project!.project_id;
    sessionsDb.createAppSession('sess-bind-1', 'claude', project.project!.project_path);
    projectsDb.setProjectMainAgent(project.project!.project_path, 'sess-bind-1');
    await request(app).post(`/api/bots/projects/${projectId}/binding`).send({ botId: bot.id, sessionId: 'sess-bind-1' });

    const list = (await request(app).get(`/api/bots/${bot.id}/bindings`)).body;
    assert.equal(list.data.bindings.length, 1);
    assert.equal(list.data.bindings[0].projectId, projectId);
    assert.equal(list.data.bindings[0].displayName, '清单项目');
    assert.equal(list.data.bindings[0].rootSessionId, 'sess-bind-1');
    assert.equal(list.data.bindings[0].provider, 'claude');

    // 解绑后清空
    await request(app).delete(`/api/bots/projects/${projectId}/binding`);
    const after = (await request(app).get(`/api/bots/${bot.id}/bindings`)).body;
    assert.deepEqual(after.data.bindings, []);
  });
});
