import type { AppTab } from '../../../../types/app';
import type { SidebarSearchMode } from '../../types/types';

/** rail 的四个工作台页入口。 */
const WORKBENCH_RAIL_TABS = ['overview', 'inbox', 'workflow', 'schedule'] as const;

type RailInput = {
  activeTab: AppTab | undefined;
  searchMode: SidebarSearchMode;
};

/**
 * rail 上应高亮的项。
 *
 * 聊天页(主视图:项目列表 + 最近)高亮「会话」;工作台页高亮对应入口;其它标签页
 * (git、插件)不高亮任何项。
 *
 * 不看 `searchMode`:侧栏模式只是侧栏自己的显示状态(比如搜索框切到会话内容),
 * 不代表用户离开了聊天页。此前这里在聊天页返回 `searchMode`(默认 `'projects'`),
 * 而 rail 没有 id 为 `projects` 的项,结果主视图下整个 rail 一个都不高亮。
 */
export function resolveActiveRailId({ activeTab }: RailInput): string | null {
  if (activeTab === 'chat') return 'sessions';
  if (isWorkbenchRailTab(activeTab)) return activeTab;
  return null;
}

function isWorkbenchRailTab(tab: AppTab | undefined): tab is (typeof WORKBENCH_RAIL_TABS)[number] {
  return (WORKBENCH_RAIL_TABS as readonly string[]).includes(tab ?? '');
}

/**
 * 点击 rail 项后要做的事:打开哪个标签页、是否切侧栏模式。
 *
 * 「会话」只切回聊天页,**不切侧栏模式**。回归背景:chip 行(项目|会话|回收站)
 * 移除后,`'sessions'` 模式的平铺会话列表不再有任何出口——再点一次「会话」也
 * 退不出来,只能刷新页面。所以 rail 不再把侧栏带进那个视图。
 */
export function resolveRailSelect(
  id: string
): { openTab: 'chat' | (typeof WORKBENCH_RAIL_TABS)[number] | null; searchMode: SidebarSearchMode | null } {
  if (id === 'sessions') return { openTab: 'chat', searchMode: null };
  if (isWorkbenchRailTab(id as AppTab)) return { openTab: id as (typeof WORKBENCH_RAIL_TABS)[number], searchMode: null };
  return { openTab: null, searchMode: null };
}
