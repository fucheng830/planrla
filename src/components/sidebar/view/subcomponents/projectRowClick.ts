/**
 * 侧栏项目行的点击决策。
 * 未选中且收起 → 选中并展开(同一拍完成,不依赖控制器「选中后自动展开」
 * effect——那个 effect 对收起过的项目不再拉回,会造成第二次点击才展开);
 * 未选中但已展开 → 仅选中(不重复 toggle,否则会先收起再等 effect 拉回);
 * 已选中 → 在当前展开状态上取反,再次点击已展开的项目可以收起。
 */
export type ProjectRowClickAction = 'select-and-expand' | 'select' | 'expand' | 'collapse';

export function resolveProjectRowClick(state: { isSelected: boolean; isExpanded: boolean }): { action: ProjectRowClickAction } {
  if (!state.isSelected) return state.isExpanded ? { action: 'select' } : { action: 'select-and-expand' };
  return { action: state.isExpanded ? 'collapse' : 'expand' };
}
