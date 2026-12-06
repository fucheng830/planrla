import { CalendarClock, Inbox, LayoutDashboard, Route, type LucideIcon } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';

import { Tooltip } from '../../../../shared/view/ui';
import type { AppTab } from '../../../../types/app';
import type { ExtensionTabId } from '../../../extension-panel/hooks/useExtensionPanel';
import { usePlugins } from '../../../../contexts/PluginsContext';
import PluginIcon from '../../../plugins/view/PluginIcon';

import { getWorkbenchPageTarget } from './mainContentTabSwitcherModel';

type MainContentTabSwitcherProps = {
  activeTab: AppTab;
  setActiveTab: Dispatch<SetStateAction<AppTab>>;
  /** Active tab inside the right-side extension panel (null when closed/none). */
  extensionActiveTab?: ExtensionTabId | null;
  /** Toggle a tab inside the right-side extension panel. */
  onToggleExtensionTab?: (id: ExtensionTabId) => void;
};

type BuiltInTab = {
  kind: 'builtin';
  /** Workbench pages replace the main area; the rest are extension-panel tabs. */
  id: 'overview' | 'inbox' | 'workflow' | 'schedule' | ExtensionTabId;
  labelKey: string;
  icon: LucideIcon;
};

type PluginTab = {
  kind: 'plugin';
  id: AppTab;
  label: string;
  pluginName: string;
  iconFile: string;
};

type TabDefinition = BuiltInTab | PluginTab;

/**
 * Header quick buttons (REQ-060)：工作台页面（总览/消息盒子/研发流程）从 rail
 * 移入扩展栏后，顶栏在「定时」旁提供快捷入口；cron 切换扩展栏对应 tab；
 * plugin tabs 替换主内容。
 */
const OVERVIEW_TAB: BuiltInTab = {
  kind: 'builtin',
  id: 'overview',
  labelKey: 'common:tabs.overview',
  icon: LayoutDashboard,
};

const INBOX_TAB: BuiltInTab = {
  kind: 'builtin',
  id: 'inbox',
  labelKey: 'common:tabs.inbox',
  icon: Inbox,
};

// REQ-074（Archie 2026-12-06「研发流程看板去掉」）：顶栏快捷按钮入口移除，代码保留。
// 需要恢复时把 WORKFLOW_TAB 加回下方 builtInTabs 数组即可。
const WORKFLOW_TAB: BuiltInTab = {
  kind: 'builtin',
  id: 'workflow',
  labelKey: 'common:tabs.workflow',
  icon: Route,
};

const CRON_TAB: BuiltInTab = {
  kind: 'builtin',
  id: 'cron',
  labelKey: 'tabs.cron',
  icon: CalendarClock,
};

export default function MainContentTabSwitcher({
  activeTab,
  setActiveTab,
  extensionActiveTab,
  onToggleExtensionTab,
}: MainContentTabSwitcherProps) {
  const { t } = useTranslation();
  const { plugins } = usePlugins();

  // REQ-074：WORKFLOW_TAB（研发流程）入口移除，仅保留 总览/消息盒子/定时。
  const builtInTabs: BuiltInTab[] = [OVERVIEW_TAB, INBOX_TAB, CRON_TAB];

  const pluginTabs: PluginTab[] = plugins
    .filter((p) => p.enabled)
    .map((p) => ({
      kind: 'plugin',
      id: `plugin:${p.name}` as AppTab,
      label: p.displayName,
      pluginName: p.name,
      iconFile: p.icon,
    }));

  const tabs: TabDefinition[] = [...builtInTabs, ...pluginTabs];

  return (
    <div className="flex items-center gap-0.5">
      {tabs.map((tab) => {
        const isActive =
          tab.kind === 'plugin'
            ? tab.id === activeTab
            : getWorkbenchPageTarget(tab.id) !== null
              ? tab.id === activeTab
              : tab.id === extensionActiveTab;
        const displayLabel = tab.kind === 'builtin' ? t(tab.labelKey) : tab.label;

        return (
          <Tooltip key={tab.id} content={displayLabel} position="bottom">
            <button
              type="button"
              onClick={() => {
                if (tab.kind === 'plugin') {
                  // Chat is the base view: clicking the active plugin's icon
                  // returns to it.
                  setActiveTab(isActive ? 'chat' : tab.id);
                  return;
                }
                // REQ-060：工作台页面（总览/消息盒子/研发流程）与 cron 一样，
                // 都切换右侧扩展栏对应 tab——主区不再渲染全屏工作台页。
                if (tab.kind === 'builtin') {
                  onToggleExtensionTab?.(tab.id as ExtensionTabId);
                }
              }}
              className={`flex flex-shrink-0 items-center justify-center rounded p-1.5 transition-colors ${
                isActive
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground'
              }`}
              aria-label={displayLabel}
              aria-pressed={isActive}
            >
              {tab.kind === 'builtin' ? (
                <tab.icon className="h-4 w-4" strokeWidth={isActive ? 2.2 : 1.8} />
              ) : (
                <PluginIcon
                  pluginName={tab.pluginName}
                  iconFile={tab.iconFile}
                  className="flex h-4 w-4 items-center justify-center [&>svg]:h-full [&>svg]:w-full"
                />
              )}
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}
