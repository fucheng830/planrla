// REQ-065: team MCP 路由单测(五工具版)。身份校验/worker 资格/spawn/send/list_peers,
// 全走注入假 orchestrator,不打真 provider(真实链路由验收覆盖)。隔离库。
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import express from 'express';
import request from 'supertest';

import {
  botMemoryAuditDb,
  closeConnection,
  initializeDatabase,
  projectsDb,
  sessionsDb,
} from '@/modules/database/index.js';
import { createTeamMcpRouter } from '@/modules/team/index.js';
import type { Orchestrator } from '@/modules/team/orchestrator.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const prev = process.env.DATABASE_PATH;
  const dir = await mkdtemp(path.join(tmpdir(), 'team-mcp-'));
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

function makeFakeOrchestrator() {
  const dispatchCalls: Array<Record<string, unknown>> = [];
  const spawnCalls: Array<Record<string, unknown>> = [];
  const orch: Orchestrator = {
    dispatch: async (input: { workerSessionId: string; workerName: string; message: string; mode: string; pm?: string; rootSessionId: string }) => {
      dispatchCalls.push(input as Record<string, unknown>);
      return { taskId: 'task-1', queued: false };
    },
    spawn: async (input: { rootSessionId: string; name: string; provider?: string; prompt?: string; model?: string; tools?: string[] | null }) => {
      spawnCalls.push(input as Record<string, unknown>);
      return { sessionId: 'w-new', name: input.name, provider: input.provider ?? 'claude' };
    },
    recover: async () => {},
    onWorkerFinished: () => {},
    tryDispatchQueue: async () => {},
  } as unknown as Orchestrator;
  return { orch, dispatchCalls, spawnCalls };
}

function seedWorld() {
  const project = projectsDb.createProjectPath('C:\\workspace\\team-mcp-demo').project!;
  sessionsDb.createAppSession('ma-app-1', 'claude', 'C:\\workspace\\team-mcp-demo');
  sessionsDb.assignProviderSessionId('ma-app-1', 'ma-prov-1');
  projectsDb.setProjectMainAgent('C:\\workspace\\team-mcp-demo', 'ma-app-1');
  // 一名 worker session(直接子会话)
  sessionsDb.deriveSession({
    provider: 'claude',
    projectPath: 'C:\\workspace\\team-mcp-demo',
    parentSessionId: 'ma-app-1',
    deriveKind: 'manual',
  });
  // deriveSession 生成随机 id,查回它
  const worker = sessionsDb
    .getSessionsByProjectPath('C:\\workspace\\team-mcp-demo')
    .find((s) => s.parent_session_id === 'ma-app-1');
  sessionsDb.updateSessionCustomName(worker!.session_id, '1号员工');
  // REQ-100: root session 关联 Bot(memory_propose 提议挂这个 bot)。
  sessionsDb.assignBotId('ma-app-1', 'bot-1');
  return { projectId: project.project_id, workerId: worker!.session_id };
}

function appFor(orch: Orchestrator, opts: { boardWired?: boolean } = {}) {
  const app = express();
  app.use(express.json());
  app.use(
    '/api/mcp/team',
    createTeamMcpRouter({
      identity: {
        getProjectByMainAgentSessionId: (sid) =>
          sid === 'ma-app-1' ? projectsDb.getProjectById(WORLD.projectId ?? '') : null,
      },
      orchestrator: orch,
      ...(opts.boardWired
        ? { boardRead: () => '[]', boardUpdate: (a) => `ok:${String(a.action)}` }
        : {}),
    }),
  );
  return app;
}

const WORLD = { projectId: null as string | null, workerId: null as string | null };

const call = (app: express.Express, body: Record<string, unknown>, url = '/') =>
  request(app).post(`/api/mcp/team${url}`).send(body);

function resetWorld() {
  WORLD.projectId = null;
  WORLD.workerId = null;
}

test('假 sid 被拒(身份校验)', async () => {
  await withIsolatedDatabase(async () => {
    resetWorld();
    const w = seedWorld();
    WORLD.projectId = w.projectId;
    WORLD.workerId = w.workerId;
    const { orch } = makeFakeOrchestrator();
    const app = appFor(orch);
    const res = await call(app, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_peers', arguments: {} } }, '?sid=ghost');
    assert.equal(res.body.error.message, 'not a main agent session');
  });
});

test('tools/list 返回六工具', async () => {
  await withIsolatedDatabase(async () => {
    resetWorld();
    const w = seedWorld();
    WORLD.projectId = w.projectId;
    WORLD.workerId = w.workerId;
    const { orch } = makeFakeOrchestrator();
    const app = appFor(orch);
    const res = await call(app, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const names = res.body.result.tools.map((t: { name: string }) => t.name).sort();
    assert.deepEqual(names, ['board_read', 'board_update', 'list_peers', 'memory_propose', 'send_to_session', 'spawn_worker']);
  });
});

test('spawn_worker: 调 orchestrator.spawn 并返回结果', async () => {
  await withIsolatedDatabase(async () => {
    resetWorld();
    const w = seedWorld();
    WORLD.projectId = w.projectId;
    WORLD.workerId = w.workerId;
    const { orch, spawnCalls } = makeFakeOrchestrator();
    const app = appFor(orch);
    const res = await call(app, {
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'spawn_worker', arguments: { name: '2号员工', provider: 'codex' } },
    }, '?sid=ma-app-1');
    assert.equal(res.body.result.content[0].text.includes('w-new'), true);
    assert.equal(spawnCalls.length, 1);
    assert.equal(spawnCalls[0].provider, 'codex');
  });
});

test('send_to_session: worker 资格校验 + dispatch 调用', async () => {
  await withIsolatedDatabase(async () => {
    resetWorld();
    const w = seedWorld();
    WORLD.projectId = w.projectId;
    WORLD.workerId = w.workerId;
    const { orch, dispatchCalls } = makeFakeOrchestrator();
    const app = appFor(orch);
    // 合法 worker
    const ok = await call(app, {
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'send_to_session', arguments: { sessionId: (WORLD.workerId!), message: '做X', mode: 'async' } },
    }, '?sid=ma-app-1');
    assert.equal(ok.body.result.content[0].text.includes('task-1'), true);
    assert.equal(dispatchCalls.length, 1);
    // 非 worker 目标(root 自己)被拒
    const bad = await call(app, {
      jsonrpc: '2.0', id: 5, method: 'tools/call',
      params: { name: 'send_to_session', arguments: { sessionId: 'ma-app-1', message: 'hi' } },
    }, '?sid=ma-app-1');
    assert.match(bad.body.error.message, /TARGET_NOT_WORKER/);
  });
});

