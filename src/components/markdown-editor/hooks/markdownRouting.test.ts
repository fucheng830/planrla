import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isMarkdownFilePath,
  toMarkdownRelativePath,
} from './markdownRouting';

// REQ-072 — .md 分流到 Markdown 编辑器的纯判定。
// 判定与路径归一必须是纯函数（TDD 锁定），MainContent 只做接线。
//
// REQ-072 二复验（Archie 2026-12-06）:纯预览浮层方案整体撤销——所有入口
// （对话内点击/扩展栏文件树/扩展栏页签）点 .md 统一走同一个带目录树的
// 完整编辑器（MarkdownEditorPanel 标准形态）并定位文件，不区分来源。

test('isMarkdownFilePath 识别 .md/.markdown（大小写不敏感，仅看文件名）', () => {
  assert.equal(isMarkdownFilePath('C:/proj/README.md'), true);
  assert.equal(isMarkdownFilePath('C:\\proj\\docs\\guide.MARKDOWN'), true);
  assert.equal(isMarkdownFilePath('/w/p/notes.Md'), true);
  assert.equal(isMarkdownFilePath('README.md'), true);
});

test('isMarkdownFilePath 拒绝非 markdown 文件', () => {
  assert.equal(isMarkdownFilePath('C:/proj/index.ts'), false);
  assert.equal(isMarkdownFilePath('C:/proj/notes.txt'), false);
  assert.equal(isMarkdownFilePath('C:/proj/md'), false);
  assert.equal(isMarkdownFilePath('C:/proj/.mdx'), false);
  assert.equal(isMarkdownFilePath(''), false);
});

test('toMarkdownRelativePath 把项目内绝对路径转为项目相对 POSIX 路径', () => {
  assert.equal(toMarkdownRelativePath('D:/w/proj/README.md', 'D:/w/proj'), 'README.md');
  assert.equal(toMarkdownRelativePath('D:\\w\\proj\\docs\\a.md', 'D:\\w\\proj'), 'docs/a.md');
  assert.equal(toMarkdownRelativePath('/w/proj/x/b.md', '/w/proj'), 'x/b.md');
});

test('toMarkdownRelativePath 对项目外路径原样归一（正斜杠，不伪造前缀）', () => {
  assert.equal(toMarkdownRelativePath('D:/other/c.md', 'D:/w/proj'), 'D:/other/c.md');
  assert.equal(toMarkdownRelativePath('already/rel.md', 'D:/w/proj'), 'already/rel.md');
});

test('toMarkdownRelativePath 不误伤同名前缀目录（proj2 ≠ proj）', () => {
  assert.equal(toMarkdownRelativePath('D:/w/proj2/c.md', 'D:/w/proj'), 'D:/w/proj2/c.md');
});
