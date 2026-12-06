import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { History, X } from 'lucide-react';

import { useWebSocket } from '../../../contexts/WebSocketContext';
import PermissionContext from '../../../contexts/PermissionContext';
import { ComposerProvider } from '../../../contexts/ComposerContext';
import type { ChatInterfaceProps, Provider  } from '../types/types';
import { useChatProviderState } from '../hooks/useChatProviderState';
import { useChatSessionState } from '../hooks/useChatSessionState';
import { useNeedsYouCount } from '../hooks/useNeedsYouCount';
import { getNeedsYouSessionIds } from '../utils/needsYouCount';
import { useChatRealtimeHandlers } from '../hooks/useChatRealtimeHandlers';
import { useChatComposerState } from '../hooks/useChatComposerState';
import { useAutoRename } from '../hooks/useAutoRename';
import { useQuietTurn } from '../utils/quietTurnLeave';
import { getIntrinsicMessageKey } from '../utils/messageKeys';
import { useSessionStore } from '../../../stores/useSessionStore';
import { isPermissionAcked, setPermissionAcked } from '../../../shared/defaults/permissionDefaults';
import {
  Confirmation,
  ConfirmationTitle,
  ConfirmationActions,
  ConfirmationAction,
  Dialog,
  DialogContent,
  DialogTitle,
} from '../../../shared/view/ui';

import ChatMessagesPane from './subcomponents/ChatMessagesPane';
import ChatComposer from './subcomponents/ChatComposer';
import CommandResultModal from './subcomponents/CommandResultModal';
import ArchiveMessagesPanel from './subcomponents/ArchiveMessagesPanel';
import { toCandidateSession } from '../utils/candidateSession';

/**
 * REQ-070: stable identity for the quiet-turn leave target — the same key
 * ChatMessagesPane uses for its React list (messageKeys intrinsic key), so
 * the pane can match "which wrapper should play ds-quiet-leave" without a
 * parallel id scheme.
 */
const getMessageKeyForMessage = getIntrinsicMessageKey;


