import { Database } from 'better-sqlite3';

import {
  A2A_AGENTS_TABLE_SCHEMA_SQL,
  CALENDAR_EVENTS_TABLE_SCHEMA_SQL,
  CRON_PROMPT_RUNS_TABLE_SCHEMA_SQL,
  CRON_PROMPTS_TABLE_SCHEMA_SQL,
  APP_CONFIG_TABLE_SCHEMA_SQL,
  LAST_SCANNED_AT_SQL,
  PROJECT_AGENTS_TABLE_SCHEMA_SQL,
  SESSION_ROLES_TABLE_SCHEMA_SQL,
  WORKER_TASKS_TABLE_SCHEMA_SQL,
  WORKER_MESSAGE_QUEUE_TABLE_SCHEMA_SQL,
  BOARD_CARDS_TABLE_SCHEMA_SQL,
  BOTS_TABLE_SCHEMA_SQL,
  BOT_MEMORY_AUDIT_TABLE_SCHEMA_SQL,
  PROJECT_BOT_BINDINGS_TABLE_SCHEMA_SQL,
  PROJECTS_TABLE_SCHEMA_SQL,
  PUSH_SUBSCRIPTIONS_TABLE_SCHEMA_SQL,
  SESSIONS_TABLE_SCHEMA_SQL,
  USER_NOTIFICATION_PREFERENCES_TABLE_SCHEMA_SQL,
  VAPID_KEYS_TABLE_SCHEMA_SQL,
  TEAM_MESSAGES_TABLE_SCHEMA_SQL,
  SESSION_SEARCH_STATE_TABLE_SCHEMA_SQL,
} from '@/modules/database/schema.js';
import { projectsDb } from '@/modules/database/repositories/projects.db.js';
import { attributeSessionProjectPath } from '@/shared/utils.js';
import { appConfigDb } from '@/modules/database/repositories/app-config.js';

const SQLITE_UUID_SQL = `
lower(hex(randomblob(4))) || '-' ||
lower(hex(randomblob(2))) || '-' ||
lower(hex(randomblob(2))) || '-' ||
lower(hex(randomblob(2))) || '-' ||
lower(hex(randomblob(6)))
`;

type TableInfoRow = {
  name: string;
  pk: number;
};

