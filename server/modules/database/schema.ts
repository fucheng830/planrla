const USER_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_login DATETIME,
    is_active BOOLEAN DEFAULT 1,
    git_name TEXT,
    git_email TEXT,
    has_completed_onboarding BOOLEAN DEFAULT 0
);
`;

export const API_KEYS_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS api_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    key_name TEXT NOT NULL,
    api_key TEXT UNIQUE NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_used DATETIME,
    is_active BOOLEAN DEFAULT 1,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
`;

export const USER_CREDENTIALS_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS user_credentials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    credential_name TEXT NOT NULL,
    credential_type TEXT NOT NULL, -- 'github_token', 'gitlab_token', 'bitbucket_token', etc.
    credential_value TEXT NOT NULL,
    description TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    is_active BOOLEAN DEFAULT 1,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
`;

export const USER_NOTIFICATION_PREFERENCES_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS user_notification_preferences (
    user_id INTEGER PRIMARY KEY,
    preferences_json TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
`;

export const VAPID_KEYS_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS vapid_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    public_key TEXT NOT NULL,
    private_key TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
`;

export const PUSH_SUBSCRIPTIONS_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    keys_p256dh TEXT NOT NULL,
    keys_auth TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
`;

export const PROJECTS_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS projects (
    project_id TEXT PRIMARY KEY NOT NULL,
    project_path TEXT NOT NULL UNIQUE,
    custom_project_name TEXT DEFAULT NULL,
    isStarred BOOLEAN DEFAULT 0,
    isArchived BOOLEAN DEFAULT 0,
    -- REQ-062 主 Agent:项目绑定的主 Agent 会话(删会话时事务内断链)。
    main_agent_session_id TEXT
);

-- 「已忘记」项目墓碑:从列表移除但保留会话数据的项目路径。会话同步扫到
-- 这些路径仍会建档,但 ensureProject 强制归档,防止被悄悄复活回活动列表。
CREATE TABLE IF NOT EXISTS project_tombstones (
    project_path TEXT PRIMARY KEY,
    created_at TEXT NOT NULL
);
`;

export const SESSIONS_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS sessions (
    session_id TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'claude',
    -- The session id used by the provider CLI/SDK on disk (JSONL file name,
    -- store.db folder, sqlite row id, ...). \`session_id\` is the stable
    -- app-facing id that the frontend uses for the whole session lifetime;
    -- \`provider_session_id\` is filled in once the provider announces its own
    -- id mid-run, or equals \`session_id\` for sessions discovered on disk.
    provider_session_id TEXT,
    custom_name TEXT,
    project_path TEXT,
    jsonl_path TEXT,
    isArchived BOOLEAN DEFAULT 0,
    a2a_exposed BOOLEAN DEFAULT 0,
    isPinned BOOLEAN DEFAULT 0,
    -- REQ-061 会话派生树:真实派生父子关系与渠道(迁移给老库补列)。
    parent_session_id TEXT,
    derive_kind TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (session_id),
    FOREIGN KEY (project_path) REFERENCES projects(project_path)
    ON DELETE SET NULL
    ON UPDATE CASCADE
);
`;

export const LAST_SCANNED_AT_SQL = `
CREATE TABLE IF NOT EXISTS scan_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_scanned_at TIMESTAMP NULL
);
`;

export const APP_CONFIG_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS app_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
`;

export const SESSION_SEARCH_TABLE_SCHEMA_SQL = `
-- 会话全文搜索（FTS5 trigram 倒排索引）。
-- REQ-059：从「一个会话一行」升级为「一个会话多块（按消息边界分块）」，
-- block_no 记录块在会话内的顺序（从 0 起）。
-- 详见 docs/superpowers/specs/2026-12-01-req059-session-search-incremental-index-design.md
CREATE VIRTUAL TABLE IF NOT EXISTS session_search USING fts5(
  content,
  session_id UNINDEXED,
  provider UNINDEXED,
  project_path UNINDEXED,
  block_no UNINDEXED,
  tokenize = 'trigram'
);

