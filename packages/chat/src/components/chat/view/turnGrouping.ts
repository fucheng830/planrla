import type { ChatMessage } from '../types/types';
import { getToolCategory } from '../tools/toolCategory';

export const TURN_FOLD_MIN_BLOCKS = 6;

const GROUPABLE_CATEGORIES = new Set(['bash', 'search', 'read', 'edit']);
const DENIAL_MESSAGES = [
  'user denied tool use',
  'tool disallowed by settings',
  'permission request timed out',
  'permission request cancelled',
];

export interface TurnBuildOptions {
  isProcessing: boolean;
  /** Client-clock start of the currently processing run. */
  processingStartedAtMs?: number;
  /** Ephemeral terminal signal from the current session's latest complete frame. */
  lastRunAborted?: boolean;
}

export interface ToolGroup {
  category: string;
  messages: ChatMessage[];
  hasError: boolean;
  defaultOpen: boolean;
}

export type TurnItem =
  | { kind: 'block'; message: ChatMessage }
  | { kind: 'toolGroup'; group: ToolGroup }
  | { kind: 'interjection'; message: ChatMessage };

type TurnEntry =
  | { kind: 'message'; message: ChatMessage }
  | { kind: 'interjection'; message: ChatMessage };

export interface Turn {
  id: string;
  userMessage: ChatMessage;
  blocks: ChatMessage[];
  items: TurnItem[];
  workDurationMs: number | null;
  hasError: boolean;
  isProcessing: boolean;
  isArchived: boolean;
  turnFoldable: boolean;
  /** Inclusive start row in the source message array. */
  startIndex: number;
  /** First source row after this turn; used to build indivisible virtual rows. */
  endIndexExclusive: number;
  /** Source row index of the last assistant block. */
  lastAssistantIndex: number;
}

export type PaneRow =
  | { kind: 'raw'; message: ChatMessage; messageIndex: number }
  | { kind: 'turn'; turn: Turn };

function toMs(timestamp: ChatMessage['timestamp']): number | null {
  const value = new Date(timestamp as string | number).getTime();
  return Number.isFinite(value) ? value : null;
}

function timestampKey(message: ChatMessage): string {
  const time = toMs(message.timestamp);
  return time === null ? '' : String(time);
}

function turnId(userMessage: ChatMessage, blockCount: number): string {
  const id = userMessage.id;
  const identity = typeof id === 'string' && id.length > 0
    ? id
    : timestampKey(userMessage) || String(userMessage.content ?? 'turn');
  return `turn-${identity}-${blockCount}`;
}

function isFailedToolCall(message: ChatMessage): boolean {
  if (!message.isToolUse || !message.toolResult?.isError) return false;
  const content = String(message.toolResult.content ?? '').toLowerCase().trim();
  return !DENIAL_MESSAGES.some((denial) => content.includes(denial));
}

function flushToolRun(messages: ChatMessage[], groups: ToolGroup[]): void {
  if (messages.length === 0) return;
  const category = getToolCategory(messages[0]?.toolName || 'UnknownTool');
  const hasError = messages.some(isFailedToolCall);
  groups.push({
    category,
    messages: [...messages],
    hasError,
    defaultOpen: hasError,
  });
  messages.length = 0;
}

/** Merge adjacent groupable tool calls; non-groupable tool categories stay one-line. */
export function groupToolRuns(messages: ChatMessage[]): ToolGroup[] {
  const groups: ToolGroup[] = [];
  let currentCategory: string | null = null;
  let currentMessages: ChatMessage[] = [];

  const flush = () => {
    flushToolRun(currentMessages, groups);
    currentCategory = null;
  };

  for (const message of messages) {
    if (!message.isToolUse) {
      flush();
      continue;
    }

    const category = getToolCategory(message.toolName || 'UnknownTool');
    if (!GROUPABLE_CATEGORIES.has(category)) {
      flush();
      const hasError = isFailedToolCall(message);
      groups.push({ category, messages: [message], hasError, defaultOpen: hasError });
      continue;
    }

    if (currentCategory !== category) {
      flush();
      currentCategory = category;
    }
    currentMessages.push(message);
  }

  flush();
  return groups;
}

function buildItems(entries: TurnEntry[]): TurnItem[] {
  const items: TurnItem[] = [];
  let toolRun: ChatMessage[] = [];
  let toolRunCategory: string | null = null;

  const flush = () => {
    if (toolRun.length === 0) return;
    for (const group of groupToolRuns(toolRun)) items.push({ kind: 'toolGroup', group });
    toolRun = [];
    toolRunCategory = null;
  };

  for (const entry of entries) {
    if (entry.kind === 'interjection') {
      flush();
      items.push({ kind: 'interjection', message: entry.message });
      continue;
    }

    if (entry.message.isToolUse) {
      const category = getToolCategory(entry.message.toolName || 'UnknownTool');
      if (!GROUPABLE_CATEGORIES.has(category)) {
        flush();
        for (const group of groupToolRuns([entry.message])) items.push({ kind: 'toolGroup', group });
        continue;
      }
      if (toolRunCategory !== null && toolRunCategory !== category) flush();
      toolRunCategory = category;
      toolRun.push(entry.message);
      continue;
    }

    flush();
    items.push({ kind: 'block', message: entry.message });
  }

  flush();
  return items;
}

interface CurrentTurn {
  userMessage: ChatMessage;
  startIndex: number;
  entries: TurnEntry[];
  blocks: ChatMessage[];
  lastAssistantIndex: number;
}

