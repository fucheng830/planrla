import assert from 'node:assert/strict';
import test from 'node:test';
import type { Project } from '../../../types/app';
import { extensionPanelReducer, initialExtensionPanelState } from './extensionPanelState';

const project = (projectId: string): Project => ({ projectId, displayName: projectId, fullPath: `/workspace/${projectId}` });

test('opening project trees adds one stable tab per project and reactivates existing tabs', () => {
  const a = project('a');
  const b = project('b');
  const first = extensionPanelReducer(initialExtensionPanelState, { type: 'open-project', project: a });
  const second = extensionPanelReducer(first, { type: 'open-project', project: b });
  const again = extensionPanelReducer(second, { type: 'open-project', project: a });
  assert.deepEqual(again.openTabs, ['files:a', 'files:b']);
  assert.equal(again.activeTabId, 'files:a');
  assert.equal(again.isOpen, true);
  assert.equal(again.fileProjects['files:a'], a);
  assert.equal(again.fileProjects['files:b'], b);
});

test('closing one project tree keeps the other project and its tab', () => {
  const first = extensionPanelReducer(initialExtensionPanelState, { type: 'open-project', project: project('a') });
  const second = extensionPanelReducer(first, { type: 'open-project', project: project('b') });
  const closed = extensionPanelReducer(second, { type: 'close-tab', id: 'files:b' });
  assert.deepEqual(closed.openTabs, ['files:a']);
  assert.equal(closed.activeTabId, 'files:a');
  assert.equal(closed.fileProjects['files:a'].projectId, 'a');
  assert.equal(closed.fileProjects['files:b'], undefined);
});

test('existing static tabs can be opened, toggled and kept when a project tree is opened', () => {
  const browser = extensionPanelReducer(initialExtensionPanelState, { type: 'open-tab', id: 'browser' });
  const withTree = extensionPanelReducer(browser, { type: 'open-project', project: project('a') });
  const activeBrowser = extensionPanelReducer(withTree, { type: 'toggle-tab', id: 'browser' });
  const closedBrowser = extensionPanelReducer(activeBrowser, { type: 'toggle-tab', id: 'browser' });
  assert.deepEqual(closedBrowser.openTabs, ['files:a']);
  assert.equal(closedBrowser.activeTabId, 'files:a');
  assert.equal(closedBrowser.isOpen, true);
});

test('closing and reopening the panel retains project tree tabs', () => {
  const opened = extensionPanelReducer(initialExtensionPanelState, { type: 'open-project', project: project('a') });
  const hidden = extensionPanelReducer(opened, { type: 'close-panel' });
  const restored = extensionPanelReducer(hidden, { type: 'toggle-panel' });
  assert.equal(hidden.isOpen, false);
  assert.equal(restored.isOpen, true);
  assert.deepEqual(restored.openTabs, ['files:a']);
  assert.equal(restored.fileProjects['files:a'].projectId, 'a');
});
