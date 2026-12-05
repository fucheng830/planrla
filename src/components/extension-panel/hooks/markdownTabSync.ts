// src/components/extension-panel/hooks/markdownTabSync.ts
//
// REQ-072 — 扩展栏 Markdown 页签 ↔ MarkdownEditorPanel 状态收敛决策。
//
// 背景（Archie 2026-12-05 bug 现场）：扩展栏 markdown 页签是占位符，真正的
// 编辑器（REQ-047 MarkdownEditorPanel）portal 自管 open，两套状态互不相通——
// 先点出扩展栏再点 .md 文件时占位页签与编辑器同时存在。
//
// 本模块是纯决策函数：AppContent 里的单个 effect 把「页签态 + 编辑器态」投影
// 进来，得到一个收敛动作。打开编辑器是显式命令（宿主 handler 直接调
// markdownEditor.openTab），不进本函数——否则「页签激活要求编辑器开」与
// 「编辑器关触发页签收敛」会互相打架，产生关了又开的死循环。

export type MarkdownEditorSurface = 'tab' | 'portal';

export type MarkdownTabSyncInput = {
  /** 当前激活的扩展栏页签（null = 面板未开/无激活页签）。 */
  activeTabId: string | null;
  /** 编辑器当前是否打开。 */
  editorOpen: boolean;
  /** 编辑器打开链路：tab=页签打开；portal=REQ-047 Sidebar 入口。 */
  editorSurface: MarkdownEditorSurface | null;
  /** 编辑器当前锚定的项目（未开为 null）。 */
  editorProjectId: string | null;
  /** 当前选中项目（null = 无项目，防御）。 */
  selectedProjectId: string | null;
};

export type MarkdownTabSyncAction =
  | 'none'
  /** 编辑器已关但页签还挂着 → 关页签（收敛，防死态）。 */
  | 'close-tab'
  /** 页签（或面板）已关但页签链路编辑器还开着 → 关编辑器。 */
  | 'close-editor'
  /** 选中项目切换 → 重锚定编辑器到新项目（保留文件选择）。 */
  | 'retarget-editor';

export function resolveMarkdownTabSync(input: MarkdownTabSyncInput): MarkdownTabSyncAction {
  const { activeTabId, editorOpen, editorSurface, editorProjectId, selectedProjectId } = input;
  const markdownTabActive = activeTabId === 'markdown';

  // REQ-047 portal 链路独立：Sidebar 入口开的编辑器完全不受页签状态影响。
  if (editorSurface === 'portal') return 'none';

  // 页签激活 → 编辑器应与选中项目保持一致。
  if (markdownTabActive) {
    if (!editorOpen) return 'close-tab';
    if (!selectedProjectId) return 'close-editor';
    if (editorProjectId !== selectedProjectId) return 'retarget-editor';
    return 'none';
  }

  // 页签不激活 → 页签链路的编辑器必须收敛（portal 链路上面已排除）。
  if (editorOpen) return 'close-editor';
  return 'none';
}
