import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { VList, type VListHandle } from 'virtua';

import type { ChatMessage } from '../../types/types';
import type {
  Project,
  ProjectSession,
  LLMProvider,
  ProviderModelsDefinition,
} from '../../../../types/app';
import { getIntrinsicMessageKey } from '../../utils/messageKeys';
import { buildPaneRows, buildTurns, getPaneRowKey, getTurnEndTimestamp, type PaneRow, type Turn } from '../turnGrouping';
import { TurnAvatarContext } from '../turnAvatarContext';
import SessionProviderLogo from '../../../llm-logo-provider/SessionProviderLogo';

import MessageComponent from './MessageComponent';
import { TurnContainer } from './TurnContainer';
import ProviderSelectionEmptyState from './ProviderSelectionEmptyState';
import { buildTurnEditSummaries } from '../../utils/turnEditSummary';
import {
  QUIET_LEAVE_CLASS,
  QUIET_TURN_ATTR,
  isMessageStill,
  canPlayQuietLeave,
  shouldDropStaleLeaveTarget,
  type QuietTurnController,
} from '../../utils/quietTurnLeave';

/**
 * Providers whose transcript format supports message-level fork truncation
 * (NDJSON with a per-line timestamp). cursor (SQLite blob DAG) and opencode
 * (shared SQLite, no jsonl_path) are excluded — their fork buttons stay hidden.
 */
const MESSAGE_FORKABLE_PROVIDERS: ReadonlySet<LLMProvider> = new Set([
  'claude', 'codex', 'gemini', 'kimi', 'zcode',
]);

/** Rollout switch; false restores one raw virtua item per visible message. */
const TURN_FOLD_ENABLED = true;

export interface ChatMessagesPaneProps {
  scrollContainerRef: RefObject<HTMLDivElement>;
  virtuaRef: RefObject<VListHandle>;
  onWheel: () => void;
  onTouchMove: () => void;
  isLoadingSessionMessages: boolean;
  /** True while the viewed session has an active provider run in flight. */
  isProcessing?: boolean;
  processingStartedAtMs?: number;
  lastRunAborted?: boolean;
  hasPendingPermissions?: boolean;
  onAbortSession?: () => void;
  chatMessages: ChatMessage[];
  selectedSession: ProjectSession | null;
  currentSessionId: string | null;
  provider: LLMProvider;
  setProvider: (provider: LLMProvider) => void;
  textareaRef: RefObject<HTMLTextAreaElement>;
  claudeModel: string;
  setClaudeModel: (model: string) => void;
  cursorModel: string;
  setCursorModel: (model: string) => void;
  codexModel: string;
  setCodexModel: (model: string) => void;
  geminiModel: string;
  setGeminiModel: (model: string) => void;
  opencodeModel: string;
  setOpenCodeModel: (model: string) => void;
  kimiModel: string;
  setKimiModel: (model: string) => void;
  providerModelCatalog: Partial<Record<LLMProvider, ProviderModelsDefinition>>;
  providerModelsLoading: boolean;
  isLoadingMoreMessages: boolean;
  hasMoreMessages: boolean;
  totalMessages: number;
  sessionMessagesCount: number;
  visibleMessageCount: number;
  visibleMessages: ChatMessage[];
  loadEarlierMessages: () => void;
  loadAllMessages: () => void;
  allMessagesLoaded: boolean;
  isLoadingAllMessages: boolean;
  loadAllJustFinished: boolean;
  showLoadAllOverlay: boolean;
  createDiff: any;
  onFileOpen?: (filePath: string, diffInfo?: unknown) => void;
  onOpenSession?: (sessionId: string) => void;
  onShowSettings?: () => void;
  onGrantToolPermission: (suggestion: { entry: string; toolName: string }) => { success: boolean };
  autoExpandTools?: boolean;
  showRawParameters?: boolean;
  showThinking?: boolean;
  selectedProject: Project;
  onForkAtMessage?: (sessionId: string, upToTimestamp: string | number) => void;
  /** REQ-052: archived message count shown on the compact-summary card. */
  archivedCount?: number | null;
  /** REQ-052: opens the archive (history) panel. */
  onViewArchivedHistory?: () => void;
  /**
   * REQ-070 (orca item 17): quiet-turn 离场动画控制(可选;归档面板等纯历史
   * 渲染不传 = 永不触发)。compact_boundary 时 arm 的目标 key 在此播放
   * ds-quiet-leave,animationend 后卸类复位。
   */
  quietTurn?: QuietTurnController;
}

