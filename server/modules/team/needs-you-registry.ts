// REQ-066 §②: needs-you 内存 registry(app session 维度,不建表)。
// 生命周期与 worker 轮严格一致:挂起插入、应答/超时移除、终态清空。
// 升级路径:若二期要审计报表,在 listNeedsYou 单点改表查询。
export type NeedsYouEntry = {
  requestId: string;
  /** worker 的 app session id(徽标查询键)。 */
  appSessionId: string;
  rootSessionId: string;
  workerName: string;
  toolName: string;
  /** 200 字截断、filterOutbound 脱敏(spec 数据模型)。 */
  inputPreview: string;
  receivedAt: string;
};

export type NeedsYouRemoveReason = 'resolved' | 'timeout' | 'cancelled' | 'session-finished';

export type NeedsYouRegistry = {
  add(entry: NeedsYouEntry): void;
  remove(requestId: string, reason: NeedsYouRemoveReason): void;
  clearSession(appSessionId: string): void;
  needsYouCount(appSessionId: string): number;
  listNeedsYou(appSessionId: string): NeedsYouEntry[];
  /** 按 requestId 直查 entry;不存在返回 null(超时通知需要先取文案再移除)。 */
  getByRequestId(requestId: string): NeedsYouEntry | null;
  /** 组装 root 通知摘要(spec §③ 文案);不存在返回 null。 */
  summary(requestId: string): string | null;
};

export function createNeedsYouRegistry(options: {
  onRemoved?: (entry: NeedsYouEntry, reason: NeedsYouRemoveReason) => void;
} = {}): NeedsYouRegistry {
  const bySession = new Map<string, NeedsYouEntry[]>();
  const byRequestId = new Map<string, NeedsYouEntry>();

  return {
    add(entry) {
      if (byRequestId.has(entry.requestId)) return; // 同 requestId 幂等
      byRequestId.set(entry.requestId, entry);
      const list = bySession.get(entry.appSessionId) ?? [];
      list.push(entry);
      bySession.set(entry.appSessionId, list);
    },
    remove(requestId, reason) {
      const entry = byRequestId.get(requestId);
      if (!entry) return;
      byRequestId.delete(requestId);
      const list = bySession.get(entry.appSessionId);
      if (list) {
        const next = list.filter((e) => e.requestId !== requestId);
        if (next.length === 0) bySession.delete(entry.appSessionId);
        else bySession.set(entry.appSessionId, next);
      }
      try { options.onRemoved?.(entry, reason); } catch { /* 监听异常不阻断 */ }
    },
    clearSession(appSessionId) {
      const list = bySession.get(appSessionId) ?? [];
      for (const entry of list) byRequestId.delete(entry.requestId);
      bySession.delete(appSessionId);
    },
    needsYouCount(appSessionId) {
      return bySession.get(appSessionId)?.length ?? 0;
    },
    listNeedsYou(appSessionId) {
      return [...(bySession.get(appSessionId) ?? [])];
    },
    getByRequestId(requestId) {
      return byRequestId.get(requestId) ?? null;
    },
    summary(requestId) {
      const entry = byRequestId.get(requestId);
      if (!entry) return null;
      return `worker「${entry.workerName}」正在等待批准：工具 ${entry.toolName}，摘要：${entry.inputPreview}。请在员工会话页或消息盒子应答。`;
    },
  };
}
