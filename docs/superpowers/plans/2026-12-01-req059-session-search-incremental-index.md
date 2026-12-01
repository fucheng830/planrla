# REQ-059 会话搜索索引增量更新 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

REQ-ID: REQ-059
Spec: `docs/superpowers/specs/2026-12-01-req059-session-search-incremental-index-design.md`（修订版 `56d2c18f`，Archie 已复核）

**Goal:** 会话 jsonl 变化时只增量更新 FTS5 索引（不再整文件重读重写），排序按会话级 BM25 精确重算并与现状一致，首次升级用影子表迁移并全量重扫建立可信偏移。

**Architecture:** 消息文本按消息边界分块存入多行 FTS5 表；`session_search_state` 记录每会话的文件偏移与 token 统计。查询在 `multi` 阶段改为：MATCH 取候选块 → `fts5vocab(instance)` 批量取 token offsets → 连续序列精确计短语频次 → 会话级 BM25 重算（含 IDF≤0 时 1e-6 下限）。旧库经 `single → migrating → multi` 三阶段影子表迁移，旧表始终服务查询，切换是单事务改名。dev API 无 `--max-old-space-size` 时多次 OOM，实施与验收期间启动 API 都要带 4GB 堆上限。

**Tech Stack:** TypeScript (tsx + node:test)、better-sqlite3 (FTS5 + fts5vocab)、Express。测试命令：`cross-env TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test <file>`（来自 package.json `test` script）。数据库测试用 `withIsolatedDatabase` 模式（`DATABASE_PATH` 指向临时目录，见 `server/modules/database/tests/sessions.db.integration.test.ts:10-31`）。

**FTS5 关键约束（实施时必须遵守，全部已实测验证，违反任何一条排序就不一致）:**
1. 短语出现次数：`fts5vocab(table,'instance')` 取 `(term, doc, offset)`，只有 query trigram 序列在**连续 offset** 上匹配才计一次；重叠命中各计一次。**不能**取各 trigram count 的 min（分散 trigram 会误计），**不能**用 `highlight()` 数标记（重叠命中只标一次）。
2. query trigram 由 SQLite 切：写一次性 FTS5 表（trigram tokenizer），从它的 instance 词表按 offset 读出序列。不能用 JS `toLowerCase()`（`İ`、`ς/σ` 处理不同）。
3. 会话 token 数：instance 词表按 doc 计数求和，**每个块边界补 2**（原文相邻消息间的 `\n` 产生 2 个跨块 trigram）。
4. BM25：`k1=1.2, b=0.75`，结果取负；`rawIDF = ln((N-n+0.5)/(n+0.5))`，`rawIDF <= 0` 时用 `1e-6`。
5. 辅助函数以表名为第一参（不能用别名），`MATCH` 必须是主查询条件（`WHERE rowid=? AND m MATCH ?` 会取错行）。
6. trigram FTS5 表上对 `UNINDEXED` 列 `LIKE/GLOB` 永远匹配不到；关联一律 `=`。
7. 辅助函数不能进聚合（`MIN(bm25(x))` 报错）；排序归并在 JS 做。

**验证基线（Task 1 固化为回归测试）:** 32 个查询（中文/英文大小写/空格/全角 `ＡＰＩ`/`ÄÖÜ`/`İstanbul`/宽泛词 `user` `assistant` `the` `code` 等）在清理孤儿后的同一语料上：命中集合相同，BM25 分差 > `1e-9` 的会话对次序相同，并列按 `session_id` 稳定排序。1084 命中约 0.86s。

---

## 文件结构

| 文件 | 职责 |
|---|---|
| `server/modules/search/session-search-text.ts`（改） | 新增 `extractSessionTexts`（逐条消息，不动现有 `extractSessionText`） |
| `server/modules/search/session-search-chunk.ts`（新） | 消息数组 → 块数组的纯函数分块 |
| `server/modules/search/session-search-state.ts`（新） | `session_search_state` 表的仓储（get/upsert/delete/list） |
| `server/modules/search/session-search-tokenizer.ts`（新） | query 切 trigram 序列 + instance offsets 精确短语计数 |
| `server/modules/search/session-search-bm25.ts`（新） | 会话级 BM25 重算纯函数 |
| `server/modules/search/session-search-indexer.ts`（重写） | 增量/全量索引；影子迁移；重扫队列；`buildAllIndexes` 兼容保留 |
| `server/modules/search/session-search.service.ts`（改） | 按 phase 分流：`multi` 走重算查询，否则旧 SQL |
| `server/modules/database/schema.ts`（改） | `session_search_state` 建表；多行 FTS schema 常量 |
| `server/modules/database/migrations.ts`（改） | 幂等结构迁移（建影子表/状态表/阶段标记） |
| `server/modules/providers/services/sessions-watcher.service.ts`（改） | onUpdate 触发点接增量索引 |
| `server/modules/providers/list/claude/claude-session-synchronizer.provider.ts`（改） | `buildIndexForSession` 调用点换增量入口 |
| `server/modules/providers/list/codex/codex-session-synchronizer.provider.ts`（改） | 同上 |
| `server/index.js`（改） | 启动顺序：迁移 → server.listen → 后台重扫/切换 |
| `server/modules/search/tests/*`（新/改） | 各模块单测 + 排序回归（Task 1 的基线） |

