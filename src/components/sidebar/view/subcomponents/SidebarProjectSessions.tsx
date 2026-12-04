import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { TFunction } from 'i18next';

import { Button } from '../../../../shared/view/ui';
import type { CompletedSessionNotificationMap, SessionActivityMap } from '../../../../hooks/useSessionProtection';
import type { Project, ProjectSession, LLMProvider } from '../../../../types/app';
import type { SessionTaskStatus } from '../../../../shared/taskStatus';
import type { SessionWithProvider } from '../../types/types';
import { buildSessionTree, aggregateStatus } from '../../utils/sessionTree';
import type { SessionTreeNode } from '../../utils/sessionTree';

import SidebarSessionItem from './SidebarSessionItem';
import { useWorkerSummariesBatch } from './WorkerTaskBadge';
import { summaryToLite, rootAggregateBadge } from './workerVisuals';

type SidebarProjectSessionsProps = {
  project: Project;
  isExpanded: boolean;
  sessions: SessionWithProvider[];
  selectedSession: ProjectSession | null;
  initialSessionsLoaded: boolean;
  hasMoreSessions: boolean;
  isLoadingMoreSessions: boolean;
  activeSessions: SessionActivityMap;
  completedSessions: CompletedSessionNotificationMap;
  currentTime: Date;
  editingSession: string | null;
  editingSessionName: string;
  onEditingSessionNameChange: (value: string) => void;
  onStartEditingSession: (sessionId: string, initialName: string) => void;
  onCancelEditingSession: () => void;
  onSaveEditingSession: (projectName: string, sessionId: string, summary: string, provider: LLMProvider) => void;
  onProjectSelect: (project: Project) => void;
  onSessionSelect: (session: SessionWithProvider, projectName: string) => void;
  onDeleteSession: (
    projectName: string,
    sessionId: string,
    sessionTitle: string,
    provider: LLMProvider,
  ) => void;
  // REQ-049 fork — optional; when absent the fork button is not rendered.
  onForkSession?: (sessionId: string) => void;
  onLoadMoreSessions: (projectId: string) => void;
  onNewSession: (project: Project) => void;
  t: TFunction;
};

function SessionListSkeleton() {
  return (
    <>
      {Array.from({ length: 3 }).map((_, index) => (
        <div key={index} className="rounded-md p-2">
          <div className="flex items-start gap-2">
            <div className="mt-0.5 h-3 w-3 animate-pulse rounded-full bg-muted" />
            <div className="flex-1 space-y-1">
              <div className="h-3 animate-pulse rounded bg-muted" style={{ width: `${60 + index * 15}%` }} />
              <div className="h-2 w-1/2 animate-pulse rounded bg-muted" />
            </div>
          </div>
        </div>
      ))}
    </>
  );
}

