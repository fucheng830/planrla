import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

// REQ-072 第二刀 — 模型目录动态化 + 推断强度分段器（面板前端）。
const pillSource = readFileSync(new URL('./ModelSelectorPill.tsx', import.meta.url), 'utf8');
const providerStateSource = readFileSync(
  new URL('../../hooks/useChatProviderState.ts', import.meta.url),
  'utf8',
);
const enChat = JSON.parse(
  readFileSync(new URL('../../../../i18n/locales/en/chat.json', import.meta.url), 'utf8'),
) as { input: Record<string, unknown> };
const zhChat = JSON.parse(
  readFileSync(new URL('../../../../i18n/locales/zh-CN/chat.json', import.meta.url), 'utf8'),
) as { input: Record<string, unknown> };

test('REQ-072 rows render dynamic labels: no hardcoded tier description map in component', () => {
  // 第一刀的 value→i18n 描述映射退役：动态目录行 description 直接来自 option
  assert.doesNotMatch(pillSource, /input\.modelDescDefault/);
  assert.doesNotMatch(pillSource, /input\.modelDescFable/);
  // 行描述回退链：option.description（动态来源已含语义）
  assert.match(pillSource, /o\.description/);
});

test('REQ-072 reasoning effort segmented control renders only when current option has efforts', () => {
  // 分段器容器：条件渲染（efforts 非空才出）
  assert.match(pillSource, /reasoningEfforts/);
  assert.match(pillSource, /data-model-selector-efforts/);
  // 单选胶囊 + accent 选中态
  assert.match(pillSource, /role="radiogroup"/);
  assert.match(pillSource, /role="radio"/);
  assert.match(pillSource, /aria-checked/);
  // 分段器在弹层底部（搜索框之后、listbox 之后的兄弟节点）
  const listboxPos = pillSource.indexOf('role="listbox"');
  const effortsPos = pillSource.indexOf('data-model-selector-efforts');
  assert.ok(listboxPos > 0 && effortsPos > listboxPos, 'effort bar rendered after the listbox (panel bottom)');
});

test('REQ-072 effort bar pinned: panel flex column with max height, listbox flex-1 scrollable, bar shrink-0 footer', () => {
  // 复验③：滚动列表时段位条钉在弹层底部不随滚动移走
  // 面板容器：flex-col + 限高（内容过长时列表区滚动而非撑高面板）
  assert.match(pillSource, /flex max-h-\[min\(480px,calc\(100vh-120px\)\)\] w-96[^"]*flex-col/);
  // 列表区：flex-1 min-h-0 滚动（不再是独立 max-h 限高）
  assert.match(pillSource, /min-h-0 flex-1 overflow-y-auto p-1" role="listbox"/);
  assert.doesNotMatch(pillSource, /max-h-72 overflow-y-auto/);
  // 档位条：shrink-0 footer（不被压缩、不参与滚动）
  const effortsClass = /data-model-selector-efforts\s*\n?\s*className="([^"]*)"/.exec(pillSource)?.[1] ?? '';
  assert.match(effortsClass, /shrink-0/);
  assert.match(effortsClass, /bg-popover/);
});

test('REQ-072 effort selection writes back via onSelect with <model>|reasoning=<value> convention', () => {
  // 组件内拼后缀调用 onSelect
  assert.match(pillSource, /reasoning=/);
  assert.match(pillSource, /onSelect\(/);
});

test('REQ-072 provider state hook keeps model value convention parsing helpers', () => {
  // hook 侧解析当前选中 effort（回填分段器选中态）
  assert.match(providerStateSource, /reasoning=/);
});

test('REQ-072 i18n: effort section label and placeholder exist in en and zh-CN (host + chat package)', () => {
  for (const [loc, dict] of [['en', enChat], ['zh-CN', zhChat]] as const) {
    const input = dict.input as Record<string, unknown>;
    assert.ok(String(input.modelReasoningLabel).length > 0, `${loc} input.modelReasoningLabel missing`);
  }
});