分块规则（spec）：连续消息依次并入当前块，加入下一条会超 4000 字符则开新块；单条超 4000 的消息独占一块。`blockTokens = Σ perBlockTokenCounts + 2 × (块数 - 1)`（块边界补 2，见头部约束 3）。

---

### Task 1: 排序回归基线（先于一切生产代码）

这是 spec「已完成的排序验证」一节的固化。它同时锁定旧实现的现状（红）和新实现的验收（绿）。所有后续任务跑它防回归。

**Files:**
- Test: `server/modules/search/tests/session-search-ranking-regression.test.ts`

- [ ] **Step 1: 写回归测试**

测试自建两个临时 FTS5 库（单行 `single_fts` 模拟旧行为、多行 `block_fts` 模拟新行为），用相同的 40 条合成消息喂两边，跑 32 个查询断言严格次序一致。合成数据必须覆盖：重叠短语（`性能优化性能优化性能优化`）、分散 trigram（`Docker zzz doc zzz ock zzz cke zzz ker`）、emoji、大小写/全角（`ＡＰＩ`、`ÄÖÜ`）、超长消息（>4000 字符）、ASCII/中文混合。不连真实 `~/.planrla/auth.db`。

```typescript
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

const K1 = 1.2, B = 0.75, EPS = 1e-9;
const CHUNK = 4000;
const esc = (s: string) => '"' + s.replace(/"/g, '""') + '"';

// 40 条合成消息：覆盖重叠短语/分散 trigram/emoji/全角/超长消息
const MESSAGES: string[] = [ /* 40 条，见 Step 1 说明 */ ];
// 32 个查询（spec 验证基线的同一组）
const QUERIES: string[] = [ /* 32 个，见 Step 1 说明 */ ];

function openBlockFts(dbPath: string, messages: string[]) { /* 建多行表 + 分块写入 */ }
function openSingleFts(dbPath: string, messages: string[]) { /* 建单行表，一行 = messages.join('\n') */ }
function singleRank(db, q): Map<string, number> { /* bm25(session_search) 按行 */ }
function blockRank(db, q): Map<string, number> { /* 按 plan 正文的精确算法 */ }

test('多行重算排序与单行基线一致（忽略 1e-9 并列）', () => { /* 32 查询逐一对断言 */ });
```

查询组（32 个，必须含全部这些类别）：`'API'` `'Docker'` `'React'` `'TypeScript'` `'SQL'` `'ＡＰＩ'` `'ÄÖÜ'` `'İstanbul'` `'API 报错'` `'HTTP'` `'JSON'` `'Git'` `'URL'` `'CLI'` `'Node.js'` `'POST'` `'GitHub'` `'ERROR'` `'TODO'` `'登录失败'` `'性能优化'` `'数据库'` `'配置文件'` `'单元测试'` `'定时任务'` `'类型错误'` `'docker 部署'` `'性能 优化'` `'user'` `'assistant'` `'the'` `'and'`。

**Step 1 附注（断言的精确写法）**——对每个查询：
```typescript
const base = singleRank(singleDb, q);   // session_id -> bm25 分数（负值）
const mine = blockRank(blockDb, q);     // session_id -> 重算分数
const idsBase = [...base.keys()], idsMine = [...mine.keys()];
assert.equal(idsBase.length, idsMine.length, `集合大小不同: ${q}`);
const rankMine = new Map(idsMine.map((id, i) => [id, i]));
for (let i = 0; i < idsBase.length; i++)
  for (let j = i + 1; j < idsBase.length; j++) {
    const delta = Math.abs(base.get(idsBase[i])! - base.get(idsBase[j])!);
    if (delta <= EPS) continue;                       // 并列跳过
    assert.ok(rankMine.get(idsBase[i])! < rankMine.get(idsBase[j])!,
      `次序颠倒: ${q} ${idsBase[i]} vs ${idsBase[j]}`);
  }
```

- [ ] **Step 2: 跑测试确认失败**

