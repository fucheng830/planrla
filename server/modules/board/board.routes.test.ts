// REQ-100 二期: board REST 单测——dispatch 服务端自动编排(不再要求前端传 worker)
// + accept/reject 路由。全走注入假 deps,隔离库(照 team-routes.test.ts 模式)。
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import express from 'express';
import request from 'supertest';

import { boardCardsDb, closeConnection, initializeDatabase, projectsDb } from '@/modules/database/index.js';
import { AppError } from '@/shared/utils.js';
import { createBoardRouter } from '@/modules/board/index.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const prev = process.env.DATABASE_PATH;
  const dir = await mkdtemp(path.join(tmpdir(), 'board-rt-'));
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

type PreparedInput = { cardId: string; rootSessionId: string; rootPath: string | null; codeChange: boolean };
type DispatchInput = {
  cardId: string; projectId: string; rootSessionId: string; workerSessionId: string;
  workerName: string; message: string; taskId: string; worktreePath: string | null;
};
type AcceptInput = { cardId: string; rootPath: string };
type RejectInput = { cardId: string; note: string };

function makeDeps(overrides: {
  prepareDispatch?: (input: PreparedInput) => Promise<{ workerSessionId: string; workerName: string; worktreePath: string | null; worktreeBranch: string | null; taskId: string }>;
  dispatchCard?: (input: DispatchInput) => Promise<{ taskId: string }>;
  acceptCardDeliverable?: (input: AcceptInput) => Promise<{ status: string; commit?: string }>;
  rejectCardDeliverable?: (input: RejectInput) => void;
} = {}) {
  const prepareCalls: PreparedInput[] = [];
  const dispatchCalls: DispatchInput[] = [];
  const acceptCalls: AcceptInput[] = [];
  const rejectCalls: RejectInput[] = [];
  const deps = {
    prepareDispatch: async (input: PreparedInput) => {
      prepareCalls.push(input);
      return {
        workerSessionId: 'w-new-1',
        workerName: '测试卡',
        worktreePath: 'C:\\repo\\.worktree\\worker\\/abc',
        worktreeBranch: 'worker/abc',
        taskId: 'task-pre-1',
      };
    },
    dispatchCard: async (input: DispatchInput) => {
      dispatchCalls.push(input);
      return { taskId: input.taskId };
    },
    onTaskFinished: () => {},
    acceptCardDeliverable: async (input: AcceptInput) => {
      acceptCalls.push(input);
      return { status: 'merged', commit: 'abc1234' };
    },
    rejectCardDeliverable: (input: RejectInput) => {
      rejectCalls.push(input);
    },
    resolveRootPath: (projectId: string) => `C:\\repo-${projectId}`,
    ...overrides,
  };
  return { deps, prepareCalls, dispatchCalls, acceptCalls, rejectCalls };
}

function makeApp(deps: ReturnType<typeof makeDeps>['deps']) {
  const app = express();
  app.use(express.json());
  app.use('/api/board', createBoardRouter(deps as unknown as Parameters<typeof createBoardRouter>[0]));
  // 照 server/index.js 全局错误中间件的同款 AppError 格式(测试断言 error.code 用)。
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof AppError) {
      return res.status(err.statusCode).json({ success: false, error: { code: err.code, message: err.message } });
    }
    return res.status(500).json({ success: false, error: { code: 'ERROR', message: String(err) } });
  });
  return app;
}

test('POST dispatch 带 codeChange=true:服务端编排 worker,卡 running,旧 worker 参数被忽略', async () => {
  await withIsolatedDatabase(async () => {
    const project = projectsDb.createProjectPath('C:\\workspace\\board-rt').project!;
    const card = boardCardsDb.create({ projectId: project.project_id, title: '测试卡' });
    const { deps, prepareCalls, dispatchCalls } = makeDeps();
    const app = makeApp(deps);

    const res = await request(app)
      .post(`/api/board/${project.project_id}/cards/${card.id}/dispatch`)
      .send({ codeChange: true, rootSessionId: 'root-1', workerSessionId: 'OLD-worker' });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.taskId, 'task-pre-1');
    assert.equal(res.body.data.worktreeBranch, 'worker/abc');
    assert.equal(prepareCalls.length, 1);
    assert.equal(prepareCalls[0].codeChange, true);
    assert.equal(prepareCalls[0].rootSessionId, 'root-1');
    assert.equal(dispatchCalls.length, 1);
    assert.equal(dispatchCalls[0].workerSessionId, 'w-new-1', '用服务端派生的 worker');
    assert.match(dispatchCalls[0].message, /隔离 worktree/, '代码任务消息带 worktree 提示');
    const after = boardCardsDb.get(card.id)!;
    assert.equal(after.status, 'running');
    assert.equal(after.worker_session_id, 'w-new-1');
    assert.equal(after.task_id, 'task-pre-1');
  });
});

test('POST dispatch 缺 rootSessionId → 400', async () => {
  await withIsolatedDatabase(async () => {
    const project = projectsDb.createProjectPath('C:\\workspace\\board-rt2').project!;
    const card = boardCardsDb.create({ projectId: project.project_id, title: 't' });
    const { deps } = makeDeps();
    const app = makeApp(deps);
    const res = await request(app)
      .post(`/api/board/${project.project_id}/cards/${card.id}/dispatch`)
      .send({ codeChange: false });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'DISPATCH_PARAMS_REQUIRED');
  });
});

test('POST accept → 调 acceptCardDeliverable(rootPath 经 resolveRootPath 解析)', async () => {
  await withIsolatedDatabase(async () => {
    const project = projectsDb.createProjectPath('C:\\workspace\\board-rt3').project!;
    const card = boardCardsDb.create({ projectId: project.project_id, title: 't' });
    const { deps, acceptCalls } = makeDeps();
    const app = makeApp(deps);
    const res = await request(app)
      .post(`/api/board/${project.project_id}/cards/${card.id}/accept`)
      .send({});
    assert.equal(res.status, 200);
    assert.equal(res.body.data.status, 'merged');
    assert.equal(acceptCalls.length, 1);
    assert.equal(acceptCalls[0].cardId, card.id);
    assert.equal(acceptCalls[0].rootPath, `C:\\repo-${project.project_id}`);
  });
});

test('POST reject → 卡回 open + verdict 留痕(经真实 boardCardsDb)', async () => {
  await withIsolatedDatabase(async () => {
    const project = projectsDb.createProjectPath('C:\\workspace\\board-rt4').project!;
    const card = boardCardsDb.create({ projectId: project.project_id, title: 't' });
    boardCardsDb.markRunning(card.id, 'w1', 'tk-1');
    boardCardsDb.markReview(card.id, '初版');
    const { deps, rejectCalls } = makeDeps({
      rejectCardDeliverable: (input: RejectInput) => {
        rejectCalls.push(input);
        // 模拟 card-lifecycle.rejectCardDeliverable 的真实行为
        boardCardsDb.recordVerdict(input.cardId, `返工: ${input.note}`);
        boardCardsDb.reopenCard(input.cardId);
      },
    });
    const app = makeApp(deps);
    const res = await request(app)
      .post(`/api/board/${project.project_id}/cards/${card.id}/reject`)
      .send({ note: '样式重做' });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.card.status, 'open');
    assert.equal(rejectCalls.length, 1);
    assert.equal(rejectCalls[0].note, '样式重做');
    const after = boardCardsDb.get(card.id)!;
    assert.ok(boardCardsDb.verdicts(after).some((v) => v.verdict.includes('样式重做')));
  });
});
