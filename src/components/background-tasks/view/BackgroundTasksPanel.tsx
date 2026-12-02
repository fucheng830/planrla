// src/components/background-tasks/view/BackgroundTasksPanel.tsx
// REQ-046 — 后台任务面板(方案 A 统一列表)。
// REQ-060 续 — 拆分：BackgroundTasksContent 为纯内容（可嵌入扩展栏 tab），
// BackgroundTasksPanel 保留 modal 外壳（AppContent 原用法不变）。
import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';

import { useBackgroundTasks } from '../hooks/useBackgroundTasks';
import type { BackgroundTaskType } from '../types';

import { BackgroundTaskCard } from './BackgroundTaskCard';

import { Button } from '@/shared/view/ui';

const FILTERS: Array<{ key: 'all' | BackgroundTaskType; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'kanban', label: 'kanban' },
  { key: 'a2a', label: 'a2a' },
  { key: 'chat', label: 'chat' },
  { key: 'bash', label: 'bash' },
  { key: 'orchestrator', label: 'worker' },
];

/**
 * 纯内容体：标题栏 + 类型过滤 + 任务列表。嵌入扩展栏 tab 时复用。
 * useBackgroundTasks 挂载即拉取；刷新按钮调 refresh。
 */
export function BackgroundTasksContent({ onClose }: { onClose?: () => void }) {
  const { tasks, loading, error, refresh, stopTask, dismissTask } = useBackgroundTasks();
  const [filter, setFilter] = useState<'all' | BackgroundTaskType>('all');
  const [stoppingId, setStoppingId] = useState<string | null>(null);

  const visible = filter === 'all' ? tasks : tasks.filter((t) => t.type === filter);
  const runningCount = tasks.filter((t) => t.status === 'running' || t.status === 'idle').length;

  const handleStop = async (taskId: string) => {
    setStoppingId(taskId);
    try {
      await stopTask(taskId);
    } catch {
      // 错误已在 hook 里不弹;这里静默(可加 toast)
    } finally {
      setStoppingId(null);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* 标题栏：标题 + 运行数徽章 + 刷新（嵌入态无 X——扩展栏 tab 自带关闭） */}
      <div className="ds-panel-header px-4">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold">后台任务</h2>
          {runningCount > 0 && (
            <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-medium text-primary-foreground">
              {runningCount}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => void refresh()} title="刷新" aria-label="刷新">
            <RefreshCw className="h-4 w-4" />
          </Button>
          {onClose && (
            <Button
              size="sm"
              variant="ghost"
              onClick={onClose}
              className="h-9 w-9 p-0"
              title="关闭"
              aria-label="关闭"
            >
              <RefreshCw className="h-5 w-5 opacity-0" />
              <svg className="absolute h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-1 border-b border-border px-3 py-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            className={`rounded-md px-2 py-1 text-xs transition-colors ${
              filter === f.key
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:bg-accent'
            }`}
            onClick={() => setFilter(f.key)}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {loading ? (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            加载中…
          </div>
        ) : error ? (
          <div className="flex h-full items-center justify-center text-sm text-destructive">
            {error}
          </div>
        ) : visible.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            暂无后台任务
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {visible.map((task) => (
              <BackgroundTaskCard
                key={task.id}
                task={task}
                onStop={handleStop}
                onDismiss={(id) => void dismissTask(id)}
                stopping={stoppingId === task.id}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** modal 外壳（AppContent 原用法）：isOpen 时渲染内容体。 */
export function BackgroundTasksPanel({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="modal-backdrop fixed inset-0 z-[9999] flex items-center justify-center bg-workbench-canvas/80 p-4"
      onClick={onClose}
    >
      <div
        className="ds-surface-raised flex h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-md"
        onClick={(e) => e.stopPropagation()}
      >
        <BackgroundTasksContent onClose={onClose} />
      </div>
    </div>
  );
}