export default function ChatMessagesPane({
  scrollContainerRef,
  virtuaRef,
  onWheel,
  onTouchMove,
  isLoadingSessionMessages,
  isProcessing = false,
  processingStartedAtMs,
  lastRunAborted = false,
  hasPendingPermissions = false,
  onAbortSession,
  chatMessages,
  selectedSession,
  currentSessionId,
  provider,
  setProvider,
  textareaRef,
  claudeModel,
  setClaudeModel,
  cursorModel,
  setCursorModel,
  codexModel,
  setCodexModel,
  geminiModel,
  setGeminiModel,
  opencodeModel,
  setOpenCodeModel,
  kimiModel,
  setKimiModel,
  providerModelCatalog,
  providerModelsLoading,
  isLoadingMoreMessages,
  hasMoreMessages,
  totalMessages,
  sessionMessagesCount,
  visibleMessageCount,
  visibleMessages,
  loadEarlierMessages,
  loadAllMessages,
  allMessagesLoaded,
  isLoadingAllMessages,
  loadAllJustFinished,
  showLoadAllOverlay,
  createDiff,
  onFileOpen,
  onOpenSession,
  onShowSettings,
  onGrantToolPermission,
  autoExpandTools,
  showRawParameters,
  showThinking,
  selectedProject,
  onForkAtMessage,
  archivedCount,
  onViewArchivedHistory,
  quietTurn,
}: ChatMessagesPaneProps) {
  const { t } = useTranslation('chat');
  const messageKeyMapRef = useRef<WeakMap<ChatMessage, string>>(new WeakMap());
  const allocatedKeysRef = useRef<Set<string>>(new Set());
  const generatedMessageKeyCounterRef = useRef(0);

  // Keep keys stable across prepends so existing MessageComponent instances retain local state.
  const getMessageKey = useCallback((message: ChatMessage) => {
    const existingKey = messageKeyMapRef.current.get(message);
    if (existingKey) {
      return existingKey;
    }

    const intrinsicKey = getIntrinsicMessageKey(message);
    let candidateKey = intrinsicKey;

    if (!candidateKey || allocatedKeysRef.current.has(candidateKey)) {
      do {
        generatedMessageKeyCounterRef.current += 1;
        candidateKey = intrinsicKey
          ? `${intrinsicKey}-${generatedMessageKeyCounterRef.current}`
          : `message-generated-${generatedMessageKeyCounterRef.current}`;
      } while (allocatedKeysRef.current.has(candidateKey));
    }

    allocatedKeysRef.current.add(candidateKey);
    messageKeyMapRef.current.set(message, candidateKey);
    return candidateKey;
  }, []);

  // REQ-041 keepMounted follows the new virtual-row granularity (message or whole turn).
  const visibleTurns = useMemo(() => TURN_FOLD_ENABLED
    ? buildTurns(visibleMessages, { isProcessing, processingStartedAtMs, lastRunAborted })
    : [], [visibleMessages, isProcessing, processingStartedAtMs, lastRunAborted]);
  const paneRows = useMemo(
    () => buildPaneRows(visibleMessages, visibleTurns, TURN_FOLD_ENABLED),
    [visibleMessages, visibleTurns],
  );
  const keepMountedRows = useMemo(() => (
    isProcessing && paneRows.length > 0 ? [paneRows.length - 1] : []
  ), [isProcessing, paneRows.length]);

  const [expandedTurnIds, setExpandedTurnIds] = useState<ReadonlySet<string>>(new Set());
  const [collapsedTurnIds, setCollapsedTurnIds] = useState<ReadonlySet<string>>(new Set());
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<ReadonlySet<string>>(new Set());
  const handleToggleFold = useCallback((turnId: string, archived: boolean) => {
    if (archived) {
      setExpandedTurnIds((previous) => {
        const next = new Set(previous);
        if (next.has(turnId)) next.delete(turnId);
        else next.add(turnId);
        return next;
      });
      return;
    }
    setCollapsedTurnIds((previous) => {
      const next = new Set(previous);
      if (next.has(turnId)) next.delete(turnId);
      else next.add(turnId);
      return next;
    });
  }, []);
  const handleToggleGroup = useCallback((key: string) => {
    setExpandedGroupKeys((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  // turn 文件编辑汇总:历史消息的 toolInput 是 JSON 字符串,统计逻辑见 utils/turnEditSummary。
  const turnEditSummaries = useMemo(() => buildTurnEditSummaries(visibleMessages), [visibleMessages]);

  // REQ-070: quiet-turn 离场目标 key(compact_boundary 时 arm)。未接线
  // (quietTurn 缺省,如复用场景)时恒为 null → 全静,零回归。
  const pendingLeaveKey = quietTurn?.pendingLeaveKey ?? null;
  const handleLeaveEnd = quietTurn?.handleLeaveEnd;
  // 时序防护: 目标行被 re-fetch 移除后 animationend 永远不来,过期目标
  // 立即回收,防 forceStill 静默压制后续所有入场动画。
  useEffect(() => {
    if (!handleLeaveEnd || !pendingLeaveKey) return;
    const visibleKeys: string[] = [];
    for (const message of visibleMessages) {
      const key = getIntrinsicMessageKey(message);
      if (key) visibleKeys.push(key);
    }
    if (shouldDropStaleLeaveTarget(pendingLeaveKey, visibleKeys)) {
      handleLeaveEnd(pendingLeaveKey);
    }
  }, [pendingLeaveKey, visibleMessages, handleLeaveEnd]);
  return (
    <div
      ref={scrollContainerRef}
      onWheel={onWheel}
      onTouchMove={onTouchMove}
      className="relative flex flex-1 flex-col overflow-hidden px-0 py-3 sm:p-4"
    >
      {(isLoadingSessionMessages || isProcessing) && chatMessages.length === 0 ? (
        <div className="mt-8 text-center text-workbench-subtle">
          <div className="flex items-center justify-center space-x-2">
            <div className="h-4 w-4 animate-spin rounded-full border-b-2 border-workbench-border border-t-workbench-accent" />
            <p>{t('session.loading.sessionMessages')}</p>
          </div>
        </div>
      ) : chatMessages.length === 0 ? (
        <ProviderSelectionEmptyState
          selectedSession={selectedSession}
          currentSessionId={currentSessionId}
          provider={provider}
          setProvider={setProvider}
          textareaRef={textareaRef}
          claudeModel={claudeModel}
          setClaudeModel={setClaudeModel}
          cursorModel={cursorModel}
          setCursorModel={setCursorModel}
          codexModel={codexModel}
          setCodexModel={setCodexModel}
          geminiModel={geminiModel}
          setGeminiModel={setGeminiModel}
          opencodeModel={opencodeModel}
          setOpenCodeModel={setOpenCodeModel}
          kimiModel={kimiModel}
          setKimiModel={setKimiModel}
          providerModelCatalog={providerModelCatalog}
          providerModelsLoading={providerModelsLoading}
        />
      ) : (
        <>
          {/* Loading indicator for older messages (hide when load-all is active) */}
          {isLoadingMoreMessages && !isLoadingAllMessages && !allMessagesLoaded && (
            <div className="py-3 text-center text-workbench-subtle">
              <div className="flex items-center justify-center space-x-2">
                <div className="h-4 w-4 animate-spin rounded-full border-b-2 border-gray-400" />
                <p className="text-sm">{t('session.loading.olderMessages')}</p>
              </div>
            </div>
          )}

          {/* REQ-041: 删"显示 X/Y 向上滚动以加载更多"indicator(virtua 翻页靠 onScroll 触发,不依赖提示) */}

          {/* Floating "Load all messages" overlay */}
          {(showLoadAllOverlay || isLoadingAllMessages || loadAllJustFinished) && (
            <div className="pointer-events-none sticky top-2 z-20 flex justify-center">
              {loadAllJustFinished ? (
                <div className="ds-status ds-status-complete shadow-sm">
                  <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                  </svg>
                  <span>{t('session.messages.allLoaded')}</span>
                </div>
              ) : (
                <button
                  className="ds-focus-ring pointer-events-auto flex items-center space-x-2 rounded-md bg-workbench-accent px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:opacity-90 disabled:cursor-wait disabled:opacity-75"
                  onClick={loadAllMessages}
                  disabled={isLoadingAllMessages}
                >
                  {isLoadingAllMessages && (
                    <div className="h-3 w-3 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  )}
                  <span>
                    {isLoadingAllMessages
                      ? t('session.messages.loadingAll')
                      : <>{t('session.messages.loadAll')} {totalMessages > 0 && `(${totalMessages})`}</>
                    }
                  </span>
                </button>
              )}
            </div>
          )}

          {/* Legacy message count indicator (for non-paginated view) */}
          {!hasMoreMessages && chatMessages.length > visibleMessageCount && (
            <div className="border-b border-workbench-border py-2 text-center text-sm text-workbench-subtle">
              {t('session.messages.showingLast', { count: visibleMessageCount, total: chatMessages.length })} |
              <button className="ml-1 text-workbench-accent underline hover:opacity-80" onClick={loadEarlierMessages}>
                {t('session.messages.loadEarlier')}
              </button>
              {' | '}
              <button
                className="text-workbench-accent underline hover:opacity-80"
                onClick={loadAllMessages}
              >
                {t('session.messages.loadAll')}
              </button>
            </div>
          )}

          {/* REQ-041: virtua VList(flow 布局 + delta 同帧补偿)替代 @tanstack/react-virtual。
              virtua 在 item 高度从 estimate 收敛到真实时把 delta 同帧应用到 scroll offset,
              消除"涌入虚高 + measure 回落"两次 commit 的中间态抖动。 */}
          <VList ref={virtuaRef} data={paneRows} keepMounted={keepMountedRows} onScroll={onWheel} style={{ flex: 1, overflowAnchor: 'none' }}>
            {(row: PaneRow) => {
              if (row.kind === 'turn') {
                const { turn } = row;
                const lastBlock = turn.blocks.at(-1) ?? turn.userMessage;
                const lastBlockKey = getMessageKey(lastBlock);
                const leaveTargetKey = canPlayQuietLeave(lastBlockKey, pendingLeaveKey, lastBlock.timestamp)
                  ? lastBlockKey
                  : null;
                const turnEndTimestamp = getTurnEndTimestamp(turn);
                return (
                  <div
                    key={getPaneRowKey(row, getMessageKey)}
                    className={`group/msg mx-auto w-full max-w-3xl${leaveTargetKey ? ` ${QUIET_LEAVE_CLASS}` : ''}`}
                    style={{ paddingBottom: '0.75rem' }}
                    {...(leaveTargetKey ? { [QUIET_TURN_ATTR]: 'on' } : {})}
                    onAnimationEnd={
                      leaveTargetKey && handleLeaveEnd
                        ? (event) => {
                            if (event.nativeEvent.animationName === QUIET_LEAVE_CLASS) {
                              handleLeaveEnd(leaveTargetKey);
                            }
                          }
                        : undefined
                    }
                  >
                    <TurnAvatarContext.Provider value={<SessionProviderLogo provider={provider} className="h-4 w-4" />}>
                      <TurnContainer
                        turn={turn}
                        isFolded={turn.isArchived ? !expandedTurnIds.has(turn.id) : collapsedTurnIds.has(turn.id)}
                        foldEnabled={TURN_FOLD_ENABLED}
                        onToggleFold={(turnId) => handleToggleFold(turnId, turn.isArchived)}
                        onStop={onAbortSession}
                        processingStartedAtMs={processingStartedAtMs}
                        expandedGroupKeys={expandedGroupKeys}
                        onToggleGroup={handleToggleGroup}
                        createDiff={createDiff}
                        onFileOpen={onFileOpen}
                        onOpenSession={onOpenSession}
                        onShowSettings={onShowSettings}
                        onGrantToolPermission={onGrantToolPermission}
                        autoExpandTools={autoExpandTools}
                        showRawParameters={showRawParameters}
                        showThinking={showThinking}
                        selectedProject={selectedProject}
                        provider={provider}
                        turnEditSummary={turnEditSummaries.get(turn.lastAssistantIndex)}
                        canForkAtMessage={Boolean(onForkAtMessage && currentSessionId && MESSAGE_FORKABLE_PROVIDERS.has(provider))}
                        onForkAtMessage={onForkAtMessage && currentSessionId ? () => onForkAtMessage(currentSessionId, turnEndTimestamp instanceof Date ? turnEndTimestamp.getTime() : turnEndTimestamp) : undefined}
                        getMessageKey={getMessageKey}
                        hasPendingPermission={hasPendingPermissions}
                        MessageRenderer={MessageComponent}
                      />
                    </TurnAvatarContext.Provider>
                  </div>
                );
              }

              const { message, messageIndex } = row;
              const prevMessage = messageIndex > 0 ? visibleMessages[messageIndex - 1] : null;
              const nextMessage = messageIndex < visibleMessages.length - 1 ? visibleMessages[messageIndex + 1] : null;
              const messageKey = getMessageKey(message);
              const leaveTargetKey = canPlayQuietLeave(messageKey, pendingLeaveKey, message.timestamp)
                ? messageKey
                : null;
              return (
                <div
                  key={getPaneRowKey(row, getMessageKey)}
                  className={`mx-auto w-full max-w-3xl${leaveTargetKey ? ` ${QUIET_LEAVE_CLASS}` : ''}`}
                  style={{ paddingBottom: '0.75rem' }}
                  {...(leaveTargetKey ? { [QUIET_TURN_ATTR]: 'on' } : {})}
                  onAnimationEnd={
                    leaveTargetKey && handleLeaveEnd
                      ? (event) => {
                          if (event.nativeEvent.animationName === QUIET_LEAVE_CLASS) {
                            handleLeaveEnd(leaveTargetKey);
                          }
                        }
                      : undefined
                  }
                >
                  <MessageComponent
                    message={message}
                    prevMessage={prevMessage}
                    nextMessage={nextMessage}
                    createDiff={createDiff}
                    onFileOpen={onFileOpen}
                    onOpenSession={onOpenSession}
                    onShowSettings={onShowSettings}
                    onGrantToolPermission={onGrantToolPermission}
                    autoExpandTools={autoExpandTools}
                    showRawParameters={showRawParameters}
                    showThinking={showThinking}
                    selectedProject={selectedProject}
                    provider={provider}
                    canForkAtMessage={Boolean(onForkAtMessage && currentSessionId && MESSAGE_FORKABLE_PROVIDERS.has(provider))}
                    onForkAtMessage={onForkAtMessage && currentSessionId ? () => onForkAtMessage(currentSessionId, message.timestamp instanceof Date ? message.timestamp.getTime() : message.timestamp) : undefined}
                    archivedCount={archivedCount}
                    onViewArchivedHistory={onViewArchivedHistory}
                    forceStill={isMessageStill(messageKey, pendingLeaveKey)}
                    turnEditSummary={messageIndex === visibleMessages.length - 1 || (nextMessage && nextMessage.type !== 'assistant' && nextMessage.type !== 'tool') ? turnEditSummaries.get(messageIndex) : undefined}
                  />
                </div>
              );
            }}
          </VList>
        </>
      )}
    </div>
  );
}
