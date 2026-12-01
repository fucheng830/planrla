# REQ-059 会话搜索索引改为增量更新 — 设计

> REQ-ID: REQ-059 · 日期: 2026-12-01 · 来源: user:archie（REQ-058 验收期间发现，选定「做真增量」）
> 状态: 设计方向已获 Archie 认可（2026-12-01）；后续实验修正了 phrase 计数、FTS5 IDF、孤儿排序与迁移/首次重扫细节，修订版待 Archie 复核

## 背景

会话全文搜索（[2026-07-02 spec](./2026-07-02-session-fulltext-search-design.md)）把每个会话的消息文本拼成一行存进 FTS5 表 `session_search`，按 BM25 排序、`snippet` 高亮。它要解决的痛点是「想到某个主题，找不到之前聊过的 session」。

原 spec 对增量更新的预期是「单 session <1s」「利用 `updated_at` 检测变化，避免无谓重建」。实现没有做到：

- `server/modules/search/session-search-indexer.ts` 的 `buildIndexForSession` 在会话 jsonl **每次变化**时，把**整个文件**逐行读取、逐行 `JSON.parse`，提取文本后 `DELETE` 该会话的索引行再 `INSERT`。
- `sessions-watcher.service.ts` 每 6 秒轮询，文件一变就触发；没有合并、没有排队、没有并发上限。
- 全量构建 `buildAllIndexes` 只在**索引表为空**时跑一次，之后才被发现的旧会话永远不会被补建。

会话文件比原 spec 写作时大得多。本机 1920 个会话里有 20 个超过 20MB，最大两个各 1.5GB。

### 实测（2026-12-01，本机）

| 项 | 数值 |
|---|---|
| 单次全量重建耗时 | 1537MB → 6.3~10.7s；723MB → 2.9~5.4s；517MB → 4.2s |
| 其中仅「把文件逐行读一遍」 | 1537MB 约 5s（`JSON.parse` 只占约 1.3s，瓶颈是读取） |
| 整行替换的写入成本（读已省的前提下） | 495KB → 0.45s；3.2MB → 1.8s；11.6MB → **6.2s**，同步阻塞事件循环 |
| dev API 延迟（重启后 10 分钟，688 样本） | `/health` 中位数 208ms、p90 2.65s、**p99 4.48s**，每 10~30 秒一次 1~5 秒的卡顿 |
| 最严重后果 | **2026-12-01 12:39 API 因堆内存耗尽崩溃**（堆 3.3GB，进程存活 89 分钟） |
| 索引覆盖缺口（2026-12-01 快照） | 旧索引有 **493** 行对应的 session 已不存在；219 个索引行对应的有效 session 且源 JSONL 仍在；另有 **433** 个 Claude/Codex session 有源文件但从未索引（Claude 422、Codex 11） |

`ccd5c4bb` 修掉的「标题回退整读文件」只是让它不再因单个文件立刻 OOM；本条才是 CPU、内存与卡顿的来源。

## 目标

1. 会话有新内容时只处理**新增的部分**，单次开销与「新增了多少」成正比，不与「会话累计多大」成正比。
2. 对同一份有效索引语料，命中的会话集合与 BM25 排序和现有单行方案一致；含大小写、Unicode 特殊字符的查询也一致。
3. 补齐有源文件但未索引的 Claude/Codex 会话，覆盖归档与未归档；清理已经没有 `sessions` 记录的孤儿索引行。

**孤儿清理是明确接受的行为变化**：当前 FTS5 BM25 的 `N` 和平均文档长度会把 493 条孤儿行也算进去（`JOIN sessions` 只在返回结果时过滤它们）。清理后 BM25 统计母体变小，部分会话排序可能变化；Archie 已选择「清理孤儿并接受排序变化」。其它有效会话的 BM25 公式与排序规则保持一致。

## 已否决的方向（都有实测依据，实施时不必重试）

