import { memo, useEffect, useRef, useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, GitBranch } from 'lucide-react';

import type { Project } from '../../../../types/app';
import type { ChatMessage, ClaudePermissionSuggestion, PermissionGrantResult } from '../../types/types';
import type { Turn, TurnItem } from '../turnGrouping';
import type { TurnEditSummary } from '../../utils/turnEditSummary';
import MessageCopyControl from './MessageCopyControl';
import MessageSpeakControl from './MessageSpeakControl';
import { ArchivedChip, FailChip, InterjectionEntry, ToolGroupHeader, TurnAvatar, failedToolCount, groupIsExpanded, groupKey } from './TurnToolGroup';
import type { DiffLine, MessageNeighbors, MessageRenderer } from './TurnToolGroup';
import type { MessageComponentProps } from './MessageComponent';

export interface TurnContainerProps {
  turn: Turn;
  isFolded: boolean;
  foldEnabled: boolean;
  onToggleFold: (turnId: string) => void;
  onStop?: () => void;
  processingStartedAtMs?: number;
  expandedGroupKeys: ReadonlySet<string>;
  onToggleGroup: (key: string) => void;
  createDiff: (oldStr: string, newStr: string) => DiffLine[];
  onFileOpen?: (filePath: string, diffInfo?: unknown) => void;
  onOpenSession?: (sessionId: string) => void;
  onShowSettings?: () => void;
  onGrantToolPermission?: (suggestion: ClaudePermissionSuggestion) => PermissionGrantResult | null | undefined;
  autoExpandTools?: boolean;
  showRawParameters?: boolean;
  showThinking?: boolean;
  selectedProject?: Project | null;
  provider?: string;
  turnEditSummary?: TurnEditSummary;
  canForkAtMessage?: boolean;
  onForkAtMessage?: () => void;
  getMessageKey: (message: ChatMessage) => string;
  hasPendingPermission?: boolean;
  MessageRenderer: MessageRenderer;
}

function formatDuration(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes < 1 ? `${seconds}s` : `${minutes}m ${seconds % 60}s`;
}

