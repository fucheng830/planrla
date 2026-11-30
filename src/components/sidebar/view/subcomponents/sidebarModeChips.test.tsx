import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const headerSource = readFileSync(new URL('./SidebarHeader.tsx', import.meta.url), 'utf8');
const contentSource = readFileSync(new URL('./SidebarContent.tsx', import.meta.url), 'utf8');

test('侧栏头部不再渲染「项目/会话」模式切换 chip 行(项目即默认态)', () => {
  // 用户指令:取消「项目 | 会话 | 回收站」chip 行,只保留项目选中状态;
  // 会话列表并入「最近」分组,回收站入口移到别处。
  assert.doesNotMatch(headerSource, /modeChips/);
  assert.doesNotMatch(headerSource, /search\.modeProjects/);
  assert.doesNotMatch(headerSource, /search\.modeSessions/);
  assert.doesNotMatch(headerSource, /archiveOnlyTooltip/);
});

test('「最近」分组沿用会话标签页的行交互(FlatSessionRow),不再是仅 hash 跳转的简版行', () => {
  // 原「最近」分组只是 window.location.hash 跳转;迁移后必须复用
  // FlatSessionRow(重命名/归档/复制/上下文菜单/选中态)。
  const recentBlock = contentSource.slice(
    contentSource.indexOf("searchMode === 'projects' && recentSessions.length"),
    contentSource.indexOf('SidebarFooter', contentSource.indexOf("searchMode === 'projects' && recentSessions.length")),
  );
  assert.ok(recentBlock.length > 0, '最近分组代码块应存在');
  assert.match(recentBlock, /FlatSessionRow/);
  assert.doesNotMatch(recentBlock, /window\.location\.hash/);
});

test('回收站(归档)入口收进「最近」分组标题行,不再占用独立 chip', () => {
  const recentBlock = contentSource.slice(
    contentSource.indexOf("searchMode === 'projects' && recentSessions.length"),
    contentSource.indexOf('SidebarFooter', contentSource.indexOf("searchMode === 'projects' && recentSessions.length")),
  );
  assert.match(recentBlock, /archiveOnlyTooltip|archived\.title/);
});