const addColumnToTableIfNotExists = (
  db: Database,
  tableName: string,
  columnNames: string[],
  columnName: string,
  columnType: string
) => {
  if (!columnNames.includes(columnName)) {
    console.log(`Running migration: Adding ${columnName} column to ${tableName} table`);
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnType}`);
  }
};

const tableExists = (db: Database, tableName: string): boolean =>
  Boolean(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(tableName)
  );

const getTableInfo = (db: Database, tableName: string): TableInfoRow[] =>
  db.prepare(`PRAGMA table_info(${tableName})`).all() as TableInfoRow[];

const migrateLegacySessionNames = (db: Database): void => {
  const hasLegacySessionNamesTable = tableExists(db, 'session_names');
  const hasSessionsTable = tableExists(db, 'sessions');

  if (!hasLegacySessionNamesTable) {
    return;
  }

  if (hasSessionsTable) {
    console.log('Running migration: Merging session_names into sessions');
    db.exec(`
      INSERT INTO sessions (session_id, provider, custom_name, created_at, updated_at)
      SELECT
        session_id,
        COALESCE(provider, 'claude'),
        custom_name,
        COALESCE(created_at, CURRENT_TIMESTAMP),
        COALESCE(updated_at, CURRENT_TIMESTAMP)
      FROM session_names
      WHERE true
      ON CONFLICT(session_id) DO UPDATE SET
        provider = excluded.provider,
        custom_name = COALESCE(excluded.custom_name, sessions.custom_name),
        created_at = COALESCE(sessions.created_at, excluded.created_at),
        updated_at = COALESCE(excluded.updated_at, sessions.updated_at)
    `);
    db.exec('DROP TABLE session_names');
    return;
  }

  console.log('Running migration: Renaming session_names table to sessions');
  db.exec('ALTER TABLE session_names RENAME TO sessions');
};

const migrateLegacyWorkspaceTableIntoProjects = (db: Database): void => {
  db.exec(PROJECTS_TABLE_SCHEMA_SQL);

  if (!tableExists(db, 'workspace_original_paths')) {
    return;
  }

  console.log('Running migration: Migrating workspace_original_paths data into projects');
  db.exec(`
    INSERT INTO projects (project_id, project_path, custom_project_name, isStarred, isArchived)
    SELECT
      CASE
        WHEN workspace_id IS NULL OR trim(workspace_id) = ''
        THEN ${SQLITE_UUID_SQL}
        ELSE workspace_id
      END,
      workspace_path,
      custom_workspace_name,
      COALESCE(isStarred, 0),
      0
    FROM workspace_original_paths
    WHERE workspace_path IS NOT NULL AND trim(workspace_path) <> ''
    ON CONFLICT(project_path) DO UPDATE SET
      custom_project_name = COALESCE(projects.custom_project_name, excluded.custom_project_name),
      isStarred = COALESCE(projects.isStarred, excluded.isStarred)
  `);
};

const rebuildProjectsTableWithPrimaryKeySchema = (db: Database): void => {
  const hasProjectsTable = tableExists(db, 'projects');
  if (!hasProjectsTable) {
    db.exec(PROJECTS_TABLE_SCHEMA_SQL);
    return;
  }

  const projectsTableInfo = getTableInfo(db, 'projects');
  const columnNames = projectsTableInfo.map((column) => column.name);
  const hasProjectIdPrimaryKey = projectsTableInfo.some(
    (column) => column.name === 'project_id' && column.pk === 1,
  );

  if (hasProjectIdPrimaryKey) {
    addColumnToTableIfNotExists(db, 'projects', columnNames, 'custom_project_name', 'TEXT DEFAULT NULL');
    addColumnToTableIfNotExists(db, 'projects', columnNames, 'isStarred', 'BOOLEAN DEFAULT 0');
    addColumnToTableIfNotExists(db, 'projects', columnNames, 'isArchived', 'BOOLEAN DEFAULT 0');
    db.exec(`
      UPDATE projects
      SET project_id = ${SQLITE_UUID_SQL}
      WHERE project_id IS NULL OR trim(project_id) = ''
    `);
    return;
  }

  console.log('Running migration: Rebuilding projects table to enforce project_id primary key');

  const projectPathExpression = columnNames.includes('project_path')
    ? 'project_path'
    : columnNames.includes('workspace_path')
      ? 'workspace_path'
      : 'NULL';

  const customProjectNameExpression = columnNames.includes('custom_project_name')
    ? 'custom_project_name'
    : columnNames.includes('custom_workspace_name')
      ? 'custom_workspace_name'
      : 'NULL';

  const isStarredExpression = columnNames.includes('isStarred') ? 'COALESCE(isStarred, 0)' : '0';

  const isArchivedExpression = columnNames.includes('isArchived') ? 'COALESCE(isArchived, 0)' : '0';

  const projectIdExpression = columnNames.includes('project_id')
    ? `CASE
         WHEN project_id IS NULL OR trim(project_id) = ''
         THEN ${SQLITE_UUID_SQL}
         ELSE project_id
       END`
    : SQLITE_UUID_SQL;

  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN TRANSACTION');
    db.exec('DROP TABLE IF EXISTS projects__new');
    db.exec(`
      CREATE TABLE projects__new (
        project_id TEXT PRIMARY KEY NOT NULL,
        project_path TEXT NOT NULL UNIQUE,
        custom_project_name TEXT DEFAULT NULL,
        isStarred BOOLEAN DEFAULT 0,
        isArchived BOOLEAN DEFAULT 0
      )
    `);
    db.exec(`
      WITH source_rows AS (
        SELECT
          ${projectPathExpression} AS project_path,
          ${customProjectNameExpression} AS custom_project_name,
          ${isStarredExpression} AS isStarred,
          ${isArchivedExpression} AS isArchived,
          ${projectIdExpression} AS candidate_project_id,
          rowid AS source_rowid
        FROM projects
        WHERE ${projectPathExpression} IS NOT NULL AND trim(${projectPathExpression}) <> ''
      ),
      deduped_paths AS (
        SELECT
          project_path,
          custom_project_name,
          isStarred,
          isArchived,
          candidate_project_id,
          source_rowid,
          ROW_NUMBER() OVER (PARTITION BY project_path ORDER BY source_rowid) AS project_path_rank
        FROM source_rows
      ),
      prepared_rows AS (
        SELECT
          CASE
            WHEN ROW_NUMBER() OVER (PARTITION BY candidate_project_id ORDER BY source_rowid) = 1
            THEN candidate_project_id
            ELSE ${SQLITE_UUID_SQL}
          END AS project_id,
          project_path,
          custom_project_name,
          isStarred,
          isArchived
        FROM deduped_paths
        WHERE project_path_rank = 1
      )
      INSERT INTO projects__new (
        project_id,
        project_path,
        custom_project_name,
        isStarred,
        isArchived
      )
      SELECT
        project_id,
        project_path,
        custom_project_name,
        isStarred,
        isArchived
      FROM prepared_rows
    `);
    db.exec('DROP TABLE projects');
    db.exec('ALTER TABLE projects__new RENAME TO projects');
    db.exec('COMMIT');
  } catch (migrationError) {
    db.exec('ROLLBACK');
    throw migrationError;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
};

const rebuildSessionsTableWithProjectSchema = (db: Database): void => {
  const hasSessions = tableExists(db, 'sessions');
  if (!hasSessions) {
    db.exec(SESSIONS_TABLE_SCHEMA_SQL);
    return;
  }

  const sessionsTableInfo = getTableInfo(db, 'sessions');
  const columnNames = sessionsTableInfo.map((column) => column.name);
  const primaryKeyColumns = sessionsTableInfo
    .filter((column) => column.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((column) => column.name);

  const shouldRebuild =
    !columnNames.includes('project_path') ||
    primaryKeyColumns.length !== 1 ||
    primaryKeyColumns[0] !== 'session_id' ||
    !columnNames.includes('provider');

  if (!shouldRebuild) {
    addColumnToTableIfNotExists(db, 'sessions', columnNames, 'jsonl_path', 'TEXT');
    addColumnToTableIfNotExists(db, 'sessions', columnNames, 'isArchived', 'BOOLEAN DEFAULT 0');
    addColumnToTableIfNotExists(db, 'sessions', columnNames, 'created_at', 'DATETIME');
    addColumnToTableIfNotExists(db, 'sessions', columnNames, 'updated_at', 'DATETIME');
    db.exec('UPDATE sessions SET isArchived = COALESCE(isArchived, 0)');
    db.exec('UPDATE sessions SET created_at = COALESCE(created_at, CURRENT_TIMESTAMP)');
    db.exec('UPDATE sessions SET updated_at = COALESCE(updated_at, CURRENT_TIMESTAMP)');
    return;
  }

  console.log('Running migration: Rebuilding sessions table to project-based schema');

  const projectPathExpression = columnNames.includes('project_path')
    ? 'project_path'
    : columnNames.includes('workspace_path')
      ? 'workspace_path'
      : 'NULL';

  const providerExpression = columnNames.includes('provider')
    ? "COALESCE(provider, 'claude')"
    : "'claude'";

  const customNameExpression = columnNames.includes('custom_name')
    ? 'custom_name'
    : 'NULL';

  const jsonlPathExpression = columnNames.includes('jsonl_path')
    ? 'jsonl_path'
    : 'NULL';

  const isArchivedExpression = columnNames.includes('isArchived')
    ? 'COALESCE(isArchived, 0)'
    : '0';

  const createdAtExpression = columnNames.includes('created_at')
    ? 'COALESCE(created_at, CURRENT_TIMESTAMP)'
    : 'CURRENT_TIMESTAMP';

  const updatedAtExpression = columnNames.includes('updated_at')
    ? 'COALESCE(updated_at, CURRENT_TIMESTAMP)'
    : 'CURRENT_TIMESTAMP';

  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN TRANSACTION');
    db.exec('DROP TABLE IF EXISTS sessions__new');
    db.exec(`
      CREATE TABLE sessions__new (
        session_id TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT 'claude',
        custom_name TEXT,
        project_path TEXT,
        jsonl_path TEXT,
        isArchived BOOLEAN DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (session_id),
        FOREIGN KEY (project_path) REFERENCES projects(project_path)
        ON DELETE SET NULL
        ON UPDATE CASCADE
      )
    `);
    db.exec(`
      WITH source_rows AS (
        SELECT
          session_id,
          ${providerExpression} AS provider,
          ${customNameExpression} AS custom_name,
          ${projectPathExpression} AS project_path,
          ${jsonlPathExpression} AS jsonl_path,
          ${isArchivedExpression} AS isArchived,
          ${createdAtExpression} AS created_at,
          ${updatedAtExpression} AS updated_at,
          rowid AS source_rowid
        FROM sessions
        WHERE session_id IS NOT NULL AND trim(session_id) <> ''
      ),
      ranked_rows AS (
        SELECT
          session_id,
          provider,
          custom_name,
          project_path,
          jsonl_path,
          isArchived,
          created_at,
          updated_at,
          ROW_NUMBER() OVER (
            PARTITION BY session_id
            ORDER BY datetime(COALESCE(updated_at, created_at)) DESC, source_rowid DESC
          ) AS session_rank
        FROM source_rows
      )
      INSERT INTO sessions__new (
        session_id,
        provider,
        custom_name,
        project_path,
        jsonl_path,
        isArchived,
        created_at,
        updated_at
      )
      SELECT
        session_id,
        provider,
        custom_name,
        project_path,
        jsonl_path,
        isArchived,
        created_at,
        updated_at
      FROM ranked_rows
      WHERE session_rank = 1
    `);
    db.exec('DROP TABLE sessions');
    db.exec('ALTER TABLE sessions__new RENAME TO sessions');
    db.exec('COMMIT');
  } catch (migrationError) {
    db.exec('ROLLBACK');
    throw migrationError;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
};

/**
 * Adds the `provider_session_id` mapping column used by the session gateway.
 *
 * Rows that existed before this migration were always keyed directly by the
 * provider-native session id, so backfilling `provider_session_id` with
 * `session_id` keeps every legacy row resolvable through the new mapping.
 */
const addProviderSessionIdMapping = (db: Database): void => {
  const sessionsTableInfo = getTableInfo(db, 'sessions');
  const columnNames = sessionsTableInfo.map((column) => column.name);
  const isLegacySchema = !columnNames.includes('provider_session_id');

  addColumnToTableIfNotExists(db, 'sessions', columnNames, 'provider_session_id', 'TEXT');
  // Backfill only in the one-time column migration. A NULL value on later
  // startups is intentional: it identifies an app-allocated session that has
  // not created its first provider transcript yet. Rewriting it to session_id
  // makes SDK resume look for a conversation that does not exist (REQ-065).
  if (isLegacySchema) {
    db.exec(`
      UPDATE sessions
      SET provider_session_id = session_id
      WHERE provider_session_id IS NULL
    `);
  }
};

/**
 * Adds the `a2a_exposed` flag used to opt one session into A2A exposure.
 *
 * When a session is marked exposed, its transcript can be served to other
 * A2A peers through the A2A gateway. Defaults to 0 (not exposed).
 */
const addA2aExposedColumn = (db: Database): void => {
  const sessionsTableInfo = getTableInfo(db, 'sessions');
  const columnNames = sessionsTableInfo.map((column) => column.name);

  addColumnToTableIfNotExists(db, 'sessions', columnNames, 'a2a_exposed', 'BOOLEAN DEFAULT 0');
};

/**
 * Adds the `isPinned` flag used to pin one session to the top of its project's
 * sidebar list. Pinned sessions sort before unpinned ones (DB + frontend sort).
 * Defaults to 0 (not pinned). See `addA2aExposedColumn` for the column pattern.
 */
const addSessionsIsPinnedColumn = (db: Database): void => {
  const sessionsTableInfo = getTableInfo(db, 'sessions');
  const columnNames = sessionsTableInfo.map((column) => column.name);

  addColumnToTableIfNotExists(db, 'sessions', columnNames, 'isPinned', 'BOOLEAN DEFAULT 0');
};

/** Sidebar drag-and-drop ordering (2026-09-01): stores the user's manual
 *  project order. Rows without a value keep DEFAULT -1 and fall back to the
 *  legacy name/date ordering in code. */
const addProjectsSortIndexColumn = (db: Database): void => {
  const projectsTableInfo = getTableInfo(db, 'projects');
  const columnNames = projectsTableInfo.map((column) => column.name);

  addColumnToTableIfNotExists(db, 'projects', columnNames, 'sortIndex', 'INTEGER DEFAULT -1');
};

const ensureProjectsForSessionPaths = (db: Database): void => {
  if (!tableExists(db, 'sessions')) {
    return;
  }

  db.exec(`
    INSERT INTO projects (project_id, project_path, custom_project_name, isStarred, isArchived)
    SELECT
      ${SQLITE_UUID_SQL},
      project_path,
      NULL,
      0,
      0
    FROM sessions
    WHERE project_path IS NOT NULL AND trim(project_path) <> ''
    ON CONFLICT(project_path) DO NOTHING
  `);
};

/**
 * Windows paths are case-insensitive, but providers record cwds in arbitrary
 * casing — one directory can end up as several project rows ("c:\ws" and
 * "C:\WS") with its sessions split between them. For every case-insensitive
 * duplicate group: move sessions onto the canonical row (most sessions, then
 * earliest created), carry over star/archive state, and drop the empties.
 * Idempotent: after a pass no duplicates remain.
 */
const mergeCaseDuplicateProjects = (db: Database): void => {
  if (!tableExists(db, 'sessions') || !tableExists(db, 'projects')) {
    return;
  }

  const groups = db.prepare(`
    SELECT LOWER(project_path) AS key,
           COUNT(*) AS variants
    FROM projects
    WHERE project_path LIKE '_:%\\%'
       OR project_path LIKE '_:%/%'
    GROUP BY LOWER(project_path)
    HAVING COUNT(*) > 1
  `).all() as Array<{ key: string; variants: number }>;

  for (const group of groups) {
    const rows = db.prepare(`
      SELECT project_id, project_path,
             (SELECT COUNT(*) FROM sessions WHERE sessions.project_path = projects.project_path) AS session_count
      FROM projects
      WHERE LOWER(project_path) = ?
      ORDER BY session_count DESC, rowid ASC
    `).all(group.key) as Array<{ project_id: string; project_path: string; session_count: number }>;

    const canonical = rows[0];
    if (!canonical) continue;

    for (const dupe of rows.slice(1)) {
      db.prepare('UPDATE sessions SET project_path = ? WHERE project_path = ?')
        .run(canonical.project_path, dupe.project_path);
      // Keep user-curated state from the dupe (star/name) if the canonical lacks it.
      db.prepare(`
        UPDATE projects
        SET isStarred = MAX(isStarred, (SELECT isStarred FROM projects WHERE project_id = ?)),
            custom_project_name = COALESCE(custom_project_name, (SELECT custom_project_name FROM projects WHERE project_id = ?))
        WHERE project_id = ?
      `).run(dupe.project_id, dupe.project_id, canonical.project_id);
      db.prepare('DELETE FROM projects WHERE project_id = ?').run(dupe.project_id);
    }
  }
};

/**
 * REQ-059 — session_search 增量索引的结构迁移（幂等，只建结构不扫 JSONL）。
 *
 * 阶段（app_config 的 `session_search.phase`，缺省 single）：
 *  - 全新库（无 session_search 表）：INIT_SCHEMA_SQL 已建多行最终结构 → multi。
 *  - 旧库（session_search 存在但缺 block_no 列）：旧单行结构 → 建 session_search_v2
 *    影子表与 state 表 → migrating（后台迁移与全量重扫完成后由索引器切换）。
 *  - 已有 block_no（新结构已就位）→ multi。
 *
 * FTS5 虚拟表不能 ALTER TABLE；影子表由 INIT/此迁移的 CREATE IF NOT EXISTS 提供。
 */
// REQ-065b: 旧 worker 会话名一次性迁移。REQ-065 前 spawn 的 worker 会话没有
// custom_name(prompt 截断命名),用名册锚(provider_session_id)找回名册名。
// 幂等:有名字跳过;锚匹配不上的跳过(它们本来就是 prompt 截断名,不强改)。
export const migrateWorkerRosterNames = (db: Database): void => {
  const candidates = db
    .prepare(
      `SELECT s.session_id, s.provider_session_id
       FROM sessions s
       JOIN project_agents a
         ON a.provider_session_id = s.provider_session_id
       WHERE s.custom_name IS NULL
         AND s.provider_session_id IS NOT NULL
         AND s.derive_kind = 'manual'
         AND s.parent_session_id IS NOT NULL`
    )
    .all() as Array<{ session_id: string; provider_session_id: string }>;
  for (const row of candidates) {
    const name = db
      .prepare('SELECT name FROM project_agents WHERE provider_session_id = ? LIMIT 1')
      .get(row.provider_session_id) as { name: string } | undefined;
    if (name?.name) {
      db.prepare('UPDATE sessions SET custom_name = ? WHERE session_id = ?').run(name.name, row.session_id);
    }
  }
};

const migrateSessionSearchToIncremental = (db: Database): void => {
  db.exec(SESSION_SEARCH_STATE_TABLE_SCHEMA_SQL);

  const searchTableInfo = getTableInfo(db, 'session_search');
  const hasBlockNo = searchTableInfo.some((c) => c.name === 'block_no');

  if (searchTableInfo.length === 0) {
    // 全新库：INIT_SCHEMA_SQL 已创建多行最终结构（session_search 本身含 block_no）
    appConfigDb.set('session_search.phase', 'multi');
    return;
  }

  if (!hasBlockNo) {
    // 旧单行结构 → 建/确保影子表，标记 migrating；旧表继续服务查询
    db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS session_search_v2 USING fts5(content, session_id UNINDEXED, provider UNINDEXED, project_path UNINDEXED, block_no UNINDEXED, tokenize = 'trigram')");
    appConfigDb.set('session_search.phase', 'migrating');
    return;
  }

  // 新结构已就位（含 block_no）→ multi
  appConfigDb.set('session_search.phase', 'multi');
};

export const runMigrations = (db: Database) => {
  try {
    const usersTableInfo = db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
    const userColumnNames = usersTableInfo.map((column) => column.name);

    addColumnToTableIfNotExists(db, 'users', userColumnNames, 'git_name', 'TEXT');
    addColumnToTableIfNotExists(db, 'users', userColumnNames, 'git_email', 'TEXT');
    addColumnToTableIfNotExists(
      db,
      'users',
      userColumnNames,
      'has_completed_onboarding',
      'BOOLEAN DEFAULT 0'
    );

    db.exec(APP_CONFIG_TABLE_SCHEMA_SQL);
    db.exec(USER_NOTIFICATION_PREFERENCES_TABLE_SCHEMA_SQL);
    db.exec(VAPID_KEYS_TABLE_SCHEMA_SQL);
    db.exec(PUSH_SUBSCRIPTIONS_TABLE_SCHEMA_SQL);
    db.exec('CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id ON push_subscriptions(user_id)');

    db.exec(PROJECTS_TABLE_SCHEMA_SQL);
    rebuildProjectsTableWithPrimaryKeySchema(db);

    migrateLegacyWorkspaceTableIntoProjects(db);
    rebuildSessionsTableWithProjectSchema(db);
    migrateLegacySessionNames(db);
    addProviderSessionIdMapping(db);
    addA2aExposedColumn(db);
    addSessionsIsPinnedColumn(db);
    addProjectsSortIndexColumn(db);
    ensureProjectsForSessionPaths(db);
    mergeCaseDuplicateProjects(db);

    db.exec('CREATE INDEX IF NOT EXISTS idx_session_ids_lookup ON sessions(session_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_provider_session_id ON sessions(provider_session_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_project_path ON sessions(project_path)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_is_archived ON sessions(isArchived)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_is_pinned ON sessions(isPinned)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_projects_is_starred ON projects(isStarred)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_projects_is_archived ON projects(isArchived)');

    db.exec('DROP INDEX IF EXISTS idx_session_names_lookup');
    db.exec('DROP INDEX IF EXISTS idx_sessions_workspace_path');
    db.exec('DROP INDEX IF EXISTS idx_workspace_original_paths_is_starred');
    db.exec('DROP INDEX IF EXISTS idx_workspace_original_paths_workspace_id');

    if (tableExists(db, 'workspace_original_paths')) {
      console.log('Running migration: Dropping legacy workspace_original_paths table');
      db.exec('DROP TABLE workspace_original_paths');
    }

    db.exec(LAST_SCANNED_AT_SQL);

    db.exec(A2A_AGENTS_TABLE_SCHEMA_SQL);
    db.exec(CRON_PROMPTS_TABLE_SCHEMA_SQL);
    db.exec(CALENDAR_EVENTS_TABLE_SCHEMA_SQL);
    db.exec(TEAM_MESSAGES_TABLE_SCHEMA_SQL);
    const teamMessageColumns = (db.prepare('PRAGMA table_info(team_messages)').all() as Array<{ name: string }>).map((c) => c.name);
    addColumnToTableIfNotExists(db, 'team_messages', teamMessageColumns, 'kind', "TEXT NOT NULL DEFAULT 'team'");
    addColumnToTableIfNotExists(db, 'team_messages', teamMessageColumns, 'channel', 'TEXT');
    addColumnToTableIfNotExists(db, 'team_messages', teamMessageColumns, 'thread_id', 'TEXT');

    // 定时任务通知方式(2026-08-27):老库补三列——站内消息/邮件/飞书。
    // 邮件与飞书目前仅持久化偏好,通道尚未接入(前端置灰标注)。
    db.exec(CRON_PROMPTS_TABLE_SCHEMA_SQL);
    const cronPromptColumns = (db.prepare('PRAGMA table_info(cron_prompts)').all() as Array<{ name: string }>).map((c) => c.name);
    // 任务级权限模式(2026-09-22):定时运行无人值守,允许把单个任务降为
    // default/acceptEdits。老数据默认 bypassPermissions 保持既有行为。
    addColumnToTableIfNotExists(db, 'cron_prompts', cronPromptColumns, 'session_mode', "TEXT NOT NULL DEFAULT 'new'");
    addColumnToTableIfNotExists(db, 'cron_prompts', cronPromptColumns, 'bound_session_id', 'TEXT');
    // 补跑语义(2026-09-22):错过计划点(停机/睡眠)后启动时补跑一次。老数据默认开启。
    addColumnToTableIfNotExists(db, 'cron_prompts', cronPromptColumns, 'catch_up', 'BOOLEAN DEFAULT 1');
    addColumnToTableIfNotExists(db, 'cron_prompts', cronPromptColumns, 'next_run_at', 'DATETIME');
    // 派发失败退避(2026-10-21,移植 ZCode):失败后指数退避重试,而非静默丢弃。
    addColumnToTableIfNotExists(db, 'cron_prompts', cronPromptColumns, 'dispatch_attempts', 'INTEGER NOT NULL DEFAULT 0');
    addColumnToTableIfNotExists(db, 'cron_prompts', cronPromptColumns, 'retry_at', 'DATETIME');
    addColumnToTableIfNotExists(db, 'cron_prompts', cronPromptColumns, 'last_failure_kind', 'TEXT');
    // 一次性/有限次任务(2026-10-21,移植 ZCode maxRuns + lifecycle):
    // NULL = 无限循环(既有语义);N = 跑满 N 次进 completed 终态。
    addColumnToTableIfNotExists(db, 'cron_prompts', cronPromptColumns, 'max_runs', 'INTEGER');
    addColumnToTableIfNotExists(db, 'cron_prompts', cronPromptColumns, 'lifecycle_status', "TEXT NOT NULL DEFAULT 'active'");
    addColumnToTableIfNotExists(db, 'cron_prompts', cronPromptColumns, 'permission_mode', "TEXT NOT NULL DEFAULT 'bypassPermissions'");
    addColumnToTableIfNotExists(db, 'cron_prompts', cronPromptColumns, 'notify_inbox', 'BOOLEAN DEFAULT 1');
    addColumnToTableIfNotExists(db, 'cron_prompts', cronPromptColumns, 'notify_email', 'BOOLEAN DEFAULT 0');
    addColumnToTableIfNotExists(db, 'cron_prompts', cronPromptColumns, 'notify_feishu', 'BOOLEAN DEFAULT 0');
    // run 级历史表(移植 ZCode automation_runs)。
    db.exec(CRON_PROMPT_RUNS_TABLE_SCHEMA_SQL);

    // REQ-061 会话派生树(2026-12-02):记录派生父子关系与渠道。
    // A2A/kanban 第一版只标 derive_kind 不挂父(设计修正见 spec),挂父由 REQ-062 主 Agent 接入。
    // 注意:同表连续加列,每列前必须重取 PRAGMA(columnNames 数组加过一列后就过期)。
    const sessionColumns61 = (db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>).map((c) => c.name);
    addColumnToTableIfNotExists(db, 'sessions', sessionColumns61, 'parent_session_id', 'TEXT');
    const sessionColumns61b = (db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>).map((c) => c.name);
    addColumnToTableIfNotExists(db, 'sessions', sessionColumns61b, 'derive_kind', 'TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_parent ON sessions(parent_session_id)');

    // REQ-062 主 Agent 编排(2026-12-02):项目绑定的主 Agent 会话。
    const projectColumns62 = (db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>).map((c) => c.name);
    addColumnToTableIfNotExists(db, 'projects', projectColumns62, 'main_agent_session_id', 'TEXT');

    // REQ-063 员工代理(2026-12-02):项目级员工名册(角色卡+resume锚)。
    db.exec(PROJECT_AGENTS_TABLE_SCHEMA_SQL);

    // REQ-065 session-as-worker(2026-12-03):worker 角色卡/任务履历/消息排队。
    db.exec(SESSION_ROLES_TABLE_SCHEMA_SQL);
    db.exec(WORKER_TASKS_TABLE_SCHEMA_SQL);
    db.exec(WORKER_MESSAGE_QUEUE_TABLE_SCHEMA_SQL);
    const queueColumns = getTableInfo(db, 'worker_message_queue').map((column) => column.name);
    addColumnToTableIfNotExists(db, 'worker_message_queue', queueColumns, 'task_id', 'TEXT');
    const queueColumnsAfterTaskId = getTableInfo(db, 'worker_message_queue').map((column) => column.name);
    addColumnToTableIfNotExists(db, 'worker_message_queue', queueColumnsAfterTaskId, 'permission_mode', 'TEXT');
    db.exec(BOARD_CARDS_TABLE_SCHEMA_SQL);

    // REQ-100 全局 Bot 身份(2026-12-07):索引/审计/项目绑定三表 + sessions.bot_id。
    db.exec(BOTS_TABLE_SCHEMA_SQL);
    db.exec(BOT_MEMORY_AUDIT_TABLE_SCHEMA_SQL);
    db.exec(PROJECT_BOT_BINDINGS_TABLE_SCHEMA_SQL);
    const sessionColumns100 = (db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>).map((c) => c.name);
    addColumnToTableIfNotExists(db, 'sessions', sessionColumns100, 'bot_id', 'TEXT');

    // REQ-100 二期(2026-12-07): Item/Worker/Worktree 执行链列。
    // board_cards: needs_attention='needs-you'|'review'|'conflict'|null(看板醒目态)、created_by(root session 溯源)。
    const bcColsP2 = (db.prepare('PRAGMA table_info(board_cards)').all() as Array<{ name: string }>).map((c) => c.name);
    addColumnToTableIfNotExists(db, 'board_cards', bcColsP2, 'needs_attention', 'TEXT');
    const bcColsP2b = (db.prepare('PRAGMA table_info(board_cards)').all() as Array<{ name: string }>).map((c) => c.name);
    addColumnToTableIfNotExists(db, 'board_cards', bcColsP2b, 'created_by', 'TEXT');
    // worker_tasks: 执行记录挂 Item + worktree 归属 + 验收留痕。
    const wtColsP2 = (db.prepare('PRAGMA table_info(worker_tasks)').all() as Array<{ name: string }>).map((c) => c.name);
    addColumnToTableIfNotExists(db, 'worker_tasks', wtColsP2, 'board_card_id', 'TEXT');
    const wtColsP2b = (db.prepare('PRAGMA table_info(worker_tasks)').all() as Array<{ name: string }>).map((c) => c.name);
    addColumnToTableIfNotExists(db, 'worker_tasks', wtColsP2b, 'worktree_path', 'TEXT');
    const wtColsP2c = (db.prepare('PRAGMA table_info(worker_tasks)').all() as Array<{ name: string }>).map((c) => c.name);
    addColumnToTableIfNotExists(db, 'worker_tasks', wtColsP2c, 'worktree_branch', 'TEXT');
    const wtColsP2d = (db.prepare('PRAGMA table_info(worker_tasks)').all() as Array<{ name: string }>).map((c) => c.name);
    addColumnToTableIfNotExists(db, 'worker_tasks', wtColsP2d, 'accepted_at', 'TEXT');

    // Backfill: kanban agent sessions used to be filed under their worktree
    // path (…/.worktree/kanban/<task>), registering fake projects. Move them
    // to the real project root, then drop the now-empty fake project rows.
    // Idempotent — ingestion attributes new sessions correctly, so this is a
    // no-op guard after the first run. Non-kanban worktrees (e.g.
    // .claude/worktrees/…) keep their sessions and therefore their project.
    const worktreeSessions = db
      .prepare("SELECT session_id, project_path FROM sessions WHERE project_path LIKE '%.worktree%'")
      .all() as Array<{ session_id: string; project_path: string }>;
    for (const session of worktreeSessions) {
      const rootPath = attributeSessionProjectPath(session.project_path);
      if (rootPath === session.project_path) continue;
      // createProjectPath returns the canonical (existing) casing on Windows —
      // the UPDATE must use it or the sessions FK misses the project row.
      const canonical = projectsDb.createProjectPath(rootPath).project?.project_path ?? rootPath;
      db.prepare('UPDATE sessions SET project_path = ? WHERE session_id = ?').run(canonical, session.session_id);
    }
    db.prepare(
      `DELETE FROM projects
       WHERE project_path LIKE '%.worktree%'
         AND NOT EXISTS (SELECT 1 FROM sessions WHERE sessions.project_path = projects.project_path)`
    ).run();

    migrateSessionSearchToIncremental(db);

    migrateWorkerRosterNames(db);

    console.log('Database migrations completed successfully');
  } catch (error: any) {
    console.error('Error running migrations:', error.message);
    throw error;
  }
};