```bash
cross-env TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/search/tests/session-search-ranking-regression.test.ts
```
（Windows Git Bash 下写法：`TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test <file>`。）

预期 FAIL（`openBlockFts`/`blockRank` 还不存在或算法不对）。

- [ ] **Step 3: 实现测试内的两个 rank 函数直到通过**

`singleRank` 用 `SELECT session_id, bm25(single_fts) AS score FROM single_fts WHERE single_fts MATCH ?`。`blockRank` 按「FTS5 关键约束」1–4 实现（tokenizer 表 + instance offsets 连续匹配 + BM25 重算 + IDF 下限 + 块边界补 2）。这一步的代码之后会提取到 Task 3/4 的生产模块，测试文件里的实现就是它们的雏形。

- [ ] **Step 4: 重跑确认 PASS**

同 Step 2 命令。预期 `# pass 1` / `# fail 0`。

- [ ] **Step 5: Commit**

```bash
git add server/modules/search/tests/session-search-ranking-regression.test.ts
git commit -m "test(search): 固化 REQ-059 排序回归基线（单行 vs 多行重算）"
```

---

### Task 2: 消息提取与分块（纯函数）

**Files:**
- Modify: `server/modules/search/session-search-text.ts`（追加，不改现有 `extractSessionText`）
- Create: `server/modules/search/session-search-chunk.ts`
- Test: `server/modules/search/tests/session-search-chunk.test.ts`

- [ ] **Step 1: 写失败测试**

```typescript
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractSessionTexts } from '../session-search-text.js';
import { chunkMessages, countTrigramTokens } from '../session-search-chunk.js';

test('extractSessionTexts 每条消息一个字符串，跳过 meta/坏行/空行', async () => {
  const tmp = path.join(process.env.TEMP ?? '/tmp', `sess-${Date.now()}.jsonl`);
  fs.writeFileSync(tmp, [
    JSON.stringify({ type: 'last-prompt', sessionId: 's1' }),
    JSON.stringify({ type: 'user', message: { role: 'user', content: '第一问' } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '答' }] } }),
    '', 'not-json',
    JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: '工具输出' }] } }),
  ].join('\n'));
  const texts = await extractSessionTexts(tmp);
  assert.deepEqual(texts, ['user: 第一问', 'assistant: 答']);   // tool_result 无 text 字段 → 空串跳过
  fs.unlinkSync(tmp);
});

test('chunkMessages 不拆消息；超长消息独占一块', () => {
  const long = 'x'.repeat(5000);
  const blocks = chunkMessages(['a'.repeat(3000), long, 'b']);
  assert.equal(blocks.length, 3);
  assert.deepEqual(blocks[1], long);
});

test('chunkMessages 4000 目标值：连续短消息并入，超限开新块', () => {
  const blocks = chunkMessages(['m'.repeat(1500), 'n'.repeat(1500), 'o'.repeat(1500)]);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].split('\n').length, 2);
});

test('countTrigramTokens: 短于 3 码点为 0；按码点不按 UTF-16', () => {
  assert.equal(countTrigramTokens('ab'), 0);
  assert.equal(countTrigramTokens('性能优化'), 3);          // 4 码点 → 2? 不：见下
  assert.equal(countTrigramTokens('🚀🚀🚀'), 1);            // 3 码点（JS length=6）
});
```
注意 `countTrigramTokens('性能优化')` 的期望值是 `4 - 2 = 2`？不对——**这个函数不是估算，是权威口径的镜像**：它必须与 FTS5 instance 计数一致。tiny 库实测「性能优化性能优化」（6 码点）= 4 个 token（`性能优`、`能优化` 各 2 次），即 `码点数 - 2`。所以 `countTrigramTokens('性能优化')` = 2（4 码点）。上面断言改为 `assert.equal(countTrigramTokens('性能优化'), 2)`。emoji 案例 `🚀🚀🚀` = 3 码点 = 1 token。测试写成表驱动：

```typescript
test('countTrigramTokens 与 FTS5 trigram token 数一致', () => {
  const cases: Array<[string, number]> = [['ab', 0], ['性能优化', 2], ['性能优化性能优化', 4], ['🚀🚀🚀', 1], ['Docker', 4]];
  for (const [text, expected] of cases) assert.equal(countTrigramTokens(text), expected, text);
});
```

- [ ] **Step 2: 跑测试确认失败**（`extractSessionTexts`、`chunkMessages`、`countTrigramTokens` 不存在）

命令同 Task 1，文件换 `session-search-chunk.test.ts`。预期 FAIL。

- [ ] **Step 3: 实现两个模块**

`session-search-text.ts` 追加（复用现有读法，返回数组而非拼接）：