function ChatInterface({
  selectedProject,
  selectedSession,
  ws,
  sendMessage,
  onFileOpen,
  onInputFocusChange,
  onSessionProcessing,
  onSessionIdle,
  onSessionCompleted,
  processingSessions,
  onNavigateToSession,
  onSessionEstablished,
  onShowSettings,
  autoExpandTools,
  showRawParameters,
  showThinking,
  autoScrollToBottom,
  sendByCtrlEnter,
  externalMessageUpdate,
  newSessionTrigger,
  allPickerSessions,
  onForkAtMessage,
}: ChatInterfaceProps) {
  const { subscribe } = useWebSocket();
  const { t } = useTranslation('chat');
  const { t: tc } = useTranslation('common');

  const sessionStore = useSessionStore();
  const streamTimerRef = useRef<number | null>(null);
  const accumulatedStreamRef = useRef('');
  // When each session's `chat.subscribe` was last sent; idle acks older than
  // a later local request are discarded as stale.
  const statusCheckSentAtRef = useRef(new Map<string, number>());
  // Highest live `seq` observed per session. Written by the realtime handler
  // on every sequenced frame, read whenever a `chat.subscribe` is sent so the
  // server replays only the events this client actually missed.
  const lastSeqRef = useRef(new Map<string, number>());

  const resetStreamingState = useCallback(() => {
    if (streamTimerRef.current) {
      clearTimeout(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    accumulatedStreamRef.current = '';
  }, []);

  const {
    provider,
    setProvider,
    cursorModel,
    setCursorModel,
    claudeModel,
    setClaudeModel,
    codexModel,
    setCodexModel,
    geminiModel,
    setGeminiModel,
    opencodeModel,
    setOpenCodeModel,
    kimiModel,
    setKimiModel,
    permissionMode,
    pendingPermissionRequests,
    setPendingPermissionRequests,
    cyclePermissionMode,
    providerModelCatalog,
    providerModelCacheCatalog,
    providerModelsLoading,
    providerModelsRefreshing,
    hardRefreshProviderModels,
    selectProviderModel,
    providerCapabilities,
  } = useChatProviderState({
    selectedSession,
    selectedProject,
  });

  // REQ-052: compaction is a backend-owned capability; strict `=== true`
  // keeps the button inert until the capability matrix has actually loaded.
  const supportsCompact = providerCapabilities?.[provider]?.supportsCompact === true;
  // Codex 输入器模型胶囊:当前 provider 对应的激活模型值
  const activeProviderModel =
    provider === 'claude' ? claudeModel
    : provider === 'codex' ? codexModel
    : provider === 'gemini' ? geminiModel
    : provider === 'opencode' ? opencodeModel
    : provider === 'kimi' ? kimiModel
    : cursorModel;

  const {
    chatMessages,
    addMessage,
    sessionActivity,
    isProcessing,
    canAbortSession,
    currentSessionId,
    setCurrentSessionId,
    isLoadingSessionMessages,
    isLoadingMoreMessages,
    hasMoreMessages,
    totalMessages,
    isUserScrolledUp,
    setIsUserScrolledUp,
    tokenBudget,
    setTokenBudget,
    isCompacting,
    compactingSessionRef,
    handleCompactSession,
    finishCompactSession,
    cancelCompactSession,
    visibleMessageCount,
    visibleMessages,
    loadEarlierMessages,
    loadAllMessages,
    allMessagesLoaded,
    isLoadingAllMessages,
    loadAllJustFinished,
    showLoadAllOverlay,
    hasArchivedMessages,
    compactionInfo,
    createDiff,
    scrollContainerRef,
    virtuaRef,
    scrollToBottom,
    scrollToBottomAndReset,
    handleScroll,
  } = useChatSessionState({
    selectedProject,
    selectedSession,
    ws,
    sendMessage,
    supportsCompact,
    autoScrollToBottom,
    externalMessageUpdate,
    newSessionTrigger,
    processingSessions,
    onSessionIdle,
    resetStreamingState,
    statusCheckSentAtRef,
    lastSeqRef,
    sessionStore,
  });

  const needsYouSessionIds = useMemo(
    () => getNeedsYouSessionIds(selectedSession?.id ?? currentSessionId, selectedProject?.sessions ?? []),
    [currentSessionId, selectedProject?.sessions, selectedSession?.id],
  );
  const needsYouCount = useNeedsYouCount(needsYouSessionIds);

  // Brand-new conversation: the composer allocated a stable session id via
  // the session gateway before the first send. Record it locally and put it
  // in the URL — this id never changes again, so there is no later handoff.
  const handleSessionEstablished = useCallback<NonNullable<ChatInterfaceProps['onSessionEstablished']>>((sessionId, context) => {
    setCurrentSessionId(sessionId);
    onSessionEstablished?.(sessionId, context);
    onNavigateToSession?.(sessionId);
  }, [setCurrentSessionId, onSessionEstablished, onNavigateToSession]);

  const {
    input,
    setInput,
    textareaRef,
    inputHighlightRef,
    isTextareaExpanded,
    slashCommandsCount,
    filteredCommands,
    frequentCommands,
    commandQuery,
    showCommandMenu,
    selectedCommandIndex,
    resetCommandMenuState,
    handleCommandSelect,
    handleToggleCommandMenu,
    showFileDropdown,
    filteredFiles,
    selectedFileIndex,
    renderInputWithMentions,
    selectFile,
    attachedImages,
    setAttachedImages,
    uploadingImages,
    imageErrors,
    getRootProps,
    getInputProps,
    isDragActive,
    openImagePicker,
    handleSubmit,
    handleVoiceTranscript,
    handleInputChange,
    handleKeyDown,
    handlePaste,
    handleTextareaClick,
    handleTextareaInput,
    syncInputOverlayScroll,
    handleClearInput,
    handleAbortSession,
    handlePermissionDecision,
    handleGrantToolPermission,
    handleInputFocusChange,
    isInputFocused: _isInputFocused,
    commandModalPayload,
    closeCommandModal,
    references,
    formattedHints,
    isReferencePickerOpen,
    openReferencePicker,
    closeReferencePicker,
    handleConfirmReference,
    removeReference,
  } = useChatComposerState({
    selectedProject,
    selectedSession,
    currentSessionId,
    provider,
    permissionMode,
    cyclePermissionMode,
    cursorModel,
    claudeModel,
    codexModel,
    geminiModel,
    opencodeModel,
    kimiModel,
    isLoading: isProcessing,
    canAbortSession,
    tokenBudget,
    sendMessage,
    sendByCtrlEnter,
    onSessionProcessing,
    onSessionEstablished: handleSessionEstablished,
    onInputFocusChange,
    onFileOpen,
    onShowSettings,
    scrollToBottom,
    addMessage,
    setIsUserScrolledUp,
    pendingPermissionRequests,
    setPendingPermissionRequests,
  });

  // REQ-052: archive (history) panel + live compact banner. The realtime
  // handler clears the realtime buffer itself and debounce-refetches the
  // active view; here we only surface the banner for the viewed session.
  const [archivePanelOpen, setArchivePanelOpen] = useState(false);
  const [compactNoticeSessionId, setCompactNoticeSessionId] = useState<string | null>(null);
  const [abortedRunSessionId, setAbortedRunSessionId] = useState<string | null>(null);

  // REQ-070 (orca item 17): quiet-turn 离场动画接线。compact_boundary 到达时
  // (re-fetch 清掉边界前行之前),把当前可见列表的最后一条消息记为离场目标,
  // 由 ChatMessagesPane 包装层挂 ds-quiet-leave;动画播完由 pane 卸类复位。
  // 防误触发三道门:①仅 viewed session(切会话收到的事件不算);②freshness
  // (isFreshMessage,REQ-069 still 思路)在 pane 侧把关首屏/刷新;③归档面板
  // 不接线(设计决定:翻页直接渲染防闪动,容器 ds-motion-still 已抑制)。
  const { pendingLeaveKey, armLeave, handleLeaveEnd } = useQuietTurn();

  const handleQuietLeave = useCallback((sessionId: string) => {
    const viewedSessionId = selectedSession?.id || currentSessionId;
    if (sessionId !== viewedSessionId) return;
    if (visibleMessages.length === 0) return;
    const last = visibleMessages[visibleMessages.length - 1];
    const lastKey = getMessageKeyForMessage(last);
    if (lastKey) armLeave(lastKey);
  }, [selectedSession?.id, currentSessionId, visibleMessages, armLeave]);

  const handleCompactBoundary = useCallback((sessionId: string) => {
    const viewedSessionId = selectedSession?.id || currentSessionId;
    if (sessionId !== viewedSessionId) return;
    setCompactNoticeSessionId(sessionId);
  }, [selectedSession?.id, currentSessionId]);

  const handleRunAborted = useCallback((sessionId: string) => {
    setAbortedRunSessionId(sessionId);
  }, []);

  useEffect(() => {
    if (isProcessing) setAbortedRunSessionId(null);
  }, [isProcessing]);

  useEffect(() => {
    if (!compactNoticeSessionId) return;
    const timer = window.setTimeout(() => setCompactNoticeSessionId(null), 6000);
    return () => window.clearTimeout(timer);
  }, [compactNoticeSessionId]);

  useEffect(() => {
    // Session switch dismisses a stale banner / closes the archive panel.
    setCompactNoticeSessionId(null);
    setArchivePanelOpen(false);
    setAbortedRunSessionId(null);
  }, [selectedSession?.id]);

  // REQ-027 ④: composer 注入路径 —— 供 diff 行级评论「复制为消息」等使用
  const insertTextToComposer = useCallback(
    (text: string) => {
      setInput((prev: string) => (prev && prev.trim() ? `${prev}\n${text}` : text));
    },
    [setInput],
  );

  // kanban/后台 agent 的会话不经 chat websocket 推流:processing 期间(状态来自
  // /sessions/running 轮询,已聚合 kanban 任务)低频重拉 messages,让打开的对话页
  // 准实时跟随 jsonl 落盘进度。fetchHistory 服务端实时读盘,重拉幂等且会清掉被
  // 服务端覆盖的 realtime 行,与正常聊天的 WS 推送共存无冲突。
  useEffect(() => {
    if (!currentSessionId || !isProcessing) return;
    const timer = window.setInterval(() => {
      void sessionStore.refreshFromServer(currentSessionId);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [currentSessionId, isProcessing, sessionStore]);

  // On WebSocket reconnect, re-fetch the current session's messages from the
  // server so missed streaming events are shown, then re-subscribe — the
  // `chat_subscribed` ack restores or clears the activity indicator, replays
  // missed live events, and re-attaches a still-running stream to this socket.
  const handleWebSocketReconnect = useCallback(async () => {
    if (!selectedProject || !selectedSession) return;
    await sessionStore.refreshFromServer(selectedSession.id);
    statusCheckSentAtRef.current.set(selectedSession.id, Date.now());
    sendMessage({
      type: 'chat.subscribe',
      sessions: [{
        sessionId: selectedSession.id,
        lastSeq: lastSeqRef.current.get(selectedSession.id) ?? 0,
      }],
    });
  }, [selectedProject, selectedSession, sendMessage, sessionStore]);

  // REQ-030: auto-rename at the 10th assistant turn. `useAutoRename` exposes
  // two entry points: `onNormalRunCompleted` (the trigger — fires the silent
  // rename request when a NORMAL run completes and the viewed session crosses
  // the turn threshold) and `onSilentRunCompleted` (resets the in-flight guard
  // when the silent rename run itself finishes). Both wire into
  // `useChatRealtimeHandlers` below.
  // `sendMessage: (message: unknown) => void` is structurally assignable to
  // `useAutoRename`'s narrowed `(frame: SilentRenameSendFrame) => void`
  // (parameter contravariance — a sink accepting `unknown` accepts any frame).
  const { onNormalRunCompleted, onSilentRunCompleted } = useAutoRename({
    selectedSession,
    sessionStore,
    sendMessage,
  });

  useChatRealtimeHandlers({
    subscribe,
    provider,
    selectedSession,
    currentSessionId,
    setTokenBudget,
    pendingPermissionRequests,
    setPendingPermissionRequests,
    streamTimerRef,
    accumulatedStreamRef,
    lastSeqRef,
    statusCheckSentAtRef,
    onSessionProcessing,
    onSessionIdle,
    onSessionCompleted,
    onRunAborted: handleRunAborted,
    onNormalRunCompleted,
    onSilentRunCompleted,
    onWebSocketReconnect: handleWebSocketReconnect,
    sessionStore,
    onCompactBoundary: handleCompactBoundary,
    compactingSessionRef,
    onCompactRunFinished: finishCompactSession,
    onCompactCancelled: cancelCompactSession,
    onQuietLeave: handleQuietLeave,
  });

  useEffect(() => {
    if (!canAbortSession) {
      return;
    }

    const handleGlobalEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat || event.defaultPrevented) {
        return;
      }

      event.preventDefault();
      handleAbortSession();
    };

    document.addEventListener('keydown', handleGlobalEscape, { capture: true });
    return () => {
      document.removeEventListener('keydown', handleGlobalEscape, { capture: true });
    };
  }, [canAbortSession, handleAbortSession]);

  useEffect(() => {
    return () => {
      resetStreamingState();
    };
  }, [resetStreamingState]);

  // REQ-042: 系统通知回调 —— 点击切 session / reply+action 回灌 permission 决策
  useEffect(() => {
    const cleanup = (window as any).onNotificationCallback?.((data: any) => {
      if (!data) return;

      if (data.type === 'click' && data.sessionId) {
        onNavigateToSession?.(data.sessionId);
        return;
      }

      if ((data.type === 'reply' || data.type === 'action') && data.requestId) {
        // reply 默认批准并把用户回复作为 message；action 按 data.action 映射 allow/deny
        const allow = data.type === 'reply' ? true : data.action !== 'deny';
        handlePermissionDecision(data.requestId as string, {
          allow,
          message: typeof data.reply === 'string' ? data.reply : undefined,
        });
      }
    });
    return cleanup;
  }, [onNavigateToSession, handlePermissionDecision]);

  const permissionContextValue = useMemo(() => ({
    pendingPermissionRequests,
    handlePermissionDecision,
  }), [pendingPermissionRequests, handlePermissionDecision]);

  // 首次启用"默认不限权限"时的一次性风险确认（确认前拦截发送）
  // 未用 plan 的 useEffect 自动弹窗——会在会话加载时无意义弹出；改为拦截提交路径，仅在实际发送时触发
  const [showPermissionAck, setShowPermissionAck] = useState(false);
  const needsPermissionAck = !isPermissionAcked() && permissionMode !== 'default';
  // 危险模式确认：拦截遮罩点击触发的关闭。Dialog 的 onPointerDownOutside 在 onOpenChange(false)
  // 之前同步触发——置标志位，onOpenChange 读后即焚，从而屏蔽遮罩点击（仍允许 Escape / 取消按钮）。
  const suppressOutsideCloseRef = useRef(false);
  const handleAckOpenChange = useCallback((next: boolean) => {
    if (!next && suppressOutsideCloseRef.current) {
      suppressOutsideCloseRef.current = false;
      return;
    }
    setShowPermissionAck(next);
  }, []);
  const handleAckPointerDownOutside = useCallback(() => {
    suppressOutsideCloseRef.current = true;
  }, []);

  // 确认后不自动发送本次消息——需用户再次点击发送（设计预期，见 spec）
  const guardedSubmit = useCallback(
    (event: Parameters<typeof handleSubmit>[0]) => {
      event.preventDefault(); // 阻止 form 原生提交(否则页面 reload)
      if (needsPermissionAck) {
        setShowPermissionAck(true);
        return;
      }
      handleSubmit(event);
    },
    [handleSubmit, needsPermissionAck],
  );

  const handleAckConfirm = useCallback(() => {
    setPermissionAcked();
    setShowPermissionAck(false);
  }, []);

  const handleAckCancel = useCallback(() => {
    setShowPermissionAck(false);
  }, []);

  // Build picker candidate sessions from the current project's sessions.
  // `pickerAllSessions` (cross-project) comes from AppContent, which has the
  // full projects array; both lists share `toCandidateSession` so the same
  // session renders identically in either pool.
  const pickerDefaultSessions = useMemo(() => {
    const sessions = selectedProject?.sessions ?? [];
    return sessions.map((s) => toCandidateSession(s, provider));
  }, [selectedProject?.sessions, provider]);

  if (!selectedProject) {
    const selectedProviderLabel =
      provider === 'cursor'
        ? t('messageTypes.cursor')
        : provider === 'codex'
          ? t('messageTypes.codex')
          : provider === 'gemini'
            ? t('messageTypes.gemini')
            : provider === 'opencode'
              ? t('messageTypes.opencode', { defaultValue: 'OpenCode' })
              : provider === 'kimi'
                ? t('messageTypes.kimi', { defaultValue: 'Kimi Code' })
                : t('messageTypes.claude');

    return (
      <div className="flex h-full items-center justify-center">
        <div className="text-center text-muted-foreground">
          <p className="text-sm">
            {t('projectSelection.startChatWithProvider', {
              provider: selectedProviderLabel,
              defaultValue: 'Select a project to start chatting with {{provider}}',
            })}
          </p>
        </div>
      </div>
    );
  }

  return (
    <ComposerProvider value={{ insertText: insertTextToComposer }}>
      <PermissionContext.Provider value={permissionContextValue}>
        <div className="flex h-full flex-col">
        {/* REQ-052: live compaction banner — the main viewport already swapped
            to the compacted view via the handler's debounced active re-fetch. */}
        {compactNoticeSessionId && (
          <div className="flex items-center gap-2 border-b border-workbench-border bg-workbench-muted/60 px-4 py-2 text-xs text-workbench-ink">
            <History className="h-3.5 w-3.5 flex-shrink-0 text-workbench-accent" />
            <span className="flex-1">{tc('compaction.banner')}</span>
            <button
              type="button"
              onClick={() => setCompactNoticeSessionId(null)}
              className="ds-focus-ring rounded p-0.5 text-workbench-subtle hover:text-workbench-ink"
              aria-label={tc('buttons.close', { defaultValue: 'Close' })}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        <ChatMessagesPane
          scrollContainerRef={scrollContainerRef}
          virtuaRef={virtuaRef}
          onWheel={handleScroll}
          onTouchMove={handleScroll}
          isLoadingSessionMessages={isLoadingSessionMessages}
          isProcessing={isProcessing}
          processingStartedAtMs={sessionActivity?.startedAt}
          lastRunAborted={abortedRunSessionId === currentSessionId}
          hasPendingPermissions={pendingPermissionRequests.length > 0}
          onAbortSession={handleAbortSession}
          chatMessages={chatMessages}
          selectedSession={selectedSession}
          currentSessionId={currentSessionId}
          provider={provider}
          setProvider={(nextProvider) => setProvider(nextProvider as Provider)}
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
          isLoadingMoreMessages={isLoadingMoreMessages}
          hasMoreMessages={hasMoreMessages}
          totalMessages={totalMessages}
          sessionMessagesCount={chatMessages.length}
          visibleMessageCount={visibleMessageCount}
          visibleMessages={visibleMessages}
          loadEarlierMessages={loadEarlierMessages}
          loadAllMessages={loadAllMessages}
          allMessagesLoaded={allMessagesLoaded}
          isLoadingAllMessages={isLoadingAllMessages}
          loadAllJustFinished={loadAllJustFinished}
          showLoadAllOverlay={showLoadAllOverlay}
          createDiff={createDiff}
          onFileOpen={onFileOpen}
          onOpenSession={onNavigateToSession ? (sessionId: string) => onNavigateToSession(sessionId) : undefined}
          onShowSettings={onShowSettings}
          onGrantToolPermission={handleGrantToolPermission}
          autoExpandTools={autoExpandTools}
          showRawParameters={showRawParameters}
          showThinking={showThinking}
          selectedProject={selectedProject}
          onForkAtMessage={onForkAtMessage}
          archivedCount={hasArchivedMessages ? compactionInfo?.archivedMessages ?? null : null}
          onViewArchivedHistory={hasArchivedMessages ? () => setArchivePanelOpen(true) : undefined}
          quietTurn={{ pendingLeaveKey, armLeave, handleLeaveEnd }}
        />

        <ChatComposer
          pendingPermissionRequests={pendingPermissionRequests}
          handlePermissionDecision={handlePermissionDecision}
          handleGrantToolPermission={handleGrantToolPermission}
          activity={sessionActivity}
          needsYouCount={needsYouCount}
          isLoading={isProcessing}
          onAbortSession={handleAbortSession}
          permissionMode={permissionMode}
          onModeSwitch={cyclePermissionMode}
          tokenBudget={tokenBudget}
          supportsCompact={supportsCompact}
          isCompacting={isCompacting}
          visibleMessageCount={visibleMessages.length}
          totalMessages={totalMessages}
          onCompactSession={() => handleCompactSession(claudeModel)}
          slashCommandsCount={slashCommandsCount}
          onToggleCommandMenu={handleToggleCommandMenu}
          hasInput={Boolean(input.trim())}
          onClearInput={handleClearInput}
          isUserScrolledUp={isUserScrolledUp}
          hasMessages={chatMessages.length > 0}
          onScrollToBottom={scrollToBottomAndReset}
          onSubmit={guardedSubmit}
          isDragActive={isDragActive}
          attachedImages={attachedImages}
          onRemoveImage={(index) =>
            setAttachedImages((previous) =>
              previous.filter((_, currentIndex) => currentIndex !== index),
            )
          }
          uploadingImages={uploadingImages}
          imageErrors={imageErrors}
          showFileDropdown={showFileDropdown}
          filteredFiles={filteredFiles}
          selectedFileIndex={selectedFileIndex}
          onSelectFile={selectFile}
          filteredCommands={filteredCommands}
          selectedCommandIndex={selectedCommandIndex}
          onCommandSelect={handleCommandSelect}
          onCloseCommandMenu={resetCommandMenuState}
          isCommandMenuOpen={showCommandMenu}
          frequentCommands={commandQuery ? [] : frequentCommands}
          getRootProps={getRootProps as (...args: unknown[]) => Record<string, unknown>}
          getInputProps={getInputProps as (...args: unknown[]) => Record<string, unknown>}
          openImagePicker={openImagePicker}
          inputHighlightRef={inputHighlightRef}
          renderInputWithMentions={renderInputWithMentions}
          textareaRef={textareaRef}
          input={input}
          onVoiceTranscript={handleVoiceTranscript}
          onInputChange={handleInputChange}
          onTextareaClick={handleTextareaClick}
          onTextareaKeyDown={handleKeyDown}
          onTextareaPaste={handlePaste}
          onTextareaScrollSync={syncInputOverlayScroll}
          onTextareaInput={handleTextareaInput}
          onInputFocusChange={handleInputFocusChange}
          placeholder={t('input.placeholder', {
            provider:
              provider === 'cursor'
                ? t('messageTypes.cursor')
                : provider === 'codex'
                  ? t('messageTypes.codex')
                  : provider === 'gemini'
                    ? t('messageTypes.gemini')
                    : provider === 'opencode'
                      ? t('messageTypes.opencode', { defaultValue: 'OpenCode' })
                      : provider === 'kimi'
                        ? t('messageTypes.kimi', { defaultValue: 'Kimi Code' })
                        : t('messageTypes.claude'),
          })}
          isTextareaExpanded={isTextareaExpanded}
          sendByCtrlEnter={sendByCtrlEnter}
          references={references}
          onOpenReferencePicker={openReferencePicker}
          onRemoveReference={removeReference}
          isReferencePickerOpen={isReferencePickerOpen}
          onCloseReferencePicker={closeReferencePicker}
          onConfirmReference={handleConfirmReference}
          pickerDefaultSessions={pickerDefaultSessions}
          pickerAllSessions={allPickerSessions}
          provider={provider}
          providerModel={activeProviderModel}
          providerModelCatalog={providerModelCatalog}
          onSelectProviderModel={(targetProvider, model) => { void selectProviderModel(targetProvider as Parameters<typeof selectProviderModel>[0], model); }}
        />
      </div>

      {/* QuickSettingsPanel(右侧浮动把手+面板)已下线:chat 内设置统一走顶部
          工具条与右上角 Settings;模块保留,需要时可重新挂载 */}

      <CommandResultModal
        payload={commandModalPayload}
        onClose={closeCommandModal}
        providerModelCatalog={providerModelCatalog}
        providerModelCacheCatalog={providerModelCacheCatalog}
        providerModelsRefreshing={providerModelsRefreshing}
        onHardRefreshProviderModels={hardRefreshProviderModels}
        currentSessionId={currentSessionId || selectedSession?.id || null}
        onSelectProviderModel={selectProviderModel}
      />

      {/* REQ-052: 「历史消息查询」— self-contained, never writes the main slot. */}
      {(selectedSession?.id || currentSessionId) && (
        <ArchiveMessagesPanel
          sessionId={selectedSession?.id || currentSessionId || ''}
          open={archivePanelOpen}
          onClose={() => setArchivePanelOpen(false)}
          archivedCount={compactionInfo?.archivedMessages ?? undefined}
        />
      )}

      <Dialog open={showPermissionAck} onOpenChange={handleAckOpenChange}>
        <DialogContent
          className="max-w-md rounded-2xl border-border/80 bg-popover p-5 shadow-2xl"
          // 危险模式确认：点击遮罩不关闭（避免隐式取消）；Escape 仍可显式取消
          onPointerDownOutside={handleAckPointerDownOutside}
        >
          <DialogTitle>{t('defaults.permission.ackTitleAccessible')}</DialogTitle>
          <Confirmation className="border-0 px-0 py-0">
            <ConfirmationTitle className="text-base font-semibold text-foreground">
              {t('defaults.permission.ackTitle')}
            </ConfirmationTitle>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {t('defaults.permission.ackMessage')}
            </p>
            <ConfirmationActions className="mt-4">
              <ConfirmationAction variant="outline" onClick={handleAckCancel}>
                {t('defaults.permission.ackCancel')}
              </ConfirmationAction>
              <ConfirmationAction onClick={handleAckConfirm}>
                {t('defaults.permission.ackConfirm')}
              </ConfirmationAction>
            </ConfirmationActions>
          </Confirmation>
        </DialogContent>
      </Dialog>
    </PermissionContext.Provider>
    </ComposerProvider>
  );
}

export default React.memo(ChatInterface);
