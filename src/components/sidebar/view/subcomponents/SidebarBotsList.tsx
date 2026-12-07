// item65: 侧边栏 Bots 一级模式(照 Orca 左侧 Bots 区语义)。
// 数据自足:bots 列表 + 每 bot 绑定 + pending 记忆,10s 轮询刷新 pending 数
// (照 WorkerTaskBadge 的 useWorkerSummariesBatch 轮询模式)。
// 只做入口层:新建(名称/描述/SOUL)、删除、主聊天直达(root session 点击)、
// 待批准记忆内联审批。不动 server 侧文件层/注入链。
import { useCallback, useEffect, useState } from 'react';
import { Bot, Check, ChevronDown, ChevronRight, MessageSquare, Plus, Trash2, X } from 'lucide-react';
import type { TFunction } from 'i18next';

import { authenticatedFetch } from '../../../../utils/api';
import { Button, Input } from '../../../../shared/view/ui';

import { WORKER_COLOR_CLASSES, workerColorIndex } from './workerVisuals';

export type SidebarBotItem = {
  id: string;
  name: string;
  description: string | null;
};

export type SidebarBotBinding = {
  projectId: string;
  displayName: string;
  rootSessionId: string | null;
  provider: string | null;
};

export type SidebarBotPendingMemory = {
  id: number;
  content: string;
  rationale: string | null;
};

type SidebarBotsListProps = {
  t: TFunction;
  // 点击 binding 的 root session 进入会话(复用项目树的会话点击回调链)。
  onSessionClick?: (sessionId: string, projectId: string | null, provider: string | null) => void;
  searchFilter: string;
};

type BotRow = SidebarBotItem & {
  bindings: SidebarBotBinding[];
  pending: SidebarBotPendingMemory[];
};

