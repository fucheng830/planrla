// REQ-065b: 批量 worker-summaries(可见即拉,消除 N+1 轮询)。
// 端点 handler 是几行循环,这里直调 store 组合验证数据形状(同 worker-summary.test.ts 范式);
// 另加路由顺序守卫(source-pattern),防止精确路径被 :sessionId 参数路径吞掉。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, workerTasksDb } from '@/modules/database/index.js';
import { createNeedsYouRegistry } from '@/modules/team/index.js';

test('批量 summary 组合:多 worker 各自独立 + 互不串扰', async () => {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'worker-summaries-'));
  process.env.DATABASE_PATH = path.join(tempDirectory, 'auth.db');
  closeConnection();
  await initializeDatabase();
  try {
    workerTasksDb.create({ taskId: 't1', workerSessionId: 'w1', rootSessionId: 'r', message: '运行中任务', mode: 'async' });
    workerTasksDb.markRunning('t1');
    workerTasksDb.create({ taskId: 't2', workerSessionId: 'w2', rootSessionId: 'r', message: '已完成任务', mode: 'async' });
    workerTasksDb.finish('t2', { state: 'completed', result: '结果文本' });
    workerTasksDb.enqueue({ targetSessionId: 'w2', message: '排队消息', mode: 'async' });

    // 与端点 handler 相同的组合逻辑(行为锚定)
    const ids = ['w1', 'w2', 'ghost'];
    const summaries = Object.fromEntries(ids.map((id) => {
      const running = workerTasksDb.runningTask(id);
      const last = workerTasksDb.lastFinishedTask(id);
      return [id, {
        currentTask: running ? { message: running.message.slice(0, 200), startedAt: running.started_at, taskId: running.task_id } : null,
        lastTask: last ? { message: last.message.slice(0, 200), result: last.result?.slice(0, 500), finishedAt: last.finished_at, state: last.state } : null,
        queuedMessages: workerTasksDb.queueCount(id),
      }];
    }));

    assert.equal(summaries.w1.currentTask?.message, '运行中任务');
    assert.equal(summaries.w1.lastTask, null);
    assert.equal(summaries.w1.queuedMessages, 0);
    assert.equal(summaries.w2.currentTask, null);
    assert.equal(summaries.w2.lastTask?.state, 'completed');
    assert.equal(summaries.w2.queuedMessages, 1);
    assert.deepEqual(summaries.ghost, { currentTask: null, lastTask: null, queuedMessages: 0 });
  } finally {
    closeConnection();
    if (previousDatabasePath === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previousDatabasePath;
    await rm(tempDirectory, { recursive: true, force: true });
  }
});

test('路由顺序:worker-summaries 精确路径必须注册在 :sessionId 参数路径之前', () => {
  const source = readFileSync(new URL('../provider.routes.ts', import.meta.url), 'utf8');
  const exactPos = source.indexOf("'/sessions/worker-summaries'");
  const paramPos = source.indexOf("'/sessions/:sessionId/worker-summary'");
  assert.ok(exactPos >= 0, '批量端点应存在');
  assert.ok(paramPos >= 0, '单条端点应存在');
  assert.ok(exactPos < paramPos, '批量端点必须先注册,否则路径被 :sessionId 吞掉');
});

// REQ-066: worker-summaries 每条增 needsYouCount(内存 registry 查询)。
test('needsYouCount: registry 查询进 summary 组合,空 worker 归零', () => {
  const registry = createNeedsYouRegistry();
  registry.add({
    requestId: 'r1', appSessionId: 'w1', rootSessionId: 'r', workerName: '1号',
    toolName: 'Bash', inputPreview: 'ls', receivedAt: new Date().toISOString(),
  });
  // 与端点 handler 相同组合(行为锚定)
  const needsYouCount = (id: string) => registry.needsYouCount(id);
  assert.equal(needsYouCount('w1'), 1);
  assert.equal(needsYouCount('w2'), 0);
});

test('路由源码: worker-summaries 端点必须读 needsYouCount', () => {
  const source = readFileSync(new URL('../provider.routes.ts', import.meta.url), 'utf8');
  assert.ok(source.includes('needsYouCount'), '批量端点应输出 needsYouCount');
});