export default function SidebarProjectSessions({
  project,
  isExpanded,
  sessions,
  selectedSession,
  initialSessionsLoaded,
  hasMoreSessions,
  isLoadingMoreSessions,
  activeSessions,
  completedSessions,
  currentTime,
  editingSession,
  editingSessionName,
  onEditingSessionNameChange,
  onStartEditingSession,
  onCancelEditingSession,
  onSaveEditingSession,
  onProjectSelect,
  onSessionSelect,
  onDeleteSession,
  onForkSession,
  onLoadMoreSessions,
  onNewSession: _onNewSession,
  t,
}: SidebarProjectSessionsProps) {
  // Codex 会话树:每组默认显示前 5 条,其余折叠进「展开显示」
  const [expandedAll, setExpandedAll] = useState(false);
  // REQ-061 派生树:子树展开/收起,跨刷新记忆(按项目隔离)。
  const [expandedSubtrees, setExpandedSubtrees] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(`planrla-tree-${project.projectId}`);
      return raw ? new Set(JSON.parse(raw) as string[]) : new Set();
    } catch {
      return new Set();
    }
  });

  const toggleSubtree = (sessionId: string) => {
    setExpandedSubtrees((previous) => {
      const next = new Set(previous);
      if (next.has(sessionId)) {
        next.delete(sessionId);
      } else {
        next.add(sessionId);
      }
      try {
        localStorage.setItem(`planrla-tree-${project.projectId}`, JSON.stringify([...next]));
      } catch {
        // 存储满/隐私模式:折叠记忆降级为仅本次会话有效
      }
      return next;
    });
  };

  // REQ-061: 平表 → 树。taskStatus 用现有 active/completed map 的原始值喂入,
  // 聚合(父吃后代活跃状态)在渲染时按节点算。
  const tree = useMemo(
    () =>
      buildSessionTree(
        sessions.map((session) => ({
          ...session,
          taskStatus: (activeSessions.get(session.id)?.taskStatus
            ?? completedSessions.get(session.id)?.status
            ?? 'idle') as SessionTaskStatus,
        })),
      ),
    [sessions, activeSessions, completedSessions],
  );

  // REQ-065b: 可见 worker 的批量摘要(15s 轮询)。root 派生聚合徽标,
  // worker 行派生两行制摘要+状态点。worker 判定与 REQ-065 一致(manual+parent=root)。
  const mainAgentSessionId = project.mainAgentSessionId ?? null;
  const workerIds = useMemo(
    () =>
      mainAgentSessionId
        ? sessions
            .filter((s) => s.deriveKind === 'manual' && s.parentSessionId === mainAgentSessionId)
            .map((s) => s.id)
        : [],
    [sessions, mainAgentSessionId],
  );
  const workerSummaries = useWorkerSummariesBatch(workerIds, isExpanded && workerIds.length > 0);

  if (!isExpanded) {
    return null;
  }

  // REQ-060 走查:Load more 按钮只在用户点过「展开显示」（可见全部已有会话）
  // 且服务端还有更多分页时才出现——项目行刚展开时不该出现。
  const showLoadMore = expandedAll && hasMoreSessions;

  const hasSessions = sessions.length > 0;
  // 折叠语义不变:顶层前 5 个节点;子树随父节点一起被折叠隐藏。
  const visibleTopLevel = expandedAll ? tree : tree.slice(0, 5);
  const hiddenCount = tree.length - visibleTopLevel.length;

  // depth 保留参数:子树缩进视觉封顶等渲染策略调整时的挂点;当前层级线样式与深度无关。
  const renderNode = (node: SessionTreeNode<SessionWithProvider & { taskStatus: SessionTaskStatus }>, _depth: number): ReactNode => {
    const aggregated = aggregateStatus(node);
    const hasChildren = node.children.length > 0;
    const isSubtreeOpen = expandedSubtrees.has(node.id);
    const session = node as SessionWithProvider;
    // REQ-065b: root 节点派生聚合徽标「N在跑·M待」(整树 summary 一次派生)。
    const isRootNode = mainAgentSessionId === session.id;
    const rootBadge = isRootNode
      ? rootAggregateBadge(
          workerIds.map((id) => (workerSummaries[id] ? summaryToLite(workerSummaries[id]) : { state: 'idle' as const, needsYou: 0 })),
        )
      : null;

    return (
      <div key={session.id}>
        <SidebarSessionItem
          project={project}
          session={session}
          selectedSession={selectedSession}
          // 聚合语义:父节点因后代 running 而亮运行徽标正是本需求行为。
          isProcessing={aggregated === 'running' || aggregated === 'waiting_for_input'}
          taskStatus={aggregated}
          currentTime={currentTime}
          editingSession={editingSession}
          editingSessionName={editingSessionName}
          onEditingSessionNameChange={onEditingSessionNameChange}
          onStartEditingSession={onStartEditingSession}
          onCancelEditingSession={onCancelEditingSession}
          onSaveEditingSession={onSaveEditingSession}
          onProjectSelect={onProjectSelect}
          onSessionSelect={onSessionSelect}
          onDeleteSession={onDeleteSession}
          onForkSession={onForkSession}
          workerSummaries={workerSummaries}
          rootBadge={rootBadge}
          t={t}
        />
        {hasChildren && (
          <button
            type="button"
            aria-expanded={isSubtreeOpen}
            onClick={() => toggleSubtree(session.id)}
            className="ml-[22px] flex items-center gap-1 px-2 py-0.5 text-xs text-muted-foreground/70 transition-colors hover:text-foreground"
          >
            {isSubtreeOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            {node.children.length}
          </button>
        )}
        {hasChildren && isSubtreeOpen && (
          <div className="ml-3 border-l border-border/60 pl-1">
            {node.children.map((child) => renderNode(child, _depth + 1))}
          </div>
        )}
      </div>
    );
  };

  // 会话行缩进到项目名下方(ml-[22px] + 行自身 p-2),与项目名形成层级
  return (
    <div className="ml-[22px] mt-0.5 space-y-0.5">
      {!initialSessionsLoaded ? (
        <SessionListSkeleton />
      ) : !hasSessions ? (
        <div className="px-3 py-2 text-left">
          <p className="text-xs text-muted-foreground">{t('sessions.noSessions')}</p>
        </div>
      ) : (
        <>
          {visibleTopLevel.map((node) => renderNode(node, 0))}
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => setExpandedAll((v) => !v)}
              className="flex items-center gap-1 px-2 py-1 text-xs text-muted-foreground/70 transition-colors hover:text-foreground"
            >
              {expandedAll ? (
                <>
                  <ChevronUp className="h-3 w-3" />
                  {t('sessions.collapseSessions', '收起显示')}
                </>
              ) : (
                <>
                  <ChevronDown className="h-3 w-3" />
                  {t('sessions.expandSessions', '展开显示')}
                </>
              )}
            </button>
          )}

          {showLoadMore && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-full justify-start text-xs text-muted-foreground hover:text-foreground"
              onClick={() => onLoadMoreSessions(project.projectId)}
              disabled={isLoadingMoreSessions}
            >
              {isLoadingMoreSessions ? t('sessions.loadingSessions') : 'Load more sessions'}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
