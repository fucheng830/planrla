import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

// REQ-070 — ModelSelectorPill 对齐 Orca 逆向规格（orca item 18）。
// 触发器 ghost 化、弹层命令面板式（搜索/两行式/勾选/键盘）、i18n、claude label 去 recommended。
const repoRoot = new URL('../../../../../../../../'.slice(3), import.meta.url);
const pillSource = readFileSync(new URL('./ModelSelectorPill.tsx', import.meta.url), 'utf8');
const claudeModelsSource = readFileSync(
  new URL('server/modules/providers/list/claude/claude-models.provider.ts', repoRoot),
  'utf8',
);
const enChat = JSON.parse(
  readFileSync(new URL('../../../../i18n/locales/en/chat.json', import.meta.url), 'utf8'),
) as { input: Record<string, unknown> };
const zhChat = JSON.parse(
  readFileSync(new URL('../../../../i18n/locales/zh-CN/chat.json', import.meta.url), 'utf8'),
) as { input: Record<string, unknown> };

test('REQ-070 trigger is a ghost button: no background, hover changes foreground only', () => {
  // 触发器不再带灰底/hover 灰底（去 hover:bg-muted）
  assert.doesNotMatch(pillSource, /hover:bg-muted/);
  // 触发器按钮 className 里无任何 bg-* / border（ghost；面板容器内的 token 用法不受限）
  const triggerClass = /ref=\{triggerRef\}[\s\S]*?className="([^"]*)"/.exec(pillSource)?.[1] ?? '';
  assert.ok(triggerClass.length > 0, 'trigger button className found');
  assert.doesNotMatch(triggerClass, /(?:^|\s)(?:hover:)?bg-/);
  assert.doesNotMatch(triggerClass, /(?:^|\s)(?:hover:)?border/);
  // Orca 规格：text-muted-foreground 基色 + hover:text-foreground 前景加深 + chevron h-3 w-3
  assert.match(triggerClass, /text-muted-foreground/);
  assert.match(triggerClass, /hover:text-foreground/);
  assert.match(pillSource, /ChevronDown className="h-3 w-3/);
});

test('REQ-070 panel is a w-96 command palette: p-1 padding, search input on top, header bar removed', () => {
  // 弹层 w-96（Orca 规格）替代 w-72；内容区 p-1
  assert.match(pillSource, /w-96/);
  assert.doesNotMatch(pillSource, /w-72/);
  assert.match(pillSource, /p-1/);
  // 顶部搜索框，placeholder 走 i18n
  assert.match(pillSource, /type="text"/);
  assert.match(pillSource, /t\('input\.modelSearchPlaceholder'\)/);
  // 移除旧「XX 模型」表头条（border-b 表头模式不复现）
  assert.doesNotMatch(pillSource, /border-b border-border\/60 bg-muted\/30 px-3 py-2/);
});