| 方向 | 否决原因 |
|---|---|
| 跳过工具结果行 | 1.5GB 文件里 98% 的体积是 `tool_result`，解析后提取文本为空。能做到结果完全不变并跳过 72.9% 的字节，但耗时只从 6.3s 降到 5.5s——瓶颈是读取。且零误伤的判据必须扫完整行，并依赖 Claude Code 的内部行格式 |
| 只做合并 + 串行 | 消除叠加与并发抢占，但大会话每次仍独占 CPU 5~6 秒 |
| 按大小跳过会话 | 与原始需求矛盾：最大的会话恰恰是用户投入最多的 |
| 保持单行，只把读取增量化 | 写入仍是整行替换，大会话每次 2~6 秒同步阻塞 |
| 块级 bm25 直接汇总（相加 / 取最好的一块） | 与现有排序的秩相关只有 0.07~0.16，部分查询前 10 名几乎全变 |

## 方案

### 存储：一个会话多行

`session_search` 从「一个会话一行」改为「一个会话多行」。分块规则：

- 按**消息边界**切，**从不拆开一条消息**。连续的消息依次并入当前块，直到再加入一条就会超过 4000 字符为止，然后开新块。
- 单条本身超过 4000 字符的消息独占一块，这一块会超过 4000。所以 4000 是目标值，不是硬上限。

块只在消息边界处分开，不拆开消息文本。现有侧栏用单行 `<input>`，`/search` 命令解析也不接受换行，所以支持的查询短语不包含 JSONL 消息分隔符 `\n`；短语不会跨块边界。直接 HTTP 客户端传入含换行 query 不在本需求兼容范围内。

块的大小影响两件事：块越小，追加时写入越便宜、`snippet` 越贴近命中处；块越大，一个会话的行数越少。4000 是调研中验证排序时所用的值，改动它需要重跑验收 3。

新增一张普通表记录每个会话的索引进度与统计：

```sql
CREATE TABLE session_search_state (
  session_id TEXT PRIMARY KEY,
  jsonl_path TEXT,                          -- 当前源路径;已被 provider 清理时为 NULL
  read_offset INTEGER NOT NULL DEFAULT 0,   -- 已处理到的文件字节偏移
  file_size   INTEGER NOT NULL DEFAULT 0,   -- 上次处理时的文件大小
  tokens      INTEGER NOT NULL DEFAULT 0,   -- 完整会话的 trigram token 数(含块边界的 2-token 补偿)
  needs_rebuild BOOLEAN NOT NULL DEFAULT 0, -- 迁移期旧索引无 offset,需从源文件全量重建
  source_missing BOOLEAN NOT NULL DEFAULT 0,-- 文件被 provider 清理;保留旧索引,不再增量
  updated_at  TEXT
);
```

块表的 FTS5 列为 `content`、`session_id UNINDEXED`、`provider UNINDEXED`、`project_path UNINDEXED`、`block_no UNINDEXED`。`block_no` 记录块在会话内的顺序（从 0 起）。搜索结果 JOIN `sessions` 时仍一会话一条结果。

每块的 trigram token 数由 FTS5 instance 词表准确计数。完整会话的 `tokens` = 所有块的 token 数之和 + 每个块边界补 2 个 token。原因：原单行文本在相邻消息间有一个 `\n`；分块时该分隔符落在两行之间，跨它的两个 3 字符滑窗不在任一块内，计数时须加回。

### 增量读取

每个会话记录 `jsonl_path`、`read_offset` 与 `file_size`。文件变化时：

1. 源路径和状态行的 `jsonl_path` 不同，或状态为 `needs_rebuild` / `source_missing` 后文件重新出现 → 从头全量重读到 staging，成功后在单会话事务内替换该会话全部块并清状态；失败则保留旧块并记录错误。
2. 路径相同但 `size < read_offset` → 文件被截断。全量重读到 staging，成功后原子替换块；失败则保留旧块，`read_offset` 不前移。
3. 路径相同且 `size >= read_offset` → 从 `read_offset` 开始读，把新增的完整行解析成消息文本，追加为新块，更新 `read_offset` 与 `file_size`。

末尾可能有半行（写入进行中）：只处理到最后一个换行符，`read_offset` 记在换行符之后。

**只比较文件大小**：jsonl 是追加型日志，正常情况下只增长，文件变小是截断或改写的可靠信号。覆盖不到的情况只有一种——外部工具把文件**原地去掉一部分、再补足同样多的字节**。这种情况在调研中没有观察到；真发生时的后果是该会话的索引保留着已不存在的内容，直到它被全量重建。不为它增加机制。

