/**
 * REQ-059 Task 1 — 会话搜索排序回归基线（单行 FTS5 内置 bm25 vs 多行精确重算）。
 *
 * 固化目标：在合成语料上证明「一个会话多行（按消息边界分块）+ 按会话重算 BM25」
 * 的排序与旧行为「一个会话一行 + FTS5 内置 bm25()」完全一致。
 * 本测试是 REQ-059 后续所有任务（增量索引、影子迁移、分流接线）的防回归网。
 *
 * 硬约束（均已实测验证，违反任何一条排序即不一致）：
 *  1. 短语出现次数只能用 fts5vocab(<表>,'instance') 的 (term,doc,offset) 连续匹配计数；
 *     不能取 trigram count 的 min，也不能用 highlight() 数标记。
 *  2. query trigram 必须由 SQLite 的 trigram tokenizer 切（一次性 FTS5 表），
 *     不能用 JS toLowerCase()（İ、ς/σ 折叠规则不同）。
 *  3. 会话 token 数 = Σ块token + 2*(块数-1)；单文本 token 数 = max(码点数-2, 0)。
 *     块边界补 2 的前提：非末块以 '\n' 结尾（与单行 join('\n') 的字节流逐段一致，
 *     每个拼接点恰丢失 2 个跨块 trigram）。
 *  4. BM25: k1=1.2, b=0.75, 取负; rawIDF = ln((N-n+0.5)/(n+0.5)), rawIDF<=0 时 IDF=1e-6。
 *  5. FTS5 辅助函数以表名为第一参；MATCH 是主查询条件。
 *  6. trigram 表的 UNINDEXED 列上 LIKE/GLOB 永远匹配不到——关联一律用 =。
 *  7. 辅助函数不能进聚合；排序/归并在 JS 完成。
 *
 * 语料隔离：两个临时 FTS5 库都建在 fs.mkdtempSync 的临时目录，测试结束 rmSync 清理；
 * 绝不触碰真实的 ~/.planrla/auth.db。
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

import { escapeFtsQuery } from '../session-search-query.js';

const BLOCK_LIMIT = 4000;
const K1 = 1.2;
const B = 0.75;
const IDF_FLOOR = 1e-6;
const EPS = 1e-9;

/** Unicode 码点数（不是 JS UTF-16 length：emoji / 代理对算 1）。 */
function cpLen(s: string): number {
  return [...s].length;
}

/** 单文本 trigram token 数 = max(码点数 - 2, 0)。 */
function trigramTokenCount(s: string): number {
  return Math.max(cpLen(s) - 2, 0);
}

/**
 * 按消息边界分块：连续消息用 '\n' 并入当前块；加入下一条会超过 BLOCK_LIMIT 码点则开新块；
 * 单条超限的消息独占一块（允许超 4000）。非末块补尾随 '\n'，
 * 使所有块的拼接与单行 join('\n') 的字节流完全一致（见文件头约束 3）。
 */
function chunkMessages(msgs: string[]): string[] {
  const blocks: string[] = [];
  let cur: string | null = null;
  for (const m of msgs) {
    if (cur === null) {
      cur = m;
      continue;
    }
    if (cpLen(cur) + 1 + cpLen(m) > BLOCK_LIMIT) {
      blocks.push(cur + '\n');
      cur = m;
    } else {
      cur = cur + '\n' + m;
    }
  }
  if (cur !== null) blocks.push(cur);
  return blocks;
}

