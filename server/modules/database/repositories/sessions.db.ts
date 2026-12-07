import { randomUUID } from 'node:crypto';

import { getConnection } from '@/modules/database/connection.js';
import { projectsDb } from '@/modules/database/repositories/projects.db.js';
import { attributeSessionProjectPath, normalizeProjectPath } from '@/shared/utils.js';

type SessionRow = {
  session_id: string;
  provider: string;
  provider_session_id: string | null;
  project_path: string | null;
  jsonl_path: string | null;
  custom_name: string | null;
  isArchived: number;
  a2a_exposed: number;
  isPinned: number;
  parent_session_id: string | null;
  derive_kind: string | null;
  created_at: string;
  updated_at: string;
};

const SESSION_ROW_COLUMNS =
  'session_id, provider, provider_session_id, project_path, jsonl_path, custom_name, isArchived, a2a_exposed, isPinned, parent_session_id, derive_kind, created_at, updated_at';

const SQLITE_UTC_TIMESTAMP_REGEX = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

function normalizeTimestamp(value?: string): string | null {
  if (!value) return null;

  // SQLite CURRENT_TIMESTAMP is stored as UTC without a timezone suffix.
  // Normalize it here so every session reader returns canonical ISO strings
  // and the sidebar never interprets fresh rows as local-time "hours old".
  const normalizedValue = SQLITE_UTC_TIMESTAMP_REGEX.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value;

  const parsed = new Date(normalizedValue);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed.toISOString();
}

function normalizeSessionRow<T extends SessionRow | null | undefined>(row: T): T {
  if (!row) {
    return row;
  }

  return {
    ...row,
    created_at: normalizeTimestamp(row.created_at) ?? row.created_at,
    updated_at: normalizeTimestamp(row.updated_at) ?? row.updated_at,
  };
}

function normalizeSessionRows(rows: SessionRow[]): SessionRow[] {
  return rows.map((row) => normalizeSessionRow(row) as SessionRow);
}

function normalizeProjectPathForProvider(provider: string, projectPath: string): string {
  void provider;
  // Kanban agent worktree cwds (…/.worktree/kanban/<task>) are attributed to
  // the real project root so the sessions show up under the actual project.
  return attributeSessionProjectPath(normalizeProjectPath(projectPath));
}

