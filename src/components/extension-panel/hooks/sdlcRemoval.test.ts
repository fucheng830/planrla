import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const panelSource = readFileSync(new URL('../view/ExtensionPanel.tsx', import.meta.url), 'utf8');
const stateSource = readFileSync(new URL('./extensionPanelState.ts', import.meta.url), 'utf8');
const overviewSource = readFileSync(new URL('../../workbench/pages/OverviewPage.tsx', import.meta.url), 'utf8');
const appTypeSource = readFileSync(new URL('../../../types/app.ts', import.meta.url), 'utf8');
const removedTabId = ['work', 'flow'].join('');
const removedPageName = ['Workflow', 'Page'].join('');

test('removed SDLC tab is absent from extension rendering and tab state', () => {
  assert.doesNotMatch(panelSource, new RegExp(`activeTabId\\s*===\\s*['\"]${removedTabId}`));
  assert.doesNotMatch(panelSource, new RegExp(`import[^;]*${removedPageName}`));
  assert.doesNotMatch(stateSource, new RegExp(`['\"]${removedTabId}['\"]`));
  assert.doesNotMatch(appTypeSource, new RegExp(`['\"]${removedTabId}['\"]`));
});

test('overview routes task creation and board links to the kanban tab', () => {
  assert.doesNotMatch(overviewSource, /onOpenWorkflow/);
  assert.match(overviewSource, /onOpenBoard/);
  assert.match(panelSource, /onOpenBoard=\{\(\) => onOpenTab\('kanban'\)\}/);
});
