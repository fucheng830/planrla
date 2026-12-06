import assert from 'node:assert/strict';
import test from 'node:test';

import type { ChatMessage } from '../types/types';
import * as turnGrouping from './turnGrouping';

type TurnBuildOptions = {
  isProcessing: boolean;
  processingStartedAtMs?: number;
  lastRunAborted?: boolean;
};
type ToolGroup = {
  category: string;
  messages: ChatMessage[];
  hasError: boolean;
  defaultOpen: boolean;
};
type TurnItem =
  | { kind: 'block'; message: ChatMessage }
  | { kind: 'toolGroup'; group: ToolGroup }
  | { kind: 'interjection'; message: ChatMessage };
type Turn = {
  id: string;
  userMessage: ChatMessage;
  blocks: ChatMessage[];
  items: TurnItem[];
  workDurationMs: number | null;
  hasError: boolean;
  isProcessing: boolean;
  isArchived: boolean;
  turnFoldable: boolean;
  startIndex: number;
  endIndexExclusive: number;
  lastAssistantIndex: number;
};
type PaneRow =
  | { kind: 'raw'; message: ChatMessage; messageIndex: number }
  | { kind: 'turn'; turn: Turn };
type GroupingModule = {
  TURN_FOLD_MIN_BLOCKS: number;
  buildTurns: (messages: ChatMessage[], options: TurnBuildOptions) => Turn[];
  buildPaneRows: (messages: ChatMessage[], turns: Turn[], foldEnabled: boolean) => PaneRow[];
  groupToolRuns: (messages: ChatMessage[]) => ToolGroup[];
  turnShouldFold: (turn: Turn, options: { foldEnabled: boolean; expandedIds: ReadonlySet<string> }) => boolean;
  getTurnEndTimestamp: (turn: Turn) => ChatMessage['timestamp'];
  getPaneRowKey: (row: PaneRow, getMessageKey: (message: ChatMessage) => string) => string;
};

async function getGrouping(): Promise<GroupingModule> {
  return turnGrouping as unknown as GroupingModule;
}

let sequence = 0;
function msg(overrides: Partial<ChatMessage> & { type: string }): ChatMessage {
  sequence += 1;
  const timestamp = new Date(Date.UTC(2026, 11, 6, 10, 0, sequence)).toISOString();
  return { content: `m${sequence}`, timestamp, ...overrides } as ChatMessage;
}

const user = (content = '问题') => msg({ type: 'user', content });
const text = (content = '说明') => msg({ type: 'assistant', content });
const reply = (content = '最终回复') => msg({ type: 'assistant', content });
const thinking = () => msg({ type: 'assistant', isThinking: true, content: '思考' });
const tool = (toolName: string, overrides: Partial<ChatMessage> = {}) => msg({
  type: 'assistant',
  isToolUse: true,
  toolName,
  toolId: `tool-${toolName}-${sequence + 1}`,
  toolInput: JSON.stringify({ command: 'ls' }),
  ...overrides,
});
const failedTool = (toolName = 'Bash', content = 'command failed') => tool(toolName, {
  toolResult: { content, isError: true },
});
const build = async (messages: ChatMessage[], options: TurnBuildOptions = { isProcessing: false }) => {
  const { buildTurns } = await getGrouping();
  return buildTurns(messages, options);
};
const assistantBlocks = () => [
  text('开场'), tool('Bash'), tool('Bash'), tool('Read'), thinking(), reply('完成'), tool('Edit'),
];

// Turn boundaries and special rows (ported from the 38 wanxiang pure-function cases).
test('one user and its assistant blocks form one turn', async () => {
  const start = user();
  const first = text();
  const last = reply();
  const turns = await build([start, first, last]);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].userMessage, start);
  assert.deepEqual(turns[0].blocks, [first, last]);
  assert.equal(turns[0].isProcessing, false);
});

test('user without assistant blocks remains a raw row, not a turn', async () => {
  const { buildTurns, buildPaneRows } = await getGrouping();
  const pending = user('等待响应');
  const turns = buildTurns([pending], { isProcessing: false });
  assert.deepEqual(turns, []);
  assert.deepEqual(buildPaneRows([pending], turns, true).map((row) => row.kind), ['raw']);
});

test('a following user starts a separate completed turn', async () => {
  const firstUser = user('问题一');
  const firstReply = reply('回答一');
  const secondUser = user('问题二');
  const secondReply = reply('回答二');
  const turns = await build([firstUser, firstReply, secondUser, secondReply]);
  assert.equal(turns.length, 2);
  assert.equal(turns[0].userMessage, firstUser);
  assert.deepEqual(turns[0].blocks, [firstReply]);
  assert.equal(turns[1].userMessage, secondUser);
  assert.deepEqual(turns[1].blocks, [secondReply]);
});

