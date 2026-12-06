import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity, CalendarClock, FileText, Folder, GitBranch, Globe, Inbox, KanbanSquare, LayoutDashboard, Plus, X } from 'lucide-react';
import { KanbanPanel } from '@planrla/kanban';
import { CronPromptsPanel } from '@planrla/scheduler';

import GitPanel from '../../git-panel/view/GitPanel';
import FileTree from '../../file-tree/view/FileTree';
import { MarkdownEditorPanel } from '../../markdown-editor/view/MarkdownEditorPanel';
import { BackgroundTasksContent } from '../../background-tasks/view/BackgroundTasksPanel';
import ErrorBoundary from '../../main-content/view/ErrorBoundary';
import { OverviewPage } from '../../workbench/pages/OverviewPage';
import { InboxPage } from '../../workbench/pages/InboxPage';
import { WorkflowPage } from '../../workbench/pages/WorkflowPage';
import type { Project } from '../../../types/app';
import type { SettingsMainTab } from '../../settings/types/types';
import type { ExtensionTabId, StaticExtensionTabId } from '../hooks/useExtensionPanel';
import { isProjectFileTab } from '../hooks/extensionPanelState';

import EmbeddedBrowser from './subcomponents/EmbeddedBrowser';
import { createReviewFileOpenHandler, type ExtensionFileOpenOptions } from './subcomponents/reviewFileOpen';

type ExtensionPanelProps = {
  selectedProject: Project;
  /** All projects (OverviewPage/WorkflowPage project pickers). */
  projects: Project[];
  onFileOpen?: (filePath: string, options?: ExtensionFileOpenOptions) => void;
  onShowSettings?: (tab?: SettingsMainTab) => void;
  /** REQ-060 续：打开后台任务 modal（原侧栏搜索旁按钮的入口迁入）。 */
  onOpenBackgroundTasks?: () => void;
  /** REQ-072 — 页签链路打开 Markdown 编辑器（当前选中项目）；页签开动作由调用方处理。 */
  onOpenMarkdownTab?: (projectId: string, projectPath: string) => void;
  /** Controlled tab state — owned by useExtensionPanel in AppContent so the
   *  header toolbar and sidebar can open/activate/toggle tabs too. */
  openTabs: ExtensionTabId[];
  activeTabId: ExtensionTabId | null;
  /** Per-project context for open `files:<projectId>` tabs. */
  fileProjects: Record<string, Project>;
  onOpenTab: (id: ExtensionTabId) => void;
  onActivateTab: (id: ExtensionTabId) => void;
  onCloseTab: (id: ExtensionTabId) => void;
  onClose: () => void;
};

// REQ-074：workflow 入口隐藏但仍留在 StaticExtensionTabId 联合（渲染分支/WorkflowPage
// 保留防恢复）——TAB_META 用 Exclude 缺省该键,其余键保持全键约束。
const TAB_META: Record<Exclude<StaticExtensionTabId, 'workflow'>, { labelKey: string; icon: typeof FileText }> = {
  markdown: { labelKey: 'extensionPanel.tabs.markdown', icon: FileText },
  review: { labelKey: 'extensionPanel.tabs.review', icon: GitBranch },
  browser: { labelKey: 'extensionPanel.tabs.browser', icon: Globe },
  kanban: { labelKey: 'tabs.kanban', icon: KanbanSquare },
  cron: { labelKey: 'tabs.cron', icon: CalendarClock },
  // REQ-060：工作台页面从 rail 移入扩展栏（Archie 2026-12-01）
  overview: { labelKey: 'common:tabs.overview', icon: LayoutDashboard },
  inbox: { labelKey: 'common:tabs.inbox', icon: Inbox },
  backgroundTasks: { labelKey: 'tabs.backgroundTasks', icon: Activity },
  // REQ-059 验收后隐藏 browserUse（智能体浏览器会话）入口——功能代码保留，
  // 需要恢复时把 browserUse 加回 TAB_META 即可。
  // REQ-074（Archie 2026-12-06「研发流程看板去掉」）：workflow 页签入口移除——
  // TAB_META 无条目则页签条/「+」菜单/空态入口均不再出现；下方 activeTabId === 'workflow'
  // 渲染分支与 WorkflowPage 保留（防后续恢复）。reducer 侧 HIDDEN_TAB_IDS 守卫
  // 拦截总览页「进入研发流程」chip 的 onOpenTab('workflow')（见 extensionPanelState.ts）。
  // 需要恢复时把 workflow 加回 TAB_META 并撤掉 HIDDEN_TAB_IDS 守卫即可。
};