// ---------------------------------------------------------------------------
// 合成语料：8 个会话（组）× 5 条消息 = 40 条。类别覆盖见文件末尾测试断言。
// ---------------------------------------------------------------------------
const GROUPS: string[][] = [
  [ // s1: API / 重叠中文短语 / 超长消息
    'user: 调用 API 报错了，性能优化性能优化性能优化 需要马上处理',
    'assistant: 数据库迁移定时任务已经安排，先在 git 里跑单元测试',
    'the api works and the error is gone, thanks for the test plan',
    'x'.repeat(5000) + ' API ',
    '性能优化 benchmark: 优化前后的对比 JSON 和 SQL 数据在 file 里',
  ],
  [ // s2: Docker 重叠 / 分散 trigram 陷阱
    'user: DockerDockerDocker 镜像重复出现了三次',
    'assistant: Docker zzz doc zzz ock zzz cke zzz ker 陷阱复现步骤记录',
    'docker 部署 failed, check the logs and error output',
    'the docker compose file uses HTTP health check URL and JSON config',
    'user: git pull 之后跑单元测试再部署 docker 服务',
  ],
  [ // s3: 登录失败 / 配置文件 / 全角 / 变音符
    'user: 登录失败三次，账号被临时锁定',
    'assistant: 配置文件里数据库连接的 password 字段写错了',
    'the login failed because the config file was missing and the backup was stale',
    'ＡＰＩ全角字符也能被 trigram 索引到',
    'ÄÖÜ 德语配置 needs umlaut handling in the UI, see the docs URL',
  ],
  [ // s4: 土耳其 / 希腊 / emoji
    'user: İstanbul 老城区的旅游计划草案',
    'assistant: σ σ σ 希腊字母统计测试通过',
    '用 🚀🚀🚀 部署 docker 服务前先做性能优化',
    'the İstanbul trip plan and the budget file are ready',
    'TODO İSTANBUL 大写形式 folding 测试补齐',
  ],
  [ // s5: 定时任务 / 类型错误
    'user: 定时任务没有触发，登录失败重试的日志是空的',
    'assistant: 类型错误TypeError: cannot read property of undefined',
    'the scheduled SQL job failed and the type error was logged',
    '定时任务 cron 调用 restart API 触发 docker 容器重启，配置在配置文件里',
    'TODO: project plan 里加上 HTTP 状态码和单元测试项',
  ],
  [ // s6: React / TypeScript / Git
    'user: React 组件重渲染导致页面卡顿',
    'assistant: TypeScript 调 API 出类型错误，修改 tsconfig 后恢复',
    'the react app and the typescript code share the same repo',
    'Git branch 合并后登录失败，回滚分支解决冲突',
    'assistant: git rebase 之前先跑 test 套件和 lint',
  ],
  [ // s7: HTTP / JSON / URL / CLI
    'user: HTTP 504 来自上游 API 网关，排查超时',
    'assistant: JSON 解析失败报类型错误，响应被截断',
    'the http request returned json error and failed',
    'URL 重写规则写在配置文件里导致 redirect loop',
    'CLI 工具输出 JSON 和 URL 编码参数',
  ],
  [ // s8: Node.js / TODO / SQL / 短消息
    'user: Node.js 版本升级到 22 后启动报错',
    'assistant: TODO list 里还剩三个数据库索引任务，推到 GitHub project 后用 React 重写面板，顺便做性能优化',
    'the SQL query on api logs is slow, add index on user table',
    'POST 接口由定时任务触发，返回 500，the server log shows the stack',
    'ab',
  ],
];

const QUERIES: string[] = [
  'API', 'Docker', 'React', 'TypeScript', 'SQL', 'ＡＰＩ', 'ÄÖÜ', 'İstanbul',
  'API 报错', 'HTTP', 'JSON', 'Git', 'URL', 'CLI', 'Node.js', 'POST', 'GitHub',
  'ERROR', 'TODO', '登录失败', '性能优化', '数据库', '配置文件', '单元测试',
  '定时任务', '类型错误', 'docker 部署', '性能 优化', 'user', 'assistant', 'the', 'and',
];

// ---------------------------------------------------------------------------
// 临时库搭建
// ---------------------------------------------------------------------------
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'req059-ranking-'));
const singleDb = new Database(path.join(tmpDir, 'single.sqlite3'));
const blockDb = new Database(path.join(tmpDir, 'block.sqlite3'));

