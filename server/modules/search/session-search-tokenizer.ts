/**
 * REQ-059 — query 切词与短语精确计数（FTS5 trigram）。
 *
 * 约束（均已实测验证，违反任何一条排序即不一致）：
 *  - query trigram 必须由 SQLite 的 trigram tokenizer 切（不能用 JS toLowerCase：
 *    İ、ς/σ 的折叠规则与 SQLite 不同）。
 *  - 短语出现次数：fts5vocab(<表>,'instance') 的 (term, doc, offset)，只有 query
 *    trigram 序列在连续 offset 上匹配才计一次；重叠命中各计一次。
 *    不能取各 trigram count 的 min（分散 trigram 会误计），不能用 highlight() 数标记。
 *  - MATCH 必须是主查询条件；候选 rid 批量进临时表后用 instance 词表一次取回，
 *    避免逐块 N+1（1084 个候选块实测 0.86s vs 数十秒）。
 *  - 辅助逻辑不进 SQL 聚合；排序/归并在 JS 完成。
 *
 * 表名/词表名由调用方传入（生产里是 session_search / session_search_v2 及各自的
 * fts5vocab instance 表），本模块不写死。
 */
import type { Database } from 'better-sqlite3';

import { escapeFtsQuery } from './session-search-query.js';

export type QueryTerm = { term: string; indexInPhrase: number };

/** 一次性 query 切词表与它的 instance 词表的固定名称。 */
const QUERY_TOK_TABLE = 'session_search_query_tok';
const QUERY_TOK_VOCAB = 'session_search_query_tok_v';

/** 确保切词表存在（幂等）。 */
function ensureQueryTokTables(db: Database): void {
  db.exec(
    `CREATE VIRTUAL TABLE IF NOT EXISTS ${QUERY_TOK_TABLE} USING fts5(content, tokenize='trigram')`,
  );
  db.exec(
    `CREATE VIRTUAL TABLE IF NOT EXISTS ${QUERY_TOK_VOCAB} USING fts5vocab(${QUERY_TOK_TABLE}, 'instance')`,
  );
}

/**
 * 用 SQLite 的 trigram tokenizer 把 query 切成 trigram 序列（按 offset 升序展开）。
 * query 短于 3 码点时返回空数组（trigram 无命中）。
 */
export function queryTrigramSequence(db: Database, phrase: string): QueryTerm[] {
  ensureQueryTokTables(db);
  db.prepare(`DELETE FROM ${QUERY_TOK_TABLE}`).run();
  db.prepare(`INSERT INTO ${QUERY_TOK_TABLE}(content) VALUES (?)`).run(phrase);
  const rows = db
    .prepare(`SELECT term, offset FROM ${QUERY_TOK_VOCAB} ORDER BY offset`)
    .all() as Array<{ term: string; offset: number }>;
  return rows.map((r) => ({ term: r.term, indexInPhrase: r.offset }));
}

export type PhraseHits = {
  /** session_id -> 短语在该会话的出现次数（只含有命中 f>0 的会话）。 */
  fBySession: Map<string, number>;
  /** 含该短语的有效会话数（= fBySession.size）。 */
  matchingDocs: number;
};

/**
 * 在多行 FTS 表上精确统计短语在每会话的出现次数。
 *
 * @param db         数据库连接
 * @param ftsTable   多行 FTS5 表名（如 session_search / session_search_v2）
 * @param vocabTable 该表对应的 fts5vocab instance 词表名
 * @param phrase     用户查询（内部包成 FTS5 短语）
 */
export function countPhraseOccurrences(
  db: Database,
  ftsTable: string,
  vocabTable: string,
  phrase: string,
): PhraseHits {
  const seq = queryTrigramSequence(db, phrase);
  const fBySession = new Map<string, number>();
  if (seq.length === 0) return { fBySession, matchingDocs: 0 };
  const terms = [...new Set(seq.map((q) => q.term))];

  // 候选块（MATCH 是主查询条件；表名动态拼接，辅助列以表名限定）
  const candidates = db
    .prepare(
      `SELECT ${ftsTable}.session_id AS sid, ${ftsTable}.rowid AS rid FROM ${ftsTable} WHERE ${ftsTable} MATCH ?`,
    )
    .all(escapeFtsQuery(phrase)) as Array<{ sid: string; rid: number }>;
  if (candidates.length === 0) return { fBySession, matchingDocs: 0 };
  const sidByRid = new Map(candidates.map((r) => [r.rid, r.sid]));

  // 批量取 offsets：候选 rid 进临时表，instance 词表一次取回（避免 N+1）
  db.exec('CREATE TEMP TABLE IF NOT EXISTS session_search_cand(rid INTEGER PRIMARY KEY)');
  db.prepare('DELETE FROM session_search_cand').run();
  const insertCand = db.prepare('INSERT INTO session_search_cand(rid) VALUES (?)');
  const insertMany = db.transaction((rids: number[]) => {
    for (const rid of rids) insertCand.run(rid);
  });
  insertMany(candidates.map((r) => r.rid));
  const placeholders = terms.map(() => '?').join(',');
  const offsetRows = db
    .prepare(
      `SELECT doc, term, offset FROM ${vocabTable}
       WHERE term IN (${placeholders}) AND doc IN (SELECT rid FROM session_search_cand)
       ORDER BY doc, offset`,
    )
    .all(...terms) as Array<{ doc: number; term: string; offset: number }>;

  const offsetsByDoc = new Map<number, Map<number, string>>();
  for (const r of offsetRows) {
    let m = offsetsByDoc.get(r.doc);
    if (!m) {
      m = new Map();
      offsetsByDoc.set(r.doc, m);
    }
    m.set(r.offset, r.term);
  }

  // 短语计数：offset→seq[0].term 的每个位置，offset+i→seq[i].term 全部成立才计一次；
  // 重叠命中各计一次（不同起点）。会话 f = 各块 f 之和。
  for (const [doc, m] of offsetsByDoc) {
    let f = 0;
    for (const [off, term] of m) {
      if (term !== seq[0].term) continue;
      let ok = true;
      for (let i = 1; i < seq.length; i++) {
        if (m.get(off + i) !== seq[i].term) {
          ok = false;
          break;
        }
      }
      if (ok) f++;
    }
    if (f > 0) {
      const sid = sidByRid.get(doc)!;
      fBySession.set(sid, (fBySession.get(sid) ?? 0) + f);
    }
  }

  return { fBySession, matchingDocs: fBySession.size };
}
