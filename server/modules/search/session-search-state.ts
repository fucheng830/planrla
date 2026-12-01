/**
 * REQ-059 — `session_search_state` 表仓储与迁移阶段标记。
 *
 * 表记录每个会话的索引进度（JSONL 字节偏移）与 token 统计，是增量索引的核心状态。
 * 表 DDL 由 Task 4 的 schema 迁移创建；本仓储对"表尚不存在"容错（get/getPhase 返回
 * 缺省值），其余方法在表缺失时抛出带明确提示的错误。
 *
 * 迁移阶段（single / migrating / multi）持久化在 `app_config` 的
 * `session_search.phase` 键；缺省 `single`（旧单行结构）。
 */
import { getConnection } from '../database/connection.js';
import { appConfigDb } from '../database/repositories/app-config.js';

export type SearchPhase = 'single' | 'migrating' | 'multi';

export type SessionSearchStateRow = {
  session_id: string;
  jsonl_path: string | null;
  read_offset: number;
  file_size: number;
  tokens: number;
  needs_rebuild: boolean;
  source_missing: boolean;
  updated_at: string | null;
};

const PHASE_KEY = 'session_search.phase';
const TABLE_MISSING_HINT =
  'session_search_state 表不存在——Task 4 的 schema 迁移应已创建它；请检查 runMigrations 是否执行。';

function tableExists(): boolean {
  const db = getConnection();
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'session_search_state'")
    .get();
  return Boolean(row);
}

function requireTable(): void {
  if (!tableExists()) {
    throw new Error(TABLE_MISSING_HINT);
  }
}

/** SQLite 把 BOOLEAN 存成 0/1；仓储接口承诺布尔字段，统一归一化。 */
function normalizeRow(row: SessionSearchStateRow): SessionSearchStateRow {
  return { ...row, needs_rebuild: Boolean(row.needs_rebuild), source_missing: Boolean(row.source_missing) };
}

export const sessionSearchStateDb = {
  /** 读取单个会话的状态；表不存在或无记录时返回 null（不抛）。 */
  get(sessionId: string): SessionSearchStateRow | null {
    if (!tableExists()) return null;
    const db = getConnection();
    const row = db
      .prepare('SELECT * FROM session_search_state WHERE session_id = ?')
      .get(sessionId) as SessionSearchStateRow | undefined;
    return row ? normalizeRow(row) : null;
  },

  /** 插入或更新单个会话的状态（updated_at 由调用方提供或缺省当前 UTC 时间）。 */
  upsert(row: SessionSearchStateRow): void {
    requireTable();
    const db = getConnection();
    const updatedAt = row.updated_at ?? new Date().toISOString();
    db.prepare(
      `INSERT INTO session_search_state
         (session_id, jsonl_path, read_offset, file_size, tokens, needs_rebuild, source_missing, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         jsonl_path = excluded.jsonl_path,
         read_offset = excluded.read_offset,
         file_size = excluded.file_size,
         tokens = excluded.tokens,
         needs_rebuild = excluded.needs_rebuild,
         source_missing = excluded.source_missing,
         updated_at = excluded.updated_at`,
    ).run(
      row.session_id,
      row.jsonl_path,
      row.read_offset,
      row.file_size,
      row.tokens,
      row.needs_rebuild ? 1 : 0,
      row.source_missing ? 1 : 0,
      updatedAt,
    );
  },

  deleteBySessionId(sessionId: string): void {
    requireTable();
    const db = getConnection();
    db.prepare('DELETE FROM session_search_state WHERE session_id = ?').run(sessionId);
  },

  /** 需要（重新）全量扫描的会话——迁移期标记，首次重扫队列的输入。 */
  listNeedsRebuild(): SessionSearchStateRow[] {
    requireTable();
    const db = getConnection();
    return (db
      .prepare('SELECT * FROM session_search_state WHERE needs_rebuild = 1')
      .all() as SessionSearchStateRow[]).map(normalizeRow);
  },

  /** 源 JSONL 已被 provider 清理但 sessions 行仍在的会话——保留旧索引，不再增量。 */
  listSourceMissing(): SessionSearchStateRow[] {
    requireTable();
    const db = getConnection();
    return (db
      .prepare('SELECT * FROM session_search_state WHERE source_missing = 1')
      .all() as SessionSearchStateRow[]).map(normalizeRow);
  },

  /** 批量删除多个会话的状态行（孤儿清理用；块表的删除由调用方在同一事务里做）。 */
  deleteBySessionIds(sessionIds: string[]): void {
    if (sessionIds.length === 0) return;
    requireTable();
    const db = getConnection();
    const placeholders = sessionIds.map(() => '?').join(',');
    db.prepare(`DELETE FROM session_search_state WHERE session_id IN (${placeholders})`).run(...sessionIds);
  },

  setSearchPhase(phase: SearchPhase): void {
    appConfigDb.set(PHASE_KEY, phase);
  },

  getSearchPhase(): SearchPhase {
    const value = appConfigDb.get(PHASE_KEY);
    if (value === 'migrating' || value === 'multi') return value;
    return 'single';
  },
};
