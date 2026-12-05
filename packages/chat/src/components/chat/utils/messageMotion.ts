/**
 * REQ-069 消息入场动效的新鲜度判定。
 *
 * chat-message 的 ds-msg-in 入场动画只应对「流式/实时新增」的消息播放;
 * 历史首屏、向上翻页、切换会话与归档面板渲染都带完整时间戳但不是"新鲜"
 * 事件,挂 ds-msg-still 抑制,防止整屏重放。
 *
 * 判定: 消息时间戳贴近本地时钟(默认 15s 窗口)视为新鲜。系统时钟偏移
 * 大于窗口时,实时消息会被判旧——降级为无入场动画,不影响功能。
 */

export const MESSAGE_ENTRY_WINDOW_MS = 15000;

export function isFreshMessage(
  timestamp: string | number | Date,
  now: number = Date.now(),
): boolean {
  const ts =
    timestamp instanceof Date
      ? timestamp.getTime()
      : new Date(timestamp).getTime();
  if (!Number.isFinite(ts)) return false;
  return Math.abs(now - ts) < MESSAGE_ENTRY_WINDOW_MS;
}