const MIN_PANEL_WIDTH = 300;

/**
 * Right-side extension panel with dynamic tabs (like VS Code editor tabs).
 * Default width is 50% of the container; drag the left edge to resize.
 */
export default function ExtensionPanel({
  selectedProject,
  projects,
  onFileOpen,
  onShowSettings,
  onOpenBackgroundTasks,
  onOpenMarkdownTab,
  openTabs,
  activeTabId,
  fileProjects,
  onOpenTab,
  onActivateTab,
  onCloseTab,
  onClose,
}: ExtensionPanelProps) {
  const { t } = useTranslation();
  const [panelWidth, setPanelWidth] = useState<number>(0); // 0 = use 50% via flex-basis
  const [isResizing, setIsResizing] = useState(false);
  const [newTabMenuOpen, setNewTabMenuOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const newTabMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!newTabMenuOpen) return;
    const close = (e: MouseEvent) => {
      if (newTabMenuRef.current && !newTabMenuRef.current.contains(e.target as Node)) {
        setNewTabMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [newTabMenuOpen]);

  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
  }, []);

  // REQ-072 — 「+」菜单/空态入口点 Markdown:页签与编辑器一起打开(显式命令);
  // 其余页签只开页签。编辑器已随页签链路打开时不重复 open(保留文件选择)。
  const handleOpenTabWithEditor = useCallback((id: StaticExtensionTabId) => {
    if (id === 'markdown' && activeTabId !== 'markdown') {
      if (selectedProject?.projectId && selectedProject.fullPath) {
        onOpenMarkdownTab?.(selectedProject.projectId, selectedProject.fullPath);
      }
    }
    onOpenTab(id);
  }, [onOpenTab, onOpenMarkdownTab, selectedProject, activeTabId]);

  useEffect(() => {
    if (!isResizing) return;
    const handleMouseMove = (e: MouseEvent) => {
      const container = containerRef.current?.parentElement;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      // Width = distance from cursor to container's right edge.
      const newWidth = rect.right - e.clientX;
      const maxWidth = rect.width - 300; // leave at least 300px for chat
      if (newWidth >= MIN_PANEL_WIDTH && newWidth <= maxWidth) {
        setPanelWidth(newWidth);
      }
    };
    const handleMouseUp = () => setIsResizing(false);
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isResizing]);

  // When panelWidth is 0, use flex: 1 (shares space equally with chat → ~50%).
  // When user drags, switch to explicit pixel width.
  const widthStyle = panelWidth > 0 ? { width: `${panelWidth}px`, flexShrink: 0 } : { flex: 1 };

  return (
    <div
      ref={containerRef}
      className="relative flex h-full flex-shrink-0 flex-col border-l border-workbench-border bg-workbench-surface"
      style={widthStyle}
    >
      {/* Left resize handle — drag to adjust panel width */}
      <div
        onMouseDown={handleResizeStart}
        className="absolute inset-y-0 left-0 z-20 w-1.5 cursor-col-resize bg-transparent hover:bg-workbench-accent/50"
      />

      {/* Tab bar — dynamic, only shows opened tabs */}
      {openTabs.length > 0 && (
        <div className="flex items-stretch border-b border-workbench-border">
          {openTabs.map((tabId) => {
            const fileProject = isProjectFileTab(tabId) ? fileProjects[tabId] : undefined;
            // REQ-074：workflow 已从 TAB_META 移除（reducer 守卫挡住新建路径），
            // 无 meta 的残留 id 渲染为无图标页签而不是崩溃。
            const meta = fileProject ? undefined : (TAB_META as Record<string, { labelKey: string; icon: typeof FileText } | undefined>)[tabId];
            const isActive = tabId === activeTabId;
            const label = fileProject ? fileProject.displayName : (meta ? t(meta.labelKey) : tabId);
            const Icon = fileProject ? Folder : (meta?.icon ?? Folder);
            return (
              <div
                key={tabId}
                onClick={() => onActivateTab(tabId)}
                className={`group flex cursor-pointer items-center gap-1.5 border-r border-border px-3 py-1.5 text-xs transition-colors ${
                  isActive ? 'bg-workbench-muted font-medium text-workbench-ink' : 'text-workbench-subtle hover:bg-workbench-muted'
                }`}
              >
                <Icon className="h-3 w-3" />
                <span>{label}</span>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onCloseTab(tabId); }}
                  className="ds-focus-ring ml-1 flex size-4 items-center justify-center rounded text-workbench-subtle hover:bg-workbench-muted hover:text-workbench-ink"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
          {/* New tab dropdown — click + to see menu of available panels */}
          <div className="relative flex items-center" ref={newTabMenuRef}>
            <button
              type="button"
              onClick={() => setNewTabMenuOpen((v) => !v)}
              className="ds-focus-ring flex h-full items-center justify-center px-2 text-workbench-subtle hover:bg-workbench-muted hover:text-workbench-ink"
              aria-label="New tab"
              title="New tab"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            {newTabMenuOpen && (
              <div className="absolute right-0 top-full z-30 mt-1 min-w-36 rounded-md border border-workbench-border bg-workbench-raised p-1 shadow-lg">
                {(Object.keys(TAB_META) as (keyof typeof TAB_META)[]).map((id) => {
                  const meta = TAB_META[id];
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => { handleOpenTabWithEditor(id); setNewTabMenuOpen(false); }}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-workbench-subtle hover:bg-workbench-muted hover:text-workbench-ink"
                    >
                      <meta.icon className="h-3 w-3" />
                      {t(meta.labelKey)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto flex h-full items-center justify-center px-2 text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label="Close panel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Content area */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {/* Empty state — clickable entry points */}
        {activeTabId === null && (
          <div className="flex h-full flex-col items-center justify-center gap-6 p-6">
            {(Object.keys(TAB_META) as (keyof typeof TAB_META)[]).map((id) => {
              const meta = TAB_META[id];
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleOpenTabWithEditor(id)}
                  className="flex flex-col items-center gap-2 text-muted-foreground/50 transition-colors hover:text-foreground"
                >
                  <meta.icon className="h-10 w-10" strokeWidth={1} />
                  <span className="text-xs">{t(meta.labelKey)}</span>
                </button>
              );
            })}
          </div>
        )}

        {activeTabId === 'markdown' && (
          <ErrorBoundary showDetails>
            {/* REQ-072 — 页签即编辑器:嵌入态 MarkdownEditorPanel(复用 REQ-047
                面板与 AI 选段改;close 后由 AppContent tabSync effect 收敛页签)。 */}
            <MarkdownEditorPanel variant="embedded" />
          </ErrorBoundary>
        )}
        {activeTabId === 'review' && (
          <GitPanel
            selectedProject={selectedProject}
            isMobile={false}
            onFileOpen={onFileOpen ? createReviewFileOpenHandler(onFileOpen) : undefined}
          />
        )}
        {activeTabId === 'browser' && (
          <EmbeddedBrowser overlayActive={newTabMenuOpen} />
        )}
        {activeTabId === 'kanban' && (
          <KanbanPanel isVisible mainAgentSessionId={selectedProject.mainAgentSessionId ?? null} />
        )}
        {activeTabId === 'cron' && (
          <CronPromptsPanel isVisible />
        )}
        {/* REQ-060 续：后台任务——内容直接嵌入扩展栏 tab（不再开 modal）。 */}
        {activeTabId === 'backgroundTasks' && <BackgroundTasksContent />}

        {activeTabId === 'overview' && (
          <div className="h-full overflow-y-auto">
            <ErrorBoundary showDetails>
              <OverviewPage
                project={selectedProject}
                projects={projects}
                onOpenWorkflow={() => onOpenTab('workflow')}
                onOpenInbox={() => onOpenTab('inbox')}
              />
            </ErrorBoundary>
          </div>
        )}
        {activeTabId === 'inbox' && (
          <div className="h-full overflow-y-auto">
            <ErrorBoundary showDetails>
              <InboxPage project={selectedProject} />
            </ErrorBoundary>
          </div>
        )}
        {activeTabId === 'workflow' && (
          <div className="h-full overflow-y-auto">
            <ErrorBoundary showDetails>
              <WorkflowPage projectName={selectedProject.displayName} projects={projects} />
            </ErrorBoundary>
          </div>
        )}

        {/* Per-project file trees — each open tab keeps its FileTree mounted so
            expanded dirs/search/scroll survive tab switches. */}
        {openTabs.filter(isProjectFileTab).map((tabId) => {
          const fileProject = fileProjects[tabId];
          if (!fileProject) return null;
          const isActive = tabId === activeTabId;
          return (
            <div key={tabId} className={`absolute inset-0 flex flex-col ${isActive ? '' : 'hidden'}`}>
              <FileTree
                selectedProject={fileProject}
                onFileOpen={(filePath) => onFileOpen?.(filePath, { projectId: fileProject.projectId })}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
