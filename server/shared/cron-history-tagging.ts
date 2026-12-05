// server/shared/cron-history-tagging.ts
//
// REQ-071 — REST history read-side tagging for cron-dispatched prompts.
//
// Lives in server/shared (NOT the cron-prompts module) because its only
// consumer is the sessions read path, and a cross-module import of the
// cron-prompts barrel would drag cron-prompts.driver's module scope —
// `createCronPromptsDriver()` → `createTeamMessageStore()` → `getConnection()`
// — into every sessions.service importer, opening the legacy database at
// import time and breaking DATABASE_PATH-isolated tests.
//
// The cron driver persists each trigger as a row in `cron_prompt_runs`
// (run_id, task_id, session_id, started_at, finished_at). The provider
// transcript itself only holds a plain user-role text row for the prompt, so
// on reload `fetchHistory` would hand it back indistinguishable from a
// hand-typed message and the frontend would render it inside the user bubble.
//
// `tagCronHistoryMessages` re-attaches the run origin metadata: every user
// text row whose timestamp falls inside a cron run window for this session
// gets `cronMeta` on its FIRST user text row per window (the run opener —
// that row is the prompt the card previews). Everything else passes through
// untouched. Live frames are tagged by the chat run registry at dispatch time;
// this module is the historical counterpart so reloads keep the card.

import { getConnection, sessionsDb } from '@/modules/database/index.js';
import type { NormalizedMessage } from '@/shared/types.js';

/** Same shape as the registry's ChatRunMeta (structural, to avoid an import cycle). */
export interface CronHistoryMeta {
  source: 'cron';
  taskId: string;
  taskName: string;
  trigger: 'schedule' | 'manual' | 'catch-up';
  cronExpression?: string;
}

interface CronRunWindowRow {
  run_id: string;
  task_id: string;
  trigger: string;
  started_at: string | null;
  finished_at: string | null;
  // Joined from cron_prompts:
  task_name: string | null;
  cron_expression: string | null;
}

/**
 * Clock drift guard: transcript timestamps come from provider CLIs and SQLite
 * CURRENT_TIMESTAMP from the server clock. A small skew tolerance keeps a run
 * opener written a beat "before" started_at taggable, without widening the
 * window enough to swallow neighbouring hand-typed turns.
 */
const WINDOW_HEAD_SKEW_MS = 5_000;

/**
 * Parses SQLite datetime values. Handles the bare UTC "YYYY-MM-DD HH:MM:SS"
 * form CURRENT_TIMESTAMP writes and ISO strings; returns null when unparseable.
 */
function parseSqliteDatetime(value: string | null): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  const bare = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(trimmed);
  if (bare) {
    return Date.UTC(
      Number(bare[1]), Number(bare[2]) - 1, Number(bare[3]),
      Number(bare[4]), Number(bare[5]), Number(bare[6]),
    );
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Runs whose windows overlap the given message time range, for one session.
 *
 * The cron driver records `cron_prompt_runs.session_id` as the app session id
 * it minted (or the resume binding). `fetchHistory` resolves transcripts via
 * the provider session id, so the caller's session id may be the provider
 * row instead of the app row — map it back through the sessions table and
 * accept runs recorded under either id.
 */
function loadRunWindows(sessionId: string): Array<{
  startMs: number;
  endMs: number;
  meta: CronHistoryMeta;
}> {
  const db = getConnection();
  // Resolve across providers: the session row's own provider field tells us
  // which provider id space `sessionId` belongs to (claude hardcode here would
  // silently miss codex/kimi/zcode cron sessions).
  const sessionRow = sessionsDb.getSessionById(sessionId);
  const mapped = sessionRow
    ? sessionsDb.getAppSessionIdByProviderSessionId(sessionRow.provider, sessionId)
      ?? sessionRow.provider_session_id
    : null;
  const rows = db.prepare(
    `SELECT r.run_id, r.task_id, r.trigger, r.started_at, r.finished_at,
            p.name AS task_name, p.cron_expression AS cron_expression
     FROM cron_prompt_runs r
     LEFT JOIN cron_prompts p ON p.id = r.task_id
     WHERE r.session_id IN (?, ?) AND r.status IN ('completed', 'dispatched')
     ORDER BY r.started_at ASC
     LIMIT 500`,
  ).all(sessionId, mapped ?? sessionId) as unknown as CronRunWindowRow[];

  const windows: Array<{ startMs: number; endMs: number; meta: CronHistoryMeta }> = [];
  for (const row of rows) {
    const startMs = parseSqliteDatetime(row.started_at);
    if (startMs === null) continue;
    const finishMs = parseSqliteDatetime(row.finished_at);
    // Open runs (finished_at null) extend the window forward generously so a
    // still-running turn's prompt row is already tagged on live refetches.
    const endMs = finishMs ?? startMs + 15 * 60_000;
    windows.push({
      startMs,
      endMs,
      meta: {
        source: 'cron',
        taskId: row.task_id,
        taskName: row.task_name ?? row.task_id,
        trigger: row.trigger === 'manual' ? 'manual' : row.trigger === 'catch-up' ? 'catch-up' : 'schedule',
        cronExpression: row.cron_expression ?? undefined,
      },
    });
  }
  return windows;
}

/**
 * Tags cron-dispatched user prompt rows in a fetched history page.
 *
 * Only the first user-role text row inside each run window is tagged — that
 * row carries the scheduled prompt and is what the trigger card previews.
 * Later user rows inside the same window (mid-run clarifications are not a
 * thing for cron runs today, but a resume-mode session interleaves real user
 * turns) stay untagged. Non-text and assistant rows are never tagged.
 * Returns the input array unchanged (same reference) when the session has no
 * taggable runs, so callers avoid a needless copy.
 */
export function tagCronHistoryMessages(
  messages: NormalizedMessage[],
  sessionId: string,
): NormalizedMessage[] {
  if (messages.length === 0) return messages;

  const windows = loadRunWindows(sessionId);
  if (windows.length === 0) return messages;

  // Index windows by the first user row they own, then apply in one pass.
  const tagged = messages.map((message) => message);
  for (const window of windows) {
    let openerSeen = false;
    for (const message of tagged) {
      const time = Date.parse(message.timestamp);
      if (!Number.isFinite(time)) continue;
      if (time < window.startMs - WINDOW_HEAD_SKEW_MS || time > window.endMs) continue;
      if (message.kind === 'text' && message.role === 'user' && !message.cronMeta) {
        if (!openerSeen) {
          message.cronMeta = { ...window.meta };
          openerSeen = true;
        }
        break;
      }
    }
  }
  return tagged;
}
