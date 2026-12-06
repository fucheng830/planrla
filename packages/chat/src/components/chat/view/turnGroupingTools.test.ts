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

// Adjacent tool grouping.
test('adjacent Bash and exec calls form one bash group', async () => {
  const { groupToolRuns } = await getGrouping();
  const groups = groupToolRuns([tool('Bash'), tool('exec')]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.category, 'bash');
  assert.equal(groups[0]?.messages.length, 2);
});

test('adjacent search and read calls remain separate category groups', async () => {
  const { groupToolRuns } = await getGrouping();
  const groups = groupToolRuns([tool('Grep'), tool('Read')]);
  assert.deepEqual(groups.map((group) => group.category), ['search', 'read']);
});

test('non-adjacent equal categories are not merged across another category', async () => {
  const { groupToolRuns } = await getGrouping();
  const groups = groupToolRuns([tool('Bash'), tool('Read'), tool('Bash')]);
  assert.deepEqual(groups.map((group) => group.category), ['bash', 'read', 'bash']);
  assert.ok(groups.every((group) => group.messages.length === 1));
});

test('Read tool calls group under the read category', async () => {
  const { groupToolRuns } = await getGrouping();
  assert.equal(groupToolRuns([tool('Read'), tool('Read')])[0]?.category, 'read');
});

test('task todo plan agent question and default tools remain one-line groups', async () => {
  const { groupToolRuns } = await getGrouping();
  const groups = groupToolRuns([
    tool('TaskCreate'), tool('TodoWrite'), tool('ExitPlanMode'), tool('Task'),
    tool('AskUserQuestion'), tool('mcp__example__search'),
  ]);
  assert.equal(groups.length, 6);
  assert.ok(groups.every((group) => group.messages.length === 1));
});

test('a non-tool assistant block flushes a tool run', async () => {
  const { groupToolRuns } = await getGrouping();
  const groups = groupToolRuns([tool('Bash'), text('中间文字'), tool('Bash')]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0]?.messages.length, 1);
  assert.equal(groups[1]?.messages.length, 1);
});

test('interjection breaks adjacent tool groups without losing either group', async () => {
  const start = user();
  const firstTool = tool('Bash');
  const followup = user('再跑一条');
  const secondTool = tool('Bash');
  const firstToolTime = Date.parse(String(firstTool.timestamp));
  const turns = await build([start, firstTool, followup, secondTool], {
    isProcessing: true,
    processingStartedAtMs: firstToolTime,
  });
  const groups = turns[0]?.items.filter((item) => item.kind === 'toolGroup');
  assert.equal(groups?.length, 2);
  assert.ok(turns[0]?.items.some((item) => item.kind === 'interjection'));
});

test('failed tool call marks its adjacent group as failed and default open', async () => {
  const { groupToolRuns } = await getGrouping();
  const groups = groupToolRuns([tool('Bash'), failedTool('Bash')]);
  assert.equal(groups[0]?.hasError, true);
  assert.equal(groups[0]?.defaultOpen, true);
});

test('successful tool group has no failure state', async () => {
  const { groupToolRuns } = await getGrouping();
  const groups = groupToolRuns([tool('Bash'), tool('Bash')]);
  assert.equal(groups[0]?.hasError, false);
  assert.equal(groups[0]?.defaultOpen, false);
});

test('permission denial is not counted as a failed tool call', async () => {
  const { groupToolRuns } = await getGrouping();
  const groups = groupToolRuns([failedTool('Bash', 'user denied tool use')]);
  assert.equal(groups[0]?.hasError, false);
});

test('permission timeout and cancellation are not counted as failed tool calls', async () => {
  const { groupToolRuns } = await getGrouping();
  const denied = groupToolRuns([
    failedTool('Bash', 'permission request timed out'),
    failedTool('Bash', 'permission request cancelled'),
  ]);
  assert.equal(denied.length, 1);
  assert.equal(denied[0]?.hasError, false);
});

test('failed tool state is reflected on the turn header', async () => {
  const turns = await build([user(), failedTool('Bash'), reply()]);
  assert.equal(turns[0]?.hasError, true);
  assert.equal((await build([user(), tool('Bash'), reply()]))[0]?.hasError, false);
});

