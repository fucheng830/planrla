import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  quietTurnReducer,
  isMessageStill,
  canPlayQuietLeave,
  shouldDropStaleLeaveTarget,
  QUIET_LEAVE_CLASS,
  QUIET_TURN_ATTR,
} from './quietTurnLeave';
import { MESSAGE_ENTRY_WINDOW_MS } from './messageMotion';

// REQ-070(orca item 17): quiet-turn 离场 live 接线 —— ds-quiet-leave 由真实
// compact_boundary 事件触发;历史归档面板翻页不触发(设计决定,容器
// ds-motion-still 已抑制)。逻辑用例跑真函数,接线用源码断言锁挂钩。

const chatInterfaceSource = readFileSync(
  new URL('../view/ChatInterface.tsx', import.meta.url),
  'utf8',
);
const paneSource = readFileSync(
  new URL('../view/subcomponents/ChatMessagesPane.tsx', import.meta.url),
  'utf8',
);
const realtimeHandlersSource = readFileSync(
  new URL('../hooks/useChatRealtimeHandlers.ts', import.meta.url),
  'utf8',
);
const archivePanelSource = readFileSync(
  new URL('../view/subcomponents/ArchiveMessagesPanel.tsx', import.meta.url),
  'utf8',
);
const messageComponentSource = readFileSync(
  new URL('../view/subcomponents/MessageComponent.tsx', import.meta.url),
  'utf8',
);

/* ------------------------------------------------------------------ */
/*  逻辑用例: quietTurnReducer 状态机                                   */
/* ------------------------------------------------------------------ */

test('quiet-turn: arm 记录目标 key,null 保持无目标,重挂替换旧 key', () => {
  let state: string | null = null;
  assert.equal(state, null, '初始无离场目标');

  state = quietTurnReducer(state, { type: 'arm', key: 'm1' });
  assert.equal(state, 'm1');

  state = quietTurnReducer(state, { type: 'arm', key: 'm2' });
  assert.equal(state, 'm2', '重复边界以最新为准');

  state = quietTurnReducer(state, { type: 'arm', key: null });
  assert.equal(state, null, '无会话上下文(找不到边界前消息)不误触发');
});

test('quiet-turn: leaveEnd 仅目标 key 的动画事件才清理(过期事件不误清)', () => {
  let state: string | null = quietTurnReducer(null, { type: 'arm', key: 'm2' });

  // 过期事件: 上一次动画的 animationend 迟到,不得清掉本次目标
  state = quietTurnReducer(state, { type: 'leaveEnd', key: 'm1' });
  assert.equal(state, 'm2', '非目标 key 的 animationend 不清理');

  state = quietTurnReducer(state, { type: 'leaveEnd', key: 'm2' });
  assert.equal(state, null, '目标 key 动画结束即复位');
});

/* ------------------------------------------------------------------ */
/*  逻辑用例: still 抑制 + freshness 门(复用 REQ-069 isFreshMessage 思路) */
/* ------------------------------------------------------------------ */

test('quiet-turn: still 判定 —— 无目标时全静,有目标时仅目标可动', () => {
  assert.equal(isMessageStill('m1', null), true, '无边界事件 → 全部 still,零重放');
  assert.equal(isMessageStill(undefined, null), true);
  assert.equal(isMessageStill('m1', 'm1'), false, '目标消息解禁,允许挂离场动画');
  assert.equal(isMessageStill('m2', 'm1'), true, '非目标消息保持 still');
  assert.equal(isMessageStill(null, 'm1'), true, '无 key 的消息永不动画');
});

test('quiet-turn: freshness 门 —— 历史渲染时间戳超窗则禁播(key 撞上也不播)', () => {
  const now = Date.now();
  const freshTs = now - 1000;
  const staleTs = now - MESSAGE_ENTRY_WINDOW_MS - 1;

  assert.equal(canPlayQuietLeave('m1', 'm1', freshTs, now), true, '目标 + 新鲜 → 播');
  assert.equal(
    canPlayQuietLeave('m1', 'm1', staleTs, now),
    false,
    '目标但时间戳超窗(切会话/首屏/刷新的历史) → 不播',
  );
  assert.equal(canPlayQuietLeave('m1', null, freshTs, now), false, '无目标不播');
  assert.equal(canPlayQuietLeave('m2', 'm1', freshTs, now), false, '非目标不播');
  assert.equal(canPlayQuietLeave('m1', 'm1', '', now), false, '无效时间戳不播');
});

