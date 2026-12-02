import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./SidebarProjectSessions.tsx', import.meta.url), 'utf8');

test('渲染层必须走 buildSessionTree,不得直接平铺 sessions', () => {
  assert.match(source, /buildSessionTree\(/);
});

test('聚合状态必须接 aggregateStatus,父节点吃后代状态', () => {
  assert.match(source, /aggregateStatus\(/);
});

test('子会话必须有缩进容器(层级线)', () => {
  assert.match(source, /border-l/);
});

test('折叠状态必须持久化 localStorage(含 projectId)', () => {
  assert.match(source, /localStorage/);
  assert.match(source, /projectId/);
});
