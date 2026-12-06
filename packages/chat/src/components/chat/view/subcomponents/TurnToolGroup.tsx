import type { ComponentType, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, ChevronDown, FileText, Pencil, Search, SquareTerminal, Wrench } from 'lucide-react';

import type { Project } from '../../../../types/app';
import type { ChatMessage } from '../../types/types';
import type { TurnEditSummary } from '../../utils/turnEditSummary';
import type { ToolGroup } from '../turnGrouping';
import { useTurnAvatar } from '../turnAvatarContext';
import type { MessageComponentProps } from './MessageComponent';

export type DiffLine = { type: string; content: string; lineNum: number };
export type MessageNeighbors = { prevMessage: ChatMessage | null; nextMessage: ChatMessage | null };
export type MessageRenderer = ComponentType<MessageComponentProps>;

const GROUP_META: Record<string, { icon: ReactNode }> = {
  bash: { icon: <SquareTerminal className="size-3.5" /> },
  search: { icon: <Search className="size-3.5" /> },
  read: { icon: <FileText className="size-3.5" /> },
  edit: { icon: <Pencil className="size-3.5" /> },
  default: { icon: <Wrench className="size-3.5" /> },
};

export function groupKey(category: string, messages: ChatMessage[]): string {
  return `${category}:${String(messages[0]?.toolId ?? messages.length)}`;
}

export function groupIsExpanded(group: ToolGroup, expandedGroupKeys: ReadonlySet<string>): boolean {
  return expandedGroupKeys.has(groupKey(group.category, group.messages)) || group.hasError;
}

export function failedToolCount(messages: ChatMessage[]): number {
  const denied = [
    'user denied tool use',
    'tool disallowed by settings',
    'permission request timed out',
    'permission request cancelled',
  ];
  return messages.reduce((count, message) => {
    if (!message.isToolUse || !message.toolResult?.isError) return count;
    const content = String(message.toolResult.content ?? '').toLowerCase();
    return denied.some((phrase) => content.includes(phrase)) ? count : count + 1;
  }, 0);
}

export function TurnAvatar() {
  const injected = useTurnAvatar();
  return (
    <span className="turn-avatar flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
      {injected ?? <Bot className="size-3.5" />}
    </span>
  );
}

export function FailChip({ count }: { count: number }) {
  const { t } = useTranslation('chat');
  return (
    <span className="turn-chip danger inline-flex items-center gap-0.5 rounded-full bg-red-500/10 px-1.5 py-px text-[10px] font-semibold text-red-700 dark:text-red-400">
      {t('turn.group.failed', { count, defaultValue: '{{count}} 失败' })}
    </span>
  );
}

export function ArchivedChip({ label }: { label: string }) {
  return (
    <span className="turn-chip muted inline-flex items-center rounded-full bg-muted px-1.5 py-px text-[10px] font-semibold text-muted-foreground">
      {label}
    </span>
  );
}

export function InterjectionEntry({ message }: { message: ChatMessage }) {
  const { t } = useTranslation('chat');
  return (
    <div className="turn-interjection relative my-2.5 ml-9 pl-4">
      <span aria-hidden className="absolute left-0 top-0.5 h-[calc(100%-4px)] w-0.5 rounded bg-border-strong/70" />
      <span className="turn-interjection-tag inline-flex items-center rounded bg-primary/10 px-1.5 py-px text-[10px] font-semibold text-primary">
        {t('turn.group.interjection', { defaultValue: '追问' })}
      </span>
      <div dir="auto" className="turn-interjection-bubble mt-1 inline-block max-w-full whitespace-pre-wrap break-words rounded-xl rounded-tl-sm bg-muted px-3 py-1.5 text-[13px] text-foreground">
        {String(message.content || '')}
      </div>
    </div>
  );
}

export interface ToolGroupHeaderProps {
  group: ToolGroup;
  expanded: boolean;
  onToggle: () => void;
  createDiff: (oldStr: string, newStr: string) => DiffLine[];
  onFileOpen?: (filePath: string, diffInfo?: unknown) => void;
  onOpenSession?: (sessionId: string) => void;
  onShowSettings?: () => void;
  autoExpandTools?: boolean;
  showRawParameters?: boolean;
  showThinking?: boolean;
  selectedProject?: Project | null;
  provider?: string;
  getMessageKey: (message: ChatMessage) => string;
  getMessageNeighbors: (message: ChatMessage) => MessageNeighbors;
  MessageRenderer: MessageRenderer;
  suppressTurnEndBar?: boolean;
  lastAssistantBlock: ChatMessage;
  turnEditSummary?: TurnEditSummary;
}