```typescript
export async function extractSessionTexts(jsonlPath: string): Promise<string[]> {
  if (!fs.existsSync(jsonlPath)) return [];
  const stream = fs.createReadStream(jsonlPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  const parts: string[] = [];
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let row: any;
    try { row = JSON.parse(trimmed); } catch { continue; }
    const msg = row?.message;
    if (!msg?.content) continue;
    const text = typeof msg.content === 'string'
      ? msg.content
      : Array.isArray(msg.content)
        ? msg.content.map((c: any) => c?.text ?? '').join(' ')
        : '';
    if (text.trim()) parts.push(`${msg.role ?? 'user'}: ${text}`);
  }
  return parts;
}
```

`session-search-chunk.ts` 新建：

```typescript
const CHUNK_TARGET = 4000;

/** 消息数组 → 块数组。从不拆消息；超长消息独占一块。 */
export function chunkMessages(messages: string[]): string[] {
  const blocks: string[] = [];
  let buf: string[] = [];
  let len = 0;
  const flush = () => { if (buf.length) { blocks.push(buf.join('\n')); buf = []; len = 0; } };
  for (const m of messages) {
    const cp = [...m].length;
    if (cp > CHUNK_TARGET) { flush(); blocks.push(m); continue; }   // 超长独占
    if (len + cp + 1 > CHUNK_TARGET && buf.length) flush();
    buf.push(m); len += cp + 1;
  }
  flush();
  return blocks;
}

/** 文本的 trigram token 数（权威口径 = FTS5 instance 计数）：max(码点数 - 2, 0)。 */
export function countTrigramTokens(text: string): number {
  return Math.max([...text].length - 2, 0);
}

/** 一个块数组的会话 token 总数：各块之和 + 每个块边界补 2。 */
export function sessionTokenTotal(blocks: string[]): number {
  const per = blocks.reduce((sum, b) => sum + countTrigramTokens(b), 0);
  return per + Math.max(blocks.length - 1, 0) * 2;
}
```

- [ ] **Step 4: 跑测试确认 PASS**（同 Step 2 命令）

- [ ] **Step 5: Commit**

```bash
git add server/modules/search/session-search-text.ts server/modules/search/session-search-chunk.ts server/modules/search/tests/session-search-chunk.test.ts
git commit -m "feat(search): 按消息提取与分块的纯函数 (REQ-059)"
```

---

### Task 3: 状态仓储 + BM25/tokenizer 纯函数

**Files:**
- Create: `server/modules/search/session-search-state.ts`
- Create: `server/modules/search/session-search-bm25.ts`
- Create: `server/modules/search/session-search-tokenizer.ts`
- Test: `server/modules/search/tests/session-search-state.test.ts`（bm25/tokenizer 的行为已由 Task 1 回归覆盖，这里只测纯函数单元行为）

- [ ] **Step 1: 写失败测试**

```typescript
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
import { computeBm25Score } from '../session-search-bm25.js';

test('BM25 公式：与 FTS5 内置一致（含 IDF≤0 下限）', () => {
  // 短语出现 3 次、文档 10 token、avgdl=20、N=1577、n=3 的手算值锚点
  const s = computeBm25Score({ f: 3, docTokens: 10, avgdl: 20, totalDocs: 1577, matchingDocs: 3 });
  const expectedRawIdf = Math.log((1577 - 3 + 0.5) / (3 + 0.5));
  const tf = (3 * 2.2) / (3 + 1.2 * (0.25 + 0.75 * (10 / 20)));
  assert.ok(Math.abs(s - -(expectedRawIdf * tf)) < 1e-12);
  // 高频词：raw IDF <= 0 → 1e-6
  const s2 = computeBm25Score({ f: 1, docTokens: 10, avgdl: 20, totalDocs: 10, matchingDocs: 10 });
  const tf2 = (1 * 2.2) / (1 + 1.2 * (0.25 + 0.75 * 0.5));
  assert.ok(Math.abs(s2 - -(1e-6 * tf2)) < 1e-15);
});
```

（`session-search-state` 的测试放 Task 5 的集成测试里，它需要真实 schema；此处只测纯函数。）

- [ ] **Step 2: 跑确认失败** → **Step 3: 实现**

`session-search-bm25.ts`：
```typescript
const K1 = 1.2, B = 0.75, IDF_FLOOR = 1e-6;
export type Bm25Input = { f: number; docTokens: number; avgdl: number; totalDocs: number; matchingDocs: number };
export function computeBm25Score({ f, docTokens, avgdl, totalDocs, matchingDocs }: Bm25Input): number {
  const rawIdf = Math.log((totalDocs - matchingDocs + 0.5) / (matchingDocs + 0.5));
  const idf = rawIdf <= 0 ? IDF_FLOOR : rawIdf;
  const tf = (f * (K1 + 1)) / (f + K1 * (1 - B + B * (docTokens / avgdl)));
  return -(idf * tf);
}
```

