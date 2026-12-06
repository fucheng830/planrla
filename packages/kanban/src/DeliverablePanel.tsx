import { useEffect, useState } from 'react';
import { Markdown } from '@planrla/chat';
import { toast } from 'sonner';

import { kanbanApi } from './api';
import type { Task, TaskDiffResult } from './types';

export function DeliverablePanel({
  task,
  onClose,
  onChanged,
}: {
  task: Task;
  onClose: () => void;
  onChanged?: () => void | Promise<void>;
}) {
  const [diff, setDiff] = useState<TaskDiffResult | null>(null);
  const [deliveryDoc, setDeliveryDoc] = useState<string | null>(null);
  const [deliverySummary, setDeliverySummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<'idle' | 'confirm-merge' | 'rework'>('idle');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([
      kanbanApi.getDeliveryDoc(task.id, task.rootId),
      kanbanApi.getDeliverySummary(task.id, task.rootId),
      kanbanApi.getTaskDiff(task.id, task.rootId),
    ])
      .then(([doc, summary, taskDiff]) => {
        if (cancelled) return;
        setDeliveryDoc(doc);
        setDeliverySummary(summary);
        setDiff(taskDiff);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [task.id, task.rootId, reloadTick]);

  const additions = diff?.files.reduce((sum, file) => sum + file.additions, 0) ?? 0;
  const deletions = diff?.files.reduce((sum, file) => sum + file.deletions, 0) ?? 0;
  const canAct = task.status === 'success' && Boolean(task.worktreeBranch);
  const alreadyMerged = Boolean(diff?.mergedIntoRoot);

  const handleMerge = async () => {
    setBusy(true);
    try {
      const out = await kanbanApi.acceptDelivery(task.id, task.rootId);
      toast.success(out.alreadyMerged
        ? '该分支已并入主仓,无需重复合并'
        : `验收通过,已合并进主仓${out.commit ? `(提交 ${out.commit})` : ''}`);
      setMode('idle');
      setReloadTick((tick) => tick + 1);
      await onChanged?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRework = async () => {
    if (!feedback.trim()) {
      toast.error('请填写验收反馈,agent 需要知道要改什么');
      return;
    }
    setBusy(true);
    try {
      await kanbanApi.reworkDelivery(task.id, task.rootId, feedback.trim());
      toast.success('已按反馈重新排队,agent 正在返工');
      await onChanged?.();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-2 border-t border-border pt-3" aria-label="交付物验收">
      <header className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">交付物 · REQ-{String(task.taskNumber).padStart(3, '0')}</h3>
          <p className="font-mono text-[10px] text-muted-foreground">分支 {task.worktreeBranch}</p>
        </div>
        <button type="button" onClick={onClose} className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-accent">
          关闭详情
        </button>
      </header>

      {error && <p className="rounded border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">{error}(worktree 可能已被清理)</p>}
      {deliverySummary && (
        <div className="rounded-md border border-primary/30 bg-card p-3">
          <p className="mb-1.5 text-xs font-semibold">交付说明</p>
          <Markdown className="prose prose-sm max-w-none text-xs">{deliverySummary}</Markdown>
        </div>
      )}
      {loading && <p className="text-xs text-muted-foreground">正在加载交付物…</p>}
      {!loading && !error && !diff && !deliverySummary && <p className="text-xs text-muted-foreground">暂无交付物摘要。</p>}
      {diff && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {diff.files.length} 个文件改动 · <span className="text-green-600">+{additions}</span> / <span className="text-destructive">-{deletions}</span>
            {diff.truncated && ' (已截断)'} · worktree {diff.worktreePath}
          </p>
          {alreadyMerged && <p className="rounded border border-green-600/30 bg-green-600/10 p-2 text-xs text-green-700">交付物已全部合并进主仓,无未合并改动。</p>}
          {deliveryDoc && <div className="rounded border border-primary/30 bg-primary/5 p-3"><Markdown className="prose prose-sm max-w-none text-xs">{deliveryDoc}</Markdown></div>}
          <ul className="space-y-1">
            {diff.files.map((file) => (
              <li key={file.path} className="flex items-center justify-between gap-2 rounded border border-border bg-background px-2 py-1.5 text-xs">
                <span className="min-w-0 truncate">{file.path}</span>
                <span className="flex-shrink-0 font-mono text-[10px] text-muted-foreground"><span className="text-green-600">+{file.additions}</span> <span className="text-destructive">-{file.deletions}</span></span>
              </li>
            ))}
          </ul>
          <pre className="max-h-72 overflow-auto rounded border border-border bg-background p-2 font-mono text-[10px] leading-4 text-muted-foreground">{diff.patch.slice(0, 20_000)}</pre>
        </div>
      )}

      {canAct && (
        <footer className="border-t border-border pt-2">
          {mode === 'idle' && (
            <div className="flex items-center justify-end gap-2">
              {busy && <span className="mr-auto text-xs text-muted-foreground">处理中…</span>}
              {!alreadyMerged && <button type="button" disabled={busy} onClick={() => setMode('rework')} className="rounded border border-border px-3 py-1.5 text-xs hover:bg-accent disabled:opacity-50">需要返工</button>}
              {!alreadyMerged
                ? <button type="button" disabled={busy} onClick={() => setMode('confirm-merge')} className="rounded bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50">验收通过并合并</button>
                : <button type="button" disabled={busy} onClick={() => setMode('rework')} className="rounded border border-border px-3 py-1.5 text-xs hover:bg-accent disabled:opacity-50">需要返工</button>}
            </div>
          )}
          {mode === 'confirm-merge' && (
            <div className="space-y-2 rounded border border-amber-500/40 bg-card p-3">
              <p className="text-xs leading-5">确认验收通过?将把分支 <span className="font-mono text-primary">{task.worktreeBranch}</span> 以 merge commit 合并进项目主仓当前分支。主仓需无未提交改动;冲突会自动恢复原状并提示人工处理。</p>
              <div className="flex justify-end gap-2">
                <button type="button" disabled={busy} onClick={() => setMode('idle')} className="rounded border border-border px-2.5 py-1 text-xs disabled:opacity-50">取消</button>
                <button type="button" disabled={busy} onClick={() => void handleMerge()} className="rounded bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-50">{busy ? '合并中…' : '确认合并'}</button>
              </div>
            </div>
          )}
          {mode === 'rework' && (
            <div className="space-y-2 rounded border border-amber-500/40 bg-card p-3">
              <p className="text-xs font-semibold">哪里不满意?agent 将带着这条反馈在原会话里返工</p>
              <textarea value={feedback} onChange={(event) => setFeedback(event.target.value)} rows={3} placeholder="例如:登录按钮在移动端溢出屏幕,请修复布局并补充回归测试" className="w-full resize-y rounded border border-border bg-background p-2 text-xs leading-5" />
              <div className="flex justify-end gap-2">
                <button type="button" disabled={busy} onClick={() => { setMode('idle'); setFeedback(''); }} className="rounded border border-border px-2.5 py-1 text-xs disabled:opacity-50">取消</button>
                <button type="button" disabled={busy || !feedback.trim()} onClick={() => void handleRework()} className="rounded bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-50">{busy ? '提交中…' : '提交返工'}</button>
              </div>
            </div>
          )}
        </footer>
      )}
    </section>
  );
}
