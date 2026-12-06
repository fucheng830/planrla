import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';

import type { ChatMessage } from '../../types/types';
import { buildTurns } from '../turnGrouping';
import { TurnAvatarContext } from '../turnAvatarContext';

const i18nReady = i18next.use(initReactI18next).init({
  lng: 'zh-CN',
  fallbackLng: 'zh-CN',
  resources: {
    'zh-CN': {
      chat: {
        translation: {
          turn: {
            header: {
              workingNow: '工作中', worked: '工作了', awaitingAnswer: '待你回答', archived: '已归档',
            },
            group: {
              ranCommands: '运行了 {{count}} 条命令', searched: '搜索了 {{count}} 处',
              readFiles: '读取了 {{count}} 个文件', editedFiles: '编辑了 {{count}} 个文件',
              calledTools: '调用了 {{count}} 次工具', failed: '{{count}} 失败', interjection: '追问',
            },
          },
          claudeStatus: { controls: { stopGeneration: '停止' } },
          messageActions: { forkFromHere: '从此处分支新对话' },
          copyMessage: { copy: '复制' },
        },
      },
    },
  },
  react: { useSuspense: false },
});

type Turn = ReturnType<typeof buildTurns>[number];
type TurnContainerModule = {
  TurnContainer: React.ComponentType<Record<string, unknown>>;
};

const containerModulePromise: Promise<TurnContainerModule | null> = import(
  new URL('./TurnContainer.tsx', import.meta.url).href
).then((module) => module as unknown as TurnContainerModule).catch(() => null);

async function getContainer(): Promise<TurnContainerModule> {
  await i18nReady;
  const module = await containerModulePromise;
  if (!module) throw new Error('TurnContainer module failed to load');
  assert.ok(module.TurnContainer, 'TurnContainer export expected');
  return module;
}

let sequence = 0;
function msg(overrides: Partial<ChatMessage> & { type: string }): ChatMessage {
  sequence += 1;
  return {
    content: `m${sequence}`,
    timestamp: new Date(Date.UTC(2026, 11, 6, 10, 0, sequence)).toISOString(),
    ...overrides,
  } as ChatMessage;
}

const user = (content = '问题') => msg({ type: 'user', content });
const text = (content = '说明') => msg({ type: 'assistant', content });
const reply = (content = '最终回复') => msg({ type: 'assistant', content });
const tool = (toolName: string, overrides: Partial<ChatMessage> = {}) => msg({
  type: 'assistant',
  isToolUse: true,
  toolName,
  toolId: `t-${toolName}-${sequence + 1}`,
  toolInput: JSON.stringify({ command: 'ls' }),
  ...overrides,
});
const failedTool = () => tool('Bash', { toolResult: { content: 'boom', isError: true } });
const thinking = () => msg({ type: 'assistant', isThinking: true, content: '思考' });

function longTurnMessages() {
  const failed = failedTool();
  return {
    failed,
    messages: [
      user('执行长任务'), text('开始执行'), tool('Bash'), tool('Bash'),
      tool('Read'), thinking(), failed, reply('任务完成。'),
    ],
  };
}

const StubMessageRenderer: React.ComponentType<Record<string, unknown>> = (props) => {
  const message = props.message as ChatMessage | undefined;
  return React.createElement('div', { 'data-stub-message': message?.type }, String(message?.content ?? message?.toolName ?? '工具'));
};
const baseProps = {
  isFolded: false,
  foldEnabled: true,
  onToggleFold: () => {},
  onStop: undefined,
  expandedGroupKeys: new Set<string>(),
  onToggleGroup: () => {},
  createDiff: () => [],
  getMessageKey: (message: ChatMessage) => `key-${String(message.toolId ?? message.timestamp)}`,
  MessageRenderer: StubMessageRenderer,
};

async function makeTurn(messages = longTurnMessages().messages, isProcessing = false): Promise<Turn> {
  const turns = buildTurns(messages, {
    isProcessing,
    processingStartedAtMs: isProcessing ? Date.now() - 1000 : undefined,
  });
  assert.ok(turns[0], 'fixture must produce a turn');
  return turns[0];
}

async function renderTurn(turn: Turn, overrides: Record<string, unknown> = {}): Promise<string> {
  const { TurnContainer } = await getContainer();
  return renderToStaticMarkup(React.createElement(TurnContainer, { turn, ...baseProps, ...overrides }));
}

test('completed turn header shows wall-clock duration', async () => {
  const { messages } = longTurnMessages();
  messages[0]!.timestamp = '2026-12-06T10:00:00.000Z';
  messages[messages.length - 1]!.timestamp = '2026-12-06T10:02:14.000Z';
  const html = await renderTurn(await makeTurn(messages));
  assert.match(html, /工作了/);
  assert.match(html, /2m 14s/);
});

test('processing turn header shows pulse, elapsed label, and stop control', async () => {
  const turn = await makeTurn(longTurnMessages().messages, true);
  const html = await renderTurn(turn, { onStop: () => {} });
  assert.match(html, /工作中/);
  assert.match(html, /animate-pulse/);
  assert.match(html, /停止/);
});