-- REQ-059 影子多行表（migrating 阶段由后台迁移填充；旧库的最终结构）。
-- 列结构与 session_search 相同——切换时改名为 session_search。
CREATE VIRTUAL TABLE IF NOT EXISTS session_search_v2 USING fts5(
  content,
  session_id UNINDEXED,
  provider UNINDEXED,
  project_path UNINDEXED,
  block_no UNINDEXED,
  tokenize = 'trigram'
);
`;

export const SESSION_SEARCH_STATE_TABLE_SCHEMA_SQL = `
-- REQ-059 每会话索引进度与 token 统计（增量更新的核心状态）。
-- read_offset/file_size：源 JSONL 已处理到的字节偏移与当时大小；
-- tokens：该会话全部块的 trigram token 数（含每块边界 +2 补偿）；
-- needs_rebuild：迁移期旧索引无 offset，标记需从源文件全量重建；
-- source_missing：源 JSONL 已被 provider 清理，保留旧索引不再增量。
CREATE TABLE IF NOT EXISTS session_search_state (
    session_id TEXT PRIMARY KEY,
    jsonl_path TEXT,
    read_offset INTEGER NOT NULL DEFAULT 0,
    file_size INTEGER NOT NULL DEFAULT 0,
    tokens INTEGER NOT NULL DEFAULT 0,
    needs_rebuild BOOLEAN NOT NULL DEFAULT 0,
    source_missing BOOLEAN NOT NULL DEFAULT 0,
    updated_at TEXT
);
`;

export const SESSION_COMPACTIONS_TABLE_SCHEMA_SQL = `
-- REQ-052 会话压缩纪元缓存（过滤事实源始终是 provider JSONL 现算，本表只做
-- 纪元列表/计数缓存 + 「历史被 CLI 清理」检测的对照基准）。
CREATE TABLE IF NOT EXISTS session_compactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    epoch INTEGER NOT NULL,
    boundary_uuid TEXT,
    boundary_timestamp TEXT NOT NULL,
    trigger TEXT,
    pre_tokens INTEGER,
    archived_messages INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(session_id, epoch)
);
`;

export const A2A_AGENTS_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS a2a_agents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    description TEXT,
    auth_token TEXT,
    is_active BOOLEAN DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_a2a_agents_user_id ON a2a_agents(user_id);
CREATE INDEX IF NOT EXISTS idx_a2a_agents_active ON a2a_agents(is_active);
`;



