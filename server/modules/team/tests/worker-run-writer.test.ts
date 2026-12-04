// REQ-066: WorkerRunWriter——审批事件转发/挂起冻结业务超时/REQ-065 文本收集回归。
// 计时用注入 fake timer(依赖注入,不测真实墙钟)。
import test from 'node:test';
import assert from 'node:assert/strict';

import { WorkerRunWriter } from '../worker-run-writer.js';

type Timer = { fire: () => void; clear: () => void };

function makeFakeClock() {
  let now = 0;
  const timers = new Map<number, Timer>();
  return {
    now: () => now,
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers]) {
        if (id <= now) { timer.fire(); timers.delete(id); }
      }
    },
    setTimeout(fn: () => void, ms: number) {
      const id = now + ms;
      const timer: Timer = { fire: fn, clear: () => { timers.delete(id); } };
      timers.set(id, timer);
      return timer as unknown as NodeJS.Timeout;
    },
    clearTimeout(t: NodeJS.Timeout) {
      (t as unknown as Timer).clear();
    },
  };
}

test('转发: permission_request/permission_cancelled 进 forward,其余类型不转发', () => {
  const forwarded: unknown[] = [];
  const writer = new WorkerRunWriter({ forward: (m) => forwarded.push(m) });
  writer.send({ kind: 'permission_request', requestId: 'r1', toolName: 'Bash', input: {} });
  writer.send({ kind: 'permission_cancelled', requestId: 'r1', reason: 'timeout' });
  writer.send({ kind: 'text', role: 'assistant', content: 'hi' });
  writer.send({ kind: 'session_created', newSessionId: 'p1' });
  assert.equal(forwarded.length, 2);
  assert.equal((forwarded[0] as { requestId: string }).requestId, 'r1');
});

test('REQ-065 回归: 文本收集/provider id 捕获语义与 A2AInboundWriter 一致', () => {
  const captured: string[] = [];
  const writer = new WorkerRunWriter({ forward: () => {}, onProviderSessionId: (sid) => captured.push(sid) });
  writer.setSessionId('p1');
  writer.send({ kind: 'stream_delta', content: 'a' });
  writer.send({ kind: 'text', role: 'assistant', content: 'b' });
  writer.send({ kind: 'text', role: 'user', content: 'echo' });
  const p = writer.waitComplete(1000);
  writer.send({ kind: 'complete', exitCode: 0 });
  return p.then((r) => {
    assert.equal(r.text, 'ab');
    assert.equal(r.error, undefined);
    assert.deepEqual(captured, ['p1']);
  });
});

test('挂起冻结: 挂起窗口内业务超时不触发,应答后剩余窗口继续', async () => {
  const clock = makeFakeClock();
  const writer = new WorkerRunWriter({
    forward: () => {},
    clock,
    approvalWindowMs: 500,
  });
  const result = writer.waitComplete(100); // 业务窗口 100
  // 进入挂起(permission_request → 冻结业务计时,改用 500 的挂起计时)
  writer.send({ kind: 'permission_request', requestId: 'r1', toolName: 'Bash', input: {} });
  clock.advance(300); // > 业务窗口 100,但挂起中不得结算
  await new Promise((r) => setImmediate(r));
  writer.send({ kind: 'permission_cancelled', requestId: 'r1', reason: 'resolved' });
  // 应答回流 → 恢复剩余业务窗口(总 100,挂起前耗 0,恢复后 100)
  clock.advance(99);
  await new Promise((r) => setImmediate(r));
  const pending = await Promise.race([
    result.then(() => 'settled'),
    new Promise<string>((r) => setImmediate(() => r('pending'))),
  ]);
  assert.equal(pending, 'pending', '剩余窗口 1ms 内不应结算');
  clock.advance(2);
  const r = await result;
  assert.equal(r.error, 'timeout', '恢复后剩余窗口耗尽按业务超时结算');
});

test('挂起超时: 挂起窗口耗尽即结算(timeout 语义,兜底 deny 后的 run 终结)', async () => {
  const clock = makeFakeClock();
  const writer = new WorkerRunWriter({ forward: () => {}, clock, approvalWindowMs: 500 });
  const result = writer.waitComplete(100);
  writer.send({ kind: 'permission_request', requestId: 'r1', toolName: 'Bash', input: {} });
  clock.advance(501);
  const r = await result;
  assert.equal(r.error, 'timeout');
});

test('挂起超时通知: onApprovalTimeout 携带 requestId(orchestrator 用于 registry 移除+root 通知)', async () => {
  const clock = makeFakeClock();
  const timeouts: Array<{ requestId: string }> = [];
  const writer = new WorkerRunWriter({
    forward: () => {},
    clock,
    approvalWindowMs: 500,
    onApprovalTimeout: (requestId) => timeouts.push({ requestId }),
  });
  const result = writer.waitComplete(100);
  writer.send({ kind: 'permission_request', requestId: 'req-x', toolName: 'Bash', input: {} });
  clock.advance(501);
  await result;
  assert.deepEqual(timeouts, [{ requestId: 'req-x' }]);
});

test('边界: 挂起中收到 complete/error 终态,立即结算并解除挂起', async () => {
  const clock = makeFakeClock();
  const writer = new WorkerRunWriter({ forward: () => {}, clock, approvalWindowMs: 10_000 });
  const result = writer.waitComplete(100);
  writer.send({ kind: 'permission_request', requestId: 'r1', toolName: 'Bash', input: {} });
  writer.send({ kind: 'error', content: 'SDK crashed' });
  const r = await result;
  assert.equal(r.error, 'SDK crashed');
});
