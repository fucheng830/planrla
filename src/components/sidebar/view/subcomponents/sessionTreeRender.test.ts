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

test('REQ-065b: 树级批量摘要 hook 必须在 SidebarProjectSessions 接线', () => {
  assert.match(source, /useWorkerSummariesBatch/);
  assert.match(source, /rootAggregateBadge/);
});

test('REQ-065b: worker 两行制+色块头像+徽标槽位在 SidebarSessionItem 渲染', () => {
  const itemSource = readFileSync(new URL('./SidebarSessionItem.tsx', import.meta.url), 'utf8');
  assert.match(itemSource, /workerColorIndex/);
  assert.match(itemSource, /workerDotKind/);
  assert.match(itemSource, /workerSummaries/);
  assert.match(itemSource, /rootBadge/);
});

test('REQ-066: 徽标槽位切 needs-you 数(queued 顶替退役)', () => {
  const itemSource = readFileSync(new URL('./SidebarSessionItem.tsx', import.meta.url), 'utf8');
  assert.match(itemSource, /needsYouCount/);
  assert.match(itemSource, /needsYouBadge/);
});
