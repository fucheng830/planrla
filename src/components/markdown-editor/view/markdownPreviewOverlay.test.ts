import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

// REQ-072 复验(Archie 2026-12-05) — 对话内点 .md = 纯 Markdown 预览浮层,
// 不是完整编辑器。锁三条约定:
// ① MarkdownPreviewOverlay 存在且极简(无目录树/无 CodeMirror/无 AI 选段改);
// ② MainContent 对话侧动作走 preview-overlay,扩展栏文件树保持 editor-tab;
// ③ 浮层正文复用 .md-prose(Orca 排版)。

const overlaySource = readFileSync(new URL('./MarkdownPreviewOverlay.tsx', import.meta.url), 'utf8');
const mainContentSource = readFileSync(
  new URL('../../main-content/view/MainContent.tsx', import.meta.url),
  'utf8',
);
const routingSource = readFileSync(new URL('../hooks/markdownRouting.ts', import.meta.url), 'utf8');

test('复验: MarkdownPreviewOverlay 是纯预览(无目录树/编辑器/AI 选段改)', () => {
  assert.match(overlaySource, /MarkdownPreviewOverlay/);
  // 正文渲染复用 MarkdownPreview + .md-prose
  assert.match(overlaySource, /MarkdownPreview/);
  assert.match(overlaySource, /md-prose/);
  // 不引入目录树/CodeMirror/AI 工具栏(完整编辑器的能力)
  assert.doesNotMatch(overlaySource, /MarkdownTree/);
  assert.doesNotMatch(overlaySource, /CodeEditor\b/);
  assert.doesNotMatch(overlaySource, /AiEditControls/);
  assert.doesNotMatch(overlaySource, /@uiw\/react-codemirror/);
});

test('复验: MainContent 对话动作→preview-overlay,扩展栏文件树→完整编辑器', () => {
  // 分流经 markdownSurfaceFromAction(带来源动作)
  assert.match(mainContentSource, /markdownSurfaceFromAction/);
  // 对话侧/命令面板用轻量动作,扩展栏文件树用 extension-file-tree
  assert.match(mainContentSource, /'palette-open'/);
  assert.match(mainContentSource, /'extension-file-tree'/);
  // 浮层挂载存在
  assert.match(mainContentSource, /MarkdownPreviewOverlay/);
});

test('复验: 路由纯函数锁定 surface 语义(chat=preview/extension=editor)', () => {
  assert.match(routingSource, /'preview-overlay'/);
  assert.match(routingSource, /'editor-tab'/);
  assert.match(routingSource, /extension-file-tree.*extension-tab/s);
});