**为什么偏移是安全的**：Claude Code 的压缩（compact）只往 jsonl **追加**一行摘要，不截断、不改写之前的行（见 [REQ-052 spec](./2026-08-28-req052-compact-archive-design.md) 背景）。所以正常运行时文件只增长。

**文件被清理**：Codex 的 748 条会话记录里只有 11 个源文件还在；Claude 也有 `cleanupPeriodDays`。若 `sessions` 记录仍存在但源文件已被 provider 清理，**保留已有索引块**、设置 `source_missing=1`、不再增量更新（现有搜索仍能搜到这些内容）；若对应 `sessions` 记录已不存在，则在孤儿清理阶段删除其块与状态行。

### 命中次数：用 FTS5 instance 词表

重算排序需要「短语在这个会话里出现了几次」。FTS5 没有返回命中次数的 SQL 函数（官方文档：「FTS5 has no matchinfo() or offsets() function」）。可用的是 `fts5vocab` 的 `instance` 模式：每个 term 在每行的**每一次出现**占一行，并带有该次出现的 token `offset`。

**不能用各 trigram 出现数的最小值**：文本 `Docker zzz doc zzz ock zzz cke zzz ker` 中四个 trigram 各出现两次，但完整短语 `Docker` 只出现一次；取 `min` 会误计为 2。

精确算法：
1. 建一次性的 FTS5 trigram 查询表，把用户短语交给 SQLite 分词；从其 `instance` 词表按 offset 读出 query trigram 序列 `q[0..n-1]`。
2. 用 `MATCH` 找到所有命中块；把命中块的 rowid 放入候选集合。
3. 对所有候选块**批量**查询 `fts5vocab(instance)`：取 query trigram 的 `(doc, term, offset)`，按 doc 分组构建 offset→term 映射。
4. 对每个块，遍历所有满足 `offset→q[0]` 的位置；只有当 `offset+i→q[i]` 对所有 i 连续成立时才计一次。重叠命中按不同起点分别计。会话的出现次数 = 其各块的精确命中数之和。

用单次批量 SQL（`term IN (…) AND doc IN (候选 rowid 子查询)`）取 offset，避免对每个块单独 SELECT。真实副本实测 1084 个命中会话约 0.86s；比 N+1 查询（数十秒）快得多。

**每次查询只有一个短语。** 现有的 `escapeFtsQuery` 把用户输入的整串（包括其中的空格）包成一个带引号的短语，所以 `数据库 迁移`（中间有空格）匹配的是带空格的那 5 个字符，而不是「数据库」和「迁移」两个词——实测这类输入命中 0 个。REQ-059 不改这个行为。因此下面公式里的求和永远只有一项，不存在「多短语各有权重」的问题。

**trigram 要让 SQLite 切，不能用 JS 折叠大小写。** trigram 分词器会做 Unicode 大小写折叠（`API` → `api`，`Ä` → `ä`，全角 `Ａ` → `ａ`）。JS 的 `toLowerCase()` 对绝大多数字符与之一致，但对少数字符不同：`İ` 在 JS 里小写成两个码点（`i` + 组合点），`ς`/`σ` 的处理也不同。用 JS 切会让含这些字符的查询数错命中次数（实测 `API 报错` 这样的查询直接数成 0）。

做法：建一张一次性的 FTS5 表（同样用 trigram 分词）专门用于切词。把短语写进去，从它的 `instance` 词表读出 SQLite 认定的 trigram 及各自在短语里出现的次数。实测对含 `İ`、全角、`ÄÖÜ` 的短语，这样得到的出现次数与 `MATCH` 的结果逐一相符；把整段文本交给切词表，切出的 50 个 trigram 全部能在主索引里原样找到。

**不能用 `highlight()` 数标记**：它对重叠的短语命中只标一次。`性能优化性能优化性能优化` 实际 3 处，`highlight()` 数出 2 处。

### 排序：按会话重算 bm25

FTS5 的 `bm25()` 按**行**打分，多行之后每块独立打分，不能直接用。改为按文档公式在会话层面重算：

现有查询把整串输入包成**一个短语**，所以这里的求和只有一项。按 FTS5 官方 `bm25()` 公式重算：

