import assert from 'node:assert/strict';
import test from 'node:test';

import { isMarkdownFileName } from './markdownFileName';

// REQ-074(orca item 27)① — md 默认预览态:初始值与切文件重置共用同一判定函数,
// 从 CodeEditor 内联 useMemo 抽出为纯函数以便单测(EditorSidebar 切 tab 不 remount)。

test('REQ-074: .md 文件判定为 Markdown(打开默认预览态)', () => {
  assert.equal(isMarkdownFileName('BACKLOG.md'), true);
  assert.equal(isMarkdownFileName('README.MD'), true); // 大小写不敏感
  assert.equal(isMarkdownFileName('notes.markdown'), true);
  assert.equal(isMarkdownFileName('中文文档.md'), true);
});

test('REQ-074: 非 md 文件判定非 Markdown(默认源码态,既有行为不变)', () => {
  assert.equal(isMarkdownFileName('index.tsx'), false);
  assert.equal(isMarkdownFileName('style.css'), false);
  assert.equal(isMarkdownFileName('Makefile'), false);
  assert.equal(isMarkdownFileName('archive.md.bak'), false);
});
