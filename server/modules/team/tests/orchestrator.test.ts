// REQ-065: worker-orchestrator 单测(全依赖注入,不打真 provider;隔离库)。
// 覆盖:异步派工/身份注入/busy 排队/完成唤醒/约束(深度=1、上限、大小)/spawn/崩溃恢复/失败路径。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { closeConnection, initializeDatabase, workerTasksDb } from '@/modules/database/index.js';

import { createOrchestrator } from '../orchestrator.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const prev = process.env.DATABASE_PATH;
  const dir = await mkdtemp(path.join(tmpdir(), 'orch-'));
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

type DepsOverrides = Record<string, unknown>;

function makeDeps(overrides: DepsOverrides = {}) {
  const deliverCalls: Array<{ workerSessionId: string; message: string; pm?: string }> = [];
  const deps = {
    deliver: async (workerSessionId: string, message: string, pm?: string) => {
      deliverCalls.push({ workerSessionId, message, pm });
      return { state: 'completed' as const, text: '干完了' };
    },
    isBusy: (_appSessionId: string) => false,
    isCallerWorker: () => false,
    isRootSession: () => false,
    countActiveWorkers: () => 0,
    deriveSession: () => 'w-default',
    setCustomName: () => {},
    hasCustomNameConflict: () => false,
    upsertRole: () => {},
    getProjectPath: () => 'C:/proj',
    getProjectDisplayName: () => 'p',
    getRootName: () => 'R',
    listWorkersOf: () => [] as Array<{ id: string; name: string; provider: string }>,
    notifyRoot: async () => ({ state: 'completed' as const, text: 'root ack' }),
    maxWorkers: 8,
    maxQueuePerWorker: 10,
    maxMessageBytes: 32 * 1024,
    ...overrides,
  };
  return { deps, deliverCalls };
}

function fullDeps(overrides: DepsOverrides = {}) {
  const base = {
    isCallerWorker: () => false,
    countActiveWorkers: () => 0,
    deriveSession: () => 'w-x',
    setCustomName: () => {},
    upsertRole: () => {},
    hasCustomNameConflict: () => false,
    getProjectPath: () => 'C:/proj',
    isRootSession: () => false,
    notifyRoot: async () => ({ state: 'completed' as const, text: 'root ack' }),
    listWorkersOf: () => [] as Array<{ id: string; name: string; provider: string }>,
    getRootName: () => 'R',
    getProjectDisplayName: () => 'p',
  };
  return { ...base, ...overrides };
}

test('async 派工: 落履历 → 立即投递 → 身份注入 → 完成回写+唤醒 root', async () => {
  await withIsolatedDatabase(async () => {
    const { deps, deliverCalls } = makeDeps();
    const wakeups: Array<{ root: string; text: string }> = [];
    const orch = createOrchestrator({
      ...deps,
      ...fullDeps({
        notifyRoot: async (rootSessionId: string, text: string) => {
          wakeups.push({ root: rootSessionId, text });
          return { state: 'completed' as const, text: 'root ack' };
        },
        listWorkersOf: () => [{ id: 'w1', name: '1号员工', provider: 'claude' }],
        getRootName: () => '大管家',
        getProjectDisplayName: () => 'content',
      }),
    });
    const r = await orch.dispatch({
      rootSessionId: 'r1',
      workerSessionId: 'w1',
      workerName: '1号员工',
      message: '盘点资料',
      mode: 'async',
      pm: 'bypassPermissions',
    });
    assert.ok(r.taskId);
    assert.equal(deliverCalls.length, 1);
    assert.equal(deliverCalls[0].pm, 'bypassPermissions');
    assert.match(deliverCalls[0].message, /<worker-dispatch>/);
    assert.match(deliverCalls[0].message, /1号员工/);
    assert.match(deliverCalls[0].message, /大管家/);
    assert.match(deliverCalls[0].message, /盘点资料/);
    assert.ok(deliverCalls[0].message.indexOf('盘点资料') > deliverCalls[0].message.indexOf('1号员工'));
    assert.equal(wakeups.length, 1);
    assert.match(wakeups[0].text, /1号员工/);
    assert.match(wakeups[0].text, /干完了/);
  });
});