```text
rawIDF = ln( (N - n + 0.5) / (n + 0.5) )
IDF = rawIDF <= 0 ? 1e-6 : rawIDF   // FTS5 为非正 IDF 设置 1e-6 下限
score(session) = - IDF · f·(k1+1) / ( f + k1·(1 - b + b·|D|/avgdl) )
k1 = 1.2, b = 0.75
```

FTS5 的 bm25 文档行数和平均长度基于全表，即使 `searchSessions` 之后用 `JOIN sessions` 过滤孤儿也一样。REQ-059 切换时会按 Archie 的选择清理孤儿，因此重算的 `N`、`avgdl` 只基于清理后的有效索引文档；这会带来已接受的排序变化。

每个量都提升到会话口径：

| 量 | 含义 | 来源 |
|---|---|---|
| `f` | 短语在该会话的出现次数 | SQLite 一次性切 query trigram 序列；批量读候选块的 instance offsets，按连续 offset 序列精确计数，再按会话求和 |
| `|D|` | 该会话的 trigram token 总数 | `session_search_state.tokens`：每块 token 数之和 + 块边界的 2-token 补偿 |
| `avgdl` | 搜索语料中每个有效会话的平均 token 数 | `AVG(tokens)`，孤儿清理后计算 |
| `N` | 有索引块的有效会话数（包括归档会话） | `COUNT(DISTINCT session_id)`，孤儿清理后计算 |
| `n` | 含该短语的有效会话数 | 匹配块按 session_id 去重 |

**长度必须用 FTS5 自己的 token 数，不能用 JS 字符串长度或 `字符数-2` 近似**。emoji 等增补平面字符会让 JS UTF-16 长度偏大；而块边界处的 trigram 也不能仅靠字符数推算。增量或全量建块后，通过 `fts5vocab(instance)` 按块计真实 token 数；完整会话的 `tokens` 再加上每个块边界因原文 `\n` 分隔而缺少的两个 trigram。

**`MATCH` 必须是主查询条件**。`WHERE rowid = ? AND m MATCH ?` 会让辅助函数取到别的行的值；要写成以 `MATCH` 为主、`rowid` 作为输出列。

**在 `session_search` 上不要对 `UNINDEXED` 列用 `LIKE` / `GLOB`**。用 trigram 分词的 FTS5 表上，SQLite 会把 `LIKE` / `GLOB` 当作全文查询来执行（SQLite 文档：全文查询指「使用 `MATCH`，或在 trigram 分词表上使用 `LIKE`/`GLOB`」）；而 `session_id` 是 `UNINDEXED` 列，内容不在倒排索引里，所以永远匹配不到——连 `session_id LIKE '<完整值>'`（不带通配符）也返回 0。实测对照：同一列换成默认的 unicode61 分词则正常；`=`、`substr`、`instr`、范围比较在 trigram 表上也正常。关联 `session_id` 一律用 `=`。

### 验证结果

在隔离副本上先删除 `sessions` 里已不存在的孤儿行，再对比单行 FTS5 与「多行 + offset 精确计数 + 会话级 BM25」。这是 Archie 选择清理孤儿后的基线；旧排名因 orphan 统计被清理而变化是接受的差异。

32 个固定查询（中文、英文大小写、空格、全角/Unicode 特殊字符、宽泛词）实测：

- 命中的会话集合相同。
- 所有 BM25 分数差大于 `1e-9` 的会话对次序相同；数值并列按 `session_id` 稳定排序。旧查询没有定义并列顺序（依赖 FTS rowid）。
- 1084 个命中会话的宽泛查询约 0.86s；小查询约 2~20ms，32 个样本最大约 0.72s。

逐项验证过的构件：

| 构件 | 结论 |
|---|---|
| BM25 公式 | tiny 库与 FTS5 内置逐行一致；包括 IDF ≤ 0 时使用 `1e-6` 下限 |
| 短语 `f` 的计数 | `fts5vocab(instance)` offset 连续序列，含重叠命中精确；分散 trigram 不会误算成短语 |
| 大小写与 Unicode 分词 | SQLite query tokenizer 与主索引一致；对 `API`、`Docker`、`İstanbul`、全角及 `ÄÖÜ` 等真实查询对照一致 |
| trigram token 长度 | instance 词表准确计数；补回每个块边界的 2 个跨换行 trigram |
| 批量 offset 查询 | 将候选 rowid 与 query terms 批量查询，避免逐块 N+1；1084 个候选约 0.86s |
| `LIKE` / `GLOB` | trigram FTS5 上对 UNINDEXED 列不可用；关联使用精确 `=` |