singleDb.exec(
  "CREATE VIRTUAL TABLE single_fts USING fts5(content, session_id UNINDEXED, tokenize='trigram')",
);
singleDb.exec("CREATE VIRTUAL TABLE single_fts_v USING fts5vocab(single_fts, 'instance')");
blockDb.exec(
  "CREATE VIRTUAL TABLE block_fts USING fts5(content, session_id UNINDEXED, tokenize='trigram')",
);
blockDb.exec("CREATE VIRTUAL TABLE block_fts_v USING fts5vocab(block_fts, 'instance')");
// 一次性 query 切词表（约束 2：query trigram 必须由 SQLite 切）
blockDb.exec("CREATE VIRTUAL TABLE query_cut USING fts5(content, tokenize='trigram')");
blockDb.exec("CREATE VIRTUAL TABLE query_cut_v USING fts5vocab(query_cut, 'instance')");
// 候选块 rid 暂存（约束 5/7：MATCH 是主查询、辅助逻辑不进聚合）
blockDb.exec('CREATE TEMP TABLE cand(rid INTEGER PRIMARY KEY)');

const insertSingle = singleDb.prepare(
  'INSERT INTO single_fts(session_id, content) VALUES (?, ?)',
);
const insertBlock = blockDb.prepare(
  'INSERT INTO block_fts(session_id, content) VALUES (?, ?)',
);
const insertCand = blockDb.prepare('INSERT INTO cand(rid) VALUES (?)');

for (let g = 0; g < GROUPS.length; g++) {
  const sid = `s${g + 1}`;
  const msgs = GROUPS[g];
  insertSingle.run(sid, msgs.join('\n'));
  for (const block of chunkMessages(msgs)) insertBlock.run(sid, block);
}

