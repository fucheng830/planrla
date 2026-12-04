// REQ-065b: worker 视觉纯函数——色块 hash/状态点语义/root 聚合徽标/summary 派生。
// REQ-066: 徽标数据源 queued → needs-you(琥珀徽标语义不变,数据源切换)。
import assert from 'node:assert/strict';
import test from 'node:test';

import { workerColorIndex, workerDotKind, rootAggregateBadge, summaryToLite, WORKER_COLOR_CLASSES, type WorkerSummaryLite } from './workerVisuals.js';

test('色块索引:同名字恒定,异名分散(6 色板不塌缩)', () => {
  assert.equal(workerColorIndex('1号员工'), workerColorIndex('1号员工'));
  const distinct = new Set(['发', '媒', '巡', '1号员工', '2号员工', '3号员工', '4号员工', '5号员工'].map(workerColorIndex));
  assert.ok(distinct.size >= 3, `8 个名字至少落到 3 种颜色,实际 ${distinct.size}`);
  for (const name of ['a', 'b', '1号员工']) {
    const idx = workerColorIndex(name);
    assert.ok(idx >= 0 && idx < WORKER_COLOR_CLASSES.length, '索引必须在色板范围内');
  }
});

test('root 聚合徽标: pending 按 needsYou>0 的 worker 数计', () => {
  const running: WorkerSummaryLite = { state: 'running', needsYou: 0 };
  const done: WorkerSummaryLite = { state: 'idle', needsYou: 0 };
  const waiting: WorkerSummaryLite = { state: 'idle', needsYou: 1 };
  assert.deepEqual(rootAggregateBadge([]), null);
  assert.deepEqual(rootAggregateBadge([done, done]), null);
  assert.deepEqual(rootAggregateBadge([running, done, waiting]), { runningCount: 1, pendingCount: 1 });
  assert.deepEqual(rootAggregateBadge([waiting, waiting]), { runningCount: 0, pendingCount: 2 });
});

test('状态点语义:running>needsYou>idle 三态映射', () => {
  const running: WorkerSummaryLite = { state: 'running', needsYou: 0 };
  const needsYouOnly: WorkerSummaryLite = { state: 'idle', needsYou: 3 };
  const idle: WorkerSummaryLite = { state: 'idle', needsYou: 0 };
  assert.equal(workerDotKind(running), 'running');
  assert.equal(workerDotKind(needsYouOnly), 'pending');
  assert.equal(workerDotKind(idle), 'idle');
});

test('summaryToLite: needsYouCount 派生(缺字段兼容旧数据归零)', () => {
  assert.deepEqual(
    summaryToLite({ currentTask: null, lastTask: null, queuedMessages: 0, needsYouCount: 0 }),
    { state: 'idle', needsYou: 0 },
  );
  assert.deepEqual(
    summaryToLite({ currentTask: { message: 'x', startedAt: null, taskId: 't' }, lastTask: null, queuedMessages: 2, needsYouCount: 1 }),
    { state: 'running', needsYou: 1 },
  );
  assert.deepEqual(
    summaryToLite({ currentTask: null, lastTask: null, queuedMessages: 0 } as never),
    { state: 'idle', needsYou: 0 },
  );
});
