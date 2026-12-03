// REQ-064 遗留 #2:api-request-blob 快照行(role=user,含裸用户文本 part)
// 曾漏出第二条气泡。内部行类型必须在 normalizeRawSegment 前被过滤。
import test from 'node:test';
import assert from 'node:assert/strict';

import { ClaudeSessionsProvider } from '@/modules/providers/list/claude/claude-sessions.provider.js';

const PROMPT = 'Do not call any tools. Reply with exactly: EMPLOYEE-A-ONLINE';

function buildRawRows() {
  return [
    { type: 'queue-operation', operation: 'enqueue', timestamp: '2026-12-02T09:52:47.855Z', sessionId: 'prov-1', content: PROMPT },
    { type: 'queue-operation', operation: 'dequeue', timestamp: '2026-12-02T09:52:47.857Z', sessionId: 'prov-1' },
    {
      type: 'user', uuid: '5d63cba3-real', timestamp: '2026-12-02T09:52:49.877Z', sessionId: 'prov-1',
      message: { role: 'user', content: PROMPT },
    },
    {
      // Claude CLI 的完整 API 请求快照:role=user + system-reminder parts + 裸用户文本 part
      type: 'api-request-blob', timestamp: '2026-12-02T09:52:50.100Z', sessionId: 'prov-1',
      message: { role: 'user', content: [
        { type: 'text', text: '<system-reminder>\nCodebase instructions…' },
        { type: 'text', text: '<system-reminder>\nTips…' },
        { type: 'text', text: PROMPT },
      ] },
    },
    {
      type: 'assistant', uuid: 'assistant-1', timestamp: '2026-12-02T09:52:51.000Z', sessionId: 'prov-1',
      message: { role: 'assistant', content: [{ type: 'text', text: 'EMPLOYEE-A-ONLINE' }] },
    },
    { type: 'last-prompt', lastPrompt: PROMPT, leafUuid: 'x', sessionId: 'prov-1', timestamp: '2026-12-02T09:52:52.000Z' },
  ];
}

test('REQ-064#2: blob/queue/last-prompt 行不产气泡,真实 user 行只出现一次', () => {
  const provider = new ClaudeSessionsProvider();
  const all = [];
  for (const raw of buildRawRows()) {
    all.push(...provider.normalizeMessage(raw, 'app-1'));
  }
  const bubbles = all.filter((m) => m.role === 'user' && String(m.content ?? '').includes(PROMPT));
  assert.equal(bubbles.length, 1, `期望 1 条用户气泡,实际 ${bubbles.length}: ${JSON.stringify(bubbles.map((b) => ({ id: b.id, content: b.content?.slice(0, 30) })))}`);
});

test('REQ-064#2: system-reminder 前缀的普通 user 行仍被过滤(不回归)', () => {
  const provider = new ClaudeSessionsProvider();
  const out = provider.normalizeMessage({
    type: 'user', uuid: 'u1', sessionId: 'prov-1',
    message: { role: 'user', content: [
      { type: 'text', text: '<system-reminder>internal</system-reminder>' },
      { type: 'text', text: 'visible part' },
    ] },
  }, 'app-1');
  const visible = out.filter((m) => String(m.content ?? '').includes('visible part'));
  assert.equal(visible.length, 1, '正常 user 行的可见 part 不受内部行过滤影响');
});