test('every non-groupable tool stays a separate single-message group', async () => {
  const { groupToolRuns } = await getGrouping();
  const tools = [tool('Task'), tool('Task'), tool('AskUserQuestion')];
  const groups = groupToolRuns(tools);
  assert.equal(groups.length, 3);
  assert.ok(groups.every((group) => group.messages.length === 1));
});

// Gray rollout and time calculations.
test('fold threshold is six and only turns with more than six blocks are foldable', async () => {
  const { TURN_FOLD_MIN_BLOCKS } = await getGrouping();
  assert.equal(TURN_FOLD_MIN_BLOCKS, 6);
  const exactlySix = await build([user(), ...assistantBlocks().slice(0, 6)]);
  const seven = await build([user(), ...assistantBlocks()]);
  assert.equal(exactlySix[0]?.turnFoldable, false);
  assert.equal(seven[0]?.turnFoldable, true);
});

test('processing turns never enable full-turn folding', async () => {
  const turns = await build([user(), ...assistantBlocks()], {
    isProcessing: true,
    processingStartedAtMs: Date.now() - 1000,
  });
  assert.equal(turns[0]?.isProcessing, true);
  assert.equal(turns[0]?.turnFoldable, false);
});

test('interjection user messages do not inflate assistant block threshold', async () => {
  const blocks = assistantBlocks().slice(0, 6);
  const first = blocks[0]!;
  const turns = await build([user(), first, user('追问'), ...blocks.slice(1), reply()], {
    isProcessing: true,
    processingStartedAtMs: Date.parse(String(first.timestamp)),
  });
  assert.equal(turns[0]?.blocks.length, 7);
  assert.equal(turns[0]?.turnFoldable, false);
});

test('work duration is last assistant timestamp minus start user timestamp', async () => {
  const start = user();
  start.timestamp = '2026-12-06T10:00:00.000Z';
  const answer = reply();
  answer.timestamp = '2026-12-06T10:02:14.000Z';
  const turns = await build([start, answer]);
  assert.equal(turns[0]?.workDurationMs, 134000);
});

test('missing or invalid assistant timestamps yield no work duration', async () => {
  const start = user();
  const answer = reply();
  answer.timestamp = 'invalid';
  const turns = await build([start, answer]);
  assert.equal(turns[0]?.workDurationMs, null);
});

test('out-of-order assistant timestamps use the maximum wall-clock endpoint', async () => {
  const start = user();
  start.timestamp = '2026-12-06T10:00:00.000Z';
  const first = reply();
  first.timestamp = '2026-12-06T10:01:00.000Z';
  const later = reply();
  later.timestamp = '2026-12-06T10:03:00.000Z';
  const outOfOrder = reply();
  outOfOrder.timestamp = '2026-12-06T10:02:00.000Z';
  const turns = await build([start, first, later, outOfOrder]);
  assert.equal(turns[0]?.workDurationMs, 180000);
});

test('invalid timestamps do not produce a negative work duration', async () => {
  const start = user();
  start.timestamp = '2026-12-06T10:03:00.000Z';
  const answer = reply();
  answer.timestamp = '2026-12-06T10:02:00.000Z';
  const turns = await build([start, answer]);
  assert.equal(turns[0]?.workDurationMs, 0);
});

test('getTurnEndTimestamp returns the last assistant block rather than the user start', async () => {
  const { getTurnEndTimestamp } = await getGrouping();
  const start = user();
  start.timestamp = '2026-12-06T10:00:00.000Z';
  const first = text();
  first.timestamp = '2026-12-06T10:01:00.000Z';
  const last = reply();
  last.timestamp = '2026-12-06T10:02:00.000Z';
  const turn = (await build([start, first, last]))[0]!;
  assert.equal(getTurnEndTimestamp(turn), last.timestamp);
});

test('turnShouldFold is true only when enabled, foldable, and not expanded', async () => {
  const { turnShouldFold } = await getGrouping();
  const turn = (await build([user(), ...assistantBlocks()]))[0]!;
  assert.equal(turnShouldFold(turn, { foldEnabled: true, expandedIds: new Set() }), true);
  assert.equal(turnShouldFold(turn, { foldEnabled: true, expandedIds: new Set([turn.id]) }), false);
});