test('list_peers: 返回 root+worker 含角色与忙闲', async () => {
  await withIsolatedDatabase(async () => {
    resetWorld();
    const w = seedWorld();
    WORLD.projectId = w.projectId;
    WORLD.workerId = w.workerId;
    const { orch } = makeFakeOrchestrator();
    const app = appFor(orch);
    const res = await call(app, {
      jsonrpc: '2.0', id: 6, method: 'tools/call',
      params: { name: 'list_peers', arguments: {} },
    }, '?sid=ma-app-1');
    const peers = JSON.parse(res.body.result.content[0].text);
    assert.equal(peers.length, 2);
    const root = peers.find((p: { role: string }) => p.role === 'root');
    const worker = peers.find((p: { role: string }) => p.role === 'worker');
    assert.equal(root.sessionId, 'ma-app-1');
    assert.equal(worker.name, '1号员工');
    assert.equal(worker.busy, false);
  });
});

test('board 未接线时报错;接线后透传', async () => {
  await withIsolatedDatabase(async () => {
    resetWorld();
    const w = seedWorld();
    WORLD.projectId = w.projectId;
    WORLD.workerId = w.workerId;
    const { orch } = makeFakeOrchestrator();
    const appUnwired = appFor(orch);
    const res1 = await call(appUnwired, {
      jsonrpc: '2.0', id: 7, method: 'tools/call',
      params: { name: 'board_read', arguments: {} },
    }, '?sid=ma-app-1');
    assert.match(res1.body.error.message, /not wired/);
    const appWired = appFor(orch, { boardWired: true });
    const res2 = await call(appWired, {
      jsonrpc: '2.0', id: 8, method: 'tools/call',
      params: { name: 'board_update', arguments: { action: 'create', title: '卡' } },
    }, '?sid=ma-app-1');
    assert.equal(res2.body.result.content[0].text, 'ok:create');
  });
});

// REQ-100: memory_propose——root 提议记忆落审计;worker 调用走 WORKER_NO_DISPATCH_RIGHTS 统一拦截
// (validateMainAgent 校验在前,worker sid 本就过不了身份校验——此处验证 root 链路+审计落库)。
test('memory_propose: root 提议 → bot_memory_audit proposed 行(origin_project_id 记录)', async () => {
  await withIsolatedDatabase(async () => {
    resetWorld();
    const w = seedWorld();
    WORLD.projectId = w.projectId;
    WORLD.workerId = w.workerId;
    const { orch } = makeFakeOrchestrator();
    const app = appFor(orch);
    const res = await call(app, {
      jsonrpc: '2.0', id: 9, method: 'tools/call',
      params: { name: 'memory_propose', arguments: { content: 'owner 偏好中文汇报', rationale: '会话里确认过' } },
    }, '?sid=ma-app-1');
    const payload = res.body.result.content[0].text as string;
    assert.ok(payload.includes('memory_propose'));
    const pending = botMemoryAuditDb.listPending('bot-1');
    assert.equal(pending.length, 1);
    assert.equal(pending[0].content, 'owner 偏好中文汇报');
    assert.equal(pending[0].origin_project_id, w.projectId);
  });
});

test('memory_propose: 未关联 Bot 的 root 优雅报错(不落审计)', async () => {
  await withIsolatedDatabase(async () => {
    resetWorld();
    const w = seedWorld();
    WORLD.projectId = w.projectId;
    WORLD.workerId = w.workerId;
    sessionsDb.assignBotId('ma-app-1', null); // 撤销 seedWorld 挂的 bot
    const { orch } = makeFakeOrchestrator();
    const app = appFor(orch);
    const res = await call(app, {
      jsonrpc: '2.0', id: 10, method: 'tools/call',
      params: { name: 'memory_propose', arguments: { content: '随便记' } },
    }, '?sid=ma-app-1');
    const payload = res.body.result.content[0].text as string;
    assert.ok(payload.includes('No bot identity'));
    assert.equal(botMemoryAuditDb.listPending('bot-1').length, 0);
  });
});
