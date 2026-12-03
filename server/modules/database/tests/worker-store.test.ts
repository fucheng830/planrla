// REQ-065: worker 三表 store 单测(隔离库)。
// session_roles: 角色卡 upsert/读取; worker_tasks: 履历+滚动清理; worker_message_queue: 排队。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { closeConnection, getConnection } from '@/modules/database/connection.js';
import { initializeDatabase } from '@/modules/database/init-db.js';
import { sessionRolesDb } from '@/modules/database/repositories/session-roles.db.js';
import { workerTasksDb } from '@/modules/database/repositories/worker-tasks.db.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const prev = process.env.DATABASE_PATH;
  const dir = await mkdtemp(path.join(tmpdir(), 'worker-store-'));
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

test('worker_tasks: 落行/markRunning/finish/lastTask', async () => {
  await withIsolatedDatabase(async () => {
    workerTasksDb.create({ taskId: 't1', workerSessionId: 'w1', rootSessionId: 'r1', message: '做X', mode: 'async' });
    assert.equal(workerTasksDb.lastTask('w1')?.state, 'queued');
    workerTasksDb.markRunning('t1');
    console.log('D2 raw:', JSON.stringify(getConnection().prepare('SELECT task_id,state FROM worker_tasks').all()));
    console.log('D2 runningTask:', JSON.stringify(workerTasksDb.runningTask('w1')));
    console.log('D2 db:', process.env.DATABASE_PATH);
    const rt = workerTasksDb.runningTask('w1');
    assert.equal(rt?.task_id, 't1');
    workerTasksDb.finish('t1', { state: 'completed', result: '干完了' });
    assert.equal(workerTasksDb.runningTask('w1'), null);
    const last = workerTasksDb.lastTask('w1');
    assert.equal(last?.state, 'completed');
    assert.equal(last?.result, '干完了');
  });
});

test('session_roles: upsert 覆盖 + 读取 + 未命中 null', async () => {
  await withIsolatedDatabase(async () => {
    sessionRolesDb.upsert({ sessionId: 'w1', rolePrompt: '你是1号', tools: ['Read'], model: null });
    sessionRolesDb.upsert({ sessionId: 'w1', rolePrompt: '你是1号改', tools: null, model: 'haiku' });
    const row = sessionRolesDb.get('w1');
    assert.equal(row?.rolePrompt, '你是1号改');
    assert.equal(row?.model, 'haiku');
    assert.equal(row?.tools, null);
    assert.equal(sessionRolesDb.get('ghost'), null);
  });
});

test('worker_tasks: 履历倒序 + 20 条滚动清理', async () => {
  await withIsolatedDatabase(async () => {
    for (let i = 0; i < 25; i++) {
      workerTasksDb.create({ taskId: `k${i}`, workerSessionId: 'w2', rootSessionId: 'r1', message: `m${i}`, mode: 'sync' });
    }
    const history = workerTasksDb.history('w2');
    assert.equal(history.length, 20);
    assert.equal(history[0].message, 'm24');
  });
});

test('队列: 入队/计数/dequeue 置 consuming/resetConsuming 恢复', async () => {
  await withIsolatedDatabase(async () => {
    workerTasksDb.enqueue({ taskId: 'qa', targetSessionId: 'w1', message: 'a', mode: 'async' });
    workerTasksDb.enqueue({ taskId: 'qb', targetSessionId: 'w1', message: 'b', mode: 'sync' });
    assert.equal(workerTasksDb.queueCount('w1'), 2);
    const next = workerTasksDb.dequeue('w1');
    assert.equal(next?.task_id, 'qa', 'queue row must keep its worker_tasks id for status updates');
    assert.equal(next?.message, 'a');
    assert.equal(next?.mode, 'async');
    assert.equal(workerTasksDb.queueCount('w1'), 1, 'consuming 不计入 pending');
    workerTasksDb.resetConsuming('w1');
    assert.equal(workerTasksDb.queueCount('w1'), 2);
  });
});

test('队列: 按 FIFO 出队; 会话删除清理队列与履历', async () => {
  await withIsolatedDatabase(async () => {
    workerTasksDb.enqueue({ targetSessionId: 'w9', message: 'x', mode: 'async' });
    workerTasksDb.create({ taskId: 't9', workerSessionId: 'w9', rootSessionId: 'r', message: 'm', mode: 'sync' });
    assert.equal(workerTasksDb.dequeue('w9')?.message, 'x');
    workerTasksDb.resetConsuming('w9');
    workerTasksDb.cleanupQueueBySession('w9');
    assert.equal(workerTasksDb.queueCount('w9'), 0);
    // 履历保留(spec §会话删除联动):历史记录不随队列清理
    assert.equal(workerTasksDb.history('w9').length, 1);
    assert.equal(workerTasksDb.lastTask('w9')?.task_id, 't9');
  });
});