after(() => {
  singleDb.close();
  blockDb.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// 基线排序：单行表 + FTS5 内置 bm25（旧行为）
// ---------------------------------------------------------------------------
type RankMap = Map<string, number>;

function singleRank(db: Database.Database, query: string): RankMap {
  const rows = db
    .prepare(
      'SELECT session_id AS sid, bm25(single_fts) AS score FROM single_fts WHERE single_fts MATCH ?',
    )
    .all(escapeFtsQuery(query)) as Array<{ sid: string; score: number }>;
  return new Map(rows.map((r) => [r.sid, r.score]));
}

// ---------------------------------------------------------------------------
// 重算排序：多行表 + instance 词表精确计数 + BM25 公式（REQ-059 目标行为）
// ---------------------------------------------------------------------------

/** 用一次性 FTS5 表把 query 切成 trigram 序列（按 offset 升序）。 */
function queryTrigrams(db: Database.Database, query: string): string[] {
  db.prepare('DELETE FROM query_cut').run();
  db.prepare('INSERT INTO query_cut(rowid, content) VALUES (1, ?)').run(query);
  const rows = db
    .prepare('SELECT term FROM query_cut_v ORDER BY offset')
    .all() as Array<{ term: string }>;
  return rows.map((r) => r.term);
}

function blockRank(db: Database.Database, query: string): RankMap {
  // 1. query 切词；短于 3 码点 → 空序列 → 无命中
  const seq = queryTrigrams(db, query);
  if (seq.length === 0) return new Map();
  const phrase = escapeFtsQuery(query);

  // 2. 候选块（MATCH 是主查询条件）
  const candidates = db
    .prepare(
      'SELECT block_fts.session_id AS sid, block_fts.rowid AS rid FROM block_fts WHERE block_fts MATCH ?',
    )
    .all(phrase) as Array<{ sid: string; rid: number }>;
  if (candidates.length === 0) return new Map();
  const sidByRid = new Map(candidates.map((r) => [r.rid, r.sid]));

  // 3. 批量取 offsets：候选 rid 进临时表，instance 词表按 (doc, offset) 排序取回
  db.prepare('DELETE FROM cand').run();
  const insertMany = db.transaction((rids: number[]) => {
    for (const rid of rids) insertCand.run(rid);
  });
  insertMany(candidates.map((r) => r.rid));
  const ph = seq.map(() => '?').join(',');
  const offsetRows = db
    .prepare(
      `SELECT doc, term, offset FROM block_fts_v
       WHERE term IN (${ph}) AND doc IN (SELECT rid FROM cand)
       ORDER BY doc, offset`,
    )
    .all(...seq) as Array<{ doc: number; term: string; offset: number }>;
  const offsetsByDoc = new Map<number, Map<number, string>>();
  for (const r of offsetRows) {
    let m = offsetsByDoc.get(r.doc);
    if (!m) {
      m = new Map();
      offsetsByDoc.set(r.doc, m);
    }
    m.set(r.offset, r.term);
  }

  // 4. 短语计数：offset→seq[0] 的每个位置，要求 offset+i→seq[i] 全部成立才计一次；
  //    重叠命中各计一次。会话 f = 各块 f 之和。
  const fBySid = new Map<string, number>();
  for (const [doc, m] of offsetsByDoc) {
    let f = 0;
    for (const [off, term] of m) {
      if (term !== seq[0]) continue;
      let ok = true;
      for (let i = 1; i < seq.length; i++) {
        if (m.get(off + i) !== seq[i]) {
          ok = false;
          break;
        }
      }
      if (ok) f++;
    }
    if (f > 0) {
      const sid = sidByRid.get(doc)!;
      fBySid.set(sid, (fBySid.get(sid) ?? 0) + f);
    }
  }
  if (fBySid.size === 0) return new Map();

  // 5. 会话 token 数 |D| = Σ max(块码点数-2, 0) + 2*(块数-1)
  const blocks = db
    .prepare('SELECT session_id AS sid, content FROM block_fts')
    .all() as Array<{ sid: string; content: string }>;
  const lenBySid = new Map<string, number>();
  const blocksBySid = new Map<string, number>();
  for (const r of blocks) {
    lenBySid.set(r.sid, (lenBySid.get(r.sid) ?? 0) + trigramTokenCount(r.content));
    blocksBySid.set(r.sid, (blocksBySid.get(r.sid) ?? 0) + 1);
  }
  for (const [sid, k] of blocksBySid) {
    lenBySid.set(sid, lenBySid.get(sid)! + 2 * (k - 1));
  }

  // 6. N / avgdl / n
  const N = blocksBySid.size;
  let totalLen = 0;
  for (const len of lenBySid.values()) totalLen += len;
  const avgdl = totalLen / N;
  const n = fBySid.size;

  // 7. BM25（约束 4），rawIDF <= 0 时用 1e-6 下限
  let idf = Math.log((N - n + 0.5) / (n + 0.5));
  if (idf <= 0) idf = IDF_FLOOR;

  const out: RankMap = new Map();
  for (const [sid, f] of fBySid) {
    const docLen = lenBySid.get(sid)!;
    const tf = (f * (K1 + 1)) / (f + K1 * (1 - B + (B * docLen) / avgdl));
    out.set(sid, -(idf * tf));
  }
  return out;
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

test('语料一致性: 每块 token 数 = max(码点数-2,0) 且分块记账与单行拼接一致', () => {
  // 每块 instance 计数 == max(码点数-2,0)（验证 emoji 等码点规则）
  const blockTok = new Map<number, number>();
  for (const r of blockDb
    .prepare('SELECT doc, COUNT(*) AS c FROM block_fts_v GROUP BY doc')
    .all() as Array<{ doc: number; c: number }>) {
    blockTok.set(r.doc, r.c);
  }
  const blocks = blockDb
    .prepare('SELECT rowid AS rid, content FROM block_fts')
    .all() as Array<{ rid: number; content: string }>;
  for (const b of blocks) {
    assert.equal(
      blockTok.get(b.rid),
      trigramTokenCount(b.content),
      `块 token 数与码点公式不符: doc=${b.rid}`,
    );
  }

  // Σ块token + 2*(块数-1) == 单行 token 数（逐会话，instance 计数为基准）
  // 注意：vocab 表驱动 join 时 COUNT(*) 数的是 vocab 行数而非块数，
  // 所以块数与 token 数分别查询、在 JS 聚合。
  const singleTok = new Map<string, number>();
  for (const r of singleDb
    .prepare(
      'SELECT doc, COUNT(*) AS c FROM single_fts_v GROUP BY doc',
    )
    .all() as Array<{ doc: number; c: number }>) {
    const sid = (singleDb.prepare('SELECT session_id AS sid FROM single_fts WHERE rowid = ?').get(r.doc) as { sid: string }).sid;
    singleTok.set(sid, (singleTok.get(sid) ?? 0) + r.c);
  }
  const blockTokBySid = new Map<string, number>();
  for (const r of blockDb
    .prepare(
      'SELECT b.session_id AS sid, COUNT(v.term) AS c FROM block_fts_v v JOIN block_fts b ON b.rowid = v.doc GROUP BY b.session_id',
    )
    .all() as Array<{ sid: string; c: number }>) {
    blockTokBySid.set(r.sid, r.c);
  }
  const blockCount = blockDb
    .prepare('SELECT session_id AS sid, COUNT(*) AS k FROM block_fts GROUP BY session_id')
    .all() as Array<{ sid: string; k: number }>;
  assert.equal(blockCount.length, GROUPS.length);
  for (const r of blockCount) {
    const rebuilt = blockTokBySid.get(r.sid)! + 2 * (r.k - 1);
    assert.equal(
      rebuilt,
      singleTok.get(r.sid),
      `会话 ${r.sid} 分块记账不一致: ${rebuilt} != ${singleTok.get(r.sid)}`,
    );
  }
});

test('语料覆盖度: 40 条消息、32 个查询、≥20 个查询命中 ≥3 个会话', () => {
  const msgCount = GROUPS.reduce((sum, g) => sum + g.length, 0);
  assert.equal(msgCount, 40);
  assert.equal(QUERIES.length, 32);
  assert.equal(
    (singleDb.prepare('SELECT COUNT(*) AS c FROM single_fts').get() as { c: number }).c,
    GROUPS.length,
  );
  const longMsg = GROUPS[0][3];
  assert.ok(cpLen(longMsg) >= 5000, '必须有一条 5000+ 码点的超长消息');
  assert.ok(
    cpLen(GROUPS[GROUPS.length - 1][GROUPS[GROUPS.length - 1].length - 1]) < 3,
    '必须有一条 <3 码点的短消息',
  );

  let multiHit = 0;
  const hits: string[] = [];
  for (const q of QUERIES) {
    const n = singleRank(singleDb, q).size;
    if (n >= 3) {
      multiHit++;
      hits.push(`${q}:${n}`);
    }
  }
  assert.ok(
    multiHit >= 20,
    `命中 ≥3 会话的查询只有 ${multiHit} 个（${hits.join(', ')}），语料分散度不足`,
  );
});

test('排序回归: 32 个查询上「多行重算」与「单行 bm25」的排序完全一致', () => {
  // 两侧各自按 (score, session_id) 显式排序后比较完整序列：
  // 不依赖 SQL 的默认返回行序（FTS5 MATCH 不保证行序），也不依赖 Map 插入顺序。
  const orderOf = (m: RankMap): Array<[string, number]> =>
    [...m.entries()].sort((a, b) => {
      if (Math.abs(a[1] - b[1]) <= EPS) return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
      return a[1] - b[1];
    });

  for (const q of QUERIES) {
    const base = singleRank(singleDb, q);
    const mine = blockRank(blockDb, q);
    const idsBase = [...base.keys()];
    const idsMine = [...mine.keys()];
    assert.equal(
      idsBase.length,
      idsMine.length,
      `命中集合大小不同: ${q} base=[${idsBase}] mine=[${idsMine}]`,
    );

    // 数值一致（更锋利：公式/分块/计数任何一处偏差都会先在这里爆）
    for (const sid of idsBase) {
      const bs = base.get(sid)!;
      const ms = mine.get(sid)!;
      assert.ok(
        Math.abs(bs - ms) <= EPS,
        `分数不一致: ${q} ${sid} base=${bs} mine=${ms}`,
      );
    }

    // 排序一致：两侧按 (score, sid) 显式排序，序列必须完全相同
    // （EPS 内的并列两侧都按 sid 同序排列，因此天然一致）
    const orderBase = orderOf(base).map(([sid]) => sid);
    const orderMine = orderOf(mine).map(([sid]) => sid);
    assert.deepEqual(
      orderBase,
      orderMine,
      `次序不一致: ${q}\n  base=[${orderBase.join(', ')}]\n  mine=[${orderMine.join(', ')}]`,
    );
  }
});