test('quiet-turn: 过期目标回收 —— 目标行被 re-fetch 移除后立即清除(时序防护)', () => {
  // re-fetch(400ms debounce)落地把边界前行换掉 → animationend 永远不来;
  // 不回收会让之后所有消息 forceStill=true,入场动画被静默永久压制。
  assert.equal(
    shouldDropStaleLeaveTarget('m1', ['m2', 'm3']),
    true,
    '目标不在可见列表 → 回收',
  );
  assert.equal(
    shouldDropStaleLeaveTarget('m1', ['m1', 'm2']),
    false,
    '目标仍在(动画播放中) → 保留',
  );
  assert.equal(shouldDropStaleLeaveTarget(null, []), false, '无目标不触发');
  assert.equal(
    shouldDropStaleLeaveTarget('m1', []),
    true,
    '空列表(切会话/清空) → 回收',
  );
});

/* ------------------------------------------------------------------ */
/*  源码断言: 事件接线链(事件源 → 会话态 → 渲染层 → 挂类 → 清理)          */
/* ------------------------------------------------------------------ */

test('quiet-turn: realtime 层 compact_boundary 事件回调 onQuietLeave(sid)', () => {
  assert.match(realtimeHandlersSource, /onQuietLeave\?\.\(sid\)/);
  // 仅在 compact_boundary 分支内触发(锁作用域)
  assert.match(
    realtimeHandlersSource,
    /case 'compact_boundary':[\s\S]*?onQuietLeave\?\.\(sid\)/,
  );
});

test('quiet-turn: ChatInterface 把 live 回调接给 onQuietLeave', () => {
  assert.match(chatInterfaceSource, /handleQuietLeave/);
  assert.match(chatInterfaceSource, /onQuietLeave: handleQuietLeave/);
});

test('quiet-turn: 主视图包装层挂动画类与目标标记,CSS 类/属性契约一致', () => {
  // 挂类 + animationend 清理 + data 标记全在主视图包装层(ChatMessagesPane)
  assert.match(paneSource, new RegExp(QUIET_LEAVE_CLASS));
  // animationend 处理器挂包装层,且只认 quiet-leave 自身动画(子层
  // ds-msg-in 入场动画冒泡的 end 事件不误清)
  assert.match(paneSource, /onAnimationEnd=\{[^}]*animationName === QUIET_LEAVE_CLASS/);
  // 目标标记用 QUIET_TURN_ATTR 常量挂(单一来源,计算属性展开)
  assert.match(paneSource, /\[QUIET_TURN_ATTR\]/);
  // 挂钩函数来自 utils/quietTurnLeave(单一来源,不内联)
  assert.match(paneSource, /useQuietTurn|quietTurnReducer|QuietTurnController/);
  assert.match(paneSource, /isMessageStill/);
  // 时序防护: 目标行被 re-fetch 移除后过期目标回收
  assert.match(paneSource, /shouldDropStaleLeaveTarget/);
});

test('quiet-turn: 归档面板不接线(设计决定: 翻页直接渲染,防闪动)', () => {
  // 归档面板容器仍带抑制类(既有断言在 chatMotion.test,此处锁设计决定)
  assert.match(archivePanelSource, /ds-motion-still/);
  // 绝不接入 quiet-turn 接线(无 hook/无 props/无类)
  assert.doesNotMatch(archivePanelSource, /useQuietTurn|quietTurnKey|QUIET_LEAVE|canPlayQuietLeave/);
});

test('quiet-turn: MessageComponent still 通道可外部指定(不改内部默认判定)', () => {
  // 新 prop;默认 undefined 时沿用 isFreshMessage 自判定,零回归
  assert.match(messageComponentSource, /forceStill\?:/);
  assert.match(messageComponentSource, /msgStillClass/);
});
