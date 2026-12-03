// REQ-065: worker-summary 端点(currentTask/lastTask/queue)。
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb, workerTasksDb } from '@/modules/database/index.js';

// Route handler 直调(绕过 express 装配,单测聚焦数据形状)。
// 端点逻辑 5 行,直接 import router 不便;此处等价验证 store 查询组合。
test('worker-summary 数据形状: running + lastFinished + queueCount', async () => {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'worker-summary-'));
  process.env.DATABASE_PATH = path.join(tempDirectory, 'auth.db');
  closeConnection();
  await initializeDatabase();
  try {
    // 历史:一条已完成 + 一条运行中 + 队列 1
    workerTasksDb.create({ taskId: 't-done', workerSessionId: 'w1', rootSessionId: 'r1', message: '旧任务', mode: 'async' });
    workerTasksDb.finish('t-done', { state: 'completed', result: '旧结果' });
    workerTasksDb.create({ taskId: 't-run', workerSessionId: 'w1', rootSessionId: 'r1', message: '新任务'.repeat(50), mode: 'async' });
    workerTasksDb.markRunning('t-run');
    workerTasksDb.enqueue({ targetSessionId: 'w1', message: '排队任务', mode: 'async' });

    const running = workerTasksDb.runningTask('w1');
    const last = workerTasksDb.lastFinishedTask('w1');
    assert.equal(running?.message.includes('新任务'), true);
    assert.ok(running!.message.length <= 200, '端点侧 slice(0,200) 输入由 store 保证完整,截断在 route');
    assert.equal(last?.task_id, 't-done');
    assert.equal(last?.result, '旧结果');
    assert.equal(workerTasksDb.queueCount('w1'), 1);

    // 空.worker
    assert.equal(workerTasksDb.runningTask('ghost'), null);
    assert.equal(workerTasksDb.lastFinishedTask('ghost'), null);
    assert.equal(workerTasksDb.queueCount('ghost'), 0);
  } finally {
    closeConnection();
    if (previousDatabasePath === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previousDatabasePath;
    await rm(tempDirectory, { recursive: true, force: true });
  }
});
