import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWorkerStore, type WorkerRecord } from '../worker.service.js';

const record = (workerId: string): WorkerRecord => ({
  workerId,
  parentSessionId: 'main-agent',
  projectPath: 'C:\\workspace\\demo',
  provider: 'claude',
  title: `task ${workerId}`,
  state: 'running',
  text: '',
  startedAt: Date.now(),
});

test('register → running;complete → completed 落 text', () => {
  const store = createWorkerStore();
  store.register(record('w1'));
  store.markCompleted('w1', 'final output');
  assert.equal(store.status('w1')?.state, 'completed');
  assert.deepEqual(store.collect('w1'), { state: 'completed', text: 'final output' });
});

test('markFailed 落 error;collect failed 返回 error', () => {
  const store = createWorkerStore();
  store.register(record('w2'));
  store.markFailed('w2', 'boom');
  assert.equal(store.status('w2')?.state, 'failed');
  assert.deepEqual(store.collect('w2'), { state: 'failed', error: 'boom' });
});

test('appendText 累计 partial 输出(running 态)', () => {
  const store = createWorkerStore();
  store.register(record('w3'));
  store.appendText('w3', 'part1 ');
  store.appendText('w3', 'part2');
  assert.deepEqual(store.collect('w3'), { state: 'running', partialText: 'part1 part2' });
});

test('未知 workerId:status/collect 返回 undefined', () => {
  const store = createWorkerStore();
  assert.equal(store.status('ghost'), undefined);
  assert.equal(store.collect('ghost'), undefined);
});

test('stop:running → failed(stopped by user);终态不可再停', () => {
  const store = createWorkerStore();
  store.register(record('w5'));
  assert.equal(store.stop('w5'), true);
  assert.equal(store.status('w5')?.state, 'failed');
  assert.deepEqual(store.collect('w5'), { state: 'failed', error: 'stopped by user' });
  assert.equal(store.stop('w5'), false);
});
