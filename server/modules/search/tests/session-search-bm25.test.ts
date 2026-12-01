import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

import { computeBm25Score } from '../session-search-bm25.js';
import { queryTrigramSequence, countPhraseOccurrences } from '../session-search-tokenizer.js';
import { sessionSearchStateDb } from '../session-search-state.js';
import { getConnection, closeConnection } from '../../database/index.js';
import { initializeDatabase } from '../../database/init-db.js';

// ---------------------------------------------------------------------------
// BM25 纯函数：手算锚点 + IDF 下限
// ---------------------------------------------------------------------------

test('computeBm25Score 与公式手算一致', () => {
  // rawIDF = ln((1577-3+0.5)/(3+0.5))；tf = 3*2.2 / (3 + 1.2*(0.25 + 0.75*10/20))
  const score = computeBm25Score({ f: 3, docTokens: 10, avgdl: 20, totalDocs: 1577, matchingDocs: 3 });
  const rawIdf = Math.log((1577 - 3 + 0.5) / (3 + 0.5));
  const tf = (3 * 2.2) / (3 + 1.2 * (0.25 + 0.75 * (10 / 20)));
  assert.ok(Math.abs(score - -(rawIdf * tf)) < 1e-12, `score=${score} expected=${-(rawIdf * tf)}`);
});

test('computeBm25Score：rawIDF <= 0 时 IDF 用 1e-6 下限', () => {
  // totalDocs === matchingDocs → rawIDF = ln(0.5/10.5) < 0
  const score = computeBm25Score({ f: 1, docTokens: 10, avgdl: 20, totalDocs: 10, matchingDocs: 10 });
  const tf = (1 * 2.2) / (1 + 1.2 * (0.25 + 0.75 * (10 / 20)));
  assert.ok(Math.abs(score - -(1e-6 * tf)) < 1e-15, `score=${score} expected=${-(1e-6 * tf)}`);
});

// ---------------------------------------------------------------------------
// queryTrigramSequence + countPhraseOccurrences：与 Task 1 基线同算法，
// 但表名/词表名由调用方传入（生产表名是 session_search / session_search_v2）。
// 独立临时库，不触碰真实 auth.db。
// ---------------------------------------------------------------------------

const tmpDir = mkdtempSync(path.join(tmpdir(), 'req059-task3-'));
const db = new Database(path.join(tmpDir, 't.sqlite3'));
db.exec("CREATE VIRTUAL TABLE session_search USING fts5(content, session_id UNINDEXED, tokenize='trigram')");
db.exec("CREATE VIRTUAL TABLE session_search_v USING fts5vocab(session_search, 'instance')");
db.exec("CREATE VIRTUAL TABLE query_tok USING fts5(content, tokenize='trigram')");
db.exec("CREATE VIRTUAL TABLE query_tok_v USING fts5vocab(query_tok, 'instance')");

test('queryTrigramSequence 按 offset 顺序返回 trigram 序列', () => {
  const seq = queryTrigramSequence(db, '性能优化');
  assert.deepEqual(seq.map((q) => q.term), ['性能优', '能优化']);
  assert.deepEqual(seq.map((q) => q.indexInPhrase), [0, 1]);
});

test('queryTrigramSequence：短于 3 码点返回空序列', () => {
  assert.deepEqual(queryTrigramSequence(db, 'ab').map((q) => q.term), []);
});

test('countPhraseOccurrences 精确计数：重叠命中各计一次；分散 trigram 不误计', () => {
  // s1：完整短语 3 次连写（重叠命中 3 次）
  // s2：仅分散的 trigram（性能 zzz 优化 zzz 优化性 zz 能优化——各 trigram 都在，
  //     但组成不了完整短语 → f=0，不进 fBySession）
  // s3：不含短语
  // s4：完整短语恰出现 1 次（正面对照，防"全算 0"的假实现通过）
  const msgs: Array<[string, string]> = [
    ['s1', '性能优化性能优化性能优化'],
    ['s2', '性能 zzz 优化 zzz 优化性 zz 能优化'],
    ['s3', '完全无关的内容'],
    ['s4', 'zz 性能优化 zz'],
  ];
  for (const [sid, content] of msgs) {
    db.prepare('INSERT INTO session_search(session_id, content) VALUES (?, ?)').run(sid, content);
  }
  const hits = countPhraseOccurrences(db, 'session_search', 'session_search_v', '性能优化');
  assert.equal(hits.fBySession.get('s1'), 3);
  assert.ok(!hits.fBySession.has('s2'), `分散 trigram 不应误计: ${hits.fBySession.get('s2')}`);
  assert.ok(!hits.fBySession.has('s3'));
  assert.equal(hits.fBySession.get('s4'), 1);
  assert.equal(hits.matchingDocs, 2);
});