function hasLiveAssistantBlock(current: CurrentTurn, options: TurnBuildOptions): boolean {
  if (!options.isProcessing || options.lastRunAborted) return false;
  if (typeof options.processingStartedAtMs !== 'number' || !Number.isFinite(options.processingStartedAtMs)) {
    return false;
  }
  const lastBlock = current.blocks.at(-1);
  if (!lastBlock) return false;
  const lastBlockMs = toMs(lastBlock.timestamp);
  return lastBlockMs !== null && lastBlockMs >= options.processingStartedAtMs;
}

/**
 * Derive turns from the currently visible transcript. Recap is deliberately
 * not consulted: Planrla history has no recap contract, so only a live run can
 * identify an interjection, and only after that run has emitted an assistant
 * block. A current-run start timestamp prevents its first user prompt from
 * merging into the previous completed turn.
 */
export function buildTurns(messages: ChatMessage[], options: TurnBuildOptions): Turn[] {
  const turns: Turn[] = [];
  const state: { current: CurrentTurn | null } = { current: null };

  const flush = (endIndexExclusive: number, archived = false) => {
    const current = state.current;
    if (!current || current.blocks.length === 0) {
      state.current = null;
      return;
    }

    const startMs = toMs(current.userMessage.timestamp);
    const lastMs = current.blocks.reduce<number | null>((maximum, message) => {
      const value = toMs(message.timestamp);
      if (value === null) return maximum;
      return maximum === null || value > maximum ? value : maximum;
    }, null);

    turns.push({
      id: turnId(current.userMessage, current.blocks.length),
      userMessage: current.userMessage,
      blocks: current.blocks,
      items: buildItems(current.entries),
      workDurationMs: startMs !== null && lastMs !== null ? Math.max(0, lastMs - startMs) : null,
      hasError: current.blocks.some(isFailedToolCall),
      isProcessing: false,
      isArchived: archived,
      turnFoldable: false,
      startIndex: current.startIndex,
      endIndexExclusive,
      lastAssistantIndex: current.lastAssistantIndex,
    });
    state.current = null;
  };

  const startTurn = (message: ChatMessage, index: number) => {
    state.current = {
      userMessage: message,
      startIndex: index,
      entries: [],
      blocks: [],
      lastAssistantIndex: index,
    };
  };

  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];

    if (message.type === 'error' || message.isCompactSummary) {
      flush(index, Boolean(message.isCompactSummary));
      continue;
    }

    // Keep task notifications as their own MessageComponent item inside an
    // active turn; without a turn they stay raw through buildPaneRows.
    if (message.isTaskNotification) {
      const active = state.current;
      if (active) active.entries.push({ kind: 'message', message });
      continue;
    }

    // Keep the REQ-071 trigger card raw, but let it anchor the assistant turn
    // that answers its prompt just like an ordinary user bubble does.
    if (message.type === 'cron-trigger') {
      flush(index);
      startTurn(message, index);
      continue;
    }

    if (message.type === 'user') {
      const active = state.current;
      if (active && active.blocks.length > 0 && hasLiveAssistantBlock(active, options)) {
        active.entries.push({ kind: 'interjection', message });
        continue;
      }
      flush(index);
      startTurn(message, index);
      continue;
    }

    if (message.type === 'assistant') {
      const active = state.current;
      if (active) {
        active.entries.push({ kind: 'message', message });
        active.blocks.push(message);
        active.lastAssistantIndex = index;
      }
      continue;
    }

    // Legacy tool rows and any other special message types remain independent.
    flush(index);
  }

  const active = state.current;
  const activeStartIndex = options.isProcessing && !options.lastRunAborted && active?.blocks.length
    ? active.startIndex
    : null;
  flush(messages.length);

  if (activeStartIndex !== null) {
    const activeTurn = turns.find((turn) => turn.startIndex === activeStartIndex);
    if (activeTurn) activeTurn.isProcessing = true;
  }

  for (const turn of turns) {
    turn.turnFoldable = !turn.isProcessing && turn.blocks.length > TURN_FOLD_MIN_BLOCKS;
  }
  return turns;
}

/**
 * Build indivisible virtual rows. The start prompt remains a raw row so folding
 * an assistant response never hides the user's original request.
 */
export function buildPaneRows(messages: ChatMessage[], turns: Turn[], foldEnabled: boolean): PaneRow[] {
  if (!foldEnabled || turns.length === 0) {
    return messages.map((message, messageIndex) => ({ kind: 'raw', message, messageIndex }));
  }

  const turnAtIndex = new Map<number, Turn>();
  for (const turn of turns) turnAtIndex.set(turn.startIndex, turn);

  const rows: PaneRow[] = [];
  let index = 0;
  while (index < messages.length) {
    const turn = turnAtIndex.get(index);
    if (!turn) {
      rows.push({ kind: 'raw', message: messages[index], messageIndex: index });
      index += 1;
      continue;
    }

    rows.push({ kind: 'raw', message: messages[index], messageIndex: index });
    rows.push({ kind: 'turn', turn });
    index = Math.max(index + 1, turn.endIndexExclusive);
  }
  return rows;
}

/** Stable, collision-free VList keys for the prompt row and its turn wrapper. */
export function getPaneRowKey(row: PaneRow, getMessageKey: (message: ChatMessage) => string): string {
  return row.kind === 'turn'
    ? `turn-${getMessageKey(row.turn.userMessage)}`
    : getMessageKey(row.message);
}

export function getTurnEndTimestamp(turn: Turn): ChatMessage['timestamp'] {
  return turn.blocks.at(-1)?.timestamp ?? turn.userMessage.timestamp;
}

export function turnShouldFold(
  turn: Turn,
  options: { foldEnabled: boolean; expandedIds: ReadonlySet<string> },
): boolean {
  if (!options.foldEnabled || !turn.turnFoldable) return false;
  return !options.expandedIds.has(turn.id);
}
