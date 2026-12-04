// REQ-066: SDK 审批管道增强——超时可注入 + removed 带原因 + 审批卡 sessionName。
// import * as sdk 拉起 agent SDK,与 claude-sdk.chat-approvals.test.ts 同范式
// (只测审批 registry 行为,不打真 SDK query)。
import test from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

import * as sdk from './claude-sdk.js';

test('waitForToolApproval: timeoutMs 显式传入覆盖默认(短超时回调携带原因)', async () => {
  const p = sdk.waitForToolApproval('req-ny-1', { timeoutMs: 30 });
  const decision = await p;
  assert.equal(decision, null, '超时结算为 null(canUseTool 侧转 deny)');
});

test('removeToolApproval 导出: 外部(orchestrator)可按 requestId 主动移除并触发 removed 事件', async () => {
  const events: Array<{ kind: string; requestId: string; reason?: string }> = [];
  sdk.setChatApprovalListener((kind: string, approval: { requestId: string; reason?: string }) =>
    events.push({ kind, requestId: approval.requestId, reason: approval.reason }));
  const p = sdk.waitForToolApproval('req-ny-2', {
    exposeChatApproval: true,
    metadata: { _sessionId: 'prov-ny-2', _toolName: 'Bash', _input: { command: 'ls' }, _receivedAt: new Date() },
  });
  await new Promise((r) => setTimeout(r, 20));
  sdk.removeToolApproval('req-ny-2', 'cancelled');
  const decision = await p;
  assert.equal(decision, null, '外部移除结算为 null');
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(events.some((e) => e.kind === 'removed'), '移除事件触发');
  sdk.setChatApprovalListener(null);
});

test('pendingChatApprovals 条目带 sessionName(决策 E: worker 会话名前端直显)', async () => {
  const p = sdk.waitForToolApproval('req-ny-3', {
    exposeChatApproval: true,
    sessionName: '1号员工',
    metadata: { _sessionId: 'prov-ny-3', _toolName: 'Bash', _input: {}, _receivedAt: new Date() },
  });
  await new Promise((r) => setTimeout(r, 20));
  const pending = sdk.listPendingChatApprovals() as Array<Record<string, unknown>>;
  const entry = pending.find((e) => e.requestId === 'req-ny-3');
  assert.ok(entry, '应出现在 pending 列表');
  assert.equal(entry!.sessionName, '1号员工', '审批卡携带会话名');
  sdk.resolveToolApproval('req-ny-3', { allow: false });
  await p;
});

test('canUseTool 超时注入通道: mapCliOptionsToSDK 透传 permissionApprovalTimeoutMs(源码断言钉住接线点)', () => {
  const source = readFileSync(new URL('./claude-sdk.js', import.meta.url), 'utf8');
  assert.ok(source.includes('permissionApprovalTimeoutMs'), 'options 通道必须存在');
  assert.ok(
    /timeoutMs:\s*(?:requiresInteraction[^?]*\?\s*)?.*options\.permissionApprovalTimeoutMs/s.test(source)
      || source.includes('options.permissionApprovalTimeoutMs ?'),
    '非交互工具超时应接 options 注入',
  );
  // REQ-066 spike 结论 RESULT=A:stream-close 对齐分支保守保留(仅 >300s 调大)。
  assert.ok(
    source.includes('CLAUDE_CODE_STREAM_CLOSE_TIMEOUT') && /approvalWindowMs\s*>\s*300_000/.test(source),
    'stream-close 对齐分支应存在(spike RESULT=A 保守保留)',
  );
});