function BotAvatar({ name }: { name: string }) {
  const firstChar = [...name.trim()][0] ?? 'B';
  const colorClass = WORKER_COLOR_CLASSES[workerColorIndex(name)] ?? WORKER_COLOR_CLASSES[0];
  return (
    <div
      className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white ${colorClass}`}
      aria-hidden="true"
    >
      {firstChar.toUpperCase()}
    </div>
  );
}

/** 名字过滤(bots 模式搜索框);空串放行全部。 */
function matchesFilter(bot: BotRow, filter: string): boolean {
  const needle = filter.trim().toLowerCase();
  if (!needle) return true;
  return bot.name.toLowerCase().includes(needle) || (bot.description ?? '').toLowerCase().includes(needle);
}

export default function SidebarBotsList({ t, onSessionClick, searchFilter }: SidebarBotsListProps) {
  const [bots, setBots] = useState<BotRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedBotId, setExpandedBotId] = useState<string | null>(null);
  const [showNewForm, setShowNewForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newSoul, setNewSoul] = useState('');

  const refresh = useCallback(async () => {
    try {
      const listRes = await authenticatedFetch('/api/bots');
      const listPayload = await listRes.json() as { data?: { bots?: SidebarBotItem[] } };
      const items = Array.isArray(listPayload.data?.bots) ? listPayload.data.bots : [];

      // 并发拉每 bot 的 bindings 与 pending(数量小;失败降级为空,不阻塞列表)。
      const rows = await Promise.all(items.map(async (bot) => {
        let bindings: SidebarBotBinding[] = [];
        let pending: SidebarBotPendingMemory[] = [];
        try {
          const bindRes = await authenticatedFetch(`/api/bots/${encodeURIComponent(bot.id)}/bindings`);
          const bindPayload = await bindRes.json() as { data?: { bindings?: SidebarBotBinding[] } };
          bindings = Array.isArray(bindPayload.data?.bindings) ? bindPayload.data.bindings : [];
        } catch { /* 降级为空 */ }
        try {
          const pendRes = await authenticatedFetch(`/api/bots/${encodeURIComponent(bot.id)}/memory-audit?status=pending`);
          const pendPayload = await pendRes.json() as { data?: { requests?: SidebarBotPendingMemory[] } };
          pending = Array.isArray(pendPayload.data?.requests) ? pendPayload.data.requests : [];
        } catch { /* 降级为空 */ }
        return { ...bot, bindings, pending };
      }));
      setBots(rows);
    } catch (error) {
      console.error('Error fetching bots for sidebar:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  // 10s 轮询刷新 pending 数(琥珀「N 个需要你」)。
  useEffect(() => {
    const timer = setInterval(() => { void refresh(); }, 10_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const createBot = useCallback(async () => {
    if (!newName.trim()) return;
    try {
      await authenticatedFetch('/api/bots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName, description: newDescription, soul: newSoul || null }),
      });
      setNewName(''); setNewDescription(''); setNewSoul('');
      setShowNewForm(false);
      await refresh();
    } catch (error) {
      console.error('Error creating bot from sidebar:', error);
    }
  }, [newName, newDescription, newSoul, refresh]);

  const deleteBot = useCallback(async (botId: string) => {
    if (!window.confirm(t('bots.confirmDelete', { defaultValue: 'Delete this bot?' }))) return;
    try {
      await authenticatedFetch(`/api/bots/${encodeURIComponent(botId)}`, { method: 'DELETE' });
      if (expandedBotId === botId) setExpandedBotId(null);
      await refresh();
    } catch (error) {
      console.error('Error deleting bot from sidebar:', error);
    }
  }, [expandedBotId, refresh, t]);

  const approveMemory = useCallback(async (botId: string, auditId: number) => {
    try {
      await authenticatedFetch(`/api/bots/${encodeURIComponent(botId)}/memory-approve/${auditId}`, { method: 'POST' });
      await refresh();
    } catch (error) {
      console.error('Error approving memory from sidebar:', error);
    }
  }, [refresh]);

  const rejectMemory = useCallback(async (botId: string, auditId: number) => {
    try {
      await authenticatedFetch(`/api/bots/${encodeURIComponent(botId)}/memory-reject/${auditId}`, { method: 'POST' });
      await refresh();
    } catch (error) {
      console.error('Error rejecting memory from sidebar:', error);
    }
  }, [refresh]);

  const visibleBots = bots.filter((bot) => matchesFilter(bot, searchFilter));

  return (
    <div className="space-y-1 px-2 pb-2">
      {/* 标题行:Bots + 新建 */}
      <div className="flex items-center justify-between px-1 pb-1 pt-1">
        <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground/60">
          {t('bots.sidebarTitle', { defaultValue: 'Bots' })}
        </span>
        <button
          type="button"
          onClick={() => setShowNewForm(!showNewForm)}
          aria-label={t('bots.addButton', { defaultValue: 'New bot' })}
          title={t('bots.addButton', { defaultValue: 'New bot' })}
          className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground/60 transition-colors hover:bg-accent/70 hover:text-foreground"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 新建内联表单(照 BotsSection 三字段) */}
      {showNewForm && (
        <div className="space-y-2 rounded-lg border border-border p-2.5">
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t('bots.form.namePlaceholder', { defaultValue: 'Bot name' })}
            className="h-8 text-xs"
          />
          <Input
            value={newDescription}
            onChange={(e) => setNewDescription(e.target.value)}
            placeholder={t('bots.form.descriptionPlaceholder', { defaultValue: 'Description (optional)' })}
            className="h-8 text-xs"
          />
          <textarea
            value={newSoul}
            onChange={(e) => setNewSoul(e.target.value)}
            placeholder={t('bots.form.soulPlaceholder', { defaultValue: 'SOUL persona (optional)' })}
            className="min-h-[64px] w-full rounded-md border border-border bg-transparent p-2 text-xs"
          />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setShowNewForm(false)}>
              {t('bots.form.cancelButton', { defaultValue: 'Cancel' })}
            </Button>
            <Button size="sm" className="h-7 text-xs" onClick={() => void createBot()} disabled={!newName.trim()}>
              {t('bots.form.addButton', { defaultValue: 'Create' })}
            </Button>
          </div>
        </div>
      )}

      {loading && bots.length === 0 && (
        <p className="px-1 py-3 text-xs text-muted-foreground">…</p>
      )}

      {/* 空态:新建引导 */}
      {!loading && visibleBots.length === 0 && (
        <div className="px-3 py-8 text-center">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-muted">
            <Bot className="h-5 w-5 text-muted-foreground" />
          </div>
          <p className="text-xs text-muted-foreground">
            {bots.length === 0
              ? t('bots.sidebarEmpty', { defaultValue: 'No bots yet. Create one to give your projects a persistent identity.' })
              : t('bots.sidebarNoMatch', { defaultValue: 'No bots match this search.' })}
          </p>
        </div>
      )}

      {/* Bot 卡列表 */}
      {visibleBots.map((bot) => {
        const isExpanded = expandedBotId === bot.id;
        const pendingCount = bot.pending.length;
        const bindingCount = bot.bindings.length;
        return (
          <div key={bot.id} className="overflow-hidden rounded-lg border border-border/70 bg-card/50">
            {/* 卡头:头像 + 名字 + 副标题 + 删除(hover 显现) */}
            <button
              type="button"
              className="group flex w-full items-center gap-2 px-2 py-2 text-left transition-colors hover:bg-accent/40"
              onClick={() => setExpandedBotId(isExpanded ? null : bot.id)}
              aria-expanded={isExpanded}
            >
              <BotAvatar name={bot.name} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1">
                  <span className="truncate text-xs font-semibold text-foreground">{bot.name}</span>
                  {isExpanded
                    ? <ChevronDown className="h-3 w-3 flex-shrink-0 text-muted-foreground" />
                    : <ChevronRight className="h-3 w-3 flex-shrink-0 text-muted-foreground" />}
                </span>
                <span className="mt-0.5 block truncate text-[11px]">
                  {pendingCount > 0 ? (
                    <span className="text-amber-600 dark:text-amber-400">
                      {t('bots.sidebarNeedsYou', { count: pendingCount, defaultValue: '{{count}} need you' })}
                    </span>
                  ) : bindingCount > 0 ? (
                    <span className="text-muted-foreground">
                      {t('bots.sidebarBoundProjects', { count: bindingCount, defaultValue: 'Bound to {{count}} projects' })}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">
                      {t('bots.sidebarIdle', { defaultValue: 'Idle' })}
                    </span>
                  )}
                </span>
              </span>
              <span
                role="button"
                tabIndex={0}
                aria-label={t('bots.confirmDelete', { defaultValue: 'Delete bot' })}
                title={t('bots.confirmDelete', { defaultValue: 'Delete bot' })}
                className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-muted-foreground/50 opacity-0 transition-all hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                onClick={(e) => { e.stopPropagation(); void deleteBot(bot.id); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); void deleteBot(bot.id); }
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </span>
            </button>

            {/* 展开区:主聊天 + 待批准记忆 */}
            {isExpanded && (
              <div className="border-t border-border/60 px-2 py-2">
                <p className="px-1 pb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground/60">
                  {t('bots.sidebarMainChats', { defaultValue: 'Main chats' })}
                </p>
                {bindingCount === 0 && (
                  <p className="px-1 py-1 text-[11px] text-muted-foreground">
                    {t('bots.sidebarNoBindings', { defaultValue: 'No bound projects' })}
                  </p>
                )}
                {bot.bindings.map((binding) => (
                  <button
                    key={binding.projectId}
                    type="button"
                    className="flex w-full items-center gap-1.5 rounded px-1 py-1 text-left transition-colors hover:bg-accent/50"
                    onClick={() => {
                      if (binding.rootSessionId) {
                        onSessionClick?.(binding.rootSessionId, binding.projectId, binding.provider);
                      }
                    }}
                    disabled={!binding.rootSessionId}
                    title={binding.rootSessionId
                      ? t('bots.sidebarOpenMainChat', { defaultValue: 'Open main chat' })
                      : t('bots.sidebarNoRootSession', { defaultValue: 'No root session bound' })}
                  >
                    <MessageSquare className="h-3 w-3 flex-shrink-0 text-primary" />
                    <span className="min-w-0 flex-1 truncate text-[11px] text-foreground">{binding.displayName}</span>
                  </button>
                ))}

                <p className="px-1 pb-1 pt-2 text-[10px] font-medium uppercase tracking-wider text-muted-foreground/60">
                  {t('bots.memoryPending', { defaultValue: 'Pending memory' })}
                </p>
                {pendingCount === 0 && (
                  <p className="px-1 py-1 text-[11px] text-muted-foreground">
                    {t('bots.memoryEmpty', { defaultValue: 'No pending proposals' })}
                  </p>
                )}
                {bot.pending.map((item) => (
                  <div key={item.id} className="flex items-start gap-1 rounded border border-border/60 p-1.5">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-[11px] text-foreground">{item.content}</p>
                      {item.rationale && (
                        <p className="mt-0.5 break-words text-[10px] text-muted-foreground">{item.rationale}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded hover:bg-accent"
                      onClick={() => void approveMemory(bot.id, item.id)}
                      aria-label={t('bots.approve', { defaultValue: 'Approve' })}
                      title={t('bots.approve', { defaultValue: 'Approve' })}
                    >
                      <Check className="h-3.5 w-3.5 text-green-600" />
                    </button>
                    <button
                      type="button"
                      className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded hover:bg-accent"
                      onClick={() => void rejectMemory(bot.id, item.id)}
                      aria-label={t('bots.reject', { defaultValue: 'Reject' })}
                      title={t('bots.reject', { defaultValue: 'Reject' })}
                    >
                      <X className="h-3.5 w-3.5 text-red-600" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