`session-search-tokenizer.ts`（约束 1/2/5/7 的实现；连接由调用方传入）：
```typescript
import type { Database } from 'better-sqlite3';

export type QueryTerm = { term: string; indexInPhrase: number };

/** SQLite 切 query trigram 序列（一次性表 + instance 词表，按 offset 顺序展开）。 */
export function queryTrigramSequence(db: Database, phrase: string): QueryTerm[] {
  db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS session_search_query_tok USING fts5(content, tokenize=\'trigram\')');
  db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS session_search_query_tok_v USING fts5vocab(session_search_query_tok, \'instance\')');
  db.exec('DELETE FROM session_search_query_tok');
  db.prepare('INSERT INTO session_search_query_tok (content) VALUES (?)').run(phrase);
  const rows = db.prepare(
    'SELECT term, offset FROM session_search_query_tok_v ORDER BY offset'
  ).all() as Array<{ term: string; offset: number }>;
  return rows.map((r) => ({ term: r.term, indexInPhrase: r.offset }));
}
```

精确计数函数（Task 1 的 `blockRank` 内核提取；`ftsTable` 是被查询的多行 FTS 表名，`vocabTable` 是它对应的 instance 词表名）：
```typescript
export type PhraseHits = { fBySession: Map<string, number>; matchingDocs: number };
export function countPhraseOccurrences(
  db: Database,
  ftsTable: string,
  vocabTable: string,
  phrase: string
): PhraseHits {
  const seq = queryTrigramSequence(db, phrase);
  if (seq.length === 0) return { fBySession: new Map(), matchingDocs: 0 };
  const terms = [...new Set(seq.map((q) => q.term))];
  const blocks = db.prepare(
    `SELECT ss.session_id AS sid, ss.rowid AS rid FROM ${ftsTable} ss WHERE ${ftsTable} MATCH ?`
  ).all(escapeFtsQuery(phrase)) as Array<{ sid: string; rid: number }>;
  db.exec('CREATE TEMP TABLE IF NOT EXISTS cand(rid INTEGER PRIMARY KEY)');
  db.exec('DELETE FROM cand');
  const insCand = db.prepare('INSERT INTO cand(rid) VALUES (?)');
  db.transaction(() => { for (const b of blocks) insCand.run(b.rid); })();
  const sql = `SELECT doc, term, offset FROM ${vocabTable} WHERE term IN (${terms.map(() => '?').join(',')}) AND doc IN (SELECT rid FROM cand) ORDER BY doc, offset`;
  const inst = db.prepare(sql).all(...terms) as Array<{ doc: number; term: string; offset: number }>;
  const byDoc = new Map<number, Map<number, string>>();
  for (const x of inst) {
    if (!byDoc.has(x.doc)) byDoc.set(x.doc, new Map());
    byDoc.get(x.doc)!.set(x.offset, x.term);
  }
  const sidByDoc = new Map(blocks.map((b) => [b.rid, b.sid]));
  const fBySession = new Map<string, number>();
  for (const [doc, at] of byDoc) {
    let f = 0;
    for (const [off, t] of at) {
      if (t !== seq[0].term) continue;
      if (seq.every((q, i) => at.get(off + i) === q.term)) f++;
    }
    if (f > 0) {
      const sid = sidByDoc.get(doc)!;
      fBySession.set(sid, (fBySession.get(sid) ?? 0) + f);
    }
  }
  return { fBySession, matchingDocs: fBySession.size };
}
```

`session-search-state.ts`：`get(sessionId)` / `upsert(row)` / `deleteBySessionId(id)` / `listForRebuild()` / `setPhase(phase)` / `getPhase()`（phase 读写走 `appConfigDb`，键 `session_search.phase`，缺省 `single`）。

- [ ] **Step 4: 跑测试确认 PASS** → **Step 5: Commit**

```bash
git add server/modules/search/session-search-state.ts server/modules/search/session-search-bm25.ts server/modules/search/session-search-tokenizer.ts server/modules/search/tests/session-search-state.test.ts
git commit -m "feat(search): BM25 重算、query 切词与状态仓储 (REQ-059)"
```

---

### Task 4: schema + 幂等迁移（只建结构，不扫 JSONL）