### 高亮

`snippet()` 按行取片段。多行后取该会话**块级分数最靠前**的那一块的 `snippet`，作为会话的高亮。这与现在「整行里最相关的一段」在绝大多数情况下是同一段。

### 合并与排队

- **合并**：同一会话已有待处理的更新时，新的变化只标记「又脏了」，不重复排队。
- **排队**：索引更新串行执行，一次只处理一个会话，不与会话同步本身争抢。
- `buildIndexForSession` 不再 `void` 调用后丢失，错误要记录。

### 启动阶段、影子表迁移与切换

阶段记在 `app_config`，通过 `appConfigDb.get('session_search.phase')` 读取。阶段不存在时由 `runMigrations` 根据表结构初始化：旧单行表设为 `single`；新库直接创建最终多行结构并设为 `multi`。

| 阶段 | 表状态 | 查询行为 |
|---|---|---|
| `single` | 旧的单行 `session_search` | 旧逻辑：单行 `bm25` |
| `migrating` | 旧表仍在；影子多行表后台构建 | 仍查旧表，不暴露迁移中间态 |
| `multi` | 多行影子表已原子替换为 `session_search` | 按会话重算 BM25 |

**切换后立即对账一次**（实施中发现的行为增强，E2E 发现）：影子行复制只覆盖「旧索引已有的会话」，从未索引过的会话不在其中；切换成功后必须立即执行 `reconcileOnStartup`（补齐 + 孤儿清理），否则这些会话会持续缺失。真实环境验证：切换后 reconcile 469/469（补齐 433 + 追平 36）。

`runMigrations` 只创建状态表、检测旧/新 FTS schema、准备影子表并标记阶段；不在数据库初始化函数内扫描 JSONL。新库由 `INIT_SCHEMA_SQL` 创建最终多行表并置 `multi`。旧库置 `migrating`，`server/index.js` 在 `server.listen` 后启动后台迁移、全量重扫与原子切换。

### 影子表迁移与原子切换

FTS5 虚拟表不能 `ALTER TABLE`，逐会话原地拆行也会让旧查询看到混合结构。迁移因此使用影子表：旧 `session_search` 在整个转换和首次全量重扫期间继续服务查询，新建 `session_search_v2` 写最终多行索引。

1. 对旧索引中的每个 `session_id`，用精确 `=` 检查 `sessions` 是否仍有对应记录。归档记录也算有效；已不存在的 493 个孤儿不复制（Archie 已选择清理并接受这会改变 BM25 统计）。
2. 对仍存在于 `sessions` 的旧索引会话，先把旧 `content` 按消息边界拆块复制到 `session_search_v2`，每会话一个事务；旧表继续服务查询。状态行记录迁移进度，服务重启后已复制的会话不重复处理。
3. 源 JSONL 缺失的会话把影子状态标 `source_missing=1`，保留复制来的旧内容。源 JSONL 存在的会话标 `needs_rebuild=1`，留待下节全量扫描。
4. 不存在于 `sessions` 的旧索引行不复制；因此切换时孤儿已从影子语料中排除。
5. 当所有源文件扫描任务都已处理（成功，或记录为待重试）后，在一个事务里：旧表改名为 legacy，影子表改名为 `session_search`，删除 legacy 表（含 FTS5 shadow tables），并将 `app_config.session_search.phase` 设为 `multi`。

迁移阶段查询始终走旧表；影子表和状态按会话事务持久化，服务重启后从未完成的会话继续。源文件扫描失败时，旧索引内容（若有）保留在影子表并标为待重试；扫描全部完成或记录失败状态后才切换。最后的改名、孤儿清理与阶段状态更新在同一个事务里完成。

### 首次完整重扫与切换

旧 `session_search` 没有记录每个会话的文件偏移。即使旧索引已有该会话的完整提取文本，也无法反推出当初读到了 JSONL 的哪个字节；**不能把迁移时的当前文件大小伪装成旧偏移**。

