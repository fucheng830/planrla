import type { AppTab } from '../../../../types/app';

export function isWorkbenchTab(activeTab: AppTab | undefined): boolean {
  return activeTab === 'overview' || activeTab === 'inbox' || activeTab === 'workflow' || activeTab === 'schedule';
}

export function getSidebarRailBorderClass(activeTab: AppTab | undefined): string {
  return isWorkbenchTab(activeTab) ? 'border-r-0' : 'border-r border-workbench-border';
}