**Files:**
- Modify: `server/modules/database/schema.ts`（`SESSION_SEARCH_TABLE_SCHEMA_SQL` 加 `block_no`；新常量 `SESSION_SEARCH_STATE_TABLE_SCHEMA_SQL`、`SESSION_SEARCH_V2_SCHEMA_SQL`）
- Modify: `server/modules/database/migrations.ts`（`runMigrations` 末尾 `console.log` 之前追加结构迁移）
- Test: `server/modules/database/tests/session-search-migration.test.ts`（用 `withIsolatedDatabase` 模式）

- [ ] **Step 1: 写失败测试**

```typescript
// 复用 sessions.db.integration.test.ts 的 withIsolatedDatabase 模式
test('迁移创建 state 表与阶段标记', async () => {
  await withIsolatedDatabase(() => {
    const db = getConnection();
    assert.ok(tableExists(db, 'session_search_state'));
    assert.equal(appConfigDb.get('session_search.phase'), 'single');   // 旧结构 → single
  });
});
test('全新库（无旧 session_search）直接是 multi，主表即多行结构', async () => {
  // 删除 session_search 模拟全新库，重跑迁移，断言 phase=multi 且列含 block_no
});
test('旧单行表升级：建影子 v2 + phase=migrating，旧表不动', async () => {
  // 建旧结构表插入一行 → 重跑迁移 → 断言 session_search 仍是旧列、session_search_v2 存在且列含 block_no、phase=migrating
});
```

- [ ] **Step 2: 跑确认失败** → **Step 3: 实现**

`schema.ts`：`SESSION_SEARCH_TABLE_SCHEMA_SQL` 加 `block_no UNINDEXED`；新增：
```sql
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
```
`migrations.ts` 的迁移函数（幂等）：
1. 若 `session_search` 不存在 → `INIT_SCHEMA_SQL` 的多行结构已建 → `setPhase('multi')`。
2. 若存在且列不含 `block_no`（旧结构）→ 建 `session_search_v2`（多行列）→ `setPhase('migrating')`。
3. 若存在且列含 `block_no` 且 phase 是 `single`（不可能态）→ 纠正为 `multi`。
4. 建索引：`CREATE INDEX IF NOT EXISTS idx_session_search_v2_session ON session_search_v2(session_id)`。

- [ ] **Step 4: 跑确认 PASS** → **Step 5: Commit**

```bash
git add server/modules/database/schema.ts server/modules/database/migrations.ts server/modules/database/tests/session-search-migration.test.ts
git commit -m "feat(db): REQ-059 影子表与状态表的结构迁移"
```

---

### Task 5: 增量/全量索引器

**Files:**
- Rewrite: `server/modules/search/session-search-indexer.ts`
- Test: `server/modules/search/tests/session-search-indexer.test.ts`（`withIsolatedDatabase` + 临时 jsonl 文件）

- [ ] **Step 1: 写失败测试**

用临时目录造 jsonl（fixtures：完整行、半行、坏行、追加场景），断言：
1. 全量索引后 `session_search_state` 有正确 `read_offset`/`tokens`，FTS 行数 = 块数。
2. 追加 2 行后增量更新只加新块（块数 +1 而非全量重写），offset 前移。
3. 半行：追加写入进行中的文件，处理到最后换行符，offset 停在换行后；补完整后下次继续。
4. 文件变小 → 全量重建（块内容更新）。
5. 文件删除但 sessions 行在 → 块保留、`source_missing=1`；sessions 行删除 → 块删（孤儿）。
6. 坏行跳过计数；连续 5 行坏行 → 该会话全量重建。
7. 队列：同一会话 1 秒内 5 次变化只执行 1 次（dirty 合并）。

- [ ] **Step 2: 跑确认失败** → **Step 3: 实现**

`session-search-indexer.ts` 公开 API（两个同步器的调用点、watcher、`server/index.js` 都只依赖这些名字）：

```typescript
export async function ensureSessionIndexed(sessionId: string): Promise<void>   // 队列入口：合并/串行
export async function indexSessionIncremental(sessionId: string): Promise<void> // 从 read_offset 增量
export async function indexSessionFull(sessionId: string, opts?: { targetTable?: 'v2' }): Promise<void>
export async function reconcileOnStartup(): Promise<void>                      // multi 阶段对账（spec 后续对账 1-4）
export function isIndexEmpty(): boolean                                        // 兼容保留
export async function buildAllIndexes(onProgress?): Promise<void>              // 兼容保留（single 阶段仍被 server/index.js 引用）
export async function migrateLegacyRows(onProgress?): Promise<void>            // 影子表行复制（migrating 阶段）
export async function rescanAllSources(onProgress?): Promise<void>             // 首次全量重扫（needs_rebuild 清单）
export async function swapShadowTableIfReady(): Promise<boolean>               // 全部扫描完成后原子切换
```