test('countPhraseOccurrences 空序列（短 query）返回空', () => {
  const hits = countPhraseOccurrences(db, 'session_search', 'session_search_v', 'ab');
  assert.equal(hits.fBySession.size, 0);
  assert.equal(hits.matchingDocs, 0);
});

// ---------------------------------------------------------------------------
// sessionSearchStateDb：需先建表（表 DDL 正式版在 Task 4 的 schema 迁移里）
// ---------------------------------------------------------------------------

const STATE_DDL = `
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

test('sessionSearchStateDb：表不存在时 get 返回 null、getPhase 返回缺省 single', () => {
  // 不建 state 表——initializeDatabase 会在真实 schema 上建它吗？此处用独立库验证容错：
  // closeConnection + 指向全新 DATABASE_PATH，让连接上没有这张表。
  closeConnection();
  const prev = process.env.DATABASE_PATH;
  const fresh = path.join(mkdtempSync(path.join(tmpdir(), 'req059-state-')), 'fresh.db');
  process.env.DATABASE_PATH = fresh;
  try {
    // 不跑 initializeDatabase → 无任何表 → get 必须容错返回 null
    assert.equal(sessionSearchStateDb.get('nope'), null);
    assert.equal(sessionSearchStateDb.getSearchPhase(), 'single');
  } finally {
    process.env.DATABASE_PATH = prev;
    closeConnection();
    rmSync(path.dirname(fresh), { recursive: true, force: true });
  }
});

test('sessionSearchStateDb：upsert→get 往返、delete、list 过滤', () => {
  // 在临时库上手工建表（正式 DDL 在 Task 4 迁移中）
  closeConnection();
  const dir = mkdtempSync(path.join(tmpdir(), 'req059-state2-'));
  const prev = process.env.DATABASE_PATH;
  process.env.DATABASE_PATH = path.join(dir, 't.db');
  const conn = require('better-sqlite3')(process.env.DATABASE_PATH);
  conn.exec(STATE_DDL);
  conn.close();
  try {
    initializeDatabase(); // 连接建立（session_search 等表由 INIT_SCHEMA_SQL 建）
    getConnection().exec(STATE_DDL); // state 表在 Task 4 才进 schema，这里手工建

    sessionSearchStateDb.upsert({
      session_id: 's1', jsonl_path: 'C:/x/a.jsonl', read_offset: 100, file_size: 100,
      tokens: 42, needs_rebuild: false, source_missing: false, updated_at: '2026-12-01T00:00:00Z',
    });
    sessionSearchStateDb.upsert({
      session_id: 's2', jsonl_path: 'C:/x/b.jsonl', read_offset: 10, file_size: 10,
      tokens: 5, needs_rebuild: true, source_missing: false, updated_at: '2026-12-01T00:00:01Z',
    });
    sessionSearchStateDb.upsert({
      session_id: 's3', jsonl_path: null, read_offset: 0, file_size: 0,
      tokens: 7, needs_rebuild: false, source_missing: true, updated_at: '2026-12-01T00:00:02Z',
    });

    const got = sessionSearchStateDb.get('s1');
    assert.ok(got);
    assert.equal(got.read_offset, 100);
    assert.equal(got.tokens, 42);
    assert.equal(got.needs_rebuild, false);

    // upsert 覆盖
    sessionSearchStateDb.upsert({
      session_id: 's1', jsonl_path: 'C:/x/a.jsonl', read_offset: 200, file_size: 200,
      tokens: 50, needs_rebuild: false, source_missing: false, updated_at: '2026-12-01T00:01:00Z',
    });
    assert.equal(sessionSearchStateDb.get('s1')!.read_offset, 200);

    assert.equal(sessionSearchStateDb.get('missing'), null);

    assert.deepEqual(
      sessionSearchStateDb.listNeedsRebuild().map((r) => r.session_id),
      ['s2'],
    );
    assert.deepEqual(
      sessionSearchStateDb.listSourceMissing().map((r) => r.session_id),
      ['s3'],
    );

    sessionSearchStateDb.deleteBySessionId('s2');
    assert.equal(sessionSearchStateDb.get('s2'), null);
    assert.deepEqual(sessionSearchStateDb.listNeedsRebuild(), []);

    // phase（不假设缺省值：迁移测试可能先在同一个库里把它设过；只验证 set→get 往返）
    const phaseBefore = sessionSearchStateDb.getSearchPhase();
    const nextPhase = phaseBefore === 'multi' ? 'migrating' : 'multi';
    sessionSearchStateDb.setSearchPhase(nextPhase);
    assert.equal(sessionSearchStateDb.getSearchPhase(), nextPhase);
  } finally {
    process.env.DATABASE_PATH = prev;
    closeConnection();
    rmSync(dir, { recursive: true, force: true });
  }
});

test.after(() => {
  db.close();
  rmSync(tmpDir, { recursive: true, force: true });
});
