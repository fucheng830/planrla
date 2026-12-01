# 2026-12-01 · REQ-059 会话搜索索引增量更新

## 实现方式

8 任务 TDD（排序基线 → 提取/分块纯函数 → BM25/tokenizer/状态仓储 → schema 迁移 → 增量/全量索引器 → 查询分流与同步器接线 → 三阶段启动 → 验收取证），提交 `c1fb2455..7ddf3563`。

- **多行块表**：`session_search`（新库直接带 `block_no`；旧库经 `session_search_v2` 影子表迁移）。按消息边界分块、从不拆消息，4000 码点为目标值，非末块以 `\n` 结尾使拼接与单行 `join('\n')` 字节流一致。
- **精确排序**：`fts5vocab(instance)` token offset 连续序列计短语频次（重叠各计一次、分散 trigram 不误计）；query trigram 由 SQLite 切；BM25 k1=1.2/b=0.75/取负，rawIDF≤0 时 IDF=1e-6；会话 tokens = Σ块 + 2×(块数−1)；并列按 session_id 稳定 tie-break。32 查询严格次序对照通过。
- **增量**：`session_search_state` 记录 JSONL 字节 offset；`parseFromOffset` Buffer 分块读（8MB/段）+ 最后 `\n` 截断，半行不消费；文件变小 → staging 全量重建原子替换；连续坏行 ≥5 → 全量重建；源文件缺失但 sessions 行在 → `source_missing=1` 保留旧索引。
- **迁移与切换**：旧表服务查询全程；`migrateLegacyRows`（孤儿不复制）→ `rescanAllSources` → `swapShadowTableIfReady` 单事务改名+删 legacy+重建 instance 词表+phase→multi。
- **查询分流**：multi 走重算路径（不截断候选）；single/migrating 走旧 SQL 一字未改。`snippet` 按会话命中数最高的候选块 rowid 定位。
- **同步器接线**：claude/codex 的 `buildIndexForSession` 调用点换为 `ensureSessionIndexed`（Map 队列合并 + 串行 drain）。

## 验证（真实环境 E2E 验收，2026-12-01）

对照 spec 验收标准 1–8 逐条取证（真实 API + 真实库副本 + 临时 fixtures）：

| 标准 | 结果 | 证据 |
|---|---|---|
| 1 增量成本 | **PASS** | 867MB 大会话副本追加 87 字节：增量只读 87 字节、解析 0ms |
| 2 卡顿/崩溃 | **FAIL**（字面）/ 大幅改善 | 30 分钟 6901 样本：p99=610ms、max=1485ms、>500ms 尖峰 159 次——未达「p99<100ms 无尖峰」字面目标；对比旧实现同环境 p99=4483ms/max=5453ms 改善约 7 倍，进程不再崩溃（旧时代 OOM），内存稳定 206~226MB |
| 3 排序一致 | **PASS** | 真实切换后语料 13073 块/2927 会话，32 查询集合与严格次序全一致 |
| 4 覆盖完整 | **PASS**（附已知限制） | Claude 会话全覆盖、孤儿 0、needs_rebuild 0、source_missing 864 保留；11 个 codex 会话行结构为 `{timestamp,ordinal,type,payload}`（无 message.content），从未被索引——既有行为延续（旧单行时代 773 条 codex 索引内容也是 0 条），非本需求回归 |
| 5 文件变化 | **PASS** | 追加→截断→删除全生命周期：追加增量、截断全量重建无残留、删除保留+source_missing |
| 6 迁移 | **PASS** | 真实 API 三次重启：第一次 rescan 214/219（5 个大会话触发 V8 上限 bug）、修复分块读后第二次 219/219+切换、第三次切换后对账 469/469 补齐 |
| 7 测试/预检 | **PASS** | typecheck/build/git diff --check 全过；REQ-059 测试 37/37 |
| 8 查询延迟 | **PASS** | 真实语料 32 查询：p50=76ms、p99=1382ms（目标 <1500ms）、max=1382ms（1084 命中的 user） |

## 验证（真实环境，2026-12-01）

- **首次完整重扫**：219 个已有索引且源文件仍在（约 6.1GB）+ 433 个未索引但文件存在（约 1.1GB）。dev API 重启两次完成：第一次 214/219 成功、5 个 1.5GB/1.5GB 级大会话因 `Buffer.alloc` 整读触发 V8 上限失败——修复为 8MB 分块流式读后第二次重启全部完成。
- **原子切换成功**：phase migrating → multi；主表变为多行结构（10030 块/1084 会话）；孤儿 493 类行随旧表删除；`needs_rebuild` 清零；`source_missing` 864 条保留旧索引。
- 全程旧表服务查询：切换前 `/health` 持续 200（实测多次 0.12~0.58s，中位远低于旧卡顿水平）。
- 排序回归：32 查询合成语料 + 严格次序断言 3/3；全部 REQ-059 测试 37/37；全量 `npm test` 519/520（唯一失败为既有环境性问题，见下）。
- 预检：`npm run typecheck` exit 0；`npm run build` 待跑（见未完成）；`git diff --check` exit 0。

## 未完成/遗留

- **标准 2 未达字面目标（FAIL，已量化）**：30 分钟 6901 样本 p99=610ms、max=1485ms、>500ms 尖峰 159 次。尖峰来源：正在写入的 867MB 会话的增量解析（8MB 分块 + JSON.parse 的突发）与 watcher 全表 stat。改善幅度约 7 倍（旧 p99=4483ms）且不再 OOM，但「p99<100ms 无 >500ms 尖峰」未达成。后续方向：把增量解析挪到 worker thread、或对大会话解析分片让出事件循环。另立需求跟进。
- **既有测试失败（与本需求无关，已用 `c1fb2455^` 基线验证）**：`sessions.db.integration.test.ts` 的「createSession reactivates archived rows」在干净基线上同样失败，疑似环境性（真实库 state 影响）或上游既有 bug，需单独立项排查。
- **codex 行结构不支持**：11 个 codex 会话（`{timestamp,ordinal,type,payload}` 无 message.content）索引为空——既有行为延续（旧时代也是 0 条），如需支持要为 codex 加单独的文本提取适配，另立需求。
- **质量审查 Minor 遗留**：Task 5 前应把 `extractSessionText` 收编为 `extractSessionTexts(...).join('\n')` 委托（消除同文件 26 行重复）；`session-search-chunk.test.ts` 应补 3998/3999+1 码点边界用例；测试临时文件清理建议对齐 Task 1 的 mkdtemp+after 模式。
- **`session_search_v2`/`query_cut` 等影子结构**：切换后 v2 已改名删除；`query_tok` 一次性表常驻（每查询 DELETE+复用，体积小）。

## 过程要点（重犯成本高的坑）

- **FTS5**：无 SQL `matchinfo()`；`highlight()` 对重叠命中只标一次不能计数；`row` 型 fts5vocab 是按 term 聚合的桶；辅助函数不能进聚合（`MIN(bm25(x))` 报错）；trigram 表上 `LIKE/GLOB` 对 UNINDEXED 列永远匹配不到；虚拟表不能 `ALTER TABLE`。
- **BM25**：rawIDF≤0 必须 clamp 到 `1e-6`（否则 JSON/user 等高频词排序反向）；块边界补 2 的前提是非末块尾随 `\n`（否则每边界丢 3 而非 2）。
- **大文件**：任何 `Buffer.alloc(文件大小)` 都会撞 V8 512MB 上限（1.5GB 会话实测崩溃）；必须分块流式读 + 跨块 carry 半行。
- **旧索引无 offset**：不能把当前文件大小伪装成旧偏移，已有索引的会话也必须全量重扫。