实现要点（全部来自 spec，缺一不可）：
- 写入目标表按阶段决定：`migrating` 时写 `session_search_v2`，`multi` 时写 `session_search`。函数签名加 `targetTable` 参数而不是靠全局判断，测试可以显式传。
- `indexSessionFull`：`extractSessionTexts` → `chunkMessages` → 在该会话的事务里：`DELETE` 该会话旧块 → `INSERT` 新块（带 `block_no` 从 0 递增）→ upsert state（`read_offset` = 扫描开始时文件大小与最后一个完整换行位置的较小者、`tokens` = `sessionTokenTotal(blocks)`、清 `needs_rebuild`）。
- `indexSessionIncremental`：从 `read_offset` 起 `fs.createReadStream(path, { start: readOffset })` 逐行解析（末尾半行留在缓冲，不消费），完整新行暂存；该会话事务内 `DELETE block_no >= 尾块号` 追加新块 + upsert state。追加的新块若是超长消息仍独占块。
- 坏行：跳过并计数；单次更新连续坏行 ≥ 5 → 该会话转全量重建。
- 队列：`Map<sessionId, 'dirty'>` + 串行 drain；同一会话在途时只标 dirty（合并）；`synchronizeProviderFile` 触发的更新全部经 `ensureSessionIndexed`。
- 阶段守卫：`phase !== 'multi'` 时 `ensureSessionIndexed`/`indexSessionIncremental` 只标 dirty 直接返回（迁移/重扫期 watcher 事件合并；切换后对账追平）。
- 孤儿与 `source_missing` 遵循 spec「后续启动时的对账」1–4：sessions 行没了删块删状态；源文件没了但 sessions 行在 → 保留块 + `source_missing=1`。

- [ ] **Step 4: 跑测试确认 PASS** → **Step 5: 跑 Task 1 回归 + 全量测试**

```bash
cross-env TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/search/tests/
npm test
```

- [ ] **Step 6: Commit**

```bash
git add server/modules/search/session-search-indexer.ts server/modules/search/tests/session-search-indexer.test.ts
git commit -m "feat(search): 增量/全量索引器与影子迁移 (REQ-059)"
```

---

### Task 6: 查询分流 + watcher/同步器接线

**Files:**
- Modify: `server/modules/search/session-search.service.ts`（`searchSessions` 按 phase 分流）
- Modify: `server/modules/providers/list/claude/claude-session-synchronizer.provider.ts:110-114`
- Modify: `server/modules/providers/list/codex/codex-session-synchronizer.provider.ts:97-101`
- Test: `server/modules/search/tests/session-search-phase.test.ts`

- [ ] **Step 1: 写失败测试**

`withIsolatedDatabase` + 手工把 phase 设为 `multi` 并插入多行块，断言 `searchSessions` 返回重算排序（与 Task 1 的 `blockRank` 一致）；phase 为 `single`/`migrating` 时走旧 SQL。另断言两个同步器在 `multi` 下调用 `ensureSessionIndexed`（mock 或观察 state 表变化）。

- [ ] **Step 2: 跑确认失败** → **Step 3: 实现**

`session-search.service.ts`：`searchSessions` 开头读 phase；`multi` 走新路径（候选块 MATCH → `countPhraseOccurrences` 批量 → 每会话 `computeBm25Score` → 排序 `score ASC, session_id ASC` → JOIN sessions 取 `custom_name/updated_at` → **高亮**：对该会话块分最高的那一块调 `snippet(session_search, 0, '<mark>', '</mark>', '…', 20)`（以该块 rowid 定位，`snippet` 的辅助函数约束同样适用）→ 截取 `limit`。返回行形状与 `SessionSearchResult` 不变。`single`/`migrating` 走现有 SQL 原样。两个同步器把 `void buildIndexForSession(sessionId).catch(...)` 换成 `void ensureSessionIndexed(sessionId).catch(...)`（错误日志保留原格式）。

- [ ] **Step 4: 跑确认 PASS** → **Step 5: 跑全量测试 + typecheck** → **Step 6: Commit**

```bash
git add -A server/modules/search server/modules/providers
git commit -m "feat(search): multi 阶段查询分流与增量接线 (REQ-059)"
```

---

### Task 7: 启动顺序接线（server/index.js）

**Files:**
- Modify: `server/index.js:2003-2013`（替换 `isIndexEmpty()/buildAllIndexes` 块）

- [ ] **Step 1: 实现启动序列**

替换现有 try 块为（不阻塞 `server.listen`，全部后台）：