test('error ends the current turn and stays outside turn blocks', async () => {
  const start = user();
  const answer = text();
  const error = msg({ type: 'error', content: 'boom' });
  const turns = await build([start, answer, error]);
  assert.equal(turns.length, 1);
  assert.deepEqual(turns[0].blocks, [answer]);
  assert.equal(turns[0].endIndexExclusive, 2);
});

test('compact summary ends and archives the preceding turn but remains raw', async () => {
  const { buildTurns, buildPaneRows } = await getGrouping();
  const start = user();
  const answer = reply();
  const compact = msg({ type: 'assistant', isCompactSummary: true, content: '压缩摘要' });
  const nextUser = user('压缩后提问');
  const nextAnswer = reply('新回答');
  const messages = [start, answer, compact, nextUser, nextAnswer];
  const turns = buildTurns(messages, { isProcessing: false });
  assert.equal(turns.length, 2);
  assert.equal(turns[0].isArchived, true);
  assert.equal(turns[1].isArchived, false);
  const rows = buildPaneRows(messages, turns, true);
  assert.ok(rows.some((row) => row.kind === 'raw' && row.message === compact));
});

test('task notification stays a single item without terminating its active turn', async () => {
  const { buildTurns, buildPaneRows } = await getGrouping();
  const firstUser = user('开始');
  const firstReply = reply('第一段');
  const notification = msg({ type: 'user', isTaskNotification: true, content: '后台任务完成' });
  const nextReply = reply('后续文本');
  const messages = [firstUser, firstReply, notification, nextReply];
  const turns = buildTurns(messages, { isProcessing: false });
  const rows = buildPaneRows(messages, turns, true);
  assert.equal(turns.length, 1);
  assert.deepEqual(turns[0]?.blocks, [firstReply, nextReply]);
  assert.ok(turns[0]?.items.some((item) => item.kind === 'block' && item.message === notification));
  assert.deepEqual(rows.map((row) => row.kind), ['raw', 'turn']);
});

test('cron-trigger remains a raw start row while its assistant response forms a turn', async () => {
  const { buildTurns, buildPaneRows } = await getGrouping();
  const trigger = msg({ type: 'cron-trigger', content: '定时 prompt' });
  const answer = reply('任务结果');
  const messages = [trigger, answer];
  const turns = buildTurns(messages, { isProcessing: false });
  const rows = buildPaneRows(messages, turns, true);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].userMessage, trigger);
  assert.deepEqual(rows.map((row) => row.kind), ['raw', 'turn']);
  assert.equal(rows[0]?.kind === 'raw' ? rows[0].message : null, trigger);
});

test('orphan assistant rows are not synthesized into a turn', async () => {
  const { buildTurns, buildPaneRows } = await getGrouping();
  const orphan = reply('无用户起点');
  const turns = buildTurns([orphan], { isProcessing: false });
  const rows = buildPaneRows([orphan], turns, true);
  assert.deepEqual(turns, []);
  assert.deepEqual(rows.map((row) => row.kind), ['raw']);
});

test('cron-trigger without an assistant response remains a standalone raw card', async () => {
  const { buildTurns, buildPaneRows } = await getGrouping();
  const trigger = msg({ type: 'cron-trigger', content: '定时 prompt' });
  const rows = buildPaneRows([trigger], buildTurns([trigger], { isProcessing: false }), true);
  assert.deepEqual(rows.map((row) => row.kind), ['raw']);
});

// Planrla fallback: no recap field, so only an active run may classify a follow-up.
test('historical messages without recap always split users into separate turns', async () => {
  const start = user('旧问题');
  const beforeFollowup = text('历史回复');
  const followup = user('历史中的下一问');
  const afterFollowup = reply('后续回答');
  const turns = await build([start, beforeFollowup, followup, afterFollowup], { isProcessing: false });
  assert.equal(turns.length, 2);
  assert.ok(!turns[0]?.items.some((item) => item.kind === 'interjection'));
  assert.equal(turns[1]?.userMessage, followup);
});

test('processing user between current-run assistant blocks is an interjection', async () => {
  const start = user('当前问题');
  const first = text('运行中回复');
  const followup = user('追问');
  const second = reply('追问答复');
  const startedAt = Date.parse(String(first.timestamp));
  const turns = await build([start, first, followup, second], { isProcessing: true, processingStartedAtMs: startedAt });
  assert.equal(turns.length, 1);
  assert.equal(turns[0]?.userMessage, start);
  assert.ok(turns[0]?.items.some((item) => item.kind === 'interjection' && item.message === followup));
});