export const sessionsDb = {
  /**
   * Upserts one session row discovered on disk by a provider synchronizer.
   *
   * The given id is the provider-native session id. Rows are keyed by
   * `provider_session_id` so a session that was first created by the app
   * (with an app-allocated `session_id`) is updated in place once its
   * transcript shows up on disk, instead of producing a duplicate row.
   */
  createSession(
    providerSessionId: string,
    provider: string,
    projectPath: string,
    customName?: string,
    createdAt?: string,
    updatedAt?: string,
    jsonlPath?: string | null
  ): string | null {
    const db = getConnection();
    const createdAtValue = normalizeTimestamp(createdAt);
    const updatedAtValue = normalizeTimestamp(updatedAt);
    const normalizedProjectPath = normalizeProjectPathForProvider(provider, projectPath);

    // Disk synchronization may only update sessions under an active project
    // explicitly registered by the user. Never create or revive a project here.
    const projectRecord = projectsDb.getActiveProjectPath(normalizedProjectPath);
    if (!projectRecord) {
      return null;
    }
    const canonicalProjectPath = projectRecord.project_path;

    const existing = db
      .prepare(
        `SELECT session_id FROM sessions
         WHERE provider_session_id = ? AND provider = ?
         LIMIT 1`
      )
      .get(providerSessionId, provider) as { session_id: string } | undefined;

    if (existing) {
      db.prepare(
        `UPDATE sessions SET
           provider = ?,
           updated_at = COALESCE(?, CURRENT_TIMESTAMP),
           project_path = ?,
           jsonl_path = ?,
           isArchived = isArchived,
           custom_name = COALESCE(?, custom_name)
         WHERE session_id = ?`
      ).run(
        provider,
        updatedAtValue,
        canonicalProjectPath,
        jsonlPath ?? null,
        customName ?? null,
        existing.session_id
      );

      return existing.session_id;
    }

    // Sessions created outside the app (directly via the provider CLI) are
    // keyed by the provider-native id for both columns. The ON CONFLICT path
    // covers legacy rows that predate the provider_session_id mapping.
    db.prepare(
      `INSERT INTO sessions (session_id, provider, provider_session_id, custom_name, project_path, jsonl_path, isArchived, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, COALESCE(?, CURRENT_TIMESTAMP), COALESCE(?, CURRENT_TIMESTAMP))
       ON CONFLICT(session_id) DO UPDATE SET
         provider = excluded.provider,
         provider_session_id = excluded.provider_session_id,
         updated_at = excluded.updated_at,
         project_path = excluded.project_path,
         jsonl_path = excluded.jsonl_path,
         isArchived = sessions.isArchived,
         custom_name = COALESCE(excluded.custom_name, sessions.custom_name)`
    ).run(
      providerSessionId,
      provider,
      providerSessionId,
      customName ?? null,
      canonicalProjectPath,
      jsonlPath ?? null,
      createdAtValue,
      updatedAtValue
    );

    return providerSessionId;
  },

  /**
   * Inserts one app-allocated session row before any provider run happens.
   *
   * The session gateway uses this when the frontend starts a brand-new chat:
   * `session_id` is the stable app-facing id, while `provider_session_id`
   * stays NULL until the provider runtime announces its own id and
   * `assignProviderSessionId` records the mapping.
   */
    /** Resolve the app-facing session id from a provider-native session id.
     *  Returns null when unknown. */
    getAppSessionIdByProviderSessionId(provider: string, providerSessionId: string): string | null {
        const db = getConnection();
        const row = db.prepare(
            'SELECT session_id FROM sessions WHERE provider = ? AND provider_session_id = ? LIMIT 1'
        ).get(provider, providerSessionId) as { session_id: string } | undefined;
        return row?.session_id ?? null;
    },
  createAppSession(sessionId: string, provider: string, projectPath: string): string {
    const db = getConnection();
    const normalizedProjectPath = normalizeProjectPathForProvider(provider, projectPath);

    const projectRecord = projectsDb.createProjectPath(normalizedProjectPath);
    const canonicalProjectPath = projectRecord.project?.project_path ?? normalizedProjectPath;

    db.prepare(
      `INSERT INTO sessions (session_id, provider, provider_session_id, custom_name, project_path, jsonl_path, isArchived, created_at, updated_at)
       VALUES (?, ?, NULL, NULL, ?, NULL, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
    ).run(sessionId, provider, canonicalProjectPath);

    return sessionId;
  },

  /**
   * REQ-061: 派生新会话(统一入口)。校验父存在且同项目后落 parent_session_id/derive_kind。
   * app 层入口是 sessionsService.deriveSession;repo 层不做项目路径入参裁剪
   * (调用方已保证),只做父校验与规范化落库。
   */
  deriveSession(input: {
    provider: string;
    projectPath: string;
    parentSessionId: string;
    deriveKind: 'a2a' | 'kanban' | 'manual';
  }): string {
    const DERIVE_KINDS = new Set(['a2a', 'kanban', 'manual']);
    if (!DERIVE_KINDS.has(input.deriveKind)) {
      throw new Error(`INVALID_DERIVE_KIND: ${input.deriveKind}`);
    }
    const parent = this.getSessionById(input.parentSessionId);
    if (!parent) {
      throw new Error(`SESSION_PARENT_NOT_FOUND: ${input.parentSessionId}`);
    }
    const db = getConnection();
    const normalizedProjectPath = normalizeProjectPathForProvider(input.provider, input.projectPath);
    const projectRecord = projectsDb.createProjectPath(normalizedProjectPath);
    const canonicalProjectPath = projectRecord.project?.project_path ?? normalizedProjectPath;
    if (parent.project_path !== canonicalProjectPath) {
      throw new Error(`SESSION_PARENT_PROJECT_MISMATCH: parent=${parent.project_path} child=${canonicalProjectPath}`);
    }
    const sessionId = randomUUID();
    db.prepare(
      `INSERT INTO sessions (session_id, provider, provider_session_id, custom_name, project_path, jsonl_path, isArchived, parent_session_id, derive_kind, created_at, updated_at)
       VALUES (?, ?, NULL, NULL, ?, NULL, 0, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
    ).run(sessionId, input.provider, canonicalProjectPath, input.parentSessionId, input.deriveKind);
    return sessionId;
  },

  /**
   * REQ-061: 事后补链(kanban/A2A 竞态路径用)。父 id 解析不到(磁盘扫描器还没建行)
   * 时静默置 NULL——调用方决定是否重试,repo 不重试。
   */
  setSessionParent(sessionId: string, parentSessionId: string | null, deriveKind: 'a2a' | 'kanban' | 'manual'): void {
    const db = getConnection();
    if (parentSessionId !== null && !this.getSessionById(parentSessionId)) {
      parentSessionId = null;
    }
    db.prepare(
      'UPDATE sessions SET parent_session_id = ?, derive_kind = ?, updated_at = CURRENT_TIMESTAMP WHERE session_id = ?'
    ).run(parentSessionId, deriveKind, sessionId);
  },

  /**
   * Records the provider-native session id for one app-allocated session.
   *
   * If the filesystem watcher indexed the provider transcript before this
   * mapping was recorded (a duplicate row keyed by the provider id exists),
   * the duplicate is merged into the app row: its transcript path and name
   * are adopted and the duplicate row is removed. Runs in a transaction so
   * the sidebar can never observe both rows at once.
   */
  assignProviderSessionId(sessionId: string, providerSessionId: string): void {
    const db = getConnection();

    const merge = db.transaction(() => {
      const duplicate = db
        .prepare(
          `SELECT ${SESSION_ROW_COLUMNS} FROM sessions
           WHERE (session_id = ? OR provider_session_id = ?)
             AND session_id <> ?
           LIMIT 1`
        )
        .get(providerSessionId, providerSessionId, sessionId) as SessionRow | undefined;

      if (duplicate) {
        db.prepare('DELETE FROM sessions WHERE session_id = ?').run(duplicate.session_id);
        db.prepare(
          `UPDATE sessions SET
             provider_session_id = ?,
             jsonl_path = COALESCE(jsonl_path, ?),
             custom_name = COALESCE(custom_name, ?),
             updated_at = CURRENT_TIMESTAMP
           WHERE session_id = ?`
        ).run(providerSessionId, duplicate.jsonl_path, duplicate.custom_name, sessionId);
        return;
      }

      db.prepare(
        `UPDATE sessions SET
           provider_session_id = ?,
           updated_at = CURRENT_TIMESTAMP
         WHERE session_id = ?`
      ).run(providerSessionId, sessionId);
    });

    merge();
  },

  updateSessionCustomName(sessionId: string, customName: string): void {
    const db = getConnection();
    db.prepare(
      `UPDATE sessions
       SET custom_name = ?
       WHERE session_id = ?`
    ).run(customName, sessionId);
  },

  /**
   * REQ-049 fork: points an app-allocated session row at the copied transcript
   * snapshot. The row is created with jsonl_path = NULL by `createAppSession`;
   * this records the forked copy so `fetchHistory` can read it back as a
   * read-only history snapshot.
   */
  updateSessionJsonlPath(sessionId: string, jsonlPath: string): void {
    const db = getConnection();
    db.prepare(
      `UPDATE sessions
       SET jsonl_path = ?, updated_at = CURRENT_TIMESTAMP
       WHERE session_id = ?`
    ).run(jsonlPath, sessionId);
  },

  getSessionById(sessionId: string): SessionRow | null {
    const db = getConnection();
    const row = db
      .prepare(
        `SELECT ${SESSION_ROW_COLUMNS}
         FROM sessions
         WHERE session_id = ?
         ORDER BY updated_at DESC
         LIMIT 1`
      )
      .get(sessionId) as SessionRow | undefined;

    return normalizeSessionRow(row) ?? null;
  },

  /**
   * Resolves one session row through the provider-native id.
   *
   * The filesystem watcher only knows provider ids (they come from transcript
   * file names), so it uses this lookup to translate disk artifacts back to
   * the app-facing session row before broadcasting sidebar updates.
   */
  getSessionByProviderSessionId(providerSessionId: string): SessionRow | null {
    const db = getConnection();
    const row = db
      .prepare(
        `SELECT ${SESSION_ROW_COLUMNS}
         FROM sessions
         WHERE provider_session_id = ?
         ORDER BY updated_at DESC
         LIMIT 1`
      )
      .get(providerSessionId) as SessionRow | undefined;

    return normalizeSessionRow(row) ?? null;
  },

  /**
   * Finds the newest app-created session for a project that is still waiting
   * for its provider-native id to be recorded.
   *
   * Primary intention: OpenCode can expose a new session in its shared
   * `opencode.db` before the websocket runtime reports that same provider id
   * back to our app. At that moment the sidebar already has an optimistic
   * app-owned session row, but the watcher only knows the provider-native id.
   *
   * Without this lookup, the synchronizer would insert a second row keyed by
   * the provider id, then `assignProviderSessionId()` would merge it a moment
   * later. That eventually self-heals, but on slow networks the user can still
   * briefly see two sidebar sessions for the same conversation.
   *
   * This helper lets the synchronizer claim the pending app row first, so the
   * provider id is attached before any watcher-created row exists. The result
   * is simpler than frontend dedupe and keeps the race resolved at the source.
   */
  findLatestPendingAppSession(provider: string, projectPath: string): SessionRow | null {
    const db = getConnection();
    const normalizedProjectPath = normalizeProjectPathForProvider(provider, projectPath);
    const activeProject = projectsDb.getActiveProjectPath(normalizedProjectPath);
    if (!activeProject) return null;
    const row = db
      .prepare(
        `SELECT ${SESSION_ROW_COLUMNS}
         FROM sessions
         WHERE provider = ?
           AND project_path = ?
           AND provider_session_id IS NULL
           AND isArchived = 0
         ORDER BY datetime(COALESCE(updated_at, created_at)) DESC, session_id DESC
         LIMIT 1`
      )
      .get(provider, activeProject.project_path) as SessionRow | undefined;

    return normalizeSessionRow(row) ?? null;
  },

  getAllSessions(): SessionRow[] {
    const db = getConnection();
    const rows = db
      .prepare(
        `SELECT ${SESSION_ROW_COLUMNS}
         FROM sessions
         WHERE isArchived = 0`
      )
      .all() as SessionRow[];

    return normalizeSessionRows(rows);
  },

  /**
   * Archived rows are intentionally queried separately so the caller can render
   * them in a dedicated view without reintroducing them into active session lists.
   */
  getArchivedSessions(): SessionRow[] {
    const db = getConnection();
    const rows = db
      .prepare(
        `SELECT ${SESSION_ROW_COLUMNS}
         FROM sessions
         WHERE isArchived = 1
         ORDER BY isPinned DESC, datetime(COALESCE(updated_at, created_at)) DESC, session_id DESC`
      )
      .all() as SessionRow[];

    return normalizeSessionRows(rows);
  },

  getSessionsByProjectPath(projectPath: string): SessionRow[] {
    const db = getConnection();
    const normalizedProjectPath = normalizeProjectPath(projectPath);
    const rows = db
      .prepare(
        `SELECT ${SESSION_ROW_COLUMNS}
         FROM sessions
         WHERE project_path = ?
           AND isArchived = 0`
      )
      .all(normalizedProjectPath) as SessionRow[];

    return normalizeSessionRows(rows);
  },

  /**
   * Permanent project deletion must see every session row for the path,
   * including archived ones, so their transcript files can be cleaned up.
   */
  getSessionsByProjectPathIncludingArchived(projectPath: string): SessionRow[] {
    const db = getConnection();
    const normalizedProjectPath = normalizeProjectPath(projectPath);
    const rows = db
      .prepare(
        `SELECT ${SESSION_ROW_COLUMNS}
         FROM sessions
         WHERE project_path = ?`
      )
      .all(normalizedProjectPath) as SessionRow[];

    return normalizeSessionRows(rows);
  },

  getSessionsByProjectPathPage(projectPath: string, limit: number, offset: number): SessionRow[] {
    const db = getConnection();
    const normalizedProjectPath = normalizeProjectPath(projectPath);
    const rows = db
      .prepare(
        `SELECT ${SESSION_ROW_COLUMNS}
         FROM sessions
         WHERE project_path = ?
           AND isArchived = 0
         ORDER BY isPinned DESC, datetime(COALESCE(updated_at, created_at)) DESC, session_id DESC
         LIMIT ? OFFSET ?`
      )
      .all(normalizedProjectPath, limit, offset) as SessionRow[];

    return normalizeSessionRows(rows);
  },

  /**
   * 批量取多个项目的「首页」session + 每项目总数，一条 SQL（窗口函数）。
   * 替换 N+1：原来对每个项目跑 getSessionsByProjectPathPage + countSessionsByProjectPath。
   * 返回行带 rn（组内序号，1 起）+ total（项目总数）；调用方用 groupSessionRowsByProject 分组。
   * 时间戳经 normalizeSessionRow 归一，与 getSessionsByProjectPathPage 行为一致。
   */
  getSessionsByProjectPathsFirstPage(
    projectPaths: string[],
    limit: number,
    offset: number,
  ): Array<Omit<SessionRow, 'project_path'> & { project_path: string; rn: number; total: number }> {
    const db = getConnection();
    if (projectPaths.length === 0) return [];
    const normalized = projectPaths.map(normalizeProjectPath);
    const placeholders = normalized.map(() => '?').join(',');
    const rows = db
      .prepare(
        `WITH ranked AS (
             SELECT ${SESSION_ROW_COLUMNS},
                  ROW_NUMBER() OVER (
                    PARTITION BY project_path
                    ORDER BY isPinned DESC, datetime(COALESCE(updated_at, created_at)) DESC, session_id DESC
                  ) AS rn,
                  COUNT(*) OVER (PARTITION BY project_path) AS total
           FROM sessions
           WHERE project_path IN (${placeholders})
             AND isArchived = 0
         )
         SELECT * FROM ranked
         WHERE rn > ? AND rn <= ?`
      )
      .all(...normalized, offset, offset + limit) as Array<
        Omit<SessionRow, 'project_path'> & { project_path: string; rn: number; total: number }
      >;

    // WHERE project_path IN (...) guarantees non-null project_path → narrow to string.
    return rows.map(
      (r) =>
        normalizeSessionRow(r) as Omit<SessionRow, 'project_path'> & {
          project_path: string;
          rn: number;
          total: number;
        },
    );
  },

  countSessionsByProjectPath(projectPath: string): number {
    const db = getConnection();
    const normalizedProjectPath = normalizeProjectPath(projectPath);
    const row = db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM sessions
         WHERE project_path = ?
           AND isArchived = 0`
      )
      .get(normalizedProjectPath) as { count: number } | undefined;

    return Number(row?.count ?? 0);
  },

  deleteSessionsByProjectPath(projectPath: string): void {
    const db = getConnection();
    const normalizedProjectPath = normalizeProjectPath(projectPath);
    db.prepare(`DELETE FROM sessions WHERE project_path = ?`).run(normalizedProjectPath);
  },

  getSessionName(sessionId: string, provider: string): string | null {
    const db = getConnection();
    const row = db
      .prepare(
        `SELECT custom_name
         FROM sessions
         WHERE session_id = ? AND provider = ?`
      )
      .get(sessionId, provider) as { custom_name: string | null } | undefined;

    return row?.custom_name ?? null;
  },

  /**
   * Soft-delete and restore both use the same flag update so callers keep the
   * row, metadata, and file path intact while toggling visibility.
   */
  updateSessionIsArchived(sessionId: string, isArchived: boolean): void {
    const db = getConnection();
    db.prepare(
      `UPDATE sessions
       SET isArchived = ?
       WHERE session_id = ?`
    ).run(isArchived ? 1 : 0, sessionId);
  },

  /**
   * Toggles the pin flag on one session. Pinned sessions sort before unpinned
   * ones in the sidebar (see ORDER BY isPinned DESC in the list queries and the
   * frontend `getAllSessions` comparator).
   */
  updateSessionIsPinned(sessionId: string, isPinned: boolean): void {
    const db = getConnection();
    db.prepare(
      `UPDATE sessions
       SET isPinned = ?
       WHERE session_id = ?`
    ).run(isPinned ? 1 : 0, sessionId);
  },

  deleteSessionById(sessionId: string): boolean {
    const db = getConnection();
    // REQ-061: 删会话时先把子的 parent_session_id 置 NULL(孤儿升顶层),再删行。
    // 事务保证侧边栏不会观察到「子还挂着已删除的父」的中间态。
    const detachAndDelete = db.transaction(() => {
      db.prepare('UPDATE sessions SET parent_session_id = NULL WHERE parent_session_id = ?').run(sessionId);
      // REQ-062: 该会话若是某项目主 Agent → 解绑(项目回无主,删除不阻塞)。
      // 跨表直接 SQL:同一事务保证「删会话+解绑」原子,拆两步会留悬挂绑定。
      db.prepare('UPDATE projects SET main_agent_session_id = NULL WHERE main_agent_session_id = ?').run(sessionId);
      return db.prepare('DELETE FROM sessions WHERE session_id = ?').run(sessionId).changes > 0;
    });
    return detachAndDelete();
  },

  /**
   * Returns every non-archived session that has been opted into A2A exposure.
   * A2A peers discover these sessions through the gateway so their transcripts
   * can be shared on demand. COALESCE guards legacy rows where isArchived is
   * still NULL before the backfill migration runs.
   */
  listA2aExposed(): SessionRow[] {
    const db = getConnection();
    const rows = db
      .prepare(
        `SELECT ${SESSION_ROW_COLUMNS}
         FROM sessions
         WHERE a2a_exposed = 1
           AND COALESCE(isArchived, 0) = 0
         ORDER BY isPinned DESC, datetime(COALESCE(updated_at, created_at)) DESC, session_id DESC`
      )
      .all() as SessionRow[];

    return normalizeSessionRows(rows);
  },

  /**
   * Toggles the A2A exposure flag on one session. Returns true when the row
   * existed and was updated (changes > 0), false when the session id did not
   * match any row.
   */
  setA2aExposed(sessionId: string, exposed: boolean): boolean {
    const db = getConnection();
    return db
      .prepare(
        `UPDATE sessions
         SET a2a_exposed = ?
         WHERE session_id = ?`
      )
      .run(exposed ? 1 : 0, sessionId).changes > 0;
  },

  /**
   * REQ-052: upserts one compaction epoch discovered while reading history.
   * Pure cache — the transcript on disk stays the source of truth, so a stale
   * row can never hide or invent a boundary.
   */
  upsertCompactionEpoch(entry: {
    sessionId: string;
    epoch: number;
    boundaryUuid: string | null;
    boundaryTimestamp: string;
    trigger: string | null;
    preTokens: number | null;
    archivedMessages: number | null;
  }): void {
    const db = getConnection();
    db.prepare(
      `INSERT INTO session_compactions
         (session_id, epoch, boundary_uuid, boundary_timestamp, trigger, pre_tokens, archived_messages)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id, epoch) DO UPDATE SET
         boundary_uuid = excluded.boundary_uuid,
         boundary_timestamp = excluded.boundary_timestamp,
         trigger = COALESCE(excluded.trigger, session_compactions.trigger),
         pre_tokens = COALESCE(excluded.pre_tokens, session_compactions.pre_tokens),
         archived_messages = COALESCE(excluded.archived_messages, session_compactions.archived_messages)`
    ).run(
      entry.sessionId,
      entry.epoch,
      entry.boundaryUuid,
      entry.boundaryTimestamp,
      entry.trigger,
      entry.preTokens,
      entry.archivedMessages,
    );
  },

  /**
   * REQ-052: cached compaction epochs for one session, oldest first. Served by
   * the compactions endpoint when the epoch set still matches the transcript
   * (复盘修正: the table now has a read path), and the baseline for detecting
   * transcripts whose archived rows were purged by the provider CLI.
   */
  listCompactionEpochs(sessionId: string): Array<{
    epoch: number;
    boundary_uuid: string | null;
    boundary_timestamp: string;
    trigger: string | null;
    pre_tokens: number | null;
    archived_messages: number | null;
  }> {
    const db = getConnection();
    return db
      .prepare(
        `SELECT epoch, boundary_uuid, boundary_timestamp, trigger, pre_tokens, archived_messages
         FROM session_compactions
         WHERE session_id = ?
         ORDER BY epoch ASC`
      )
      .all(sessionId) as Array<{
      epoch: number;
      boundary_uuid: string | null;
      boundary_timestamp: string;
      trigger: string | null;
      pre_tokens: number | null;
      archived_messages: number | null;
    }>;
  },

  /**
   * REQ-052: drops cached epochs above `lastEpoch`. The transcript now holds
   * fewer boundaries than the cache (CLI rewrite/cleanup), so ghost rows must
   * not outlive the boundaries they described.
   */
  pruneCompactionEpochsAfter(sessionId: string, lastEpoch: number): void {
    const db = getConnection();
    db.prepare(
      'DELETE FROM session_compactions WHERE session_id = ? AND epoch > ?'
    ).run(sessionId, lastEpoch);
  },

  /** REQ-100: 会话关联的 Bot(bot_id 列;null=未关联,行为不变)。 */
  getBotIdForSession(sessionId: string): string | null {
    const db = getConnection();
    const row = db.prepare('SELECT bot_id FROM sessions WHERE session_id = ?').get(sessionId) as { bot_id: string | null } | undefined;
    return row?.bot_id ?? null;
  },

  assignBotId(sessionId: string, botId: string | null): void {
    const db = getConnection();
    db.prepare('UPDATE sessions SET bot_id = ?, updated_at = CURRENT_TIMESTAMP WHERE session_id = ?').run(botId, sessionId);
  },
};
