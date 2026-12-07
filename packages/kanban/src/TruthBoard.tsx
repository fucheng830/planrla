// REQ-065: 看板任务真相源视图(wanxiang backlog 产品化)。
// 三档泳道(随时可动/等条件/发版随车)+ 富信息卡(裁决/溯源/派工) + 完成留痕区。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Ban, Bot, CheckCircle2, Clock3, Gavel, Play, Plus, Train } from 'lucide-react';

type Verdict = { date: string; verdict: string };

export type TruthCard = {
  id: string;
  title: string;
  description: string | null;
  lane: 'ready' | 'blocked' | 'release_train';
  blocked_reason: string | null;
  status: 'open' | 'running' | 'review' | 'done';
  verdicts: Verdict[];
  session_ref: string | null;
  worker_session_id: string | null;
  result_summary: string | null;
  completed_at: string | null;
  needs_attention: string | null;
};

type TruthBoardProps = {
  projectId: string;
  /** 主 Agent(root)session id,派工时需要。 */
  rootSessionId?: string;
};

const LANES: Array<{ key: TruthCard['lane']; label: string; icon: typeof Play }> = [
  { key: 'ready', label: '随时可动', icon: Play },
  { key: 'blocked', label: '等条件', icon: Clock3 },
  { key: 'release_train', label: '发版随车', icon: Train },
];

const STATUS_LABEL: Record<TruthCard['status'], string> = {
  open: '待办',
  running: '执行中',
  review: '待确认',
  done: '已完成',
};