test('short and processing turns cannot be folded even when manually collapsed', async () => {
  const { turnShouldFold } = await getGrouping();
  const short = (await build([user(), reply()]))[0]!;
  const processing = (await build([user(), ...assistantBlocks()], {
    isProcessing: true,
    processingStartedAtMs: Date.now() - 1000,
  }))[0]!;
  assert.equal(turnShouldFold(short, { foldEnabled: true, expandedIds: new Set() }), false);
  assert.equal(turnShouldFold(processing, { foldEnabled: true, expandedIds: new Set() }), false);
});

test('fold feature-off overrides a manually foldable turn', async () => {
  const { turnShouldFold } = await getGrouping();
  const turn = (await build([user(), ...assistantBlocks()]))[0]!;
  assert.equal(turnShouldFold(turn, { foldEnabled: false, expandedIds: new Set() }), false);
});

// PaneRow mapping is a separate virtual row for each user and assistant turn.
test('PaneRow keeps the start user raw and groups assistant blocks in one turn row', async () => {
  const { buildTurns, buildPaneRows } = await getGrouping();
  const start = user('问题');
  const answerOne = text('说明');
  const answerTwo = reply('结束');
  const messages = [start, answerOne, answerTwo];
  const rows = buildPaneRows(messages, buildTurns(messages, { isProcessing: false }), true);
  assert.deepEqual(rows.map((row) => row.kind), ['raw', 'turn']);
  assert.equal(rows[0]?.kind === 'raw' ? rows[0].message : null, start);
  assert.equal(rows[1]?.kind === 'turn' ? rows[1].turn.blocks.length : 0, 2);
});

test('PaneRow preserves compact and error terminators as raw rows', async () => {
  const { buildTurns, buildPaneRows } = await getGrouping();
  const start = user();
  const answer = reply();
  const compact = msg({ type: 'assistant', isCompactSummary: true, content: 'compact' });
  const error = msg({ type: 'error', content: 'failed' });
  const messages = [start, answer, compact, error];
  const rows = buildPaneRows(messages, buildTurns(messages, { isProcessing: false }), true);
  for (const special of [compact, error]) {
    assert.ok(rows.some((row) => row.kind === 'raw' && row.message === special));
  }
});

test('feature-off PaneRows are a one-to-one raw mapping of visible messages', async () => {
  const { buildTurns, buildPaneRows } = await getGrouping();
  const messages = [user(), reply(), msg({ type: 'error', content: 'e' })];
  const rows = buildPaneRows(messages, buildTurns(messages, { isProcessing: false }), false);
  assert.deepEqual(rows.map((row) => row.kind), ['raw', 'raw', 'raw']);
  assert.deepEqual(rows.map((row) => row.kind === 'raw' ? row.message : null), messages);
});

test('trailing unanswered user remains raw instead of being swallowed by the preceding turn', async () => {
  const { buildTurns, buildPaneRows } = await getGrouping();
  const start = user('已回答问题');
  const answer = reply('完成');
  const pending = user('还未回答');
  const messages = [start, answer, pending];
  const rows = buildPaneRows(messages, buildTurns(messages, { isProcessing: false }), true);
  const lastRow = rows.at(-1);
  assert.equal(lastRow?.kind, 'raw');
  assert.equal(lastRow?.kind === 'raw' ? lastRow.message : null, pending);
});

test('PaneRow turn range includes live interjection messages exactly once', async () => {
  const { buildTurns, buildPaneRows } = await getGrouping();
  const start = user();
  const first = text();
  const followup = user('追问');
  const last = reply();
  const messages = [start, first, followup, last];
  const rows = buildPaneRows(messages, buildTurns(messages, {
    isProcessing: true,
    processingStartedAtMs: Date.parse(String(first.timestamp)),
  }), true);
  assert.deepEqual(rows.map((row) => row.kind), ['raw', 'turn']);
  const turn = rows[1]?.kind === 'turn' ? rows[1].turn : null;
  assert.ok(turn?.items.some((item) => item.kind === 'interjection' && item.message === followup));
  assert.equal(turn?.endIndexExclusive, messages.length);
});