test('failed turn header includes a failure chip', async () => {
  const html = await renderTurn(await makeTurn(longTurnMessages().messages));
  assert.match(html, /1 失败/);
});

test('turn archived before compact boundary exposes archived state', async () => {
  const { messages } = longTurnMessages();
  const compact = msg({ type: 'assistant', isCompactSummary: true, content: '压缩' });
  const turns = buildTurns([...messages, compact, user('新问题'), reply('新回答')], { isProcessing: false });
  const html = await renderTurn(turns[0]!);
  assert.match(html, /data-archived="true"/);
  assert.match(html, /已归档/);
});

test('folded turn renders only its header and omits body content', async () => {
  const html = await renderTurn(await makeTurn(), { isFolded: true });
  assert.match(html, /工作了/);
  assert.doesNotMatch(html, /turn-body/);
  assert.doesNotMatch(html, /任务完成。/);
});

test('expanded turn renders blocks and recap-like final content as ordinary blocks', async () => {
  const html = await renderTurn(await makeTurn());
  assert.match(html, /turn-body/);
  assert.match(html, /任务完成。/);
  assert.match(html, /运行了 2 条命令/);
});

test('completed turn owns the final reply action bar', async () => {
  const { messages } = longTurnMessages();
  messages.at(-1)!.timestamp = '2026-12-06T10:02:14.000Z';
  const html = await renderTurn(await makeTurn(messages));
  assert.match(html, /turn-actions/);
});

test('bash tool group is collapsed by default and keeps its count label', async () => {
  const html = await renderTurn(await makeTurn());
  assert.match(html, /运行了 2 条命令/);
  assert.doesNotMatch(html, /data-stub-message="assistant"[^]*?工具/);
});

test('failed tool group is expanded by default', async () => {
  const html = await renderTurn(await makeTurn());
  assert.match(html, /turn-group-body/);
  assert.match(html, /1 失败/);
});

test('non-failed read group stays collapsed by default', async () => {
  const html = await renderTurn(await makeTurn());
  assert.match(html, /读取了 1 个文件/);
  assert.doesNotMatch(html, /turn-group-body[^]*?读取了/);
});

test('processing turns keep tool groups visible while the run is active', async () => {
  const turn = await makeTurn([user(), text(), tool('Read'), reply()]);
  turn.isProcessing = true;
  const html = await renderTurn(turn);
  assert.doesNotMatch(html, /turn-group-head/);
  assert.match(html, /data-stub-message="assistant"/);
});

test('manually expanded group renders its child rows', async () => {
  const turn = await makeTurn();
  const read = turn.items.find((item) => item.kind === 'toolGroup' && item.group.category === 'read');
  if (!read) throw new Error('read tool group expected');
  if (read.kind !== 'toolGroup') throw new Error('read tool group expected');
  const key = `read:${String(read.group.messages[0]?.toolId ?? read.group.messages.length)}`;
  const html = await renderTurn(turn, { expandedGroupKeys: new Set([key]) });
  assert.match(html, /turn-group-body/);
});

test('interjection is indented with a vertical rail and label', async () => {
  const start = user('起始问题');
  const first = text('先执行');
  const followup = user('补充要求');
  const last = reply('收到补充');
  const turn = buildTurns([start, first, followup, last], {
    isProcessing: true,
    processingStartedAtMs: Date.parse(String(first.timestamp)),
  })[0]!;
  const html = await renderTurn(turn);
  assert.match(html, /turn-interjection/);
  assert.match(html, /追问/);
  assert.match(html, /补充要求/);
});

test('pending permission forces the turn open and disables its header toggle', async () => {
  const turn = await makeTurn();
  const html = await renderTurn(turn, { isFolded: true, hasPendingPermission: true });
  assert.match(html, /待你回答/);
  assert.match(html, /disabled/);
  assert.match(html, /turn-body/);
  assert.match(html, /任务完成。/);
});

test('short turn renders content without a fold header', async () => {
  const turn = buildTurns([user('短问'), reply('短答')], { isProcessing: false })[0]!;
  const html = await renderTurn(turn);
  assert.doesNotMatch(html, /工作了/);
  assert.match(html, /短答/);
});

test('avatar uses an injected node when provided and a neutral icon otherwise', async () => {
  const { TurnContainer } = await getContainer();
  const turn = await makeTurn();
  const injected = React.createElement('span', { 'data-test-avatar': 'custom' }, 'AI');
  const customHtml = renderToStaticMarkup(
    React.createElement(TurnAvatarContext.Provider, { value: injected },
      React.createElement(TurnContainer, { turn, ...baseProps })),
  );
  const fallbackHtml = renderToStaticMarkup(React.createElement(TurnContainer, { turn, ...baseProps }));
  assert.match(customHtml, /data-test-avatar="custom"/);
  assert.match(fallbackHtml, /turn-avatar/);
});
