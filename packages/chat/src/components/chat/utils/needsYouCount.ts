export interface NeedsYouSummary {
  needsYouCount?: number | null;
}

export type NeedsYouSummaryMap = Record<string, NeedsYouSummary>;

export interface NeedsYouSessionLink {
  id: string;
  deriveKind?: string | null;
  parentSessionId?: string | null;
}

export function countPendingNeedsYou(
  summaries: NeedsYouSummaryMap | null,
  sessionIds: string[],
): number | null {
  if (sessionIds.length === 0) return 0;
  if (!summaries) return null;

  let total = 0;
  let hasUnknown = false;
  for (const id of sessionIds) {
    const summary = summaries[id];
    if (!summary) {
      hasUnknown = true;
      continue;
    }
    const count = summary.needsYouCount ?? 0;
    total += Number.isFinite(count) ? Math.max(count, 0) : 0;
  }
  return total > 0 ? total : hasUnknown ? null : 0;
}

export function getNeedsYouSessionIds(
  activeSessionId: string | null,
  sessions: readonly NeedsYouSessionLink[],
): string[] {
  if (!activeSessionId) return [];

  const childIds = sessions
    .filter((session) => session.deriveKind === 'manual' && session.parentSessionId === activeSessionId)
    .map((session) => session.id);
  return [...new Set([activeSessionId, ...childIds])].sort();
}