在 `migrating` 阶段，对源 JSONL 仍存在的会话从头流式扫描并写入影子表：包括旧索引已有但偏移未知的会话，以及从未索引过的会话。旧索引已有的行先复制到影子表作为 fallback；全量扫描成功后，在该会话事务中删除 fallback 块并写入新块与状态。旧索引已有但源文件缺失的会话保留 fallback 块并标 `source_missing=1`。全程旧 `session_search` 继续服务查询，直到全量扫描完成再原子切换。

单会话扫描时只把提取出的消息文本分块缓存（实测最大单行索引文本 14.2MB），不把原始 JSONL 整份读入内存。每个源文件以扫描开始时的大小为本轮上界，只解析完整 JSONL 行；该会话的新块和状态在一个事务里替换影子表里的 fallback 块。文件扫描期间增长的尾部由 watcher 标记，切换后从已提交 offset 增量追上。若扫描失败，影子表保留旧索引块（若有）并标记待重试；不因单个文件错误丢数据。

当前数据快照（2026-12-01）：219 个已有索引且源文件仍在的会话约 6.1GB；433 个未索引但文件存在的会话约 1.1GB。首次完整重扫共 **652 个文件、约 7.1GB**。Archie 已选择首次完整重扫；后台串行执行，旧搜索在此期间继续可用，但会有一次性读盘/CPU 负载。全部扫描任务处理（成功或记录为待重试）后，才原子切换到 `multi`；切换时清理孤儿并接受其带来的 BM25 统计变化。

源文件已被 provider 清理但 `sessions` 行仍存在的既有索引保留为 `source_missing`；对应的内容仍参与 BM25 统计。孤儿则只指 `sessions` 行已不存在的 session_id，切换时删除。

### 后续启动时的对账

`multi` 阶段每次启动都在后台串行对账，不阻塞 `server.listen`，并与 watcher 更新共用队列：

1. 对 `sessions` 中存在状态、源文件存在且 `stat.size < read_offset` 的会话，完整扫描到 staging，成功后原子替换该会话块。
2. 对源文件存在且 `size > read_offset` 的会话，从 offset 增量读取。
3. 对源文件存在但没有索引状态的会话，完整扫描后加入索引。
4. 源文件缺失但 `sessions` 行仍存在时保留旧块并标 `source_missing`；删除 `sessions` 行时清理对应的孤儿块与状态。

搜索与重扫都包含归档会话，因为现有搜索不滤 `isArchived`。实现必须查 `sessions` 全表，不能使用只返回活动会话的 `sessionsDb.getAllSessions()`。

## 不做

- 不改原始需求的范围：仍是 session 级召回、字面匹配、不做语义搜索。
- 不把 thinking 纳入索引（会改变搜索结果，属产品决策）。
- 不扩展到 Kimi / ZCode / Cursor / Gemini / OpenCode——这几种 provider 的文件格式要各自适配与验证，另立需求。
- 不承诺索引体积的变化。调研中有「索引从约 2GB 降到约 320MB」的迹象，但两次测量条件不同，不作为验收依据。
- 不改搜索的前端与 API 形状（`GET /api/search/sessions` 的请求与响应不变）。

## 错误处理

| 情况 | 处理 |
|---|---|
| 增量读到的行不是合法 JSON | 跳过该行并计数；单次更新里坏行占比过高时回退全量重建 |
| 文件在全量/增量读取过程中被截断 | staging 不提交旧块；下次 stat 发现变小后重新全量处理 |
| jsonl 不存在但 `sessions` 行仍在 | 保留已有索引块、标记 `source_missing`；若该会话从未索引则不创建块 |
| 索引更新抛错 | 记录日志并保留状态行，下次变化时重试；不让一个会话的错误影响其它会话 |
| 结构迁移中途失败 | 整个事务回滚，阶段仍是 `single`，下次启动重做 |
| 行迁移期间服务重启 | 阶段仍是 `migrating`；已写入 `session_search_state` 的会话不重复处理，从没有状态行的会话继续 |
| FTS5 查询语法错误 | 维持现状：转义为短语，仍失败则返回空结果 |

### 查询延迟

为保持排序完全一致，**不截断候选会话**：先对所有 `MATCH` 命中的块批量取 instance offsets，再按会话精确计数和重算 BM25；HTTP 响应仍按现有 `limit`（默认 50、最大 200）截取。