const TurnContainer = memo(({
  turn,
  isFolded,
  foldEnabled,
  onToggleFold,
  onStop,
  processingStartedAtMs,
  expandedGroupKeys,
  onToggleGroup,
  createDiff,
  onFileOpen,
  onOpenSession,
  onShowSettings,
  onGrantToolPermission,
  autoExpandTools,
  showRawParameters,
  showThinking,
  selectedProject,
  provider,
  turnEditSummary,
  canForkAtMessage,
  onForkAtMessage,
  getMessageKey,
  hasPendingPermission = false,
  MessageRenderer,
}: TurnContainerProps) => {
  const { t } = useTranslation('chat');
  const [liveSeconds, setLiveSeconds] = useState(0);
  const mountedAtRef = useRef(Date.now());
  const isProcessing = turn.isProcessing;

  useEffect(() => {
    if (!isProcessing) return undefined;
    const startedAt = processingStartedAtMs ?? mountedAtRef.current;
    const update = () => setLiveSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [isProcessing, processingStartedAtMs]);

  const effectivelyFolded = foldEnabled && turn.turnFoldable && isFolded && !hasPendingPermission;
  const showHeader = (foldEnabled && turn.turnFoldable) || isProcessing;
  const lastBlock = turn.blocks.at(-1) ?? null;
  const failedCount = failedToolCount(turn.blocks);
  const headerLabel = isProcessing
    ? `${t('turn.header.workingNow', { defaultValue: '工作中' })} · ${formatDuration(liveSeconds * 1000)}`
    : turn.workDurationMs !== null
      ? `${t('turn.header.worked', { defaultValue: '工作了' })} ${formatDuration(turn.workDurationMs)}`
      : t('turn.header.worked', { defaultValue: '工作了' });
  const assistantCopyContent = lastBlock?.isToolUse
    ? String(lastBlock.displayText || lastBlock.content || '')
    : String(lastBlock?.content || '');
  const shouldShowAssistantCopyControl = Boolean(lastBlock?.type === 'assistant' &&
    assistantCopyContent.trim().length > 0 &&
    !(lastBlock.isToolUse && ['Bash', 'Edit', 'Write', 'ApplyPatch'].includes(String(lastBlock.toolName || ''))) &&
    !lastBlock.isThinking);
  const formattedTime = lastBlock
    ? new Date(lastBlock.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '';

  const getMessageNeighbors = (message: ChatMessage): MessageNeighbors => {
    const index = turn.blocks.indexOf(message);
    if (index < 0) return { prevMessage: null, nextMessage: null };
    return {
      prevMessage: index > 0 ? turn.blocks[index - 1] ?? null : null,
      nextMessage: index < turn.blocks.length - 1 ? turn.blocks[index + 1] ?? null : null,
    };
  };

  if (effectivelyFolded) {
    return (
      <div className="turn" data-archived={turn.isArchived ? 'true' : undefined}>
        <button
          type="button"
          className="turn-head flex w-full items-center gap-2 rounded-md py-1.5 pl-1 pr-1 text-left transition-colors hover:bg-muted/40"
          aria-expanded={false}
          disabled={hasPendingPermission}
          onClick={() => onToggleFold(turn.id)}
        >
          <TurnAvatar />
          <span className="turn-label flex items-center gap-1.5 text-[13px] font-medium text-foreground tabular-nums">{headerLabel}</span>
          {turn.hasError && <FailChip count={failedCount} />}
          {turn.isArchived && <ArchivedChip label={t('turn.header.archived', { defaultValue: '已归档' })} />}
          <ChevronDown className="turn-chev -rotate-90 size-3.5 text-muted-foreground/60 transition-transform" />
        </button>
      </div>
    );
  }

  return (
    <div className="turn" data-archived={turn.isArchived ? 'true' : undefined}>
      {showHeader && (
        <button
          type="button"
          className="turn-head flex w-full items-center gap-2 rounded-md py-1.5 pl-1 pr-1 text-left transition-colors hover:bg-muted/40"
          aria-expanded={!effectivelyFolded}
          disabled={hasPendingPermission}
          onClick={() => onToggleFold(turn.id)}
        >
          <TurnAvatar />
          <span className="turn-label flex items-center gap-1.5 text-[13px] font-medium text-foreground tabular-nums">
            {isProcessing && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" aria-hidden />}
            {headerLabel}
          </span>
          {isProcessing && onStop && (
            <span
              role="button"
              tabIndex={0}
              className="turn-stop rounded border border-border px-2 py-px text-[11px] text-muted-foreground transition-colors hover:border-destructive/60 hover:text-destructive"
              onClick={(event) => { event.stopPropagation(); onStop(); }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  event.stopPropagation();
                  onStop();
                }
              }}
            >
              {t('claudeStatus.controls.stopGeneration', { defaultValue: '停止' })}
            </span>
          )}
          {hasPendingPermission && (
            <span className="turn-chip waiting inline-flex items-center rounded bg-orange-500/10 px-1.5 py-px text-[10px] font-semibold text-orange-700 dark:text-orange-400">
              {t('turn.header.awaitingAnswer', { defaultValue: '待你回答' })}
            </span>
          )}
          {turn.hasError && <FailChip count={failedCount} />}
          {turn.isArchived && <ArchivedChip label={t('turn.header.archived', { defaultValue: '已归档' })} />}
          <ChevronDown className="turn-chev ml-auto size-3.5 text-muted-foreground/60 transition-transform" />
        </button>
      )}
      <div className="turn-body">
        {turn.items.map((item, index) => (
          <TurnItemView
            key={`${getMessageKey(turn.userMessage)}-${index}`}
            item={item}
            turn={turn}
            lastBlock={lastBlock}
            turnEditSummary={turnEditSummary}
            expandedGroupKeys={expandedGroupKeys}
            onToggleGroup={onToggleGroup}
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
            getMessageKey={getMessageKey}
            getMessageNeighbors={getMessageNeighbors}
            MessageRenderer={MessageRenderer}
            suppressTurnEndBar
          />
        ))}
        {!isProcessing && lastBlock && (
          <div className="turn-actions mt-1 flex w-full items-center gap-2 text-[11px] text-workbench-subtle">
            <span className="flex items-center gap-2 opacity-0 transition-opacity group-hover/msg:opacity-100">
              {shouldShowAssistantCopyControl && <MessageCopyControl content={assistantCopyContent} messageType="assistant" />}
              {shouldShowAssistantCopyControl && <MessageSpeakControl content={assistantCopyContent} />}
              {canForkAtMessage && onForkAtMessage && (
                <button
                  type="button"
                  onClick={onForkAtMessage}
                  title={t('messageActions.forkFromHere', { defaultValue: 'Fork from here' })}
                  className="flex items-center gap-1 rounded px-1 py-0.5 hover:text-gray-600 dark:hover:text-gray-300"
                >
                  <GitBranch className="h-3 w-3" />
                </button>
              )}
              <span>{formattedTime}</span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
});

interface TurnItemViewProps {
  item: TurnItem;
  turn: Turn;
  lastBlock: ChatMessage | null;
  turnEditSummary?: TurnEditSummary;
  expandedGroupKeys: ReadonlySet<string>;
  onToggleGroup: (key: string) => void;
  createDiff: (oldStr: string, newStr: string) => DiffLine[];
  onFileOpen?: (filePath: string, diffInfo?: unknown) => void;
  onOpenSession?: (sessionId: string) => void;
  onShowSettings?: () => void;
  onGrantToolPermission?: MessageComponentProps['onGrantToolPermission'];
  autoExpandTools?: boolean;
  showRawParameters?: boolean;
  showThinking?: boolean;
  selectedProject?: Project | null;
  provider?: string;
  getMessageKey: (message: ChatMessage) => string;
  getMessageNeighbors: (message: ChatMessage) => MessageNeighbors;
  MessageRenderer: ComponentType<MessageComponentProps>;
  suppressTurnEndBar?: boolean;
}

function TurnItemView({
  item,
  turn,
  lastBlock,
  turnEditSummary,
  expandedGroupKeys,
  onToggleGroup,
  createDiff,
  onFileOpen,
  onOpenSession,
  onShowSettings,
  onGrantToolPermission,
  autoExpandTools,
  showRawParameters,
  showThinking,
  selectedProject,
  provider,
  getMessageKey,
  getMessageNeighbors,
  MessageRenderer,
  suppressTurnEndBar = false,
}: TurnItemViewProps) {
  if (item.kind === 'interjection') return <InterjectionEntry message={item.message} />;
  if (item.kind === 'toolGroup' && turn.isProcessing) {
    return (
      <>
        {item.group.messages.map((message) => {
          const neighbors = getMessageNeighbors(message);
          return (
            <MessageRenderer
              key={getMessageKey(message)}
              message={message}
              prevMessage={neighbors.prevMessage}
              nextMessage={neighbors.nextMessage}
              createDiff={createDiff}
              onFileOpen={onFileOpen}
              onOpenSession={onOpenSession}
              onShowSettings={onShowSettings}
              onGrantToolPermission={onGrantToolPermission}
              autoExpandTools={autoExpandTools}
              showRawParameters={showRawParameters}
              showThinking={showThinking}
              selectedProject={selectedProject}
              provider={provider ?? 'claude'}
              turnEditSummary={message === lastBlock ? turnEditSummary : undefined}
              suppressTurnEndBar={suppressTurnEndBar}
            />
          );
        })}
      </>
    );
  }
  if (item.kind === 'toolGroup') {
    return (
      <ToolGroupHeader
        group={item.group}
        expanded={groupIsExpanded(item.group, expandedGroupKeys)}
        onToggle={() => onToggleGroup(groupKey(item.group.category, item.group.messages))}
        createDiff={createDiff}
        onFileOpen={onFileOpen}
        onOpenSession={onOpenSession}
        onShowSettings={onShowSettings}
        autoExpandTools={autoExpandTools}
        showRawParameters={showRawParameters}
        showThinking={showThinking}
        selectedProject={selectedProject}
        provider={provider}
        getMessageKey={getMessageKey}
        getMessageNeighbors={getMessageNeighbors}
        MessageRenderer={MessageRenderer}
        suppressTurnEndBar={suppressTurnEndBar}
        lastAssistantBlock={lastBlock ?? turn.userMessage}
        turnEditSummary={turnEditSummary}
      />
    );
  }
  const neighbors = getMessageNeighbors(item.message);
  return (
    <MessageRenderer
      message={item.message}
      prevMessage={neighbors.prevMessage}
      nextMessage={neighbors.nextMessage}
      createDiff={createDiff}
      onFileOpen={onFileOpen}
      onOpenSession={onOpenSession}
      onShowSettings={onShowSettings}
      onGrantToolPermission={onGrantToolPermission}
      autoExpandTools={autoExpandTools}
      showRawParameters={showRawParameters}
      showThinking={showThinking}
      selectedProject={selectedProject}
      provider={provider ?? 'claude'}
      turnEditSummary={item.message === lastBlock ? turnEditSummary : undefined}
      suppressTurnEndBar={suppressTurnEndBar}
    />
  );
}

TurnContainer.displayName = 'TurnContainer';
export { TurnContainer };
