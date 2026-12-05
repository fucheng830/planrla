export type LLMProvider = 'claude' | 'cursor' | 'codex' | 'gemini' | 'opencode' | 'kimi' | 'zcode';

/** REQ-072 单条推断强度档位（后端代理 /v1/models reasoning_efforts 语义）。 */
export type ProviderReasoningEffort = {
  value: string;
  label: string;
  default?: boolean;
};

export type ProviderModelOption = {
  value: string;
  label: string;
  description?: string;
  /** 当前模型带推断强度档位时前端渲染分段器（REQ-072）。 */
  reasoningEfforts?: ProviderReasoningEffort[];
};

export type ProviderModelsDefinition = {
  OPTIONS: ProviderModelOption[];
  DEFAULT: string;
};

export type ProviderModelsCacheInfo = {
  updatedAt: string;
  expiresAt: string;
  source: 'memory' | 'disk' | 'fresh';
};

export type AppTab =
  | 'chat'
  | 'files'
  | 'shell'
  | 'git'
  | 'overview'
  | 'inbox'
  | 'workflow'
  | 'schedule'
  | `plugin:${string}`;

export interface ProjectSession {
  id: string;
  title?: string;
  summary?: string;
  name?: string;
  createdAt?: string;
  created_at?: string;
  updated_at?: string;
  lastActivity?: string;
  messageCount?: number;
  provider?: LLMProvider;
  __provider?: LLMProvider;
  // Tags the session with the owning project's DB `projectId` so UI handlers
  // (session switching, sidebar focus, etc.) can match against selectedProject.
  __projectId?: string;
  // REQ-051 session context menu: surfaces the pin flag and transcript path so
  // the sidebar can sort pinned sessions first and offer "copy log path".
  isPinned?: boolean;
  jsonlPath?: string | null;
  parentSessionId?: string | null;
  deriveKind?: 'a2a' | 'kanban' | 'manual' | null;
  [key: string]: unknown;
}

export interface ProjectSessionMeta {
  total?: number;
  hasMore?: boolean;
  [key: string]: unknown;
}

// After the projectName → projectId migration the backend no longer returns a
// folder-derived `name` string. Projects are now addressed everywhere by the
// DB-assigned `projectId` (primary key in the `projects` table), and the UI
// uses the same identifier for routing, state keys and API calls.
export interface Project {
  projectId: string;
  displayName: string;
  fullPath: string;
  path?: string;
  isStarred?: boolean;
  sessions?: ProjectSession[];
  sessionMeta?: ProjectSessionMeta;
  [key: string]: unknown;
}

export interface LoadingProgress {
  kind?: 'loading_progress';
  phase?: string;
  current: number;
  total: number;
  currentProject?: string;
  [key: string]: unknown;
}