真实数据副本实测：1084 个命中会话约 0.86s；32 个查询（含 `user`/`assistant` 等宽泛词）最大约 0.72s。目标是命中数不超过 1600 时查询 p99 < 1.5s。超过 1600 的情况目前本机语料未出现，实施时若达到需补量，不通过静默丢弃候选来降低延迟。

## 验收标准

1. **增量成本**：对一个 1.5GB 的会话追加一条消息后，索引更新只读新增部分及最后一条未完成行，不读取 `read_offset` 之前的内容；追加 1~2KB 文本的单会话写入 p99 < 100ms。
2. **不再卡顿与崩溃**：bootstrap 完成、有大会话持续写入时，API `/health` 连续 30 分钟 p99 < 100ms、无 >500ms 尖峰；进程内存不随时间持续增长。
3. **排序一致**：在清理孤儿后的同一批有效文档上，至少 32 个固定查询的会话集合相同；所有 BM25 分数差 > `1e-9` 的会话对相对次序相同；并列分数按 `session_id` 稳定排序。查询集覆盖中文、英文大小写、全角/Unicode 特殊字符、含空格输入和宽泛词。
4. **覆盖完整**：首次 bootstrap 完成后，所有 Claude/Codex 中「有 `jsonl_path` 且文件存在」的会话（包括归档）均有索引；sessions 表已不存在的 493 个孤儿不在 FTS 表中。源文件已被 provider 清理但 session 仍存在的既有索引保留为 `source_missing`。
5. **文件变化**：会话文件被追加、截断、删除后，索引回到本 spec 规定的状态（用临时文件验证，不动用户数据）；删除 JSONL 但 session 仍存在时保留旧索引，删除 session 行时清理孤儿。
6. **迁移**：旧单行表升级时，迁移中搜索走旧表；原子切换后无混合行结构；行迁移中断后重启能续迁；首次全量重扫中断后重启能继续。
7. Claude、Codex 两个同步器各有定向测试；`npm run typecheck`、`npm run build`、`git diff --check` 通过。
8. **查询延迟**：命中会话数 ≤ 1600 的查询，p99 < 1.5s；不以丢弃候选会话的方式截断排序。

## 已完成的排序验证

现有 `/search` 命令与侧栏搜索把整串输入（空格也包含在内）包成一个短语，每次查询只有一个短语。

隔离副本验证：清理孤儿后，对 32 个中文、英文大小写、全角/Unicode 特殊字符、含空格和宽泛查询，使用「多行 + SQLite query tokenizer + instance offset 连续序列计数 + FTS5 BM25 公式」重算。所有命中集合相同；所有 BM25 分数差大于 `1e-9` 的会话对次序相同；1084 个命中时约 0.86 秒。后续自动化测试应固化这组样例和规则。

BM25 数值差在 `1e-9` 内视为并列。旧 SQL 没有指定并列次序（依赖 FTS rowid）；新查询用 `session_id` 作稳定 tie-breaker。

## 风险

| 风险 | 应对 |
|---|---|
| 孤儿清理改变 BM25 统计母体 | Archie 已选择清理；验收时以清理孤儿后的有效语料为基线。只有数值分差 >1e-9 的严格次序必须相同，并用 session_id 稳定打破并列 |
| 查询需要重算，比现在慢 | 不截断候选；真实数据 1084 个命中约 0.86s，验收 8 设置 p99 目标 |
| 增量解析依赖 Claude Code 的 jsonl 行格式 | 行格式只在「提取消息文本」一处依赖，与现在相同；格式变化时表现为提取不到文本，可回退全量 |
| 首次升级后全量重扫 652 个文件（约 7.1GB）时读盘/CPU 增加 | Archie 已选择首次完整重扫；后台串行执行并与 watcher 更新合并；API 保持可用，单次扫描完成后才替换该会话块 |
| `instance` 词表对很大的表可能变慢 | 实施时在真实规模上量；过慢则改为维护每块的 term 计数表 |
| 每个会话的 token 数（`session_search_state.tokens`）与 FTS5 实际值漂移，会让排序偏差 | 增量写入时用 instance 词表按块 `COUNT(*)` 取真实 token 数累加，不用字符数估算；追平与全量重建时重新计算该会话的 `tokens` |