test('first user of a new run does not merge with a prior assistant turn', async () => {
  const firstUser = user('上一轮');
  const previousAssistant = reply('已完成');
  const runStart = Date.parse(String(previousAssistant.timestamp)) + 10_000;
  const newUser = user('新一轮');
  const currentAssistant = reply('处理中');
  const turns = await build([firstUser, previousAssistant, newUser, currentAssistant], {
    isProcessing: true,
    processingStartedAtMs: runStart,
  });
  assert.equal(turns.length, 2);
  assert.equal(turns[1]?.userMessage, newUser);
  assert.equal(turns[1]?.isProcessing, true);
});

test('processing with a pending new user does not mark the previous turn as active', async () => {
  const previousUser = user('上一轮');
  const previousReply = reply('已完成');
  const pendingUser = user('刚发出还没回复');
  const turns = await build([previousUser, previousReply, pendingUser], {
    isProcessing: true,
    processingStartedAtMs: Date.parse(String(pendingUser.timestamp)),
  });
  assert.equal(turns.length, 1);
  assert.equal(turns[0]?.isProcessing, false);
});

test('assistant timestamp at the run start boundary permits a live follow-up', async () => {
  const start = user();
  const first = text();
  const startedAt = Date.parse(String(first.timestamp));
  const followup = user('追问');
  const last = reply();
  const turns = await build([start, first, followup, last], { isProcessing: true, processingStartedAtMs: startedAt });
  assert.equal(turns.length, 1);
  assert.ok(turns[0]?.items.some((item) => item.kind === 'interjection'));
});

test('missing processing start timestamp conservatively starts a new turn', async () => {
  const start = user();
  const first = text();
  const followup = user('时间不可判定');
  const last = reply();
  const turns = await build([start, first, followup, last], { isProcessing: true });
  assert.equal(turns.length, 2);
  assert.equal(turns[1]?.userMessage, followup);
});

test('invalid assistant timestamp does not guess an interjection boundary', async () => {
  const start = user();
  const first = text();
  first.timestamp = 'invalid';
  const followup = user('时间无效');
  const last = reply();
  const turns = await build([start, first, followup, last], {
    isProcessing: true,
    processingStartedAtMs: Date.now() - 1000,
  });
  assert.equal(turns.length, 2);
});

test('aborted run marker forces a new turn even while processing is stale', async () => {
  const start = user();
  const first = text();
  const followup = user('停止后再次提问');
  const last = reply();
  const turns = await build([start, first, followup, last], {
    isProcessing: true,
    processingStartedAtMs: Date.parse(String(first.timestamp)),
    lastRunAborted: true,
  });
  assert.equal(turns.length, 2);
  assert.equal(turns[1]?.userMessage, followup);
});

test('follow-up before any current-run assistant output starts a new turn', async () => {
  const start = user('之前');
  const oldReply = reply('上一轮');
  const runStart = Date.parse(String(oldReply.timestamp)) + 20_000;
  const newUser = user('本轮首条');
  const newReply = reply('本轮首答');
  const turns = await build([start, oldReply, newUser, newReply], { isProcessing: true, processingStartedAtMs: runStart });
  assert.equal(turns.length, 2);
  assert.equal(turns[1]?.userMessage, newUser);
});

test('live interjection content stays in source order around assistant blocks', async () => {
  const start = user('开始');
  const first = text('先做第一步');
  const followup = user('再补充一个要求');
  const second = reply('收到补充');
  const startedAt = Date.parse(String(first.timestamp));
  const turns = await build([start, first, followup, second], { isProcessing: true, processingStartedAtMs: startedAt });
  assert.deepEqual(turns[0]?.items.map((item) => item.kind), ['block', 'interjection', 'block']);
});

test('a final live user interjection is retained even before another assistant block arrives', async () => {
  const start = user();
  const first = text();
  const followup = user('仍在输入区发来的追问');
  const turns = await build([start, first, followup], {
    isProcessing: true,
    processingStartedAtMs: Date.parse(String(first.timestamp)),
  });
  assert.equal(turns.length, 1);
  assert.ok(turns[0]?.items.some((item) => item.kind === 'interjection' && item.message === followup));
});

test('PaneRow prompt and turn wrapper keys are distinct', async () => {
  const { buildTurns, buildPaneRows, getPaneRowKey } = await getGrouping();
  const messages = [user(), text(), reply()];
  const rows = buildPaneRows(messages, buildTurns(messages, { isProcessing: false }), true);
  const keys = rows.map((row) => getPaneRowKey(row, (message) => String(messages.indexOf(message))));
  assert.equal(new Set(keys).size, keys.length);
});