export const TEAM_MESSAGES_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS team_messages (
    id TEXT PRIMARY KEY,
    root_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'team',
    channel TEXT,
    thread_id TEXT,
    sender TEXT NOT NULL,
    content TEXT NOT NULL,
    task_id TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_team_messages_root_id ON team_messages(root_id, created_at);
`;

// REQ-065: worker 角色卡(spawn_worker 传了 prompt 才有行),派工时每轮重注入。
export const SESSION_ROLES_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS session_roles (
    session_id TEXT PRIMARY KEY,
    role_prompt TEXT NOT NULL,
    tools_json TEXT,
    model TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
`;

// REQ-065: worker 任务履历(派工一律落行;每 worker 保留最近 20 条滚动清理)。
export const WORKER_TASKS_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS worker_tasks (
    task_id TEXT PRIMARY KEY,
    worker_session_id TEXT NOT NULL,
    root_session_id TEXT NOT NULL,
    message TEXT NOT NULL,
    result TEXT,
    state TEXT NOT NULL DEFAULT 'queued',
    mode TEXT NOT NULL,
    started_at DATETIME,
    finished_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_worker_tasks_worker ON worker_tasks(worker_session_id, created_at DESC);
`;

// REQ-065: 消息排队(target busy 时入队,空闲按序消费)。
export const WORKER_MESSAGE_QUEUE_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS worker_message_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_session_id TEXT NOT NULL,
    task_id TEXT,
    message TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'async',
    permission_mode TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    enqueued_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_wmq_target ON worker_message_queue(target_session_id, id);
`;

// REQ-065: 看板任务真相源(三档泳道+裁决留痕+派工联动;与 SDLC tasks 解耦)。
export const BOARD_CARDS_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS board_cards (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    lane TEXT NOT NULL DEFAULT 'ready',
    blocked_reason TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    verdicts_json TEXT NOT NULL DEFAULT '[]',
    session_ref TEXT,
    worker_session_id TEXT,
    task_id TEXT,
    result_summary TEXT,
    completed_at TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_board_cards_project ON board_cards(project_id, lane);
`;

export const CALENDAR_EVENTS_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS calendar_events (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    starts_at TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL DEFAULT 60,
    remind_minutes INTEGER,
    assignees TEXT,
    notes TEXT,
    project_path TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_calendar_events_project_path ON calendar_events(project_path);
CREATE INDEX IF NOT EXISTS idx_calendar_events_starts_at ON calendar_events(starts_at);

`;

export const CRON_PROMPTS_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS cron_prompts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    cron_expression TEXT NOT NULL,
    prompt TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'claude',
    project_path TEXT NOT NULL,
    session_mode TEXT NOT NULL DEFAULT 'new',
    bound_session_id TEXT,
    catch_up BOOLEAN DEFAULT 1,
    next_run_at DATETIME,
    dispatch_attempts INTEGER NOT NULL DEFAULT 0,
    retry_at DATETIME,
    last_failure_kind TEXT,
    max_runs INTEGER,
    lifecycle_status TEXT NOT NULL DEFAULT 'active',
    permission_mode TEXT NOT NULL DEFAULT 'bypassPermissions',
    enabled BOOLEAN DEFAULT 1,
    notify_inbox BOOLEAN DEFAULT 1,
    notify_email BOOLEAN DEFAULT 0,
    notify_feishu BOOLEAN DEFAULT 0,
    last_run_at DATETIME,
    last_session_id TEXT,
    run_count INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
`;

// 定时任务运行历史(移植自 ZCode automation_runs):每次触发一行,
// claim → dispatched/failed → 结算,支持审计/重试/失败归因。
export const CRON_PROMPT_RUNS_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS cron_prompt_runs (
    run_id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    trigger TEXT NOT NULL DEFAULT 'schedule',
    status TEXT NOT NULL DEFAULT 'claimed',
    session_id TEXT,
    error TEXT,
    failure_kind TEXT,
    scheduled_at DATETIME,
    started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    finished_at DATETIME
);
CREATE INDEX IF NOT EXISTS idx_cron_prompt_runs_task ON cron_prompt_runs(task_id, started_at DESC);
`;

export const PROJECT_AGENTS_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS project_agents (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    prompt TEXT NOT NULL,
    tools_json TEXT,
    model TEXT,
    provider_session_id TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (project_id, name)
);
CREATE INDEX IF NOT EXISTS idx_project_agents_project ON project_agents(project_id);
`;

// REQ-100: 全局 Bot 身份索引(文件真相源在 ~/.planrla/bots/<id>/;本表仅索引镜像,
// 文件为准——bots.db 读取层负责与目录对账,表行缺失/损坏时降级)。
export const BOTS_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS bots (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    default_provider TEXT,
    default_model TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
`;

// REQ-100: Bot 记忆审批审计。MEMORY.md 只写入 owner 批准的行;本表只增不改
// (拒绝/批准是终态更新 status,不删行)。
export const BOT_MEMORY_AUDIT_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS bot_memory_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bot_id TEXT NOT NULL,
    content TEXT NOT NULL,
    rationale TEXT,
    origin_project_id TEXT,
    status TEXT NOT NULL DEFAULT 'proposed',
    decided_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_bot_memory_audit_bot ON bot_memory_audit(bot_id, status);
`;

// REQ-100: 项目 ↔ Bot 绑定(root 角色;一项目一 root Bot)。session 侧经
// sessions.bot_id 关联;本表回答「这个项目的 root 是哪个 Bot」。
export const PROJECT_BOT_BINDINGS_TABLE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS project_bot_bindings (
    project_id TEXT NOT NULL,
    bot_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'root',
    bound_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (project_id, role)
);
`;

export const INIT_SCHEMA_SQL = `
-- Initialize authentication database
PRAGMA foreign_keys = ON;

${USER_TABLE_SCHEMA_SQL}
-- Indexes for performance for user lookups
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE INDEX IF NOT EXISTS idx_users_active ON users(is_active);

${API_KEYS_TABLE_SCHEMA_SQL}
CREATE INDEX IF NOT EXISTS idx_api_keys_key ON api_keys(api_key);
CREATE INDEX IF NOT EXISTS idx_api_keys_user_id ON api_keys(user_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_active ON api_keys(is_active);

${USER_CREDENTIALS_TABLE_SCHEMA_SQL}
CREATE INDEX IF NOT EXISTS idx_user_credentials_user_id ON user_credentials(user_id);
CREATE INDEX IF NOT EXISTS idx_user_credentials_type ON user_credentials(credential_type);
CREATE INDEX IF NOT EXISTS idx_user_credentials_active ON user_credentials(is_active);

${USER_NOTIFICATION_PREFERENCES_TABLE_SCHEMA_SQL}
CREATE INDEX IF NOT EXISTS idx_user_notification_preferences_user_id ON user_notification_preferences(user_id);

${VAPID_KEYS_TABLE_SCHEMA_SQL}

${PUSH_SUBSCRIPTIONS_TABLE_SCHEMA_SQL}
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id ON push_subscriptions(user_id);

${PROJECTS_TABLE_SCHEMA_SQL}
-- NOTE: These indexes are created in migrations after legacy table-shape repairs.
-- Creating them here can fail on upgraded installs where projects lacks those columns.

${SESSIONS_TABLE_SCHEMA_SQL}
CREATE INDEX IF NOT EXISTS idx_session_ids_lookup ON sessions(session_id);
-- NOTE: This index is created in migrations after sessions is rebuilt to include project_path.
-- Creating it here can fail on upgraded installs where the legacy sessions table has no project_path.

${LAST_SCANNED_AT_SQL}

${APP_CONFIG_TABLE_SCHEMA_SQL}

${SESSION_SEARCH_TABLE_SCHEMA_SQL}

${SESSION_SEARCH_STATE_TABLE_SCHEMA_SQL}

${SESSION_COMPACTIONS_TABLE_SCHEMA_SQL}

${A2A_AGENTS_TABLE_SCHEMA_SQL}

${PROJECT_AGENTS_TABLE_SCHEMA_SQL}

${TEAM_MESSAGES_TABLE_SCHEMA_SQL}

${CALENDAR_EVENTS_TABLE_SCHEMA_SQL}
`;
