// REQ-065 增强 2: 树上 worker 行的任务摘要徽标。
// 挂载于 SidebarSessionItem(worker 会话),hover 展示 currentTask/lastTask。
import { useEffect, useState } from 'react';

import { authenticatedFetch } from '../../../../utils/api';

type WorkerSummary = {
  currentTask: { message: string; startedAt: string | null; taskId: string } | null;
  lastTask: { message: string; result: string | null; finishedAt: string | null; state: string } | null;
  queuedMessages: number;
};

const emptySummary: WorkerSummary = { currentTask: null, lastTask: null, queuedMessages: 0 };

export function useWorkerSummary(sessionId: string | undefined, enabled: boolean): WorkerSummary {
  const [summary, setSummary] = useState<WorkerSummary>(emptySummary);

  useEffect(() => {
    if (!enabled || !sessionId) {
      setSummary(emptySummary);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const res = await authenticatedFetch(
          `/api/providers/sessions/${encodeURIComponent(sessionId)}/worker-summary`,
        );
        const body = (await res.json()) as { data?: WorkerSummary };
        if (!cancelled && body.data) setSummary(body.data);
      } catch {
        if (!cancelled) setSummary(emptySummary);
      }
    };
    void load();
    const timer = setInterval(load, 15_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [sessionId, enabled]);

  return summary;
}

/** 一行式摘要文案:执行中 / 上次任务 / 无记录。 */
export function workerSummaryLine(summary: WorkerSummary): string {
  if (summary.currentTask) {
    return `执行中:${summary.currentTask.message.slice(0, 40)}`;
  }
  if (summary.lastTask) {
    const verb =
      summary.lastTask.state === 'completed'
        ? '已完成'
        : summary.lastTask.state === 'failed'
          ? '失败'
          : '超时';
    return `上次${verb}:${summary.lastTask.message.slice(0, 30)}`;
  }
  return '暂无任务记录';
}