test('REQ-070 rows are two-line: model name text-xs + description text-[11px] per Orca size spec', () => {
  // Orca appearance 规格：行主名 --text-xs≈12px、描述 --text-2xs≈11px（复验缩小批）
  const rowClass = /rounded-md px-2\.5 py-1 text-left ([^`]*?)transition-colors/.exec(pillSource)?.[1] ?? '';
  assert.match(rowClass, /text-xs/);
  assert.doesNotMatch(rowClass, /text-\[13px\]/);
  // 描述行 11px
  assert.match(pillSource, /text-\[11px\][^"]*text-muted-foreground/);
  // 搜索框保持 14px 基准
  assert.match(pillSource, /placeholder:text-muted-foreground"\s*\n?\s*\/>/) ;
  assert.match(pillSource, /px-2 py-1\.5 text-sm text-foreground/);
  // 行内结构：名称块 + 描述块（truncate 双行式）
  assert.match(pillSource, /truncate[^>]*>{o\.label}</);
  assert.match(pillSource, /renderModelDescription|o\.description/);
});

test('REQ-070 selected row: right-aligned Check and aria-current accent highlight', () => {
  // aria-current 标记当前行（data-current accent 高亮由 CSS/类承接）
  assert.match(pillSource, /aria-current/);
  // 选中行右侧 ml-auto Check（缩小批同步 Orca size-3）
  assert.match(pillSource, /ml-auto/);
  const checkClass = /<Check className="([^"]*)"/.exec(pillSource)?.[1] ?? '';
  assert.match(checkClass, /h-3 w-3/);
  assert.match(checkClass, /ml-auto/);
  assert.match(checkClass, /text-muted-foreground/);
  // data-current accent 高亮类
  assert.match(pillSource, /data-\[current=true\]:bg-accent/);
});

test('REQ-070 keyboard: ArrowDown opens and focuses panel, ArrowUp/Down cycle, Enter confirms, Escape closes to trigger', () => {
  // 触发器 ArrowDown 打开
  assert.match(pillSource, /ArrowDown/);
  // 面板 onKeyDown 处理 ↑↓/Enter/Escape
  assert.match(pillSource, /onKeyDown=\{handlePanelKeyDown\}/);
  assert.match(pillSource, /ArrowUp/);
  assert.match(pillSource, /Escape/);
  assert.match(pillSource, /Enter/);
  // Escape 关闭后焦点回触发器
  assert.match(pillSource, /triggerRef/);
  assert.match(pillSource, /searchRef/);
  // 高亮索引随过滤列表循环
  assert.match(pillSource, /highlightIndex/);
});

test('REQ-070 provider switch filters OPTIONS; empty state text preserved', () => {
  // options 仍按 provider 取（existing behavior）
  assert.match(pillSource, /catalog\[provider\]\?\.OPTIONS/);
  // 空态文案保留（暂无可用模型）
  assert.match(pillSource, /providerSelection\.noModels|暂无可用模型/);
});

test('REQ-070 search query filters visible options', () => {
  assert.match(pillSource, /searchQuery/);
  assert.match(pillSource, /filteredOptions/);
  // 过滤匹配 label 与 description
  assert.match(pillSource, /toLowerCase\(\)/);
});

test('REQ-070 colors use existing tokens only: no raw hex, no new gray utilities', () => {
  // 零新色值：组件源码不得出现 hex 色或黑白色基（bg-black/50 仅旧遮罩,本组件不应用）
  assert.doesNotMatch(pillSource, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(pillSource, /bg-black|bg-white|text-black|text-white/);
  // 弹层容器仍用 popover/border token
  assert.match(pillSource, /bg-popover/);
  assert.match(pillSource, /border-border/);
});

test('REQ-070 i18n: search placeholder exists in en and zh-CN; REQ-072 retires per-tier desc keys', () => {
  const enInput = enChat.input as Record<string, unknown>;
  const zhInput = zhChat.input as Record<string, unknown>;
  assert.match(String(enInput.modelSearchPlaceholder), /[Ss]earch/);
  assert.ok(String(zhInput.modelSearchPlaceholder).length > 0);
  // REQ-072 目录动态化后，value→i18n 描述映射退役（描述来自 settings/代理目录）
  for (const key of [
    'modelDescDefault',
    'modelDescFable',
    'modelDescSonnet',
    'modelDescSonnet1m',
    'modelDescOpus1m',
    'modelDescHaiku',
  ]) {
    assert.equal(enInput[key], undefined, `en input.${key} should be retired`);
    assert.equal(zhInput[key], undefined, `zh-CN input.${key} should be retired`);
  }
});

test('REQ-070 claude default model label drops (recommended); recommendation expressed by first position', () => {
  // label 无 (recommended) 后缀（描述里的 "Recommended for most tasks" 是 Orca 文案，REQ-072 沿用）
  assert.match(claudeModelsSource, /label: 'Default',/);
  assert.doesNotMatch(claudeModelsSource, /label: '[^']*\(\s*recommended\s*\)/i);
  // value/id 不变
  assert.match(claudeModelsSource, /value: 'default'/);
  // Default 仍是 OPTIONS 首项（置顶表达推荐）
  const firstOptionMatch = /OPTIONS:\s*\[\s*\{\s*value:\s*'([^']+)'/.exec(claudeModelsSource);
  assert.equal(firstOptionMatch?.[1], 'default');
});
