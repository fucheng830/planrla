/**
 * REQ-070(orca item 17): quiet-turn 离场 live 接线。
 *
 * motion.css 的 ds-quiet-leave(0.58s grid-rows 折叠,REQ-069 交付)此前只能
 * DevTools 手动挂类演示;本模块把它接到真实事件源:
 *
 *   live 聊天收到 compact_boundary(REQ-052 压缩机制) → useChatRealtimeHandlers
 *   调 onQuietLeave(sid) → ChatInterface 记下「边界前最后一条消息」的 key
 *   → ChatMessagesPane 包装层挂 ds-quiet-leave → animationend 后卸类复位。
 *
 * 防误触发(复用 REQ-069 isFreshMessage 的 still 抑制思路):
 *   - 挂动画必须同时满足「目标 key 命中」+「消息时间戳新鲜(isFreshMessage)」,
 *     切会话/首屏/翻页/刷新渲染的历史消息天然不满足 freshness → 全静;
 *   - 无目标(初始/null)时所有消息 still;
 *   - animationend 仅接受目标 key 的事件,过期动画的迟到 end 不误清新目标。
 *
 * 设计决定:历史归档视图(ArchiveMessagesPanel)翻页加载更早纪元**不做动画**
 * (直接渲染,避免翻页闪动)——该面板容器已有 ds-motion-still 抑制,且不接入
 * 本接线(无 hook/无 props)。
 */

import { useCallback, useReducer } from 'react';

import { isFreshMessage } from './messageMotion';

/** motion.css 的离场动画类(单一来源,勿在其他文件硬编码)。 */
export const QUIET_LEAVE_CLASS = 'ds-quiet-leave';

/** 目标标记属性:包装层挂 data-quiet-turn="on" 供断言与调试定位。 */
export const QUIET_TURN_ATTR = 'data-quiet-turn';

/** 状态 = 当前待播离场动画的消息 key;null = 无目标(全静)。 */
export type QuietTurnState = string | null;

export type QuietTurnAction =
  | { type: 'arm'; key: string | null }
  | { type: 'leaveEnd'; key: string };

/**
 * 状态机(纯函数,可独立测试):
 * - arm: 记目标 key(重复边界以最新为准;null = 无会话上下文,保持全静);
 * - leaveEnd: 仅当前目标 key 的 animationend 才清理,过期动画迟到事件不误清。
 */
export function quietTurnReducer(
  state: QuietTurnState,
  action: QuietTurnAction,
): QuietTurnState {
  switch (action.type) {
    case 'arm':
      return action.key ?? null;
    case 'leaveEnd':
      return state === action.key ? null : state;
  }
}

export interface QuietTurnController {
  /** 当前待播离场动画的消息 key;null = 无目标(全静)。 */
  pendingLeaveKey: QuietTurnState;
  /** compact_boundary 到达:记下边界前最后一条可见消息的 key。 */
  armLeave: (key: string | null) => void;
  /** 包装层 onAnimationEnd 处理器:过滤过期事件后清理。 */
  handleLeaveEnd: (key: string) => void;
}

/** reducer 的薄封装;状态转换逻辑都在 quietTurnReducer(可测)。 */
export function useQuietTurn(): QuietTurnController {
  const [pendingLeaveKey, dispatch] = useReducer(quietTurnReducer, null);

  const armLeave = useCallback((key: string | null) => {
    dispatch({ type: 'arm', key });
  }, []);

  const handleLeaveEnd = useCallback((key: string) => {
    dispatch({ type: 'leaveEnd', key });
  }, []);

  return { pendingLeaveKey, armLeave, handleLeaveEnd };
}

/**
 * still 判定:消息是否抑制 quiet-turn 动画。
 * 有目标且 key 命中时解禁;freshness(REQ-069 isFreshMessage)是第二道门 ——
 * 历史渲染(首屏/翻页/切会话/刷新)的时间戳不贴近时钟,即使 key 撞上也不播。
 */
export function isMessageStill(
  messageKey: string | null | undefined,
  pendingLeaveKey: QuietTurnState,
): boolean {
  if (!messageKey || !pendingLeaveKey) return true;
  return messageKey !== pendingLeaveKey;
}

/**
 * freshness 门(挂动画的前置条件):目标 key 命中且消息时间戳贴近当前时钟
 * (REQ-069 同思路,15s 窗口)。系统时钟偏移 > 窗口时实时边界降级为无动画,
 * 不影响功能(压缩行为本身与动画无关)。
 */
export function canPlayQuietLeave(
  messageKey: string | null | undefined,
  pendingLeaveKey: QuietTurnState,
  timestamp: string | number | Date,
  now: number = Date.now(),
): boolean {
  return !isMessageStill(messageKey, pendingLeaveKey)
    && isFreshMessage(timestamp, now);
}

/**
 * 过期目标回收(re-fetch 时序防护):目标行已不在可见列表(如 compact_boundary
 * 的 400ms debounce re-fetch 换掉了边界前行,行在 animationend 前被移除)时,
 * pendingLeaveKey 永远等不到 animationend —— 不回收会让之后所有消息持续
 * forceStill=true,入场动画被静默永久压制。此时应立即清除目标(动画窗口结束;
 * 行已被列表移除,终态与动画终态等价,无视觉跳动)。
 */
export function shouldDropStaleLeaveTarget(
  pendingLeaveKey: QuietTurnState,
  visibleKeys: readonly string[],
): boolean {
  if (!pendingLeaveKey) return false;
  return !visibleKeys.includes(pendingLeaveKey);
}
