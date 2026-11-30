import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');

test('侧栏头部不再渲染「隐藏侧边栏」按钮', () => {
  const source = read('./SidebarHeader.tsx');
  // 唯一的隐藏入口就是这个按钮(onClick={onCollapseSidebar});移除后对话列表不可隐藏。
  assert.doesNotMatch(source, /onCollapseSidebar/);
  assert.doesNotMatch(source, /PanelLeftClose/);
});

test('父组件不再向侧栏头部传递已移除的 onCollapseSidebar', () => {
  const source = read('./SidebarContent.tsx');
  assert.doesNotMatch(source, /onCollapseSidebar=\{onCollapseSidebar\}/);
});

test('桌面端侧栏不再进入折叠态(含偏好里已存「隐藏」的老用户)', () => {
  const source = read('../../hooks/useSidebarController.ts');
  // 旧实现 `!isMobile && !sidebarVisible`:按钮删掉后,偏好 sidebarVisible=false 的用户会永远卡在折叠态。
  assert.doesNotMatch(source, /const isSidebarCollapsed = !isMobile && !sidebarVisible;/);
  assert.match(source, /const isSidebarCollapsed = false;/);
});
