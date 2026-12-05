import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isMarkdownFilePath,
  markdownSurfaceFromAction,
  toMarkdownRelativePath,
  type MarkdownOpenAction,
} from './markdownRouting';

// REQ-072 — 扩展栏文件树点 .md 文件分流到 MarkdownEditorPanel：
// 判定与路径归一必须是纯函数（TDD 锁定），MainContent 只做接线。
//
// REQ-072 复验（Archie 2026-12-05）：对话消息里点 .md 引用应是纯 Markdown
// 预览（轻浮层，无目录树/编辑工具栏），不是完整编辑器面板。扩展栏页签/
// 文件树入口保持完整编辑器。分流按「来源动作」判定，收敛成纯函数锁定。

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

test('对话内点击（工具卡/文件列表/右键内置打开/命令面板）→ 纯预览浮层', () => {
  const chatActions: MarkdownOpenAction[] = ['tool-click', 'file-list-click', 'context-menu-open', 'palette-open'];
  for (const action of chatActions) {
    assert.equal(markdownSurfaceFromAction(action, 'C:/proj/README.md'), 'preview-overlay', `action=${action}`);
  }
});

test('扩展栏入口（文件树/页签）→ 完整编辑器页签', () => {
  assert.equal(markdownSurfaceFromAction('extension-file-tree', 'C:/proj/README.md'), 'editor-tab');
  assert.equal(markdownSurfaceFromAction('extension-tab', 'C:/proj/README.md'), 'editor-tab');
});

test('非 markdown 文件一律回退 code-editor（对话/扩展栏同规则）', () => {
  for (const action of ['tool-click', 'file-list-click', 'context-menu-open', 'palette-open', 'extension-file-tree', 'extension-tab'] as MarkdownOpenAction[]) {
    assert.equal(markdownSurfaceFromAction(action, 'C:/proj/index.ts'), 'code-editor', `action=${action}`);
    assert.equal(markdownSurfaceFromAction(action, ''), 'code-editor', `action=${action} empty`);
  }
});