export function TruthBoard({ projectId, rootSessionId }: TruthBoardProps) {
  const [cards, setCards] = useState<TruthCard[]>([]);
  const [workers, setWorkers] = useState<Array<{ sessionId: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newLane, setNewLane] = useState<TruthCard['lane']>('ready');
  // REQ-100 二期: 派工不再选已有 worker——弹任务类型二选一(代码任务=隔离 worktree / 调研=只读)。
  const [codeChoice, setCodeChoice] = useState<string | null>(null); // cardId 或 null

  // worker 名单:项目下挂到 root 的 manual 子会话(REQ-065 session-as-worker)。
  useEffect(() => {
    if (!rootSessionId) {
      setWorkers([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          `/api/projects/${encodeURIComponent(projectId)}/sessions?limit=100`,
          { headers: { Authorization: `Bearer ${localStorage.getItem('token') ?? ''}` } },
        );
        const body = (await res.json()) as {
          sessions?: Array<{ id: string; parentSessionId?: string | null; deriveKind?: string | null; customName?: string | null; summary?: string | null }>;
        };
        if (cancelled) return;
        const list = (body.sessions ?? [])
          .filter((s) => s.parentSessionId === rootSessionId && s.deriveKind === 'manual')
          .map((s) => ({ sessionId: s.id, name: s.summary || s.id.slice(0, 8) }));
        setWorkers(list);
      } catch {
        if (!cancelled) setWorkers([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, rootSessionId]);

  const load = useCallback(async () => {
    if (!projectId) return;
    try {
      const res = await fetch(`/api/board/${encodeURIComponent(projectId)}/cards`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('token') ?? ''}` },
      });
      const body = (await res.json()) as { data?: { cards?: TruthCard[] } };
      setCards(body.data?.cards ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  // REQ-065: 执行中卡片实时刷新——worker dispatch 是后台异步,不轮询的话
  // running→review 的状态推进用户看不到。10s 轮询(轻量 GET,无 WS 订阅成本)。
  useEffect(() => {
    if (!projectId) return;
    const timer = setInterval(() => void load(), 10_000);
    return () => clearInterval(timer);
  }, [projectId, load]);

  const createCard = async () => {
    if (!newTitle.trim()) return;
    try {
      const res = await fetch(`/api/board/${encodeURIComponent(projectId)}/cards`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('token') ?? ''}`,
        },
        body: JSON.stringify({ title: newTitle.trim(), lane: newLane }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
      }
      setNewTitle('');
      setCreating(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const patchCard = async (cardId: string, payload: Record<string, unknown>) => {
    try {
      const res = await fetch(`/api/board/${encodeURIComponent(projectId)}/cards/${encodeURIComponent(cardId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('token') ?? ''}`,
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  // REQ-100 二期: 派工=服务端自动新建一次性 Worker(一 Item 一 Worker);前端只声明任务类型。
  const dispatchCard = useCallback(
    async (cardId: string, codeChange: boolean) => {
      if (!rootSessionId) {
        setError('该项目未绑定主 Agent,无法派工');
        return;
      }
      try {
        const res = await fetch(
          `/api/board/${encodeURIComponent(projectId)}/cards/${encodeURIComponent(cardId)}/dispatch`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${localStorage.getItem('token') ?? ''}`,
            },
            body: JSON.stringify({ codeChange, rootSessionId }),
          },
        );
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
          throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
        }
        setCodeChoice(null);
        await load();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [projectId, rootSessionId, load],
  );

  // REQ-100 二期: owner 验收——合并 worktree 分支(代码任务)或直接完成;conflict 提示。
  const acceptCard = useCallback(async (cardId: string) => {
    try {
      const res = await fetch(
        `/api/board/${encodeURIComponent(projectId)}/cards/${encodeURIComponent(cardId)}/accept`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token') ?? ''}` },
        },
      );
      const body = (await res.json()) as { success?: boolean; data?: { status?: string }; error?: { message?: string } };
      if (!res.ok) throw new Error(body.error?.message ?? `HTTP ${res.status}`);
      if (body.data?.status === 'conflict') {
        setError('合并冲突，worktree 已保留，需人工处理');
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [projectId, load]);

  // REQ-100 二期: owner 返工——卡回 open + verdict 留痕,worktree 保留。
  const rejectCard = useCallback(async (cardId: string) => {
    const note = window.prompt('返工说明（会记入裁决留痕）') ?? '返工';
    try {
      await fetch(`/api/board/${encodeURIComponent(projectId)}/cards/${encodeURIComponent(cardId)}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token') ?? ''}` },
        body: JSON.stringify({ note }),
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [projectId, load]);

  const byLane = useMemo(() => {
    const map: Record<string, TruthCard[]> = { ready: [], blocked: [], release_train: [] };
    for (const card of cards) {
      if (card.status === 'done') continue;
      (map[card.lane] ??= []).push(card);
    }
    return map;
  }, [cards]);

  const doneCards = useMemo(() => cards.filter((c) => c.status === 'done'), [cards]);
  // REQ-065 增强 5:卡点击展开详情浮层(裁决完整时间线/描述全文/会话溯源)。
  const [detailCard, setDetailCard] = useState<TruthCard | null>(null);

  const CardView = ({ card }: { card: TruthCard }) => (
    <div
      className="cursor-pointer rounded-lg border bg-card p-3 text-sm transition-colors hover:border-primary/40"
      onClick={() => setDetailCard(card)}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="font-medium">{card.title}</span>
        <span
          className={
            card.status === 'running'
              ? 'shrink-0 rounded bg-blue-100 px-1.5 py-0.5 text-xs text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
              : card.status === 'review'
                ? 'shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                : 'shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground'
          }
        >
          {STATUS_LABEL[card.status]}
        </span>
      </div>
      {card.description && <p className="mt-1 text-xs text-muted-foreground">{card.description}</p>}
      {card.lane === 'blocked' && card.blocked_reason && (
        <p className="mt-1 flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400">
          <Ban className="h-3 w-3" /> 等:{card.blocked_reason}
        </p>
      )}
      {card.status === 'running' && card.worker_session_id && (
        <p className="mt-1 flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400">
          <Bot className="h-3 w-3" /> 执行中 ·{' '}
          {workers.find((w) => w.sessionId === card.worker_session_id)?.name ??
            card.worker_session_id.slice(0, 8)}
        </p>
      )}
      {card.status === 'review' && (
        <div className="mt-1 flex items-center gap-1">
          <span className="shrink-0 rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
            {card.needs_attention === 'review' ? '待验收' : '已完成待确认'}
          </span>
          {card.result_summary && (
            <span className="truncate text-[10px] text-muted-foreground">{card.result_summary.slice(0, 60)}</span>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void acceptCard(card.id);
            }}
            className="ml-auto shrink-0 rounded bg-primary px-2 py-0.5 text-[11px] text-primary-foreground hover:bg-primary/90"
          >
            ✓ 验收合并
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void rejectCard(card.id);
            }}
            className="shrink-0 rounded border px-2 py-0.5 text-[11px] hover:bg-accent"
          >
            ↩ 返工
          </button>
        </div>
      )}
      {card.needs_attention === 'conflict' && (
        <p className="mt-1 rounded bg-red-500/10 px-2 py-1 text-[10px] text-red-600 dark:text-red-400">
          合并冲突：worktree 已保留，需人工处理或返工
        </p>
      )}
      {card.status !== 'review' && card.status !== 'done' && card.result_summary && (
        <p className="mt-1 line-clamp-3 text-xs text-muted-foreground">结果:{card.result_summary}</p>
      )}
      {card.verdicts.length > 0 && (
        <div className="mt-1 space-y-0.5">
          {card.verdicts.slice(-2).map((v, i) => (
            <p key={i} className="flex items-center gap-1 text-xs text-muted-foreground">
              <Gavel className="h-3 w-3" /> {v.date.slice(0, 10)} {v.verdict}
            </p>
          ))}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1">
        {card.status === 'open' && rootSessionId && (
          <div className="relative">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setCodeChoice(codeChoice === card.id ? null : card.id);
              }}
              className="flex items-center gap-1 rounded border px-2 py-0.5 text-xs hover:bg-accent"
            >
              <Bot className="h-3 w-3" /> 派工
            </button>
            {codeChoice === card.id && (
              <div
                className="absolute right-0 z-20 mt-1 w-48 rounded-lg border bg-card p-2 shadow-lg"
                onClick={(e) => e.stopPropagation()}
              >
                <p className="mb-1 text-xs font-medium text-muted-foreground">任务类型</p>
                <button
                  type="button"
                  onClick={() => void dispatchCard(card.id, true)}
                  className="mb-1 w-full rounded border px-2 py-1 text-left text-xs hover:bg-accent"
                >
                  ⚙ 代码任务（隔离 worktree）
                </button>
                <button
                  type="button"
                  onClick={() => void dispatchCard(card.id, false)}
                  className="w-full rounded px-2 py-1 text-left text-xs text-muted-foreground hover:bg-accent"
                >
                  🔍 调研任务（只读）
                </button>
              </div>
            )}
          </div>
        )}
        {card.status === 'review' && (
          <button
            type="button"
            onClick={() => void patchCard(card.id, { action: 'complete' })}
            className="flex items-center gap-1 rounded border px-2 py-0.5 text-xs hover:bg-accent"
          >
            <CheckCircle2 className="h-3 w-3" /> 确认完成
          </button>
        )}
        {card.status !== 'done' && card.lane !== 'blocked' && (
          <button
            type="button"
            onClick={() => void patchCard(card.id, { lane: 'blocked', blockedReason: '待补充' })}
            className="rounded border px-2 py-0.5 text-xs text-muted-foreground hover:bg-accent"
          >
            挂起
          </button>
        )}
        {card.lane === 'blocked' && (
          <button
            type="button"
            onClick={() => void patchCard(card.id, { lane: 'ready' })}
            className="rounded border px-2 py-0.5 text-xs text-muted-foreground hover:bg-accent"
          >
            条件满足
          </button>
        )}
        {card.status !== 'done' && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void patchCard(card.id, { action: 'complete' });
            }}
            className="rounded px-2 py-0.5 text-xs text-muted-foreground hover:bg-accent"
          >
            直接完成
          </button>
        )}
      </div>
    </div>
  );

  /** 详情浮层:裁决完整时间线/描述全文/溯源跳转(V3 视觉稿形态)。 */
  const DetailOverlay = ({ card, onClose }: { card: TruthCard; onClose: () => void }) => (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6" onClick={onClose}>
      <div
        className="max-h-[80vh] w-full max-w-md overflow-auto rounded-xl border bg-card p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <h3 className="text-base font-semibold">{card.title}</h3>
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
            {STATUS_LABEL[card.status]}
          </span>
        </div>
        {card.description && <p className="mb-3 text-sm text-muted-foreground">{card.description}</p>}
        {card.lane === 'blocked' && card.blocked_reason && (
          <p className="mb-3 flex items-center gap-1 text-sm text-amber-600 dark:text-amber-400">
            <Ban className="h-3 w-3" /> 等:{card.blocked_reason}
          </p>
        )}
        {card.session_ref && (
          <p className="mb-3 text-xs text-muted-foreground">
            溯源:{card.session_ref.slice(0, 12)}…
          </p>
        )}
        <h4 className="mb-2 flex items-center gap-1 text-sm font-medium">
          <Gavel className="h-3 w-3" /> 裁决时间线
        </h4>
        {card.verdicts.length === 0 ? (
          <p className="text-xs italic text-muted-foreground">暂无裁决记录</p>
        ) : (
          <div className="space-y-2 border-l border-border pl-3">
            {card.verdicts.map((v, i) => (
              <div key={i} className="relative">
                <span className="absolute -left-[17px] top-1.5 h-2 w-2 rounded-full bg-primary" />
                <p className="text-xs font-medium text-foreground">{v.date.slice(0, 16).replace('T', ' ')}</p>
                <p className="text-xs text-muted-foreground">{v.verdict}</p>
              </div>
            ))}
          </div>
        )}
        {card.result_summary && (
          <div className="mt-4">
            <h4 className="mb-1 text-sm font-medium">结果</h4>
            <p className="rounded bg-muted p-2 text-xs">{card.result_summary}</p>
          </div>
        )}
        <button
          type="button"
          onClick={onClose}
          className="mt-4 w-full rounded border px-3 py-1.5 text-xs hover:bg-accent"
        >
          关闭
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between px-2 py-2">
        <span className="text-xs text-muted-foreground">
          聚焦真实需求，按条件流转——每个任务都有明确去向 · 完成留痕(近 7 天)
        </span>
        <button
          type="button"
          onClick={() => setCreating(!creating)}
          className="flex items-center gap-1 rounded border px-2 py-1 text-xs hover:bg-accent"
        >
          <Plus className="h-3 w-3" /> 建卡
        </button>
      </div>
      {error && <p className="px-2 pb-2 text-xs text-red-600 dark:text-red-400">{error}</p>}
      {creating && (
        <div className="mx-2 mb-2 space-y-2 rounded-lg border bg-card p-3">
          <input
            className="w-full rounded border bg-background px-2 py-1 text-sm"
            placeholder="卡标题"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
          />
          <div className="flex gap-2">
            <select
              className="rounded border bg-background px-2 py-1 text-xs"
              value={newLane}
              onChange={(e) => setNewLane(e.target.value as TruthCard['lane'])}
            >
              {LANES.map((l) => (
                <option key={l.key} value={l.key}>
                  {l.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void createCard()}
              className="rounded bg-primary px-3 py-1 text-xs text-primary-foreground"
            >
              创建
            </button>
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="rounded border px-3 py-1 text-xs"
            >
              取消
            </button>
          </div>
        </div>
      )}
      <div className="grid min-h-0 flex-1 grid-cols-3 gap-2 overflow-auto px-2 pb-2">
        {LANES.map((lane) => (
          <div key={lane.key} className="flex min-h-0 flex-col rounded-lg border bg-muted/30">
            <div className="flex items-center gap-1 border-b px-2 py-1.5 text-xs font-medium">
              <lane.icon className="h-3 w-3" /> {lane.label}
              <span className="ml-auto text-muted-foreground">{(byLane[lane.key] ?? []).length}</span>
            </div>
            <div className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
              {loading ? (
                <p className="text-xs text-muted-foreground">加载中…</p>
              ) : (byLane[lane.key] ?? []).length === 0 ? (
                <p className="text-xs italic text-muted-foreground">空</p>
              ) : (
                (byLane[lane.key] ?? []).map((card) => <CardView key={card.id} card={card} />)
              )}
            </div>
          </div>
        ))}
      </div>
      {detailCard && <DetailOverlay card={detailCard} onClose={() => setDetailCard(null)} />}
      {doneCards.length > 0 && (
        <div className="border-t px-2 py-2">
          <p className="mb-1 text-xs font-medium text-muted-foreground">已完成(留痕)</p>
          <div className="space-y-1">
            {doneCards.map((card) => (
              <div
                key={card.id}
                className="flex items-center gap-2 rounded border bg-card px-2 py-1.5 text-xs text-muted-foreground"
              >
                <CheckCircle2 className="h-3 w-3 shrink-0" />
                <span className="line-through">{card.title}</span>
                {card.worker_session_id && (
                  <span className="flex items-center gap-1 text-muted-foreground/80">
                    <Bot className="h-3 w-3" />
                    {workers.find((w) => w.sessionId === card.worker_session_id)?.name ??
                      card.worker_session_id.slice(0, 8)}
                  </span>
                )}
                {card.completed_at && (
                  <span className="ml-auto flex items-center gap-1">
                    <Clock3 className="h-3 w-3" />
                    {card.completed_at.slice(0, 16).replace('T', ' ')}
                  </span>
                )}
                {card.result_summary && <span className="truncate">· {card.result_summary.slice(0, 60)}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
