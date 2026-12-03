// REQ-065b: 项目级批量 worker 摘要。「可见即拉」——每个项目树一次批量请求,
// 15s 轮询;替代 REQ-065 的逐节点单条拉取(N+1)。
import { useEffect, useState } from 'react';

import { authenticatedFetch } from '../../../../utils/api';
import type { WorkerSummaryShape } from './workerVisuals.js';

export type WorkerSummaryMap = Record<string, WorkerSummaryShape>;

const emptyMap: WorkerSummaryMap = {};

/**
 * 批量拉取 worker 摘要。workerIds 变化(增删 worker)即重拉;15s 轮询刷新状态。
 * workerIds 为空时直接返回空 map(不发请求)。
 */
export function useWorkerSummariesBatch(workerIds: string[], enabled: boolean): WorkerSummaryMap {
  const [summaries, setSummaries] = useState<WorkerSummaryMap>(emptyMap);
  const idsKey = workerIds.join(',');

  useEffect(() => {
    if (!enabled || !idsKey) {
      setSummaries(emptyMap);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const res = await authenticatedFetch(
          `/api/providers/sessions/worker-summaries?ids=${encodeURIComponent(idsKey)}`,
        );
        const body = (await res.json()) as { data?: { summaries: WorkerSummaryMap } };
        if (!cancelled && body.data?.summaries) setSummaries(body.data.summaries);
      } catch {
        // 网络失败保留上次数据(轮询会再试)
      }
    };
    void load();
    const timer = setInterval(load, 15_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [idsKey, enabled]);

  return summaries;
}

/** 一行式摘要文案:执行中 / 上次任务 / 无记录。(REQ-065 既有,签名兼容) */
export function workerSummaryLine(summary: WorkerSummaryShape): string {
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
