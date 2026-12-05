import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

// REQ-071: cron 定时任务触发的 prompt 行不再渲染进用户气泡——
// normalizedToChatMessages 将带 cronMeta 的 user text 行转为 type:'cron-trigger'
// 特殊行,MessageComponent 渲染为气泡外独立卡(工具卡同款 token)。

const messageComponentSource = readFileSync(
  new URL('./MessageComponent.tsx', import.meta.url),
  'utf8',
);

function loadTransform() {
  return import('../../hooks/useChatMessages').catch(() => null);
}

function cronRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cron-msg-1',
    sessionId: 'app-1',
    timestamp: '2026-12-05T08:00:10.000Z',
    provider: 'claude',
    kind: 'text',
    role: 'user',
    content: '定时任务 prompt 全文',
    cronMeta: {
      source: 'cron',
      taskId: 'task-1',
      taskName: '每日总结',
      trigger: 'schedule',
      cronExpression: '0 9 * * *',
    },
    ...overrides,
  };
}

test('REQ-071 cronMeta user rows convert to cron-trigger chat rows', async () => {
  const module = await loadTransform();
  assert.ok(module, 'useChatMessages module should load');
  if (!module) return;

  const chatMessages = module.normalizedToChatMessages([cronRow()] as never[]);
  assert.equal(chatMessages.length, 1);
  assert.equal(chatMessages[0]?.type, 'cron-trigger', 'tagged user row must NOT stay type:user');
  assert.equal(chatMessages[0]?.content, '定时任务 prompt 全文');
  assert.deepEqual(chatMessages[0]?.cronMeta?.taskName, '每日总结');
});

test('REQ-071 plain user rows stay type:user (zero regression)', async () => {
  const module = await loadTransform();
  assert.ok(module);
  if (!module) return;

  const chatMessages = module.normalizedToChatMessages([
    cronRow({ id: 'plain-1', cronMeta: undefined }),
  ] as never[]);
  assert.equal(chatMessages.length, 1);
  assert.equal(chatMessages[0]?.type, 'user', 'untagged rows keep the normal bubble path');
});

test('REQ-071 cron-trigger rows render outside the user bubble DOM subtree', async () => {
  // 源码断言:cron-trigger 分支必须渲染在 user 气泡分支之外(message.type === 'user'
  // 的浅紫气泡 JSX 不包含 cron 卡),且独立卡挂 data-cron-card 标记。
  assert.match(
    messageComponentSource,
    /message\.type === 'cron-trigger'/,
    'MessageComponent must branch on the cron-trigger row type',
  );
  assert.match(
    messageComponentSource,
    /data-cron-card/,
    'the standalone cron card must carry data-cron-card for DOM-level acceptance checks',
  );
});

test('REQ-071 cron card keeps the user bubble JSX untouched', async () => {
  // 用户气泡本体只渲染真实用户输入——cron 卡不得嵌进气泡 div(截图里的视觉混乱根因)。
  // 定位 user 气泡 JSX 分支:以「User message bubble on the right」注释起,
  // 到 isTaskNotification 分支前的区段。
  const bubbleBranch = messageComponentSource.match(
    /\/\* User message bubble on the right \*\/[\s\S]*?message\.isTaskNotification/,
  );
  assert.ok(bubbleBranch, 'user bubble branch located');
  assert.doesNotMatch(
    bubbleBranch![0],
    /cron-trigger|data-cron-card/,
    'the cron card must not render inside the user bubble subtree',
  );
});

test('REQ-071 cron card uses card tokens (border/card/shadow), not bubble colors', async () => {
  const cardBranch = messageComponentSource.match(/data-cron-card[\s\S]{0,900}/);
  assert.ok(cardBranch, 'cron card JSX located');
  const jsx = cardBranch![0];
  assert.match(jsx, /rounded-(xl|2xl|lg)/, 'card corner radius');
  assert.match(jsx, /border(-[\w/[].-]+)?\s/, 'card border');
  assert.match(jsx, /bg-card|bg-popover/, 'card surface token');
  assert.doesNotMatch(jsx, /traj-user/, 'must not reuse the user bubble color');
});
