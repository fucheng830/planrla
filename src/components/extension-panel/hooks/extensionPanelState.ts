import type { Project } from '../../../types/app';

// REQ-059 验收后 browserUse（智能体浏览器会话）入口隐藏；功能代码保留，
// 恢复入口时把 'browserUse' 加回本联合类型并补回 ExtensionPanel TAB_META。
export type StaticExtensionTabId =
  | 'markdown'
  | 'review'
  | 'browser'
  | 'kanban'
  | 'cron'
  // REQ-060：工作台页面（原 rail 的 overview/inbox/workflow）移入扩展栏。
  // 这些 tab 的内容是全功能工作台页面（非面板小件），渲染在 ExtensionPanel。
  | 'overview'
  | 'inbox'
  | 'workflow'
  // REQ-060 续：后台任务入口从侧栏搜索旁移入扩展栏（定时后面）。
  // 该 tab 点击时由 ExtensionPanel 打开原 modal，面板本体不变。
  | 'backgroundTasks';
export type ProjectFileTabId = `files:${string}`;
export type ExtensionTabId = StaticExtensionTabId | ProjectFileTabId;
export type ExtensionPanelState = {
  isOpen: boolean;
  openTabs: ExtensionTabId[];
  activeTabId: ExtensionTabId | null;
  fileProjects: Record<string, Project>;
};
export type ExtensionPanelAction =
  | { type: 'open-project'; project: Project }
  | { type: 'open-tab' | 'toggle-tab'; id: ExtensionTabId }
  | { type: 'close-tab' | 'activate-tab'; id: ExtensionTabId }
  | { type: 'close-panel' | 'toggle-panel' };

export const initialExtensionPanelState: ExtensionPanelState = { isOpen: false, openTabs: [], activeTabId: null, fileProjects: {} };
export const isProjectFileTab = (id: ExtensionTabId): id is ProjectFileTabId => id.startsWith('files:');

// REQ-074（Archie 2026-12-06「研发流程看板去掉」）：入口已移除的静态 tab id。
// ExtensionPanel TAB_META 已无 workflow 条目——若放行 open-tab，OverviewPage 的
// 「进入研发流程」chip 会把无 meta 的 id 塞进 openTabs，页签条 t(meta!.labelKey) 崩溃，
// 故 reducer 层对 hidden id 一律 no-op。状态机纯内存无持久化，刷新即收敛，无残留路径。
// 恢复入口时把 workflow 加回 ExtensionPanel TAB_META 并从此处移除即可。
const HIDDEN_TAB_IDS: ReadonlySet<StaticExtensionTabId> = new Set(['workflow']);

function openTab(state: ExtensionPanelState, id: ExtensionTabId): ExtensionPanelState {
  return { ...state, isOpen: true, activeTabId: id, openTabs: state.openTabs.includes(id) ? state.openTabs : [...state.openTabs, id] };
}

function closeTab(state: ExtensionPanelState, id: ExtensionTabId): ExtensionPanelState {
  const openTabs = state.openTabs.filter((tab) => tab !== id);
  const fileProjects = { ...state.fileProjects };
  if (isProjectFileTab(id)) delete fileProjects[id];
  return { ...state, openTabs, fileProjects, activeTabId: state.activeTabId === id ? openTabs[openTabs.length - 1] ?? null : state.activeTabId };
}

export function extensionPanelReducer(state: ExtensionPanelState, action: ExtensionPanelAction): ExtensionPanelState {
  // REQ-074：隐藏入口的 id 不参与打开/切换/激活（close-tab 不拦——残留态可清理）。
  // close-panel/toggle-panel 无 id 字段，先确认再查集合。
  const actionId = 'id' in action ? action.id : null;
  if (
    actionId !== null &&
    !isProjectFileTab(actionId) &&
    HIDDEN_TAB_IDS.has(actionId) &&
    (action.type === 'open-tab' || action.type === 'toggle-tab' || action.type === 'activate-tab')
  ) {
    return state;
  }
  switch (action.type) {
    case 'open-project': {
      const id: ProjectFileTabId = `files:${action.project.projectId}`;
      return openTab({ ...state, fileProjects: { ...state.fileProjects, [id]: action.project } }, id);
    }
    case 'open-tab': return openTab(state, action.id);
    case 'close-tab': return closeTab(state, action.id);
    case 'activate-tab': return { ...state, activeTabId: action.id };
    case 'close-panel': return { ...state, isOpen: false };
    case 'toggle-panel': return { ...state, isOpen: !state.isOpen };
    case 'toggle-tab': {
      if (!state.isOpen || state.activeTabId !== action.id) return openTab(state, action.id);
      const next = closeTab(state, action.id);
      return next.openTabs.length ? next : { ...next, isOpen: false };
    }
  }
}