```javascript
// REQ-059 — session_search 三阶段启动（后台，不阻塞 listen）：
// migrating: 影子行复制 → 全量重扫 → 原子切换
// multi:     对账（孤儿/追平/补齐）
// single:    兼容旧库（正常装机不会出现；旧表继续服务）
try {
  runSessionSearchBootstrap().then((summary) => {
    console.log(`${c.ok('[OK]')} session search bootstrap done`, summary);
  }).catch(err => console.error('[search] bootstrap failed:', err?.message));
} catch (e) { console.error('[search] bootstrap check failed:', e?.message); }
```

`runSessionSearchBootstrap` 从 `session-search-indexer.js` 导出，内部按 phase 分派：`migrating` → `migrateLegacyRows` → `rescanAllSources` → `swapShadowTableIfReady`；`multi` → `reconcileOnStartup`；`single` → 旧行为（`isIndexEmpty` 时 `buildAllIndexes`）。

- [ ] **Step 2: 本机验证（不写自动化测试——涉及 7.1GB 真实数据，属于验收 6 的手工步骤）**

```bash
# 带 4GB 堆上限重启 dev API（无 max-old-space-size 时多次 OOM）
NODE_OPTIONS=--max-old-space-size=4096 node node_modules/tsx/dist/cli.mjs --tsconfig server/tsconfig.json server/index.js >> tmp/server-run.log 2>&1 &
# 观察日志：migrating → 扫描进度 → swap 完成；期间反复 curl /health（旧搜索可用）
curl -s -o /dev/null -w "%{http_code} %{time_total}s\n" --max-time 20 http://127.0.0.1:3001/health
```

- [ ] **Step 3: typecheck + 全量测试** → **Step 4: Commit**

```bash
npm run typecheck && npm test
git add server/index.js
git commit -m "feat(server): REQ-059 三阶段启动接线"
```

---

### Task 8: 收尾验收 + 文档

**Files:**
- Modify: `docs/process/BACKLOG.md`（REQ-059 → review；补验收证据）
- Create: `docs/retros/2026-12-01-req059-search-index-incremental.md`

- [ ] **Step 1: 对照 spec 验收标准 1–8 逐条取证**

按 spec「验收标准」逐条执行并记录证据到 BACKLOG：
- 标准 3（排序一致）：跑 Task 1 回归测试；另在**隔离副本**上跑 32 个真实查询的并排对照（Task 1 的 `blockRank`/`singleRank` 换成真实库数据；副本先清孤儿，与 spec 验证基线一致）。
- 标准 2（30 分钟 p99 < 100ms）：后台采样 `/health` 每 250ms 一次，持续 30 分钟，统计 p99 与 >500ms 尖峰；期间需有大会话在持续写入（本机真实环境即满足）。
- 标准 1/5（增量成本、文件变化）：临时 jsonl fixtures（Task 5 的测试已覆盖大部分，此处补 1.5GB 级大文件的真实追加——用本机最大的会话文件**只读复制**到临时目录再做追加实验，不碰原文件）。
- 标准 6（迁移可中断续跑）：在 `migrating` 阶段中途 kill API 进程再重启，确认续迁、切换原子。
- 标准审计期间 dev API 必须带 `NODE_OPTIONS=--max-old-space-size=4096` 启动；对真实库只读。

- [ ] **Step 2: 全量预检**

```bash
npm run typecheck && npm run build && git diff --check && npm test
```

- [ ] **Step 3: 更新 BACKLOG + 写 retro，Commit**

BACKLOG REQ-059 行状态 `spec → review`，备注写验收证据与遗留（如有）。retro 记录：实测数据、与计划的偏差、API OOM 两次事故的关联。

```bash
git add docs/process/BACKLOG.md docs/retros/2026-12-01-req059-search-index-incremental.md
git commit -m "docs(req-059): 验收证据与回顾 (REQ-059)"
git push origin main
```

---

## 明确不做（防执行者跑偏）

- 不改 `GET /api/search/sessions` 的请求/响应形状（前端零改动）。
- 不把 thinking 纳入索引；不扩展 Kimi/ZCode/Cursor/Gemini/OpenCode。
- 不做候选截断（spec：排序精确优先，≤1600 命中 p99 < 1.5s）。
- 不在本计划内改 `GET /api/projects/:id/files`（文件树）与 `searchSessions` 之外的路由。
- 不删 `extractSessionText`（REQ-052 的 `session_compactions` 等仍引用拼接版文本）。
- Task 8 之前不碰真实 `~/.planrla/auth.db`（所有测试走 `withIsolatedDatabase` + 临时 fixtures）；Task 7/8 的真实库操作只读验证 + 用户已同意的迁移本身。
