// REQ-065b: worker 树节点视觉语义(纯函数,便于单测)。
// 色块:名字 hash → 6 色板(借鉴星尘岗位彩色头像);状态点三态;root 聚合徽标。
// REQ-066: 徽标数据源 queued → needs-you(琥珀徽标语义不变)。

export type WorkerSummaryLite = {
  /** 由 summary 派生:currentTask 存在 → running;否则 idle */
  state: 'running' | 'idle';
  /** REQ-066: needs-you 挂起数(pending 态数据源,取代 queued)。 */
  needsYou: number;
};

/** 批量端点单条 summary 的最小形状(与 provider.routes.ts 返回一致)。 */
export type WorkerSummaryShape = {
  currentTask: { message: string; startedAt: string | null; taskId: string } | null;
  lastTask: { message: string; result: string | null; finishedAt: string | null; state: string } | null;
  queuedMessages: number;
  /** REQ-066: 内存 registry 计数(旧服务端无此字段时 undefined → 0)。 */
  needsYouCount?: number;
};

/** 6 色板 tailwind 背景类——色值取自现有语义色板,渲染层叠加白色文字。 */
export const WORKER_COLOR_CLASSES = [
  'bg-orange-500',
  'bg-sky-500',
  'bg-emerald-500',
  'bg-violet-500',
  'bg-rose-500',
  'bg-amber-500',
] as const;

/** 确定性色块索引:名字 hash → [0,6)。跨刷新稳定。 */
export function workerColorIndex(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return hash % WORKER_COLOR_CLASSES.length;
}

/** 状态点三态:执行中 > 等待你处理 > 空闲。 */
export function workerDotKind(summary: WorkerSummaryLite): 'running' | 'pending' | 'idle' {
  if (summary.state === 'running') return 'running';
  if (summary.needsYou > 0) return 'pending';
  return 'idle';
}

/** root 聚合徽标:全部空闲返回 null(不渲染);否则 N 在跑 + M 待(pending 按 needsYou>0 的 worker 数计,spec UI 收口)。 */
export function rootAggregateBadge(summaries: WorkerSummaryLite[]): { runningCount: number; pendingCount: number } | null {
  const runningCount = summaries.filter((s) => s.state === 'running').length;
  const pendingCount = summaries.filter((s) => s.state !== 'running' && s.needsYou > 0).length;
  if (runningCount === 0 && pendingCount === 0) return null;
  return { runningCount, pendingCount };
}

/** 单条 summary → 视觉派生输入。 */
export function summaryToLite(summary: WorkerSummaryShape): WorkerSummaryLite {
  return {
    state: summary.currentTask ? 'running' : 'idle',
    needsYou: summary.needsYouCount ?? 0,
  };
}
