import React, { useCallback, useEffect, useState } from 'react';
import { Folder, X } from 'lucide-react';
import { ChatInterface } from '@planrla/chat';

import FileRefContextMenu from '../../chat/view/FileRefContextMenu';
import ExtensionPanel from '../../extension-panel/view/ExtensionPanel';
import type { ExtensionTabId } from '../../extension-panel/hooks/useExtensionPanel';
import { isProjectFileTab } from '../../extension-panel/hooks/extensionPanelState';
import FileTree from '../../file-tree/view/FileTree';
import GitRepositoryModal from '../../git-panel/view/modals/GitRepositoryModal';
import PluginTabContent from '../../plugins/view/PluginTabContent';
import type { MainContentProps } from '../types/types';
import type { CodeEditorDiffInfo } from '../../code-editor/types/types';
import { usePaletteOpsRegister } from '../../../contexts/PaletteOpsContext';
import { useUiPreferences } from '../../../hooks/useUiPreferences';
import { useEditorSidebar } from '../../code-editor/hooks/useEditorSidebar';
import {
  markdownSurfaceFromAction,
  toMarkdownRelativePath,
  type MarkdownOpenAction,
} from '../../markdown-editor/hooks/markdownRouting';
import { MarkdownPreviewOverlay } from '../../markdown-editor/view/MarkdownPreviewOverlay';
import EditorSidebar from '../../code-editor/view/EditorSidebar';

import MainContentHeader from './subcomponents/MainContentHeader';
import MainContentStateView from './subcomponents/MainContentStateView';
import ErrorBoundary from './ErrorBoundary';