test('async 派工立即返回 taskId,provider 完成后再回写履历并唤醒 root', async () => {
  await withIsolatedDatabase(async () => {
    let finishDeliver!: (value: { state: 'completed'; text: string }) => void;
    const deliverPromise = new Promise<{ state: 'completed'; text: string }>((resolve) => { finishDeliver = resolve; });
    const wakeups: string[] = [];
    const { deps } = makeDeps({ deliver: () => deliverPromise });
    const orch = createOrchestrator({
      ...deps,
      ...fullDeps({
        notifyRoot: async (_root: string, text: string) => { wakeups.push(text); return { state: 'completed' as const, text: 'root ack' }; },
        listWorkersOf: () => [{ id: 'w1', name: '1号', provider: 'claude' }],
      }),
    });
    const dispatchPromise = orch.dispatch({ rootSessionId: 'r1', workerSessionId: 'w1', workerName: '1号', message: 'long task', mode: 'async' });
    const returnedEarly = await Promise.race([
      dispatchPromise.then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 20)),
    ]);
    assert.equal(returnedEarly, true, 'async call must not wait for worker completion');
    const dispatched = await dispatchPromise;
    assert.ok(dispatched.taskId, 'async call should return a task id');
    assert.equal(dispatched.queued, false);
    assert.equal(workerTasksDb.get(dispatched.taskId)?.state, 'running');
    assert.equal(wakeups.length, 0, 'root must not be woken before the provider finishes');

    finishDeliver({ state: 'completed', text: 'done' });
    for (let attempt = 0; attempt < 20 && workerTasksDb.get(dispatched.taskId)?.state === 'running'; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await orch.waitForIdle('w1');
    await orch.waitForIdle('r1');
    assert.equal(workerTasksDb.get(dispatched.taskId)?.state, 'completed');
    assert.equal(wakeups.length, 1);
  });
});

test('busy: 入队不投递; 完成钩子消费下一条', async () => {
  await withIsolatedDatabase(async () => {
    let busy = true;
    const { deps, deliverCalls } = makeDeps({ isBusy: () => busy });
    const orch = createOrchestrator({
      ...deps,
      ...fullDeps({
        listWorkersOf: () => [{ id: 'w1', name: '1号', provider: 'claude' }],
      }),
    });
    const r = await orch.dispatch({
      rootSessionId: 'r1', workerSessionId: 'w1', workerName: '1号', message: '第一单', mode: 'async',
    });
    assert.ok(r.taskId);
    assert.ok(r.queued);
    assert.equal(deliverCalls.length, 0);
    busy = false;
    await orch.tryDispatchQueue('w1');
    assert.equal(deliverCalls.length, 1);
    assert.match(deliverCalls[0].message, /第一单/);
  });
});

test('约束: worker 调 spawn 被拒 WORKER_NO_DISPATCH_RIGHTS', async () => {
  await withIsolatedDatabase(async () => {
    const { deps } = makeDeps();
    const orch = createOrchestrator({
      ...deps,
      isCallerWorker: () => true,
      countActiveWorkers: () => 0,
      deriveSession: () => 'w-x',
      setCustomName: () => {},
      upsertRole: () => {},
      hasCustomNameConflict: () => false,
      getProjectPath: () => 'C:/proj',
      notifyRoot: async () => ({ state: 'completed' as const, text: 'root ack' }),
      listWorkersOf: () => [],
      getRootName: () => 'R',
      getProjectDisplayName: () => 'p',
    });
    await assert.rejects(
      () => orch.spawn({ rootSessionId: 'r1', name: 'x' }),
      /WORKER_NO_DISPATCH_RIGHTS/,
    );
  });
});

test('约束: 消息超 32KB 被拒 MESSAGE_TOO_LARGE', async () => {
  await withIsolatedDatabase(async () => {
    const { deps } = makeDeps();
    const orch = createOrchestrator({
      ...deps,
      isCallerWorker: () => false,
      countActiveWorkers: () => 0,
      deriveSession: () => 'w-x',
      setCustomName: () => {},
      upsertRole: () => {},
      hasCustomNameConflict: () => false,
      getProjectPath: () => 'C:/proj',
      notifyRoot: async () => ({ state: 'completed' as const, text: 'root ack' }),
      listWorkersOf: () => [{ id: 'w1', name: '1号', provider: 'claude' }],
      getRootName: () => 'R',
      getProjectDisplayName: () => 'p',
    });
    await assert.rejects(
      () => orch.dispatch({ rootSessionId: 'r1', workerSessionId: 'w1', workerName: '1号', message: 'x'.repeat(33 * 1024), mode: 'sync' }),
      /MESSAGE_TOO_LARGE/,
    );
  });
});

