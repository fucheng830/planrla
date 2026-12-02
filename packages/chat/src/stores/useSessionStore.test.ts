import { test } from 'node:test';
import assert from 'node:assert/strict';

import { computeMerged } from './useSessionStore';
import type { NormalizedMessage } from './useSessionStore';

// REQ-064: user bubbles duplicated — realtime-local optimistic row and the
// websocket user echo row (random provider id) must collapse to one bubble.

const T0 = '2026-12-02T05:07:10.000Z';

let seq = 0;
const msg = (over: Partial<NormalizedMessage> & { id: string }): NormalizedMessage => ({
  sessionId: 's1',
  timestamp: T0,
  provider: 'claude',
  kind: 'text',
  ...over,
} as NormalizedMessage);

const at = (iso: string, id: string, content: string, role: 'user' | 'assistant' = 'user') =>
  msg({ id, timestamp: iso, role, content });

const userRow = (id: string, content: string, iso = T0) => at(iso, id, content, 'user');
const assistantRow = (id: string, content: string, iso = T0) => at(iso, id, content, 'assistant');

test('REQ-064 local 乐观行 + WS 用户回显行（随机 id）→ 合并后仅 1 条用户气泡', () => {
  const local = userRow('local_1796188034000_abc', '你好');
  const wsEcho = userRow('claude_rnd6avpe95a2tt', '你好', '2026-12-02T05:07:14.000Z');

  const merged = computeMerged([], [local, wsEcho]);
  const userTexts = merged.filter((m) => m.kind === 'text' && m.role === 'user');
  assert.equal(userTexts.length, 1, `expected 1 user row, got ${userTexts.length}`);
});

test('REQ-064 server 已有该行（refresh 落库后）→ local 与 WS 回显都被过滤', () => {
  const serverRow = userRow('claude_transcriptuuid_text_0', '你好');
  const local = userRow('local_1796188034000_abc', '你好');
  const wsEcho = userRow('claude_rnd6avpe95a2tt', '你好', '2026-12-02T05:07:14.000Z');

  const merged = computeMerged([serverRow], [local, wsEcho]);
  const userTexts = merged.filter((m) => m.kind === 'text' && m.role === 'user');
  assert.equal(userTexts.length, 1);
  assert.equal(userTexts[0]?.id, serverRow.id);
});

test('REQ-064 时间窗外的重复输入（用户手动重发）→ 两条都保留', () => {
  const first = userRow('local_1000_a', '你好', '2026-12-02T05:07:10.000Z');
  const later = userRow('local_1900_b', '你好', '2026-12-02T05:15:00.000Z');

  const merged = computeMerged([], [first, later]);
  const userTexts = merged.filter((m) => m.kind === 'text' && m.role === 'user');
  assert.equal(userTexts.length, 2, 'repeated sends must both stay');
});

test('REQ-064 带图片的本地行优先保留（不被无图回显行顶掉）', () => {
  const localWithImage = msg({
    id: 'local_1796188034000_img',
    role: 'user',
    content: '看这张图',
    images: [{ data: 'data:image/png;base64,xxx', name: 'shot.png' }],
  });
  const wsEcho = userRow('claude_rnd1', '看这张图', '2026-12-02T05:07:14.000Z');

  const merged = computeMerged([], [localWithImage, wsEcho]);
  const userTexts = merged.filter((m) => m.kind === 'text' && m.role === 'user');
  assert.equal(userTexts.length, 1);
  assert.ok(userTexts[0]?.images?.length, 'image metadata must survive');
});

test('REQ-064 assistant 相邻回显折叠不受影响（既有行为回归）', () => {
  const a1 = assistantRow('claude_t1', '回复内容', '2026-12-02T05:07:20.000Z');
  const a2 = assistantRow('text_1796188045000_x', '回复内容', '2026-12-02T05:07:21.000Z');

  const merged = computeMerged([], [a1, a2]);
  const assistantTexts = merged.filter((m) => m.kind === 'text' && m.role === 'assistant');
  assert.equal(assistantTexts.length, 1);
});

test('REQ-064 无 local 行的孤儿 WS 回显（local 已被 prune）也按窗口折叠', () => {
  // refresh pruned the local_* row (server owns it) but the WS echo arrived
  // after that refresh; the echo must not resurrect a second bubble.
  const serverRow = userRow('claude_transcriptuuid_text_0', '你好');
  const wsEcho = userRow('claude_rnd2', '你好', '2026-12-02T05:07:14.000Z');

  const merged = computeMerged([serverRow], [wsEcho]);
  const userTexts = merged.filter((m) => m.kind === 'text' && m.role === 'user');
  assert.equal(userTexts.length, 1);
  assert.equal(userTexts[0]?.id, serverRow.id);
});
