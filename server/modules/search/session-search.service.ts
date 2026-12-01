import { getConnection } from '../database/index.js';
import { escapeFtsQuery } from './session-search-query.js';
import { sessionSearchStateDb } from './session-search-state.js';
import { countPhraseOccurrences, queryTrigramSequence } from './session-search-tokenizer.js';
import { computeBm25Score } from './session-search-bm25.js';

export type SessionSearchResult = {
  session_id: string;
  provider: string;
  project_path: string | null;
  custom_name: string | null;
  updated_at: string | null;
  highlight: string;
  score: number;
};

/**
 * 全文检索：MATCH + bm25 排序 + snippet 高亮。bm25 越负越相关。
 *
 * 参数化查询：仅 MATCH 部分经 escapeFtsQuery 包成 FTS5 短语（防注入靠双引号转义），
 * 其余 provider/project_path/limit 均走 ? 绑定。
 */
/**
 * 每会话高亮块定位：在候选块里找 offset 序列命中数最多的一块，返回 session_id -> rowid。
 * 命中数与 countPhraseOccurrences 同口径（连续 offset 序列）；block 的 rowid 是 snippet 定位锚点。
 */
function findBestHighlightBlocks(
  db: ReturnType<typeof getConnection>,
  trimmed: string,
): Map<string, number> {
  // 显式切词（填充 session_search_query_tok 表），避免依赖调用顺序
  const seq = queryTrigramSequence(db, trimmed).map((q) => q.term);
  const best = new Map<string, number>();
  if (seq.length === 0) return best;

  const phrase = escapeFtsQuery(trimmed);
  // 主表的 instance 词表可能不存在（新库由迁移建 v2 但词表跟随主表名）——幂等创建
  db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS session_search_v USING fts5vocab(session_search, 'instance')");
  const candidates = db
    .prepare(
      'SELECT session_search.session_id AS sid, session_search.rowid AS rid FROM session_search WHERE session_search MATCH ?',
    )
    .all(phrase) as Array<{ sid: string; rid: number }>;
  if (candidates.length === 0) return best;

  const terms = [...new Set(seq)];
  db.exec('CREATE TEMP TABLE IF NOT EXISTS session_search_hl_cand(rid INTEGER PRIMARY KEY)');
  db.prepare('DELETE FROM session_search_hl_cand').run();
  const ins = db.prepare('INSERT INTO session_search_hl_cand(rid) VALUES (?)');
  db.transaction(() => {
    for (const c of candidates) ins.run(c.rid);
  })();
  const ph = terms.map(() => '?').join(',');
  const offsetRows = db
    .prepare(
      `SELECT doc, term, offset FROM session_search_v
       WHERE term IN (${ph}) AND doc IN (SELECT rid FROM session_search_hl_cand)
       ORDER BY doc, offset`,
    )
    .all(...terms) as Array<{ doc: number; term: string; offset: number }>;

  const sidByRid = new Map(candidates.map((c) => [c.rid, c.sid]));
  const byDoc = new Map<number, Map<number, string>>();
  for (const r of offsetRows) {
    if (!byDoc.has(r.doc)) byDoc.set(r.doc, new Map());
    byDoc.get(r.doc)!.set(r.offset, r.term);
  }

  for (const [doc, at] of byDoc) {
    let f = 0;
    for (const [off, t] of at) {
      if (t !== seq[0]) continue;
      let ok = true;
      for (let i = 1; i < seq.length; i++) {
        if (at.get(off + i) !== seq[i]) {
          ok = false;
          break;
        }
      }
      if (ok) f++;
    }
    if (f === 0) continue;
    const sid = sidByRid.get(doc)!;
    const prev = best.get(sid);
    if (prev === undefined) best.set(sid, doc);
    // 多块都命中时保留第一次找到的（spec 只要求 highlight 含命中短语）
  }
  return best;
}

export function searchSessions(
  query: string,
  opts: { provider?: string; projectPath?: string; limit?: number } = {}
): SessionSearchResult[] {
  const trimmed = (query ?? '').trim();
  if (!trimmed) return [];
  if (sessionSearchStateDb.getSearchPhase() === 'multi') {
    return searchSessionsMultiRow(trimmed, opts);
  }
  return searchSessionsLegacy(trimmed, opts);
}

/**
 * multi 阶段：多行块表 + 会话级 BM25 精确重算（REQ-059）。
 *
 * 流程：MATCH 取候选块 → fts5vocab(instance) 批量 offsets → 连续序列精确计短语频次 →
 * 每会话 computeBm25Score → 排序 (score ASC, session_id ASC) → JOIN sessions 补元数据 →
 * snippet 取该会话块分最高的块（候选块 rowid 定位）→ 截取 limit。
 * 排序约束与口径见 session-search-tokenizer / session-search-bm25 / 排序回归基线。
 */
