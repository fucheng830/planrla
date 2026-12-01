import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Folder, X } from 'lucide-react';
import { ChatInterface } from '@planrla/chat';

import FileRefContextMenu from '../../chat/view/FileRefContextMenu';
import ExtensionPanel from '../../extension-panel/view/ExtensionPanel';
import type { ExtensionPanelController, ExtensionTabId } from '../../extension-panel/hooks/useExtensionPanel';
import { isProjectFileTab } from '../../extension-panel/hooks/extensionPanelState';
import FileTree from '../../file-tree/view/FileTree';
import GitRepositoryModal from '../../git-panel/view/modals/GitRepositoryModal';
import PluginTabContent from '../../plugins/view/PluginTabContent';
import type { MainContentProps } from '../types/types';
import { usePaletteOpsRegister } from '../../../contexts/PaletteOpsContext';
import { useUiPreferences } from '../../../hooks/useUiPreferences';
import { authenticatedFetch } from '../../../utils/api';
import { useEditorSidebar } from '../../code-editor/hooks/useEditorSidebar';
import EditorSidebar from '../../code-editor/view/EditorSidebar';
import { OverviewPage } from '../../workbench/pages/OverviewPage';
import { InboxPage } from '../../workbench/pages/InboxPage';
import { WorkflowPage } from '../../workbench/pages/WorkflowPage';
import { SchedulePage } from '../../workbench/pages/SchedulePage';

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
  externalMessageUpdate,
  newSessionTrigger,
  allPickerSessions,
  projects,
  onForkAtMessage,
  onToggleTerminalPanel,
  extensionPanel,
}: MainContentProps) {
  const { t } = useTranslation();
  const { preferences } = useUiPreferences();
  const { autoExpandTools, showRawParameters, showThinking, autoScrollToBottom, sendByCtrlEnter } = preferences;

  const [browserUseEnabled, setBrowserUseEnabled] = useState(false);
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

  const shouldShowBrowserTab = browserUseEnabled;

  const {
    editingFile,
    openFiles,
    activeFileKey,
    editorWidth,
    editorExpanded,
    hasManualWidth,
    resizeHandleRef,
    handleFileOpen,
    handleCloseEditor,
    handleCloseFile,
    handleSwitchFile,
    handleToggleEditorExpand,
    handleResizeStart,
  } = useEditorSidebar({
    selectedProject,
    isMobile,
  });

  const loadBrowserUseSettings = useCallback(async () => {
    try {
      const response = await authenticatedFetch('/api/browser-use/settings');
      const data = await response.json();
      setBrowserUseEnabled(Boolean(response.ok && data?.success !== false && data?.data?.settings?.enabled));
    } catch {
      setBrowserUseEnabled(false);
    }
  }, []);

  useEffect(() => {
    void loadBrowserUseSettings();
    window.addEventListener('browserUseSettingsChanged', loadBrowserUseSettings);
    return () => window.removeEventListener('browserUseSettingsChanged', loadBrowserUseSettings);
  }, [loadBrowserUseSettings]);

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
      handleFileOpen(filePath);
    },
  });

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
        onToggleTerminalPanel={onToggleTerminalPanel}
        onToggleExtension={toggleExtensionPanel}
        isExtensionOpen={isExtensionOpen}
        extensionActiveTab={isExtensionOpen ? extensionActiveTab : null}
        onToggleExtensionTab={toggleExtensionTab}
        selectedProject={selectedProject}
        selectedSession={selectedSession}
        shouldShowBrowserTab={shouldShowBrowserTab}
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

          {activeTab === 'overview' && (
            <div className="h-full">
              <ErrorBoundary showDetails>
                <OverviewPage
                  project={selectedProject}
                  projects={projects}
                  onOpenWorkflow={() => setActiveTab('workflow')}
                  onOpenInbox={() => setActiveTab('inbox')}
                />
              </ErrorBoundary>
            </div>
          )}

          {activeTab === 'inbox' && (
            <div className="h-full">
              <ErrorBoundary showDetails>
                <InboxPage project={selectedProject} />
              </ErrorBoundary>
            </div>
          )}

          {activeTab === 'workflow' && (
            <div className="h-full">
              <ErrorBoundary showDetails>
                <WorkflowPage projectName={selectedProject.displayName} projects={projects} />
              </ErrorBoundary>
            </div>
          )}

          {activeTab === 'schedule' && (
            <div className="h-full">
              <ErrorBoundary showDetails>
                <SchedulePage
                  projectId={selectedProject.projectId}
                  projectPath={selectedProject.fullPath ?? selectedProject.path ?? ''}
                />
              </ErrorBoundary>
            </div>
          )}

        </div>

        {isExtensionOpen && selectedProject && !isMobile && (
          <ExtensionPanel
            selectedProject={selectedProject}
            // Review 标签带 diffInfo 打开（以 diff 形式展示）；项目文件树带其所属
            // 项目的 projectId；都不带时回退到当前选中项目。
            onFileOpen={(filePath, options) =>
              handleFileOpen(filePath, options?.diffInfo ?? null, options?.projectId)
            }
            onShowSettings={onShowSettings}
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
                <span className="truncate max-w-40">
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
    </div>
  );
}

export default React.memo(MainContent);