function groupHeaderText(t: (key: string, options?: Record<string, unknown>) => string, category: string, count: number): string {
  switch (category) {
    case 'bash': return t('turn.group.ranCommands', { count, defaultValue: '运行了 {{count}} 条命令' });
    case 'search': return t('turn.group.searched', { count, defaultValue: '搜索了 {{count}} 处' });
    case 'read': return t('turn.group.readFiles', { count, defaultValue: '读取了 {{count}} 个文件' });
    case 'edit': return t('turn.group.editedFiles', { count, defaultValue: '编辑了 {{count}} 个文件' });
    default: return t('turn.group.calledTools', { count, defaultValue: '调用了 {{count}} 次工具' });
  }
}

export function ToolGroupHeader({
  group,
  expanded,
  onToggle,
  createDiff,
  onFileOpen,
  onOpenSession,
  onShowSettings,
  autoExpandTools,
  showRawParameters,
  showThinking,
  selectedProject,
  provider,
  getMessageKey,
  getMessageNeighbors,
  MessageRenderer,
  suppressTurnEndBar = false,
  lastAssistantBlock,
  turnEditSummary,
}: ToolGroupHeaderProps) {
  const { t } = useTranslation('chat');
  const meta = GROUP_META[group.category] ?? GROUP_META.default;
  const failedCount = failedToolCount(group.messages);
  return (
    <div className="turn-tool-group my-1">
      <button
        type="button"
        className="turn-group-head flex w-fit max-w-full items-center gap-1.5 rounded-md px-1 py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
        aria-expanded={expanded}
        onClick={onToggle}
      >
        <span className="text-muted-foreground/80">{meta.icon}</span>
        <span>{groupHeaderText(t, group.category, group.messages.length)}</span>
        <span className="turn-group-count rounded-full bg-muted px-1.5 leading-4 text-[10px] font-semibold text-muted-foreground">{group.messages.length}</span>
        {failedCount > 0 && (
          <span className="turn-group-fail inline-flex items-center rounded-full bg-red-500/10 px-1.5 leading-4 text-[10px] font-semibold text-red-700 dark:text-red-400">
            {t('turn.group.failed', { count: failedCount, defaultValue: '{{count}} 失败' })}
          </span>
        )}
        <ChevronDown className={`size-3 text-muted-foreground/60 transition-transform ${expanded ? 'rotate-180' : ''}`} />
      </button>
      {expanded && (
        <div className="turn-group-body ml-5 mt-0.5 border-l-2 border-border/60 pl-2">
          {group.messages.map((message) => (
            <ToolRow
              key={getMessageKey(message)}
              message={message}
              neighbors={getMessageNeighbors(message)}
              createDiff={createDiff}
              onFileOpen={onFileOpen}
              onOpenSession={onOpenSession}
              onShowSettings={onShowSettings}
              autoExpandTools={autoExpandTools}
              showRawParameters={showRawParameters}
              showThinking={showThinking}
              selectedProject={selectedProject}
              provider={provider}
              MessageRenderer={MessageRenderer}
              suppressTurnEndBar={suppressTurnEndBar}
              turnEditSummary={message === lastAssistantBlock ? turnEditSummary : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ToolRow({
  message,
  neighbors,
  createDiff,
  onFileOpen,
  onOpenSession,
  onShowSettings,
  autoExpandTools,
  showRawParameters,
  showThinking,
  selectedProject,
  provider,
  MessageRenderer,
  suppressTurnEndBar,
  turnEditSummary,
}: {
  message: ChatMessage;
  neighbors: MessageNeighbors;
  createDiff: (oldStr: string, newStr: string) => DiffLine[];
  onFileOpen?: (filePath: string, diffInfo?: unknown) => void;
  onOpenSession?: (sessionId: string) => void;
  onShowSettings?: () => void;
  autoExpandTools?: boolean;
  showRawParameters?: boolean;
  showThinking?: boolean;
  selectedProject?: Project | null;
  provider?: string;
  MessageRenderer: MessageRenderer;
  suppressTurnEndBar?: boolean;
  turnEditSummary?: TurnEditSummary;
}) {
  void autoExpandTools;
  return (
    <MessageRenderer
      message={message}
      prevMessage={neighbors.prevMessage}
      nextMessage={neighbors.nextMessage}
      createDiff={createDiff}
      onFileOpen={onFileOpen}
      onOpenSession={onOpenSession}
      onShowSettings={onShowSettings}
      autoExpandTools={autoExpandTools}
      showRawParameters={showRawParameters}
      showThinking={showThinking}
      selectedProject={selectedProject}
      provider={provider ?? 'claude'}
      turnEditSummary={turnEditSummary}
      suppressTurnEndBar={suppressTurnEndBar}
    />
  );
}
