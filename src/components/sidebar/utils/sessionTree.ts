// REQ-061 会话派生树:平表→树组装 + 状态聚合,纯函数零 React 依赖,可单测。
// 设计见 docs/superpowers/specs/2026-12-02-req061-session-derivation-tree-design.md。

import type { SessionTaskStatus } from '../../../../shared/taskStatus';

export type TreeSessionInput = {
  id: string;
  parentSessionId?: string | null;
  taskStatus?: SessionTaskStatus;
  isPinned?: boolean;
  lastActivity?: string;
};

export type SessionTreeNode<T extends TreeSessionInput> = T & {
  children: SessionTreeNode<T>[];
};

export type SessionTreeOptions = {
  /** 组树前过滤(如归档);返回 false 的会话整体剔除(后代升顶)。 */
  keep?: (session: TreeSessionInput) => boolean;
};

/**
 * 平表 → 树。顶层排序 pinned 优先、再按 lastActivity 降序(与现有侧边栏一致);
 * 子节点按输入序(调用方传创建序)。孤儿(parent 不在表内)升顶层;成环边丢弃
 * (涉事节点按顶层输出);parent==id 同环处理。
 */
export function buildSessionTree<T extends TreeSessionInput>(
  sessions: T[],
  options: SessionTreeOptions = {},
): SessionTreeNode<T>[] {
  const keep = options.keep ?? (() => true);
  const visible = sessions.filter(keep);
  const byId = new Map(visible.map((session) => [session.id, session]));

  // 每节点最多消费一条父边;成环/自引用/孤儿都落在 roots。
  const childrenOf = new Map<string, T[]>();
  const roots: T[] = [];
  for (const session of visible) {
    const parent = session.parentSessionId;
    if (
      parent &&
      parent !== session.id &&
      byId.has(parent) &&
      !createsCycle(byId, session.id, parent)
    ) {
      const list = childrenOf.get(parent) ?? [];
      list.push(session);
      childrenOf.set(parent, list);
    } else {
      roots.push(session);
    }
  }

  const activityOf = (session: T): number =>
    session.lastActivity ? new Date(session.lastActivity).getTime() : 0;

  roots.sort((a, b) => {
    const aPinned = a.isPinned ? 1 : 0;
    const bPinned = b.isPinned ? 1 : 0;
    if (aPinned !== bPinned) return bPinned - aPinned;
    return activityOf(b) - activityOf(a);
  });

  const toNode = (session: T): SessionTreeNode<T> => ({
    ...session,
    children: (childrenOf.get(session.id) ?? []).map(toNode),
  });
  return roots.map(toNode);
}

/** parent→child 边成环检测:从 parent 沿父链向上走,若回到 child 即成环。 */
function createsCycle<T extends TreeSessionInput>(
  byId: Map<string, T>,
  childId: string,
  parentId: string,
): boolean {
  let current: T | undefined = byId.get(parentId);
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    if (current.id === childId) return true;
    seen.add(current.id);
    current = current.parentSessionId ? byId.get(current.parentSessionId) : undefined;
  }
  return false;
}

const ACTIVE_STATUSES: ReadonlySet<SessionTaskStatus> = new Set(['running', 'waiting_for_input', 'needs_attention']);

/**
 * 状态聚合:自己或任一后代处于 running/waiting_for_input/needs_attention →
 * 该活跃状态上浮;否则返回自己原状态。completed/failed 不上浮(避免一条
 * 3 天前的失败子会话把整个空闲父节点染红)。
 */
export function aggregateStatus<T extends TreeSessionInput>(node: SessionTreeNode<T>): SessionTaskStatus {
  if (node.taskStatus && ACTIVE_STATUSES.has(node.taskStatus)) {
    return node.taskStatus;
  }
  for (const child of node.children) {
    const aggregated = aggregateStatus(child);
    if (ACTIVE_STATUSES.has(aggregated)) {
      return aggregated;
    }
  }
  return node.taskStatus ?? 'idle';
}
