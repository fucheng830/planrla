import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GitBranch } from 'lucide-react';

import SessionProviderLogo from '../../../llm-logo-provider/SessionProviderLogo';
import type {
  ChatMessage,
  ClaudePermissionSuggestion,
  PermissionGrantResult,
  Provider,
} from '../../types/types';
import { formatUsageLimitText } from '../../utils/chatFormatting';
import { isFreshMessage } from '../../utils/messageMotion';
import type { Project } from '../../../../types/app';
import { ToolRenderer, shouldHideToolResult } from '../../tools';
import { Reasoning, ReasoningTrigger, ReasoningContent } from '../../../../shared/view/ui';

import { Markdown } from './Markdown';
import MessageCopyControl from './MessageCopyControl';
import MessageSpeakControl from './MessageSpeakControl';
import CompactSummaryCard from './CompactSummaryCard';

type DiffLine = {
  type: string;
  content: string;
  lineNum: number;
};

export type MessageComponentProps = {
  message: ChatMessage;
  prevMessage: ChatMessage | null;
  nextMessage: ChatMessage | null;
  createDiff: (oldStr: string, newStr: string) => DiffLine[];
  onFileOpen?: (filePath: string, diffInfo?: unknown) => void;
  onOpenSession?: (sessionId: string) => void;
  onShowSettings?: () => void;
  onGrantToolPermission?: (suggestion: ClaudePermissionSuggestion) => PermissionGrantResult | null | undefined;
  autoExpandTools?: boolean;
  showRawParameters?: boolean;
  showThinking?: boolean;
  selectedProject?: Project | null;
  provider: Provider | string;
  /** Whether message-level fork is available for this message's provider. */
  canForkAtMessage?: boolean;
  /** Handler invoked when the user clicks "fork from here" on this message. */
  onForkAtMessage?: () => void;
  /** REQ-052: archived message count for the compact-summary card entry. */
  archivedCount?: number | null;
  /** Codex turn 聚合:本轮 reply 的文件编辑统计(turn 末尾消息才有值) */
  turnEditSummary?: { count: number; added: number; removed: number; files: string[] };
  /** TurnContainer owns the final action bar when rendering a grouped turn. */
  suppressTurnEndBar?: boolean;
  /** REQ-052: opens the archive (history) panel from the compact-summary card. */
  onViewArchivedHistory?: () => void;
  /**
   * REQ-070 (orca item 17): externally force the ds-msg-still suppression
   * (quiet-turn arm window). Undefined → keep the isFreshMessage self-check.
   */
  forceStill?: boolean;
};

type InteractiveOption = {
  number: string;
  text: string;
  isSelected: boolean;
};

const COPY_HIDDEN_TOOL_NAMES = new Set(['Bash', 'Edit', 'Write', 'ApplyPatch']);

