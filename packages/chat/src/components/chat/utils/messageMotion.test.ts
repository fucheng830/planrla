import assert from 'node:assert/strict';
import test from 'node:test';

import { isFreshMessage, MESSAGE_ENTRY_WINDOW_MS } from './messageMotion';

// REQ-069: 消息入场动效只给"新鲜"消息(流式/实时新增);
// 历史首屏/翻页/切会话/归档面板靠时间窗判定抑制,防整屏重放。

test('REQ-069: 刚到手的实时消息判新鲜(窗口内)', () => {
  const now = Date.now();
  assert.equal(isFreshMessage(now - 1000, now), true);
  assert.equal(isFreshMessage(now, now), true);
});

test('REQ-069: 历史消息判旧(超窗/未来异常值不入场)', () => {
  const now = Date.now();
  assert.equal(isFreshMessage(now - MESSAGE_ENTRY_WINDOW_MS - 1, now), false);
  assert.equal(isFreshMessage(now - 3600_000, now), false);
});

test('REQ-069: 三种时间戳形态都能解析(Date/毫秒/ISO 字符串)', () => {
  const now = Date.now();
  assert.equal(isFreshMessage(new Date(now - 500), now), true);
  assert.equal(isFreshMessage(now - 500, now), true);
  assert.equal(isFreshMessage(new Date(now - 500).toISOString(), now), true);
});

test('REQ-069: 非法时间戳判旧(降级为无入场动画,不抛错)', () => {
  assert.equal(isFreshMessage('', Date.now()), false);
  assert.equal(isFreshMessage('not-a-date', Date.now()), false);
});