function MainContent({
  selectedProject,
  selectedSession,
  activeTab,
  setActiveTab,
  ws,
  sendMessage,
  isMobile,
  onMenuClick,
  isLoading,
  onInputFocusChange,
  onSessionProcessing,
  onSessionIdle,
  onSessionCompleted,
  processingSessions,
  onNavigateToSession,
  onSessionEstablished,
  onShowSettings,
  onOpenBackgroundTasks,
  onOpenMarkdownTab,
  externalMessageUpdate,
  newSessionTrigger,
  allPickerSessions,
  projects,
  onForkAtMessage,
  extensionPanel,
}: MainContentProps) {
  const { preferences } = useUiPreferences();
  const { autoExpandTools, showRawParameters, showThinking, autoScrollToBottom, sendByCtrlEnter } = preferences;

  // REQ-058 — panel controller is owned by AppContent (shared with the sidebar).
  const {
    isOpen: isExtensionOpen,
    openTabs: extensionTabs,
    activeTabId: extensionActiveTab,
    fileProjects: extensionFileProjects,
    openTab: openExtensionTab,
    closeTab: closeExtensionTab,
    toggleTab: toggleExtensionTab,
    togglePanel: toggleExtensionPanel,
    closePanel: closeExtensionPanel,
    setActiveTabId: setExtensionActiveTab,
  } = extensionPanel;
  const [isGitModalOpen, setIsGitModalOpen] = useState(false);
  // REQ-058 — open project file-tree tabs (shared desktop/mobile state).
  const extensionFileTabs: ExtensionTabId[] = extensionTabs.filter(isProjectFileTab);
  const extensionActiveFileTab = extensionActiveTab !== null && isProjectFileTab(extensionActiveTab) ? extensionActiveTab : null;

  const {
    editingFile,
    openFiles,
    activeFileKey,
    editorWidth,
    editorExpanded,
    hasManualWidth,
    resizeHandleRef,
    handleFileOpen: handleCodeFileOpen,
    handleCloseEditor,
    handleCloseFile,
    handleSwitchFile,
    handleToggleEditorExpand,
    handleResizeStart,
  } = useEditorSidebar({
    selectedProject,
    isMobile,
  });

  // REQ-072 复验 — .md 打开浮层状态(对话内点击的纯预览)。单文件浮层:
  // 再次点击换文件即替换内容,Esc/X/遮罩关闭。
  const [mdPreview, setMdPreview] = useState<{ projectId: string; filePath: string } | null>(null);
  const closeMdPreview = useCallback(() => setMdPreview(null), []);

  // REQ-072 — 文件打开分流(按来源动作):
  //   对话内点击(工具卡/文件列表/右键内置打开/命令面板)→ 纯预览浮层;
  //   扩展栏文件树/页签 → 完整编辑器页签(目录树+编辑);
  //   非 markdown → CodeEditor(各入口原行为)。
  // diffInfo 与 CodeEditorDiffInfo 兼容(structural 子集);带 diff 的 Review
  // 打开永远走 CodeEditor(diff 视图不属于 markdown 预览)。
  const handleFileOpenFrom = useCallback(
    (action: MarkdownOpenAction, filePath: string, diffInfo: CodeEditorDiffInfo | null = null, projectId?: string) => {
      if (!diffInfo) {
        const surface = markdownSurfaceFromAction(action, filePath);
        if (surface !== 'code-editor') {
          const target =
            (projectId ? projects?.find((p) => p.projectId === projectId) : undefined)
            ?? selectedProject;
          if (target?.projectId && target.fullPath) {
            if (surface === 'editor-tab') {
              onOpenMarkdownTab?.(target.projectId, target.fullPath, toMarkdownRelativePath(filePath, target.fullPath));
            } else {
              setMdPreview({ projectId: target.projectId, filePath: toMarkdownRelativePath(filePath, target.fullPath) });
            }
            return;
          }
        }
      }
      handleCodeFileOpen(filePath, diffInfo, projectId);
    },
    [handleCodeFileOpen, onOpenMarkdownTab, projects, selectedProject],
  );

  // 兼容包装:原 handleFileOpen 签名(无来源语义的调用方默认对话动作)。
  const handleFileOpen = useCallback(
    (filePath: string, diffInfo: CodeEditorDiffInfo | null = null, projectId?: string) => {
      handleFileOpenFrom('tool-click', filePath, diffInfo, projectId);
    },
    [handleFileOpenFrom],
  );

  // REQ-072 复验 — 扩展栏文件树入口:保持完整编辑器(目录树+编辑)。
  const handleExtensionTreeFileOpen = useCallback(
    (filePath: string, projectId?: string) => {
      handleFileOpenFrom('extension-file-tree', filePath, null, projectId);
    },
    [handleFileOpenFrom],
  );

  useEffect(() => {
    if (activeTab === 'git' && selectedProject) {
      setIsGitModalOpen(true);
    }
  }, [activeTab, selectedProject]);

  const handleCloseGitModal = useCallback(() => {
    setIsGitModalOpen(false);
    if (activeTab === 'git') {
      setActiveTab('chat');
    }
  }, [activeTab, setActiveTab]);

  usePaletteOpsRegister({
    openFile: (filePath: string) => {
      // Open in the right-side editor sidebar without switching tabs — the file
      // tree now lives in the extension panel, so the main area stays on the
      // current tab (usually chat) while the file opens alongside it.
      // REQ-072 复验:palette 属对话侧轻量入口,.md 走纯预览浮层。
      handleFileOpenFrom('palette-open', filePath);
    },
  });

  // REQ-072 — Markdown 页签的顶栏快捷按钮/页签点击:先确保编辑器随页签打开
  // (显式命令),再走常规 toggle;其余页签保持原 toggle 行为。
  // 编辑器已由页签链路打开时不重复 open(避免重置文件选择);
  // 无选中项目时只切页签,tabSync effect 会收敛掉无项目死态。
  const handleToggleExtensionTab = useCallback((id: ExtensionTabId) => {
    if (id === 'markdown' && !(isExtensionOpen && extensionActiveTab === 'markdown')) {
      if (selectedProject?.projectId && selectedProject?.fullPath) {
        onOpenMarkdownTab?.(selectedProject.projectId, selectedProject.fullPath);
      }
    }
    toggleExtensionTab(id);
  }, [toggleExtensionTab, onOpenMarkdownTab, selectedProject?.projectId, selectedProject?.fullPath, isExtensionOpen, extensionActiveTab]);

  if (isLoading) {
    return <MainContentStateView mode="loading" isMobile={isMobile} onMenuClick={onMenuClick} />;
  }

  if (!selectedProject) {
    return <MainContentStateView mode="empty" isMobile={isMobile} onMenuClick={onMenuClick} />;
  }

  return (
    <div className="flex h-full flex-col bg-workbench-canvas">
      <MainContentHeader
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onToggleExtension={toggleExtensionPanel}
        isExtensionOpen={isExtensionOpen}
        extensionActiveTab={isExtensionOpen ? extensionActiveTab : null}
        onToggleExtensionTab={handleToggleExtensionTab}
        selectedProject={selectedProject}
        selectedSession={selectedSession}
        isMobile={isMobile}
        onMenuClick={onMenuClick}
      />

      {/* REQ-055: chat-wide right-click file actions (delegated, portal menu). */}
      <FileRefContextMenu selectedProject={selectedProject} onOpenInEditor={handleFileOpen}>
      <div className={`flex min-h-0 flex-1 overflow-hidden bg-workbench-canvas`}>
        <div className={`flex min-h-0 min-w-[200px] flex-col overflow-hidden ${editorExpanded ? 'hidden' : ''} flex-1`}>
          <div className={`h-full ${(activeTab === 'chat' || activeTab === 'files' || activeTab === 'git') ? 'block' : 'hidden'}`}>
            <ErrorBoundary showDetails>
              <ChatInterface
                selectedProject={selectedProject}
                selectedSession={selectedSession}
                ws={ws}
                sendMessage={sendMessage}
                onFileOpen={handleFileOpen}
                onInputFocusChange={onInputFocusChange}
                onSessionProcessing={onSessionProcessing}
                onSessionIdle={onSessionIdle}
                onSessionCompleted={onSessionCompleted}
                processingSessions={processingSessions}
                onNavigateToSession={onNavigateToSession}
                onSessionEstablished={onSessionEstablished}
                onShowSettings={onShowSettings}
                autoExpandTools={autoExpandTools}
                showRawParameters={showRawParameters}
                showThinking={showThinking}
                autoScrollToBottom={autoScrollToBottom}
                sendByCtrlEnter={sendByCtrlEnter}
                externalMessageUpdate={externalMessageUpdate}
                newSessionTrigger={newSessionTrigger}
                allPickerSessions={allPickerSessions}
                onForkAtMessage={onForkAtMessage}
              />
            </ErrorBoundary>
          </div>

          <GitRepositoryModal
            isOpen={isGitModalOpen}
            selectedProject={selectedProject}
            isMobile={isMobile}
            onClose={handleCloseGitModal}
            onFileOpen={handleFileOpen}
          />

          {activeTab.startsWith('plugin:') && (
            <div className="h-full overflow-hidden">
              <PluginTabContent
                pluginName={activeTab.replace('plugin:', '')}
                selectedProject={selectedProject}
                selectedSession={selectedSession}
              />
            </div>
          )}

          {/* REQ-060：overview/inbox/workflow/schedule 工作台页面已移入右侧扩展栏
              （ExtensionPanel 渲染），主区不再承载全屏工作台页。 */}

        </div>

        {isExtensionOpen && selectedProject && !isMobile && (
          <ExtensionPanel
            selectedProject={selectedProject}
            projects={projects ?? []}
            // Review 标签带 diffInfo 打开（以 diff 形式展示）；项目文件树带其所属
            // 项目的 projectId；都不带时回退到当前选中项目。
            // REQ-072 复验:文件树 .md 走完整编辑器(extension-file-tree 动作),
            // 其余走 CodeEditor;Review diffInfo 直通。
            onFileOpen={(filePath, options) => {
              if (options?.diffInfo) {
                handleCodeFileOpen(filePath, options.diffInfo, options?.projectId);
              } else {
                handleExtensionTreeFileOpen(filePath, options?.projectId);
              }
            }}
            onShowSettings={onShowSettings}
            onOpenBackgroundTasks={onOpenBackgroundTasks}
            onOpenMarkdownTab={onOpenMarkdownTab}
            openTabs={extensionTabs}
            activeTabId={extensionActiveTab}
            fileProjects={extensionFileProjects}
            onOpenTab={openExtensionTab}
            onActivateTab={setExtensionActiveTab}
            onCloseTab={closeExtensionTab}
            onClose={closeExtensionPanel}
          />
        )}

        {/* REQ-058 mobile: the project file tree shows as a full-screen layer
            (chat stays untouched behind it); closing it returns to the session. */}
        {isMobile && isExtensionOpen && extensionFileTabs.length > 0 && (
          <div className="fixed inset-0 z-40 flex flex-col bg-workbench-canvas">
            <div className="flex items-center gap-2 border-b border-workbench-border px-2 py-2">
              <button
                type="button"
                className="ds-focus-ring flex items-center gap-1 rounded-md p-1.5 text-sm text-workbench-ink hover:bg-workbench-muted"
                onClick={() => {
                  // Back: hide the mobile file layer; tabs stay open for reuse.
                  toggleExtensionPanel();
                }}
              >
                <X className="h-4 w-4" />
                <span className="max-w-40 truncate">
                  {extensionActiveFileTab ? extensionFileProjects[extensionActiveFileTab]?.displayName : ''}
                </span>
              </button>
              {extensionFileTabs.length > 1 && (
                <div className="ml-auto flex items-center gap-1 overflow-x-auto">
                  {extensionFileTabs.map((tabId) => (
                    <button
                      key={tabId}
                      type="button"
                      onClick={() => setExtensionActiveTab(tabId)}
                      className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs ${tabId === extensionActiveFileTab ? 'bg-workbench-muted font-medium text-workbench-ink' : 'text-workbench-subtle'}`}
                    >
                      <Folder className="h-3 w-3" />
                      <span className="max-w-24 truncate">{extensionFileProjects[tabId]?.displayName ?? tabId}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="relative min-h-0 flex-1">
              {extensionFileTabs.map((tabId) => {
                const fileProject = extensionFileProjects[tabId];
                if (!fileProject) return null;
                const isActive = tabId === extensionActiveFileTab;
                return (
                  <div key={tabId} className={`absolute inset-0 flex flex-col ${isActive ? '' : 'hidden'}`}>
                    <FileTree
                      selectedProject={fileProject}
                      onFileOpen={(filePath) => handleFileOpen(filePath, null, fileProject.projectId)}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <EditorSidebar
          editingFile={editingFile}
          openFiles={openFiles}
          activeFileKey={activeFileKey}
          isMobile={isMobile}
          editorExpanded={editorExpanded}
          editorWidth={editorWidth}
          hasManualWidth={hasManualWidth}
          resizeHandleRef={resizeHandleRef}
          onResizeStart={handleResizeStart}
          onCloseEditor={handleCloseEditor}
          onCloseFile={handleCloseFile}
          onSwitchFile={handleSwitchFile}
          onToggleEditorExpand={handleToggleEditorExpand}
          projectPath={selectedProject.path}
          fillSpace={false}
        />
      </div>
      </FileRefContextMenu>

      {/* REQ-072 复验 — 对话内点 .md 的纯预览浮层(无目录树/编辑工具栏) */}
      {mdPreview && (
        <MarkdownPreviewOverlay
          projectId={mdPreview.projectId}
          filePath={mdPreview.filePath}
          onClose={closeMdPreview}
        />
      )}
    </div>
  );
}

export default React.memo(MainContent);
