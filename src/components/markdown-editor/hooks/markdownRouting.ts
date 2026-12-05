// src/components/markdown-editor/hooks/markdownRouting.ts
//
// REQ-072 — .md 文件分流到 Markdown 编辑器/预览的纯判定。
// MainContent.handleFileOpen 用它把 markdown 文件从 CodeEditor 路径分流出去，
// 判定/路径归一收在纯函数里以便单测锁定。
//
// REQ-072 复验（Archie 2026-12-05）：对话消息里点 .md 引用 → 纯 Markdown
// 预览浮层（MarkdownPreviewOverlay，无目录树/编辑工具栏）；扩展栏页签/文件
// 树入口 → 完整编辑器（MarkdownEditorPanel，目录树+编辑）。按「来源动作」
// 判定，不按点击目标猜。

const MARKDOWN_RE = /\.(?:md|markdown)$/i;

/** 文件路径是否应走 Markdown 编辑器（仅按扩展名判定）。 */
export function isMarkdownFilePath(filePath: string): boolean {
  if (!filePath) return false;
  const name = filePath.replace(/\\/g, '/').split('/').pop() ?? '';
  return MARKDOWN_RE.test(name);
}

/**
 * 触发 .md 打开的「来源动作」。
 * - tool-click:对话工具卡标题点击（Read/Edit/Write/ApplyPatch）
 * - file-list-click:Grep/Glob 结果文件列表点击
 * - context-menu-open:聊天区右键「内置编辑器打开」
 * - palette-open:命令面板 openFile
 * - extension-file-tree:扩展栏项目文件树点击
 * - extension-tab:扩展栏 Markdown 页签（页签/空态/+菜单入口）
 */
export type MarkdownOpenAction =
  | 'tool-click'
  | 'file-list-click'
  | 'context-menu-open'
  | 'palette-open'
  | 'extension-file-tree'
  | 'extension-tab';

/** .md 打开的目标界面。code-editor = 非 markdown 走原 CodeEditor。 */
export type MarkdownOpenSurface = 'preview-overlay' | 'editor-tab' | 'code-editor';

/**
 * 按来源动作决定 .md 打开的界面。
 * 对话内点击（chat 侧动作）→ 纯预览浮层；扩展栏入口 → 完整编辑器页签；
 * 非 markdown（或空路径）一律回退 CodeEditor（各入口原行为）。
 */
export function markdownSurfaceFromAction(
  action: MarkdownOpenAction,
  filePath: string,
): MarkdownOpenSurface {
  if (!isMarkdownFilePath(filePath)) return 'code-editor';
  return action === 'extension-file-tree' || action === 'extension-tab'
    ? 'editor-tab'
    : 'preview-overlay';
}

/**
 * 把文件路径归一成 REQ-047 编辑器树使用的「项目相对 POSIX 路径」。
 *
 * markdown-files API（server/utils/markdownTree.js）返回相对路径；FileTree
 * 点击给的是绝对路径。/api/projects/:id/file 两种都接受，但树的高亮/定位
 * 需要相对路径才能对上。
 * - 项目内绝对路径 → 项目相对（POSIX 分隔符）；
 * - 已经是相对路径 → 原样归一分隔符；
 * - 项目外路径 → 只归一分隔符，不伪造相对前缀。
 */
export function toMarkdownRelativePath(filePath: string, projectRoot: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const root = projectRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!root) return normalized;

  if (normalized.startsWith(`${root}/`)) {
    return normalized.slice(root.length + 1);
  }
  return normalized;
}
