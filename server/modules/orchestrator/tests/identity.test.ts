import { test } from 'node:test';
import assert from 'node:assert/strict';

import { validateMainAgent, type OrchestratorIdentityDeps } from '../identity.js';

const depsWith = (bound: string | null, archived = false): OrchestratorIdentityDeps => ({
  getProjectByMainAgentSessionId: (sid: string) => (bound === sid
    ? { project_id: 'p1', project_path: '/w', custom_project_name: null, isStarred: 0, isArchived: archived ? 1 : 0, main_agent_session_id: sid }
    : null),
});

test('绑定的主 agent sid 通过校验', () => {
  const result = validateMainAgent(depsWith('ma-1'), 'ma-1');
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.project.project_id, 'p1');
});

test('未绑定/伪造 sid 拒绝', () => {
  const result = validateMainAgent(depsWith('ma-1'), 'fake-sid');
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /not a main agent session/);
});

test('空 sid 拒绝', () => {
  const result = validateMainAgent(depsWith('ma-1'), '');
  assert.equal(result.ok, false);
});

test('已归档项目的主 Agent 失效', () => {
  const result = validateMainAgent(depsWith('ma-archived', true), 'ma-archived');
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /archived/);
});
