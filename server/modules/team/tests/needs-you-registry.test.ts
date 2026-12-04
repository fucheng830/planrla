// REQ-066: needs-you 内存 registry——增删查/终态清空/工厂隔离。
import test from 'node:test';
import assert from 'node:assert/strict';

import { createNeedsYouRegistry } from '../needs-you-registry.js';

function entry(overrides: Partial<{ requestId: string; appSessionId: string; toolName: string }> = {}) {
  return {
    requestId: 'req-1',
    appSessionId: 'w1',
    rootSessionId: 'r1',
    workerName: '1号员工',
    toolName: 'Bash',
    inputPreview: 'echo hi',
    receivedAt: '2026-12-03T00:00:00.000Z',
    ...overrides,
  };
}

test('add/count/list: 记 pending,按 appSessionId 查询', () => {
  const registry = createNeedsYouRegistry();
  assert.equal(registry.needsYouCount('w1'), 0);
  registry.add(entry());
  registry.add(entry({ requestId: 'req-2', toolName: 'Write' }));
  assert.equal(registry.needsYouCount('w1'), 2);
  assert.deepEqual(registry.listNeedsYou('w1').map((e) => e.requestId), ['req-1', 'req-2']);
  assert.equal(registry.needsYouCount('ghost'), 0);
});

test('remove: 按 requestId 移除(带原因回调),未知 id 安全', () => {
  const removed: Array<{ requestId: string; reason: string }> = [];
  const registry = createNeedsYouRegistry({ onRemoved: (e, reason) => removed.push({ requestId: e.requestId, reason }) });
  registry.add(entry());
  registry.remove('req-1', 'resolved');
  assert.equal(registry.needsYouCount('w1'), 0);
  assert.deepEqual(removed, [{ requestId: 'req-1', reason: 'resolved' }]);
  registry.remove('unknown-id', 'timeout'); // 不抛不记
  assert.equal(removed.length, 1);
});

test('clearSession: worker 轮终态清空该 session 全部 pending', () => {
  const registry = createNeedsYouRegistry();
  registry.add(entry());
  registry.add(entry({ requestId: 'req-2', appSessionId: 'w2', toolName: 'Write' }));
  registry.clearSession('w1');
  assert.equal(registry.needsYouCount('w1'), 0);
  assert.equal(registry.needsYouCount('w2'), 1, '跨 worker 互不串扰');
});

test('summary(): 通知摘要含 worker 名/工具/inputPreview', () => {
  const registry = createNeedsYouRegistry();
  registry.add(entry());
  const text = registry.summary('req-1');
  assert.ok(text !== null, 'summary 应返回非 null');
  assert.match(text as string, /1号员工/);
  assert.match(text as string, /Bash/);
  assert.match(text as string, /echo hi/);
  assert.equal(registry.summary('nope'), null);
});

test('getByRequestId: 按 requestId 直查 entry,未知名返回 null', () => {
  const registry = createNeedsYouRegistry();
  registry.add(entry());
  assert.equal(registry.getByRequestId('req-1')?.appSessionId, 'w1');
  assert.equal(registry.getByRequestId('req-1')?.workerName, '1号员工');
  assert.equal(registry.getByRequestId('nope'), null);
});
