import assert from 'node:assert/strict';
import test from 'node:test';

import { createReviewFileOpenHandler } from './reviewFileOpen';

const diff = { old_string: 'const a = 1;', new_string: 'const a = 2;' };

test('Review 标签打开文件时保留 diffInfo（之前被适配器丢弃）', () => {
  const calls: unknown[][] = [];
  const open = createReviewFileOpenHandler((...args: unknown[]) => calls.push(args));

  open('src/app.ts', diff);

  assert.deepEqual(calls, [['src/app.ts', { diffInfo: diff }]]);
});

test('Review 标签打开文件不带 diff 时只传路径和空选项，projectId 留空走当前项目', () => {
  const calls: unknown[][] = [];
  const open = createReviewFileOpenHandler((...args: unknown[]) => calls.push(args));

  open('src/app.ts');

  assert.deepEqual(calls, [['src/app.ts', {}]]);
});

test('Review 标签不传 projectId：GitPanel 始终属于当前选中项目，交由 handleFileOpen 取默认值', () => {
  let received: { projectId?: string; diffInfo?: unknown } | undefined;
  const open = createReviewFileOpenHandler((_path: string, options?: { projectId?: string; diffInfo?: unknown }) => {
    received = options;
  });

  open('src/app.ts', diff);

  assert.ok(received);
  assert.equal(received.projectId, undefined, '不应传入 projectId，否则会覆盖默认的当前项目');
  assert.equal(received.diffInfo, diff);
});