test('约束: 活跃 worker 达上限被拒 WORKER_LIMIT_REACHED', async () => {
  await withIsolatedDatabase(async () => {
    const { deps } = makeDeps({ maxWorkers: 1 });
    const orch = createOrchestrator({
      ...deps,
      isCallerWorker: () => false,
      countActiveWorkers: () => 1,
      deriveSession: () => 'w-x',
      setCustomName: () => {},
      upsertRole: () => {},
      hasCustomNameConflict: () => false,
      getProjectPath: () => 'C:/proj',
      notifyRoot: async () => ({ state: 'completed' as const, text: 'root ack' }),
      listWorkersOf: () => [],
      getRootName: () => 'R',
      getProjectDisplayName: () => 'p',
    });
    await assert.rejects(
      () => orch.spawn({ rootSessionId: 'r1', name: '新员工' }),
      /WORKER_LIMIT_REACHED/,
    );
  });
});

test('spawn_worker: deriveSession(manual)+命名+角色卡落库', async () => {
  await withIsolatedDatabase(async () => {
    const { deps } = makeDeps();
    const spawned: Array<Record<string, unknown>> = [];
    const roles: Array<Record<string, unknown>> = [];
    const orch = createOrchestrator({
      ...deps,
      isCallerWorker: () => false,
      countActiveWorkers: () => 0,
      deriveSession: (input: Record<string, unknown>) => {
        spawned.push(input);
        return 'w-new';
      },
      setCustomName: () => {},
      getProjectPath: () => 'C:/proj',
      hasCustomNameConflict: () => false,
      upsertRole: (input: Record<string, unknown>) => { roles.push(input); },
      notifyRoot: async () => ({ state: 'completed' as const, text: 'root ack' }),
      listWorkersOf: () => [],
      getRootName: () => 'R',
      getProjectDisplayName: () => 'p',
    });
    const out = await orch.spawn({ rootSessionId: 'r1', name: '1号员工', provider: 'codex', prompt: '你是1号' });
    assert.equal(out.sessionId, 'w-new');
    assert.equal(spawned[0].deriveKind, 'manual');
    assert.equal(spawned[0].provider, 'codex');
    assert.equal(roles.length, 1);
    assert.equal(roles[0].rolePrompt, '你是1号');
  });
});

test('崩溃恢复: consuming 回 pending 重消费', async () => {
  await withIsolatedDatabase(async () => {
    const { deps, deliverCalls } = makeDeps();
    const orch = createOrchestrator({
      ...deps,
      ...fullDeps({
        listWorkersOf: () => [{ id: 'w1', name: '1号', provider: 'claude' }],
      }),
    });
    // 预置:直接往队列塞一条并标 consuming(模拟崩溃时正在消费)
    const qid = workerTasksDb.enqueue({ targetSessionId: 'w1', message: '遗单', mode: 'async' });
    workerTasksDb.dequeue('w1'); // pending → consuming
    await orch.recover();
    await orch.waitForIdle('w1');
    assert.ok(qid > 0);
    assert.equal(deliverCalls.filter((c) => c.message.includes('遗单')).length, 1, '恢复后遗单被重消费(身份注入后仍含任务原文)');
  });
});

test('deliver 失败: 履历落 failed,仍唤醒 root 报告失败', async () => {
  await withIsolatedDatabase(async () => {
    const { deps } = makeDeps({
      deliver: async () => ({ state: 'failed' as const, text: 'provider 崩了' }),
    });
    const wakeups: Array<{ root: string; text: string }> = [];
    const orch = createOrchestrator({
      ...deps,
      ...fullDeps({
        notifyRoot: async (rootSessionId: string, text: string) => {
          wakeups.push({ root: rootSessionId, text });
          return { state: 'completed' as const, text: 'root ack' };
        },
        listWorkersOf: () => [{ id: 'w1', name: '1号', provider: 'claude' }],
      }),
    });
    await orch.dispatch({ rootSessionId: 'r1', workerSessionId: 'w1', workerName: '1号', message: '会炸的单', mode: 'async' });
    assert.equal(wakeups.length, 1);
    assert.match(wakeups[0].text, /失败|failed|崩/);
  });
});
