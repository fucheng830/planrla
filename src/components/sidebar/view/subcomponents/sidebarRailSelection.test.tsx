import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import type { AppTab } from '../../../../types/app';

import SidebarCollapsed from './SidebarCollapsed';
import { resolveActiveRailId, resolveRailSelect } from './sidebarRailSelection';

test('聊天页(主视图)下 rail 高亮「会话」', () => {
  // 主视图 = 项目列表 + 最近。此前这里返回 searchMode('projects'),而 rail 没有
  // id 为 projects 的项,结果主视图下整个 rail 一个都不高亮。
  assert.equal(resolveActiveRailId({ activeTab: 'chat', searchMode: 'projects' }), 'sessions');
});

test('高亮不随侧栏模式变化:搜索框输入会话内容时仍是「会话」高亮', () => {
  assert.equal(resolveActiveRailId({ activeTab: 'chat', searchMode: 'sessions' }), 'sessions');
  assert.equal(resolveActiveRailId({ activeTab: 'chat', searchMode: 'files' }), 'sessions');
  assert.equal(resolveActiveRailId({ activeTab: 'chat', searchMode: 'archived' }), 'sessions');
});

test('工作台页高亮对应入口,「会话」不高亮', () => {
  assert.equal(resolveActiveRailId({ activeTab: 'overview', searchMode: 'projects' }), 'overview');
  assert.equal(resolveActiveRailId({ activeTab: 'inbox', searchMode: 'projects' }), 'inbox');
  assert.equal(resolveActiveRailId({ activeTab: 'workflow', searchMode: 'projects' }), 'workflow');
  assert.equal(resolveActiveRailId({ activeTab: 'schedule', searchMode: 'projects' }), 'schedule');
});

test('其它标签页(git/插件)下不高亮任何 rail 项', () => {
  assert.equal(resolveActiveRailId({ activeTab: 'git', searchMode: 'projects' }), null);
  assert.equal(resolveActiveRailId({ activeTab: 'plugin:foo', searchMode: 'projects' }), null);
  assert.equal(resolveActiveRailId({ activeTab: undefined, searchMode: 'projects' }), null);
});

test('点「会话」只切回聊天页,不改侧栏模式', () => {
  // 回归:chip 行移除后,'sessions' 模式的平铺列表没有任何出口,
  // 再点一次「会话」也退不出来。所以 rail 的「会话」不能再切侧栏模式。
  assert.deepEqual(resolveRailSelect('sessions'), { openTab: 'chat', searchMode: null });
});

test('点工作台入口打开对应页,不改侧栏模式', () => {
  assert.deepEqual(resolveRailSelect('overview'), { openTab: 'overview', searchMode: null });
  assert.deepEqual(resolveRailSelect('inbox'), { openTab: 'inbox', searchMode: null });
  assert.deepEqual(resolveRailSelect('workflow'), { openTab: 'workflow', searchMode: null });
  assert.deepEqual(resolveRailSelect('schedule'), { openTab: 'schedule', searchMode: null });
});

test('设置与未知项既不切页也不切侧栏模式', () => {
  assert.deepEqual(resolveRailSelect('settings'), { openTab: null, searchMode: null });
  assert.deepEqual(resolveRailSelect(''), { openTab: null, searchMode: null });
});

test('展开态与折叠态都不再直接调用 onSearchModeChange 切会话列表', () => {
  // 两处逻辑应统一走 resolveRailSelect;任何一处写回 onSearchModeChange('sessions')
  // 都会把侧栏带进没有出口的旧视图。
  for (const file of ['./SidebarContent.tsx', './SidebarCollapsed.tsx']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /onSearchModeChange\(\s*['"]sessions['"]\s*\)/, file);
    assert.match(source, /resolveRailSelect\(/, file);
    assert.match(source, /resolveActiveRailId\(/, file);
  }
});

test('折叠态侧栏:聊天页下「会话」高亮,工作台页下对应入口高亮', () => {
  const t = ((key: string) => key) as never;
  const render = (activeTab: AppTab | undefined) => renderToStaticMarkup(
    <SidebarCollapsed
      onExpand={() => undefined}
      onShowSettings={() => undefined}
      activeTab={activeTab}
      searchMode="projects"
      completedSessionsCount={0}
      updateAvailable={false}
      restartRequired={false}
      onShowVersionModal={() => undefined}
      t={t}
    />,
  );
  const activeLabel = (html: string) => {
    const m = html.match(/aria-label="([^"]+)"[^>]*data-active="true"|data-active="true"[^>]*aria-label="([^"]+)"/);
    return m ? (m[1] ?? m[2]) : null;
  };
  // rail 项的 label 是 i18n key;「会话」= search.modeSessions
  assert.equal(activeLabel(render('chat')), 'search.modeSessions');
  assert.equal(activeLabel(render('overview')), 'common:tabs.overview');
  assert.equal(activeLabel(render('schedule')), 'common:tabs.schedule');
  assert.equal(activeLabel(render('git')), null);
});

test('折叠态侧栏不再接收 onSearchModeChange(避免再次接回旧会话列表的入口)', () => {
  const source = readFileSync(new URL('./SidebarCollapsed.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /onSearchModeChange/, 'SidebarCollapsed 不应再有 onSearchModeChange');
  const sidebarSource = readFileSync(new URL('../Sidebar.tsx', import.meta.url), 'utf8');
  const collapsedBlock = sidebarSource.slice(sidebarSource.indexOf('<SidebarCollapsed'), sidebarSource.indexOf('<SidebarContent'));
  assert.ok(collapsedBlock.length > 0, '应能找到 SidebarCollapsed 的调用处');
  assert.doesNotMatch(collapsedBlock, /onSearchModeChange=/, '调用方不应再给 SidebarCollapsed 传 onSearchModeChange');
});
