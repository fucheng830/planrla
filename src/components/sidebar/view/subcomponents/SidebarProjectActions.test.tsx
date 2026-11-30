import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import SidebarProjectItem from './SidebarProjectItem';

const listSource = readFileSync(new URL('./SidebarProjectList.tsx', import.meta.url), 'utf8');

test('project row keeps new-session pencil visible and hides rename/remove/browse behind More', () => {
  const props = {
    project: { projectId: 'project-b', displayName: 'Project B', path: '/project-b' },
    selectedProject: null,
    selectedSession: null,
    isExpanded: false,
    sessions: [],
    onNewSession: () => undefined,
    t: (key: string) => key,
  } as unknown as React.ComponentProps<typeof SidebarProjectItem>;
  const html = renderToStaticMarkup(<SidebarProjectItem {...props} />);

  // Desktop and mobile each have an accessible More button and a new-session action.
  assert.equal((html.match(/aria-label="tooltips\.projectActions"/g) ?? []).length, 2);
  assert.equal((html.match(/aria-label="projects\.newSession"/g) ?? []).length, 2);
  // Rename, remove and browse must not be flat buttons anymore.
  assert.doesNotMatch(html, /aria-label="tooltips\.(renameProject|openFileTree|deleteProject)"/);
});

test('sidebar project list no longer renders the standalone new-chat button', () => {
  assert.doesNotMatch(listSource, /projects\.newChat\b/);
  assert.doesNotMatch(listSource, /chatPickerOpen/);
});

test('project row swaps folder icon to open-folder when the project is expanded (sessions shown)', () => {
  const baseProps = {
    project: { projectId: 'project-b', displayName: 'Project B', path: '/project-b' },
    selectedProject: null,
    selectedSession: null,
    sessions: [],
    onNewSession: () => undefined,
    t: (key: string) => key,
  } as unknown as React.ComponentProps<typeof SidebarProjectItem>;

  const collapsed = renderToStaticMarkup(<SidebarProjectItem {...baseProps} isExpanded={false} />);
  // 桌面行 + 移动卡片各一个关闭文件夹图标。
  const closedIcons = collapsed.match(/lucide-folder(?!-open)/g) ?? [];
  assert.ok(closedIcons.length >= 2, 'desktop row + mobile card should each render a closed folder icon');

  const expanded = renderToStaticMarkup(<SidebarProjectItem {...baseProps} isExpanded={true} />);
  const openIcons = expanded.match(/lucide-folder-open/g) ?? [];
  assert.ok(openIcons.length >= 2, 'both surfaces should show the open folder icon when expanded');
});
