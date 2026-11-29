import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChatMessage } from '../types/types';
import { buildTurnEditSummaries, parseToolInput } from './turnEditSummary';

const msg = (patch: Partial<ChatMessage>): ChatMessage => ({ type: 'assistant', timestamp: '2026-01-01T00:00:00Z', ...patch } as ChatMessage);

test('parseToolInput: JSON 字符串 → 对象（历史消息路径）', () => {
  assert.deepEqual(parseToolInput('{"file_path":"a.ts","old_string":"x"}'), { file_path: 'a.ts', old_string: 'x' });
});

test('parseToolInput: 对象原样返回（流式路径）', () => {
  assert.deepEqual(parseToolInput({ file_path: 'a.ts' }), { file_path: 'a.ts' });
});

test('parseToolInput: 非法输入 → 空对象', () => {
  assert.deepEqual(parseToolInput('not json'), {});
  assert.deepEqual(parseToolInput(undefined), {});
  assert.deepEqual(parseToolInput(null), {});
  assert.deepEqual(parseToolInput(''), {});
});

test('历史消息(toolInput 为 JSON 字符串)也能统计出增删行数', () => {
  const result = buildTurnEditSummaries([
    msg({ isToolUse: true, toolName: 'Edit', toolInput: JSON.stringify({ file_path: '/repo/src/a.ts', old_string: 'const a = 1;\nconst b = 2;', new_string: 'const a = 1;' }) }),
  ]);
  const summary = result.get(0);
  assert.ok(summary);
  assert.equal(summary.added, 1);
  assert.equal(summary.removed, 2);
});

test('同一文件多次编辑只计 1 个文件，增删行数累加', () => {
  const result = buildTurnEditSummaries([
    msg({ isToolUse: true, toolName: 'Edit', toolInput: { file_path: 'a.ts', old_string: 'x', new_string: 'y' } }),
    msg({ isToolUse: true, toolName: 'Edit', toolInput: { file_path: 'a.ts', old_string: 'p', new_string: 'q\nr' } }),
  ]);
  const summary = result.get(1);
  assert.ok(summary);
  assert.equal(summary.count, 1);
  assert.equal(summary.added, 3);
  assert.equal(summary.removed, 2);
});

test('用户消息分隔 turn，各自独立统计', () => {
  const result = buildTurnEditSummaries([
    msg({ isToolUse: true, toolName: 'Write', toolInput: { file_path: 'a.ts', content: 'l1\nl2\nl3' } }),
    msg({ type: 'user', content: 'hi' }),
    msg({ isToolUse: true, toolName: 'Edit', toolInput: { file_path: 'b.ts', old_string: 'x', new_string: 'y' } }),
  ]);
  assert.deepEqual(result.get(0), { count: 1, added: 3, removed: 0, files: ['a.ts'] });
  assert.deepEqual(result.get(2), { count: 1, added: 1, removed: 1, files: ['b.ts'] });
});

test('无编辑的 turn 不产生 summary', () => {
  const result = buildTurnEditSummaries([msg({ content: 'plain text' })]);
  assert.equal(result.size, 0);
});
