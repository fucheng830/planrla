// REQ-063: team MCP 路由单测。身份校验/roster/派工参数错误/busy 上报,
// 全走注入假 dispatch,不打真 query(真实链路由 Archie 授权后的验收覆盖)。
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import express from 'express';
import request from 'supertest';

// 隔离库(名册 CRUD 落真表),统一走 database barrel。
import {
  closeConnection,
  initializeDatabase,
  projectAgentsDb,
  projectsDb,
  sessionsDb,
} from '@/modules/database/index.js';
import { createTeamMcpRouter } from '@/modules/team/index.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'team-mcp-'));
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

type FakeDispatch = {
  isBusy(projectId: string, name: string): boolean;
  run(input: Record<string, unknown>): Promise<{ reply: string; providerSessionId: string; appSessionId: string }>;
};

function makeFakeDispatch(reply = '员工干完了') {
  const calls: Array<Record<string, unknown>> = [];
  const dispatch: FakeDispatch = {
    isBusy: (_projectId, name) => name === '忙员工',
    run: async (input) => {
      calls.push(input);
      return { reply, providerSessionId: 'prov-new', appSessionId: 'app-worker' };
    },
  };
  return { dispatch, calls };
}

function seedMainAgentWorld() {
  // 项目 + 主 Agent 会话(绑定)+ 一名 claude 员工。
  const project = projectsDb.createProjectPath('C:\\workspace\\team-mcp-demo').project!;
  sessionsDb.createAppSession('ma-app-1', 'claude', 'C:\\workspace\\team-mcp-demo');
  sessionsDb.assignProviderSessionId('ma-app-1', 'ma-prov-1');
  projectsDb.setProjectMainAgent('C:\\workspace\\team-mcp-demo', 'ma-app-1');
  projectAgentsDb.create({
    projectId: project.project_id,
    name: '1号员工',
    description: '干杂活',
    prompt: '你是1号',
    tools: ['Read'],
    model: 'haiku',
  });
  projectAgentsDb.create({
    projectId: project.project_id,
    name: '忙员工',
    description: '演示 busy',
    prompt: '你是忙员工',
    tools: null,
    model: null,
  });
  return project.project_id;
}

function appFor(dispatch: FakeDispatch, projectId: string) {
  const app = express();
  app.use(express.json());
  app.use('/api/mcp/team', createTeamMcpRouter({
    identity: { getProjectByMainAgentSessionId: (sid) => (sid === 'ma-app-1' ? projectsDb.getProjectById(projectId) : null) },
    dispatch: dispatch as never,
  }));
  return app;
}

const call = (app: express.Express, body: Record<string, unknown>, url = '/') =>
  request(app).post(`/api/mcp/team${url}`).send(body);

test('假 sid 被拒(身份校验)', async () => {
  await withIsolatedDatabase(async () => {
    const projectId = seedMainAgentWorld();
    const { dispatch } = makeFakeDispatch();
    const app = appFor(dispatch, projectId);
    const res = await call(app, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'roster', arguments: {} } }, '?sid=ghost');
    assert.equal(res.body.error.message, 'not a main agent session');
  });
});

test('roster 返回名册与 busy 状态', async () => {
  await withIsolatedDatabase(async () => {
    const projectId = seedMainAgentWorld();
    const { dispatch } = makeFakeDispatch();
    const app = appFor(dispatch, projectId);
    const res = await call(app, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'roster', arguments: {} } }, '?sid=ma-app-1');
    const roster = JSON.parse(res.body.result.content[0].text) as Array<{ name: string; busy: boolean; model: string | null }>;
    assert.deepEqual(roster.map((a) => a.name).sort(), ['1号员工', '忙员工']);
    assert.equal(roster.find((a) => a.name === '忙员工')?.busy, true);
    assert.equal(roster.find((a) => a.name === '1号员工')?.model, 'haiku');
  });
});

test('dispatch_agent:完整角色卡+权限模式交给 dispatch,结果回传', async () => {
  await withIsolatedDatabase(async () => {
    const projectId = seedMainAgentWorld();
    const { dispatch, calls } = makeFakeDispatch();
    const app = appFor(dispatch, projectId);
    const res = await call(app, {
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'dispatch_agent', arguments: { name: '1号员工', prompt: '做X' } },
    }, '?sid=ma-app-1&pm=bypassPermissions');
    assert.equal(res.body.result.content[0].text, '员工干完了');
    const input = calls[0] as {
      name: string; prompt: string; permissionMode?: string;
      agentRow: { prompt: string; tools: string[] | null; model: string | null };
    };
    assert.equal(input.name, '1号员工');
    assert.equal(input.agentRow.prompt, '你是1号');
    assert.deepEqual(input.agentRow.tools, ['Read']);
    assert.equal(input.agentRow.model, 'haiku');
    assert.equal(input.permissionMode, 'bypassPermissions');
  });
});

test('dispatch_agent:无名册员工报 WORKER_NOT_FOUND 并列可用名', async () => {
  await withIsolatedDatabase(async () => {
    const projectId = seedMainAgentWorld();
    const { dispatch } = makeFakeDispatch();
    const app = appFor(dispatch, projectId);
    const res = await call(app, {
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'dispatch_agent', arguments: { name: 'ghost', prompt: '做X' } },
    }, '?sid=ma-app-1');
    assert.match(res.body.error.message, /WORKER_NOT_FOUND: ghost/);
    assert.match(res.body.error.message, /1号员工/);
    assert.match(res.body.error.message, /忙员工/);
  });
});

test('dispatch_agent:非法 pm 参数不透传(执行器兜底)', async () => {
  await withIsolatedDatabase(async () => {
    const projectId = seedMainAgentWorld();
    const { dispatch, calls } = makeFakeDispatch();
    const app = appFor(dispatch, projectId);
    await call(app, {
      jsonrpc: '2.0', id: 5, method: 'tools/call',
      params: { name: 'dispatch_agent', arguments: { name: '1号员工', prompt: '做X' } },
    }, '?sid=ma-app-1&pm=EvilMode');
    assert.equal((calls[0] as { permissionMode?: string }).permissionMode, undefined);
  });
});

test('initialize/tools_list 正常应答', async () => {
  await withIsolatedDatabase(async () => {
    const projectId = seedMainAgentWorld();
    const { dispatch } = makeFakeDispatch();
    const app = appFor(dispatch, projectId);
    const init = await call(app, { jsonrpc: '2.0', id: 6, method: 'initialize' });
    assert.equal(init.body.result.serverInfo.name, 'planrla-team');
    const list = await call(app, { jsonrpc: '2.0', id: 7, method: 'tools/list' });
    assert.deepEqual(list.body.result.tools.map((t: { name: string }) => t.name).sort(), ['dispatch_agent', 'roster']);
  });
});
