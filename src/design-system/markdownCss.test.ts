import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

// REQ-072 — Markdown 渲染排版对齐 Orca:样式收敛到 .md-prose 作用域 CSS
// (design-system/markdown.css),token 化,明暗双主题,零硬编码色值。
// 本文件锁三条约定:① CSS 存在且作用域正确;② 颜色全走 token(无裸 hex);
// ③ 渲染层(CodeEditorSurface)挂钩 .md-prose 且去掉旧 prose 工具类堆栈。

const markdownCssSource = readFileSync(new URL('./markdown.css', import.meta.url), 'utf8');
const surfaceSource = readFileSync(
  new URL('../components/code-editor/view/subcomponents/CodeEditorSurface.tsx', import.meta.url),
  'utf8',
);

test('REQ-072: markdown.css 定义 .md-prose 作用域与 Orca 基准排版参数', () => {
  assert.match(markdownCssSource, /\.md-prose \{/);
  // 容器行高 1.7(Orca markdown-preview 基准)
  assert.match(markdownCssSource, /line-height:\s*1\.7/);
  // 标题层级(h1 1.85em/700 + 上下 1.5em/.5em + line-height 1.3)
  assert.match(markdownCssSource, /font-size:\s*1\.85em/);
  assert.match(markdownCssSource, /margin-top:\s*1\.5em/);
  assert.match(markdownCssSource, /line-height:\s*1\.3/);
  // 代码块圆角 8px + 内边距 14px 18px(Orca pre 基准)
  assert.match(markdownCssSource, /border-radius:\s*8px/);
  assert.match(markdownCssSource, /padding:\s*14px 18px/);
  // 引用 3px 左边框 + 圆角 6px;列表缩进 1.5em
  assert.match(markdownCssSource, /border-left:\s*3px solid/);
  assert.match(markdownCssSource, /padding-left:\s*1\.5em/);
});

test('REQ-072: markdown.css 颜色全走 token,无裸 hex/rgb 色值(明暗双主题自动跟随)', () => {
  // 允许注释里的 hex?不允许——整个文件不应出现 hex 字面量,注释也不写。
  assert.doesNotMatch(markdownCssSource, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(markdownCssSource, /rgba?\(/);
  // 关键 token 引用存在
  assert.match(markdownCssSource, /var\(--foreground\)/);
  assert.match(markdownCssSource, /var\(--border\)/);
  assert.match(markdownCssSource, /hsl\(var\(--primary\)\)/);
});

test('REQ-072: CodeEditorSurface 预览容器挂钩 .md-prose 且移除旧 prose 类堆栈', () => {
  assert.match(surfaceSource, /md-prose/);
  assert.doesNotMatch(surfaceSource, /prose-headings:/);
  assert.doesNotMatch(surfaceSource, /dark:prose-invert/);
  // 预览底色走 token(bg-background),不再 bg-white dark:bg-gray-900
  assert.match(surfaceSource, /bg-background/);
  assert.doesNotMatch(surfaceSource, /bg-white dark:bg-gray-900/);
});