const MessageComponent = memo(({ message, prevMessage, nextMessage, createDiff, onFileOpen, onOpenSession, autoExpandTools, showRawParameters, showThinking, selectedProject, provider, canForkAtMessage, onForkAtMessage, archivedCount, onViewArchivedHistory, forceStill, turnEditSummary, suppressTurnEndBar = false }: MessageComponentProps) => {
  const { t } = useTranslation('chat');
  const isGrouped = prevMessage && prevMessage.type === message.type &&
    ((prevMessage.type === 'assistant') ||
      (prevMessage.type === 'user') ||
      (prevMessage.type === 'tool') ||
      (prevMessage.type === 'error'));
  const messageRef = useRef<HTMLDivElement | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const userCopyContent = String(message.content || '');
  const formattedMessageContent = useMemo(
    () => formatUsageLimitText(String(message.content || '')),
    [message.content]
  );
  const assistantCopyContent = message.isToolUse
    ? String(message.displayText || message.content || '')
    : formattedMessageContent;
  const isCommandOrFileEditToolResponse = Boolean(
    message.isToolUse && COPY_HIDDEN_TOOL_NAMES.has(String(message.toolName || ''))
  );
  const shouldShowUserCopyControl = message.type === 'user' && userCopyContent.trim().length > 0;
  // One hover toolbar per reply: all assistant-side blocks (text/tool/thinking) share
  // type 'assistant', so a turn ends where the next message is not 'assistant'. Only the
  // turn's last block shows the floating copy/speak/fork controls.
  const isTurnEnd = !nextMessage || nextMessage.type !== 'assistant';
  const shouldShowAssistantCopyControl = message.type === 'assistant' &&
    assistantCopyContent.trim().length > 0 &&
    !isCommandOrFileEditToolResponse &&
    !message.isThinking &&
    isTurnEnd;


  useEffect(() => {
    const node = messageRef.current;
    if (!autoExpandTools || !node || !message.isToolUse) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && !isExpanded) {
            setIsExpanded(true);
            const details = node.querySelectorAll<HTMLDetailsElement>('details');
            details.forEach((detail) => {
              detail.open = true;
            });
          }
        });
      },
      { threshold: 0.1 }
    );

    observer.observe(node);

    return () => {
      observer.unobserve(node);
    };
  }, [autoExpandTools, isExpanded, message.isToolUse]);

  // HH:MM only — seconds are noise in the chat meta row.
  const formattedTime = useMemo(
    () => new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    [message.timestamp]
  );
  const shouldHideThinkingMessage = Boolean(message.isThinking && !showThinking);
  const isSkillLaunchEcho = message.isLocalCommandStdout === true
    && typeof message.content === 'string'
    && message.content.startsWith('Launching skill:');

  // REQ-069: 入场动画只给"新鲜"消息(流式/实时新增);历史消息自挂

  // ds-msg-still 抑制整屏重放(详见 utils/messageMotion.ts)。
  // REQ-070: quiet-turn arm 窗口内由包装层 forceStill 全量抑制,undefined 时
  // 沿用时间戳自判定(历史消息仍静,零回归)。

  const msgStillClass = forceStill || !isFreshMessage(message.timestamp) ? 'ds-msg-still' : '';


  if (shouldHideThinkingMessage) {
    return null;
  }

  // The superpowers plugin echoes successful Skill launches as local-command stdout.
  // Hide only this tagged prefix here; ordinary local-command stdout remains visible.
  if (isSkillLaunchEcho) {
    return null;
  }

  // REQ-052: a compaction boundary summary renders as a collapsible
  // "context compacted" card — not a normal assistant bubble.
  if (message.isCompactSummary) {
    return (
      <CompactSummaryCard
        message={message}
        archivedCount={archivedCount}
        onViewArchivedHistory={onViewArchivedHistory}
        still={forceStill ?? !isFreshMessage(message.timestamp)}
      />
    );
  }

  return (
    <div
      ref={messageRef}
      data-message-timestamp={message.timestamp || undefined}
      className={`group/msg chat-message ${msgStillClass} mx-auto w-full max-w-3xl ${message.type} ${isGrouped ? 'grouped' : ''} ${message.type === 'user' ? 'flex justify-end px-3 sm:px-0' : 'px-3 sm:px-0'}`}
    >
      {message.type === 'cron-trigger' ? (
        /* REQ-071: cron 定时任务触发的 prompt 独立卡——消息流中气泡外渲染,
            不进用户气泡 DOM 子树。样式对齐工具卡 token(白底/细边/圆角/阴影),
            明暗主题经 border/card/muted-foreground token 适配。 */
        <div
          data-cron-card="true"
          className="w-full overflow-hidden rounded-xl border border-border bg-card shadow-[0_1px_3px_hsl(0_0%_0%/0.06)]"
        >
          <div className="flex items-center gap-2 border-b border-border px-3 py-2">
            <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded bg-muted/60 text-muted-foreground">
              <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </span>
            <span className="truncate text-xs font-semibold text-foreground">
              {message.cronMeta?.taskName || t('cronTrigger.taskFallback', { defaultValue: '定时任务' })}
            </span>
            <span className="ml-auto flex flex-shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
              {message.cronMeta?.trigger === 'manual'
                ? t('cronTrigger.manualRun', { defaultValue: '手动触发' })
                : message.cronMeta?.trigger === 'catch-up'
                  ? t('cronTrigger.catchUpRun', { defaultValue: '补跑' })
                  : t('cronTrigger.scheduledRun', { defaultValue: '定时触发' })}
              <span>{formattedTime}</span>
            </span>
          </div>
          <div className="whitespace-pre-wrap break-words px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            {String(message.content || '')}
          </div>
        </div>
      ) : message.type === 'user' ? (
        /* User message bubble on the right */
        <div className="flex w-full flex-col items-end">
          {/* Codex 用户气泡:浅蓝底 + 右上角小圆角(方向指示),轻阴影 */}
          <div className="max-w-[85%] rounded-2xl rounded-tr-md bg-[hsl(var(--traj-user)/0.14)] px-4 py-2 text-workbench-ink shadow-sm sm:max-w-xl">
            <div dir="auto" className="whitespace-pre-wrap break-words text-sm">{String(message.content || '')}</div>
            {message.images && message.images.length > 0 && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                {message.images.map((img, idx) => (
                  <img
                    key={img.name || idx}
                    src={img.data}
                    alt={img.name}
                    className="h-auto max-w-full cursor-pointer rounded-lg transition-opacity hover:opacity-90"
                    onClick={() => window.open(img.data, '_blank')}
                  />
                ))}
              </div>
            )}
          </div>
          {/* User bubble meta: copy / fork / time on one line, all hover-revealed
              (same pattern as the assistant turn-end meta row). */}
          <div className="mt-0.5 flex items-center justify-end gap-1 text-xs text-workbench-subtle">
            <span className="flex items-center gap-1 opacity-0 transition-opacity group-hover/msg:opacity-100">
              {shouldShowUserCopyControl && (
                <MessageCopyControl content={userCopyContent} messageType="user" />
              )}
              {canForkAtMessage && onForkAtMessage && (
                <button
                  type="button"
                  onClick={onForkAtMessage}
                  title={t('messageActions.forkFromHere', { defaultValue: 'Fork from here' })}
                  className="flex items-center rounded px-1 py-0.5 hover:text-workbench-accent"
                >
                  <GitBranch className="h-3 w-3" />
                </button>
              )}
              <span>{formattedTime}</span>
            </span>
          </div>
        </div>
      ) : message.isTaskNotification ? (
        /* Compact task notification on the left */
        <div className="w-full">
          <div className="flex items-center gap-2 py-0.5">
            <span className={`inline-block h-1.5 w-1.5 flex-shrink-0 rounded-full ${message.taskStatus === 'completed' ? 'bg-green-400 dark:bg-green-500' : 'bg-amber-400 dark:bg-amber-500'}`} />
            <span className="text-xs text-gray-500 dark:text-gray-400">{message.content}</span>
          </div>
        </div>
      ) : (
        /* Claude/Error/Tool messages on the left */
        <div className="w-full">
          {/* 助手消息头:provider logo + 名字(名字跟会话真实 provider,不再写死 Codex) */}
          {!isGrouped && (
            <div className="mb-1.5 flex min-h-6 items-center gap-2">
              {message.type === 'error' ? (
                <div className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-[hsl(var(--ds-danger))] text-xs text-white">
                  !
                </div>
              ) : (
                <SessionProviderLogo provider={provider} className="h-4 w-4 flex-shrink-0" />
              )}
              <span className="text-[12.5px] font-semibold text-foreground">
                {message.type === 'error'
                  ? t('messageTypes.error')
                  : t(`messageTypes.${provider}`, { defaultValue: provider })}
              </span>
            </div>
          )}

          <div className="w-full">

            {message.isToolUse ? (
              <>
                <div className="flex flex-col">
                  <div className="flex flex-col">
                    <Markdown className="prose prose-sm max-w-none dark:prose-invert">
                      {String(message.displayText || '')}
                    </Markdown>
                  </div>
                </div>

                {message.toolInput && (
                  <ToolRenderer
                    toolName={message.toolName || 'UnknownTool'}
                    toolInput={message.toolInput}
                    toolResult={message.toolResult}
                    toolId={message.toolId}
                    mode="input"
                    onFileOpen={onFileOpen}
                    onOpenSession={onOpenSession}
                    createDiff={createDiff}
                    selectedProject={selectedProject}
                    autoExpandTools={autoExpandTools}
                    showRawParameters={showRawParameters}
                    rawToolInput={typeof message.toolInput === 'string' ? message.toolInput : undefined}
                    isSubagentContainer={message.isSubagentContainer}
                    subagentState={message.subagentState}
                  />
                )}

                {/* Tool Result Section */}
                {message.toolResult && !shouldHideToolResult(message.toolName || 'UnknownTool', message.toolResult) && (
                  message.toolResult.isError ? (
                    // Error results - red error box with content
                    <div
                      id={`tool-result-${message.toolId}`}
                      className="relative mt-2 scroll-mt-4 rounded border border-red-200/60 bg-red-50/50 p-3 dark:border-red-800/40 dark:bg-red-950/10"
                    >
                      <div className="relative mb-2 flex items-center gap-1.5">
                        <svg className="h-4 w-4 text-[hsl(var(--ds-danger))]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                        <span className="text-xs font-medium text-red-700 dark:text-red-300">{t('messageTypes.error')}</span>
                      </div>
                      <div className="relative text-sm text-red-900 dark:text-red-100">
                        <Markdown className="prose prose-sm prose-red max-w-none dark:prose-invert">
                          {String(message.toolResult.content || '')}
                        </Markdown>
                      </div>
                    </div>
                  ) : (
                    // Non-error results - route through ToolRenderer (single source of truth)
                    <div id={`tool-result-${message.toolId}`} className="scroll-mt-4">
                      <ToolRenderer
                        toolName={message.toolName || 'UnknownTool'}
                        toolInput={message.toolInput}
                        toolResult={message.toolResult}
                        toolId={message.toolId}
                        mode="result"
                        onFileOpen={onFileOpen}
                        onOpenSession={onOpenSession}
                        createDiff={createDiff}
                        selectedProject={selectedProject}
                        autoExpandTools={autoExpandTools}
                      />
                    </div>
                  )
                )}
              </>
            ) : message.isInteractivePrompt ? (
              // Special handling for interactive prompts
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-900/20">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-amber-500">
                    <svg className="h-5 w-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <h4 className="mb-3 text-base font-semibold text-amber-900 dark:text-amber-100">
                      {t('interactive.title')}
                    </h4>
                    {(() => {
                      const lines = (message.content || '').split('\n').filter((line) => line.trim());
                      const questionLine = lines.find((line) => line.includes('?')) || lines[0] || '';
                      const options: InteractiveOption[] = [];

                      // Parse the menu options
                      lines.forEach((line) => {
                        // Match lines like "❯ 1. Yes" or "  2. No"
                        const optionMatch = line.match(/[❯\s]*(\d+)\.\s+(.+)/);
                        if (optionMatch) {
                          const isSelected = line.includes('❯');
                          options.push({
                            number: optionMatch[1],
                            text: optionMatch[2].trim(),
                            isSelected
                          });
                        }
                      });

                      return (
                        <>
                          <p className="mb-4 text-sm text-amber-800 dark:text-amber-200">
                            {questionLine}
                          </p>

                          {/* Option buttons */}
                          <div className="mb-4 space-y-2">
                            {options.map((option) => (
                              <button
                                key={option.number}
                                className={`w-full rounded-lg border-2 px-4 py-3 text-left transition-all ${option.isSelected
                                  ? 'border-amber-600 bg-amber-600 text-white shadow-md dark:border-amber-700 dark:bg-amber-700'
                                  : 'border-amber-300 bg-white text-amber-900 dark:border-amber-700 dark:bg-gray-800 dark:text-amber-100'
                                  } cursor-not-allowed opacity-75`}
                                disabled
                              >
                                <div className="flex items-center gap-3">
                                  <span className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-sm font-bold ${option.isSelected
                                    ? 'bg-white/20'
                                    : 'bg-amber-100 dark:bg-amber-800/50'
                                    }`}>
                                    {option.number}
                                  </span>
                                  <span className="flex-1 text-sm font-medium sm:text-base">
                                    {option.text}
                                  </span>
                                  {option.isSelected && (
                                    <span className="text-lg">❯</span>
                                  )}
                                </div>
                              </button>
                            ))}
                          </div>

                          <div className="rounded-lg bg-amber-100 p-3 dark:bg-amber-800/30">
                            <p className="mb-1 text-sm font-medium text-amber-900 dark:text-amber-100">
                              {t('interactive.waiting')}
                            </p>
                            <p className="text-xs text-amber-800 dark:text-amber-200">
                              {t('interactive.instruction')}
                            </p>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>
            ) : message.isThinking ? (
              /* Thinking messages — Reasoning component (ai-elements pattern) */
              <Reasoning defaultOpen={false}>
                <ReasoningTrigger />
                <ReasoningContent>
                  <Markdown className="prose prose-sm prose-gray max-w-none dark:prose-invert">
                    {message.content}
                  </Markdown>
                  <div className="mt-3 flex items-center text-[11px]">
                    <MessageCopyControl content={String(message.content || '')} messageType="assistant" />
                  </div>
                </ReasoningContent>
              </Reasoning>
            ) : (
              <div dir="auto" className="text-sm text-workbench-ink">
                {/* Reasoning accordion */}
                {showThinking && message.reasoning && (
                  <Reasoning className="mb-3" defaultOpen={false}>
                    <ReasoningTrigger />
                    <ReasoningContent>
                      <div className="whitespace-pre-wrap">
                        {message.reasoning}
                      </div>
                    </ReasoningContent>
                  </Reasoning>
                )}

                {(() => {
                  const content = formattedMessageContent;

                  // Detect if content is pure JSON (starts with { or [)
                  const trimmedContent = content.trim();
                  if ((trimmedContent.startsWith('{') || trimmedContent.startsWith('[')) &&
                    (trimmedContent.endsWith('}') || trimmedContent.endsWith(']'))) {
                    try {
                      const parsed = JSON.parse(trimmedContent);
                      const formatted = JSON.stringify(parsed, null, 2);

                      return (
                        <div className="my-2">
                          <div className="mb-2 flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                            </svg>
                            <span className="font-medium">{t('json.response')}</span>
                          </div>
                          <div className="overflow-hidden rounded-lg border border-gray-600/30 bg-gray-800 dark:border-gray-700 dark:bg-gray-900">
                            <pre className="overflow-x-auto p-4">
                              <code className="block whitespace-pre font-mono text-sm text-gray-100 dark:text-gray-200">
                                {formatted}
                              </code>
                            </pre>
                          </div>
                        </div>
                      );
                    } catch {
                      // Not valid JSON, fall through to normal rendering
                    }
                  }

                  // Normal rendering for non-JSON content
                  return message.type === 'assistant' ? (
                    <Markdown className="prose prose-sm prose-gray max-w-none dark:prose-invert">
                      {content}
                    </Markdown>
                  ) : (
                    <div className="whitespace-pre-wrap">
                      {content}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Turn-end meta row: timestamp + hover toolbar on ONE line, all revealed on
                hover (group-hover/msg). Nothing renders mid-turn, so a multi-block reply
                stays clean — the single meta row sits at the bottom of the last block. */}
            {isTurnEnd && (
              <>
              {turnEditSummary && turnEditSummary.count > 0 && (
                <div className="mt-2 overflow-hidden rounded-xl border border-border bg-card shadow-[0_1px_3px_hsl(0_0%_0%/0.06)]">
                  <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
                    <span className="flex h-5 w-5 items-center justify-center rounded border border-border/60 bg-muted/60 font-mono text-[10px] text-muted-foreground">❯</span>
                    <span className="text-xs font-semibold text-foreground">
                      已编辑 {turnEditSummary.count} 个文件
                    </span>
                    <span className="ml-auto flex items-center gap-1.5 font-mono text-[11px]">
                      <span className="text-emerald-600 dark:text-emerald-400">+{turnEditSummary.added}</span>
                      <span className="text-red-500 dark:text-red-400">-{turnEditSummary.removed}</span>
                    </span>
                  </div>
                  <div className="py-1">
                    {turnEditSummary.files.map((file) => (
                      <div key={file} className="flex items-center gap-2 px-3 py-1 text-xs">
                        <span className="truncate font-mono text-muted-foreground">{file}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {!suppressTurnEndBar && (
                <div className="mt-1 flex w-full items-center gap-2 text-[11px] text-workbench-subtle">
                  <span className="flex items-center gap-2 opacity-0 transition-opacity group-hover/msg:opacity-100">
                    {shouldShowAssistantCopyControl && (
                      <MessageCopyControl content={assistantCopyContent} messageType="assistant" />
                    )}
                    {shouldShowAssistantCopyControl && (
                      <MessageSpeakControl content={assistantCopyContent} />
                    )}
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
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
});

export default MessageComponent;

