import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

// REQ-074（Archie 2026-12-06 口头需求「研发流程看板去掉」）：入口移除、代码保留
// （同 REQ-059 browserUse 隐藏先例）。恢复入口时把 workflow 加回 TAB_META /
// builtInTabs（并撤掉 reducer 的 HIDDEN_TAB_IDS 守卫）。
const switcherSource = readFileSync(
  new URL('../../main-content/view/subcomponents/MainContentTabSwitcher.tsx', import.meta.url),
  'utf8',
);
const panelSource = readFileSync(new URL('../view/ExtensionPanel.tsx', import.meta.url), 'utf8');
const stateSource = readFileSync(new URL('./extensionPanelState.ts', import.meta.url), 'utf8');
const { extensionPanelReducer, initialExtensionPanelState } = await import('./extensionPanelState');

test('REQ-074: 顶栏快捷按钮 builtInTabs 不含 WORKFLOW_TAB（研发流程入口移除）', () => {
  // 数组字面量只列 总览/消息盒子/定时 三个快捷按钮（注释里允许出现恢复提示）
  assert.doesNotMatch(switcherSource, /=\s*\[OVERVIEW_TAB, INBOX_TAB, WORKFLOW_TAB/);
  assert.match(switcherSource, /builtInTabs: BuiltInTab\[\] = \[OVERVIEW_TAB, INBOX_TAB, CRON_TAB\]/);
});

test('REQ-074: WORKFLOW_TAB 常量与注释保留（恢复入口的锚点仍在）', () => {
  assert.match(switcherSource, /const WORKFLOW_TAB: BuiltInTab/);
  assert.match(switcherSource, /REQ-074/);
});

test('REQ-074: ExtensionPanel TAB_META 不含 workflow 条目', () => {
  assert.doesNotMatch(panelSource, /workflow:\s*\{\s*labelKey/);
  // 渲染分支保留——防后续恢复，同 REQ-059 browserUse 先例
  assert.match(panelSource, /activeTabId === 'workflow'/);
  assert.match(panelSource, /WorkflowPage/);
  assert.match(panelSource, /REQ-074/);
});

test('REQ-074: reducer 守卫——隐藏 id workflow 打开/激活均 no-op（防无 meta 页签崩溃）', () => {
  // OverviewPage 的「进入研发流程」chip 仍会调 onOpenTab('workflow')：
  // TAB_META 已无该条目，一旦进 openTabs 页签条 t(meta!.labelKey) 即崩。
  const opened = extensionPanelReducer(initialExtensionPanelState, { type: 'open-tab', id: 'workflow' });
  assert.deepEqual(opened.openTabs, []);
  assert.equal(opened.activeTabId, null);
  assert.equal(opened.isOpen, false);

  const toggled = extensionPanelReducer(initialExtensionPanelState, { type: 'toggle-tab', id: 'workflow' });
  assert.deepEqual(toggled.openTabs, []);
  assert.equal(toggled.activeTabId, null);

  // 已开其他页签时 workflow 不打扰现状（不抢激活、不插队页签条）
  const withBrowser = extensionPanelReducer(initialExtensionPanelState, { type: 'open-tab', id: 'browser' });
  const bumped = extensionPanelReducer(withBrowser, { type: 'open-tab', id: 'workflow' });
  assert.deepEqual(bumped.openTabs, ['browser']);
  assert.equal(bumped.activeTabId, 'browser');

  // activate 同样 no-op（不会有 workflow 页签可激活，但守卫统一兜底）
  const activated = extensionPanelReducer(withBrowser, { type: 'activate-tab', id: 'workflow' });
  assert.equal(activated.activeTabId, 'browser');
});

test('REQ-074: 守卫只针对 workflow，正常页签零回归', () => {
  const opened = extensionPanelReducer(initialExtensionPanelState, { type: 'open-tab', id: 'kanban' });
  assert.deepEqual(opened.openTabs, ['kanban']);
  assert.equal(opened.activeTabId, 'kanban');
  assert.equal(opened.isOpen, true);
});