function searchSessionsMultiRow(
  trimmed: string,
  opts: { provider?: string; projectPath?: string; limit?: number }
): SessionSearchResult[] {
  const db = getConnection();
  // 主表 instance 词表幂等创建（新库迁移建 v2 表但词表跟随主表名）
  db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS session_search_v USING fts5vocab(session_search, 'instance')");
  const hits = countPhraseOccurrences(db, 'session_search', 'session_search_v', trimmed);
  if (hits.fBySession.size === 0) return [];

  // 语料统计：N = 有索引块的有效会话数；avgdl = 平均 token 数（state 表为准）
  const statRows = db
    .prepare('SELECT session_id, tokens FROM session_search_state')
    .all() as Array<{ session_id: string; tokens: number }>;
  const tokensBySession = new Map(statRows.map((r) => [r.session_id, r.tokens]));
  const totalDocs = statRows.length;
  const avgdl =
    totalDocs > 0 ? statRows.reduce((sum, r) => sum + r.tokens, 0) / totalDocs : 0;

  const scored = [...hits.fBySession.entries()]
    .map(([sessionId, f]) => ({
      sessionId,
      score: computeBm25Score({
        f,
        docTokens: tokensBySession.get(sessionId) ?? 0,
        avgdl,
        totalDocs,
        matchingDocs: hits.matchingDocs,
      }),
    }))
    .sort((a, b) => (Math.abs(a.score - b.score) <= 1e-9 ? (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0) : a.score - b.score));

  const limit = Math.min(opts.limit ?? 50, 200);
  const winners = scored.slice(0, limit);

  // 高亮：每会话取含命中的候选块中 offset 序列命中数最多的一块的 rowid，
  // snippet 按该 rowid 定位（辅助函数约束：表名第一参 + MATCH 主查询）。
  const bestBlockBySession = findBestHighlightBlocks(db, trimmed);

  const metaStmt = db.prepare(
    'SELECT custom_name, updated_at FROM sessions WHERE session_id = ?',
  );
  const results: SessionSearchResult[] = [];
  for (const w of winners) {
    const meta = metaStmt.get(w.sessionId) as { custom_name: string | null; updated_at: string | null } | undefined;
    // provider / project_path 从块表取（UNINDEXED 列直接读）
    const blockRow = db
      .prepare('SELECT provider, project_path FROM session_search WHERE session_id = ? LIMIT 1')
      .get(w.sessionId) as { provider: string; project_path: string | null } | undefined;
    const bestBlock = bestBlockBySession.get(w.sessionId);
    const highlight = bestBlock !== undefined
      ? (db
          .prepare('SELECT snippet(session_search, 0, ?, ?, ?, 20) AS hl FROM session_search WHERE rowid = ? AND session_search MATCH ?')
          .get('<mark>', '</mark>', '…', bestBlock, escapeFtsQuery(trimmed)) as { hl: string } | undefined)?.hl ?? ''
      : '';
    results.push({
      session_id: w.sessionId,
      provider: blockRow?.provider ?? '',
      project_path: blockRow?.project_path ?? null,
      custom_name: meta?.custom_name ?? null,
      updated_at: meta?.updated_at ?? null,
      highlight,
      score: w.score,
    });
  }
  // provider/projectPath 过滤（多行后从块表列过滤）
  let filtered = results;
  if (opts.provider) filtered = filtered.filter((r) => r.provider === opts.provider);
  if (opts.projectPath) filtered = filtered.filter((r) => r.project_path === opts.projectPath);
  return filtered;
}

/** single/migrating 阶段：旧单行 SQL（原行为，一字未改）。 */
function searchSessionsLegacy(
  trimmed: string,
  opts: { provider?: string; projectPath?: string; limit?: number } = {}
): SessionSearchResult[] {
  const db = getConnection();
  // PERF NOTE: latency is dominated by snippet() — SQLite computes it per
  // *matching* row, not per returned row, so lowering LIMIT does NOT reduce
  // snippet cost (measured: "session" L50=152ms ≈ L20=122ms; rank-only L20
  // without snippet = 18ms). Two-phase (rank without snippet, then snippet the
  // winners) was measured and rejected: it helps only pathological broad terms
  // (session 122→76ms, still >50ms) while regressing mid-frequency queries
  // (typescript 64→83ms, 全文搜索 87→98ms). The real lever is scoping MATCH to
  // the active project — pass projectPath server-side (the route already
  // accepts it; the frontend currently filters client-side). See
  // debug/latency-twophase.cjs and the plan's 验证证据 section.
  const limit = Math.min(opts.limit ?? 50, 200);
  let sql = `
    SELECT ss.session_id, ss.provider, ss.project_path,
           s.custom_name, s.updated_at,
           snippet(session_search, 0, '<mark>', '</mark>', '…', 20) AS highlight,
           bm25(session_search) AS score
    FROM session_search ss
    JOIN sessions s ON s.session_id = ss.session_id
    WHERE ss.content MATCH ?
  `;
  const params: Array<string | number> = [escapeFtsQuery(trimmed)];
  if (opts.provider) {
    sql += ' AND ss.provider = ?';
    params.push(opts.provider);
  }
  if (opts.projectPath) {
    sql += ' AND ss.project_path = ?';
    params.push(opts.projectPath);
  }
  sql += ' ORDER BY score LIMIT ?';
  params.push(limit);
  return db.prepare(sql).all(...params) as SessionSearchResult[];
}
