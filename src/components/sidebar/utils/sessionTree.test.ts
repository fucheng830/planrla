import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildSessionTree, aggregateStatus } from './sessionTree';
import type { TreeSessionInput } from './sessionTree';

const s = (id: string, overrides: Partial<TreeSessionInput> = {}): TreeSessionInput => ({
  id,
  parentSessionId: null,
  taskStatus: 'idle',
  isPinned: false,
  lastActivity: '2026-12-01T00:00:00Z',
  ...overrides,
});

test('平表成树:子挂父下,顶层按 pinned>时间排序,子按输入序', () => {
  const tree = buildSessionTree([
    s('a', { lastActivity: '2026-12-02T00:00:00Z' }),
    s('b', { isPinned: true }),
    s('a1', { parentSessionId: 'a' }),
    s('a2', { parentSessionId: 'a', lastActivity: '2026-12-01T01:00:00Z' }),
  ]);
  assert.deepEqual(tree.map((n) => n.id), ['b', 'a']);
  assert.deepEqual(tree[1].children.map((c) => c.id), ['a1', 'a2']);
});

test('孤儿收敛:parentSessionId 指向不存在会话 → 升顶层', () => {
  const tree = buildSessionTree([s('x', { parentSessionId: 'ghost' })]);
  assert.deepEqual(tree.map((n) => n.id), ['x']);
});

test('环检测:a↔b 成环,成环边丢弃,两节点都按顶层输出且不死循环', () => {
  const tree = buildSessionTree([
    s('a', { parentSessionId: 'b' }),
    s('b', { parentSessionId: 'a' }),
  ]);
  const ids = tree.map((n) => n.id).sort();
  assert.deepEqual(ids, ['a', 'b']);
});

test('自身父引用(parent==id)按顶层处理', () => {
  const tree = buildSessionTree([s('self', { parentSessionId: 'self' })]);
  assert.deepEqual(tree.map((n) => n.id), ['self']);
});

test('聚合状态:自己 idle 后代 running → running;failed 兄弟不覆盖 running', () => {
  const node = buildSessionTree([
    s('root'),
    s('c1', { parentSessionId: 'root', taskStatus: 'running' }),
    s('c2', { parentSessionId: 'root', taskStatus: 'failed' }),
  ])[0];
  assert.equal(aggregateStatus(node), 'running');
});

test('聚合状态:后代 completed 无活跃 → 不上浮,返回自己 idle', () => {
  const node = buildSessionTree([
    s('root2'),
    s('d1', { parentSessionId: 'root2', taskStatus: 'completed' }),
  ])[0];
  assert.equal(aggregateStatus(node), 'idle');
});

test('四级嵌套正常成树(视觉截断是渲染层职责,数据层不限制深度)', () => {
  const tree = buildSessionTree([
    s('l1'),
    s('l2', { parentSessionId: 'l1' }),
    s('l3', { parentSessionId: 'l2' }),
    s('l4', { parentSessionId: 'l3' }),
    s('l5', { parentSessionId: 'l4' }),
  ]);
  assert.equal(tree[0].children[0].children[0].children[0].id, 'l4');
  assert.equal(tree[0].children[0].children[0].children[0].children[0].id, 'l5');
});
