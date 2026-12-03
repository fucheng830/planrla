import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const headerSource = readFileSync(new URL('./SidebarHeader.tsx', import.meta.url), 'utf8');
const contentSource = readFileSync(new URL('./SidebarContent.tsx', import.meta.url), 'utf8');

test('侧栏头部不再渲染「项目/会话」模式切换 chip 行(项目即默认态)', () => {
  // 用户指令:取消「项目 | 会话 | 回收站」chip 行,只保留项目选中状态。
  assert.doesNotMatch(headerSource, /modeChips/);
  assert.doesNotMatch(headerSource, /search\.modeProjects/);
  assert.doesNotMatch(headerSource, /search\.modeSessions/);
  assert.doesNotMatch(headerSource, /archiveOnlyTooltip/);
});

test('REQ-065b 裁决:「最近」分组整体移除,树即唯一导航结构', () => {
  assert.doesNotMatch(contentSource, /projects\.recent/);
  assert.doesNotMatch(contentSource, /recentSessions\.length/);
  assert.doesNotMatch(contentSource, /FlatSessionRow/);
});

test('REQ-065b: 归档入口保留(迁至项目区标题行),归档面板仍可达', () => {
  // 移除最近区后,回收站(onSearchModeChange('archived'))入口必须在项目列表区保留。
  assert.match(contentSource, /onSearchModeChange\('archived'\)/);
  assert.match(contentSource, /archiveOnlyTooltip/);
});
