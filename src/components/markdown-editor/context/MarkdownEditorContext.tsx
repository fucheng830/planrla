// src/components/markdown-editor/context/MarkdownEditorContext.tsx
//
// REQ-047 — Markdown 编辑器全局状态(open/close + 当前选中的项目/文件)。
// Provider 挂 AppContentInner,任何子组件可调 useMarkdownEditor().open() 打开面板。
// 镜像 KanbanContext 模式(独立 Provider,不侵入 PaletteOps)。
//
// REQ-072 — 双入口链路区分:
//   - surface 'portal':REQ-047 Sidebar 项目菜单入口(浮层卡片,原行为不变)。
//   - surface 'tab':扩展栏 Markdown 页签入口(嵌入扩展栏内容区渲染)。
// 两链路共用同一份 projectId/selectedPath 状态;close() 由面板关闭方调用,
// 页签链路的收敛由 AppContent 的 markdownTabSync effect 负责。

import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

import type { MarkdownEditorSurface } from '../../extension-panel/hooks/markdownTabSync';

interface MarkdownEditorState {
  isOpen: boolean;
  /** 当前打开链路(REQ-072):tab=扩展栏页签;portal=Sidebar 入口;未开为 null。 */
  surface: MarkdownEditorSurface | null;
  // 面板打开时锚定的项目(用 fullPath + projectId 建 editor session / 拉 md 树)。
  projectId: string | null;
  projectPath: string;
  selectedPath: string | null;
  /** REQ-047 Sidebar 入口:portal 浮层打开。 */
  open: (projectId: string, projectPath: string, initialPath?: string | null) => void;
  /** REQ-072 扩展栏页签入口:tab 嵌入打开。 */
  openTab: (projectId: string, projectPath: string, initialPath?: string | null) => void;
  /** REQ-072 页签链路重锚定项目(保留文件选择,selectedPath 不动)。 */
  retarget: (projectId: string, projectPath: string) => void;
  close: () => void;
  selectFile: (path: string | null) => void;
}

const MarkdownEditorContext = createContext<MarkdownEditorState | null>(null);

export function MarkdownEditorProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [surface, setSurface] = useState<MarkdownEditorSurface | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [projectPath, setProjectPath] = useState<string>('');
  const [selectedPath, setSelectedPath] = useState<string | null>(null);

  const open = useCallback(
    (pid: string, path: string, initialPath: string | null = null) => {
      setProjectId(pid);
      setProjectPath(path);
      setSelectedPath(initialPath);
      setSurface('portal');
      setIsOpen(true);
    },
    [],
  );

  const openTab = useCallback(
    (pid: string, path: string, initialPath: string | null = null) => {
      setProjectId(pid);
      setProjectPath(path);
      setSelectedPath(initialPath);
      setSurface('tab');
      setIsOpen(true);
    },
    [],
  );

  const retarget = useCallback((pid: string, path: string) => {
    setProjectId(pid);
    setProjectPath(path);
  }, []);

  const close = useCallback(() => {
    setIsOpen(false);
  }, []);

  const selectFile = useCallback((path: string | null) => {
    setSelectedPath(path);
  }, []);

  const value = useMemo<MarkdownEditorState>(
    () => ({ isOpen, surface, projectId, projectPath, selectedPath, open, openTab, retarget, close, selectFile }),
    [isOpen, surface, projectId, projectPath, selectedPath, open, openTab, retarget, close, selectFile],
  );

  return (
    <MarkdownEditorContext.Provider value={value}>{children}</MarkdownEditorContext.Provider>
  );
}

export function useMarkdownEditor(): MarkdownEditorState {
  const ctx = useContext(MarkdownEditorContext);
  if (!ctx) {
    throw new Error('useMarkdownEditor must be used within MarkdownEditorProvider');
  }
  return ctx;
}
