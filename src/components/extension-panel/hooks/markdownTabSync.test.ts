import assert from 'node:assert/strict';
import test from 'node:test';

import {
  resolveMarkdownTabSync,
  type MarkdownEditorSurface,
} from './markdownTabSync';
import type { ExtensionTabId } from './extensionPanelState';

// REQ-072 — 扩展栏 Markdown 页签 ↔ MarkdownEditorPanel 双入口状态收敛。
// 页签打开编辑器是显式命令（宿主 handler），本函数只做「状态投影收敛」：
// 关一个另一个合理收敛，不出现双开/死态（Archie 2026-12-05 bug 现场）。

const tab = (id: ExtensionTabId | null) => id;

test('页签未激活且编辑器关闭 → 无动作', () => {
  for (const activeTabId of [null, 'review', 'files:a'] as (ExtensionTabId | null)[]) {
    const d = resolveMarkdownTabSync({
      activeTabId: tab(activeTabId),
      editorOpen: false,
      editorSurface: null,
      editorProjectId: null,
      selectedProjectId: 'p1',
    });
    assert.equal(d, 'none', `activeTabId=${activeTabId}`);
  }
});

test('编辑器关闭但 markdown 页签仍激活 → 收敛页签（防死态）', () => {
  const d = resolveMarkdownTabSync({
    activeTabId: tab('markdown'),
    editorOpen: false,
    editorSurface: 'tab',
    editorProjectId: 'p1',
    selectedProjectId: 'p1',
  });
  assert.equal(d, 'close-tab');
});

test('页签被关闭但页签链路编辑器仍开 → 收敛编辑器', () => {
  const d = resolveMarkdownTabSync({
    activeTabId: tab('review'),
    editorOpen: true,
    editorSurface: 'tab',
    editorProjectId: 'p1',
    selectedProjectId: 'p1',
  });
  assert.equal(d, 'close-editor');
});

test('页签面板整体关闭（activeTabId=null）时页签链路编辑器同样收敛', () => {
  const d = resolveMarkdownTabSync({
    activeTabId: tab(null),
    editorOpen: true,
    editorSurface: 'tab',
    editorProjectId: 'p1',
    selectedProjectId: 'p1',
  });
  assert.equal(d, 'close-editor');
});

test('REQ-047 sidebar portal 链路（surface=portal）不受页签状态影响', () => {
  const portalOpenNoTab = resolveMarkdownTabSync({
    activeTabId: tab('review'),
    editorOpen: true,
    editorSurface: 'portal' as MarkdownEditorSurface,
    editorProjectId: 'p1',
    selectedProjectId: 'p1',
  });
  assert.equal(portalOpenNoTab, 'none');

  const portalClosedNoTab = resolveMarkdownTabSync({
    activeTabId: tab('review'),
    editorOpen: false,
    editorSurface: 'portal',
    editorProjectId: 'p1',
    selectedProjectId: 'p1',
  });
  assert.equal(portalClosedNoTab, 'none');
});

test('页签激活且编辑器项目与选中项目一致 → 无动作（不重置文件选择）', () => {
  const d = resolveMarkdownTabSync({
    activeTabId: tab('markdown'),
    editorOpen: true,
    editorSurface: 'tab',
    editorProjectId: 'p1',
    selectedProjectId: 'p1',
  });
  assert.equal(d, 'none');
});

test('页签激活但选中项目切换 → 重锚定编辑器（保留文件选择）', () => {
  const d = resolveMarkdownTabSync({
    activeTabId: tab('markdown'),
    editorOpen: true,
    editorSurface: 'tab',
    editorProjectId: 'p1',
    selectedProjectId: 'p2',
  });
  assert.equal(d, 'retarget-editor');
});

test('页签激活但选中项目为空 → 收敛编辑器（防御）', () => {
  const d = resolveMarkdownTabSync({
    activeTabId: tab('markdown'),
    editorOpen: true,
    editorSurface: 'tab',
    editorProjectId: 'p1',
    selectedProjectId: null,
  });
  assert.equal(d, 'close-editor');
});
