# REQ-100 planrla 全面采用 Orca Bot 模式（Bot 身份层 + Worker/Worktree/Item 统一执行链）设计

- **日期**: 2026-12-07
- **状态**: spec（brainstorming 设计经 Archie 逐项确认）
- **来源**: user:Archie（2026-12-06 指令「现在考虑一下 项目完全采用Orca的bot模式 先梳理一下方案 Bot，讨论Bot 子Bot 项目 worker 实时链 这些的关系」→ 2026-12-07「现在推进这个方案开发」）
- **依赖**: REQ-061 会话派生树（accepted）、REQ-062 主 Agent 绑定基建（superseded，绑定/注入点复用）、REQ-065 Session-as-Worker 协作 + board_cards 任务真相源（accepted）、REQ-065b 侧边栏团队树（accepted）、REQ-066 Needs-you 队列（review）、Kanban worktree 基建（worktree-setup/git-worktree/acceptance/delivery，released）

## 背景与目标

Archie 要求 planrla 全面采用 Orca 的 Bot 模式。Orca 的核心语义：**身份与会话分离**——Bot 是持久身份（人格/记忆/职责跨会话延续），Chat/Worker 只是它的工作窗口；一切承诺进 Item（任务池），needs-you 等待 owner 拍板，实时链全部事件驱动。

planrla 已有的资产（**全部复用，不重造**）：REQ-065 的项目 root/worker 调度（spawn_worker/list_peers/send_to_session/排队/完成唤醒）、REQ-061 会话树、REQ-062 的 projects.main_agent_session_id 绑定、Kanban 的 Git worktree 创建/清理/验收合并/交付文档全套、REQ-066 needs-you 内存 registry。

**缺口只有两个**：
1. **Bot 身份层**——员工/root 的人格靠 spawn prompt，无持久身份与记忆（「明天还在」的身份不存在）
2. **统一执行 Item 链**——board_cards、worker_tasks、needs-you（内存）、worktree 各自为政，没有形成一条可审计可恢复的任务执行链

### 决策记录（brainstorming 2026-12-07，Archie 逐项裁决）

| 决策点 | Archie 裁决 |
|---|---|
| 总架构 | **A：文件真相源 + DB 关联**——`~/.planrla/bots/<id>/` 存 SOUL.md/MEMORY.md/bot.json；DB 只存索引、项目绑定、session 关联 |
| 记忆写入策略 | **Bot 提议、owner 确认**——Bot 可提出记忆增删/改，owner 批准后原子写入并留审计；SOUL 始终 owner 管理 |
| 记忆作用域 | **Bot MEMORY 跨项目共享**（不分层；项目授权独立：Bot 绑定项目才获得该项目的 session/工具） |
| 子 Bot 持久身份 | **不做**——「只用临时 Worker」：员工沿用 REQ-065 session-as-worker，不建全局员工名册；Bot 身份层只覆盖项目 root 管家 |
| Worker session 语义 | **每 Item 新建并保留历史**——完成后不再接新任务，作为只读工作记录 |
| Worktree 策略 | **代码任务必隔离**——代码变更任务自动建独立 worktree；只读研究不建；未验收/冲突保留，验收合并/关闭后清理 |
| Item 真相源 | **board_cards 演进为唯一执行 Item**——worker_tasks 记录每次执行；BACKLOG 继续只管需求 SSOT；旧 Kanban/SDLC tasks 不再接新执行任务 |
| 实时链与恢复 | **DB 为真相源，WS 只做即时通知**——重连/重启后按 Item/Worker 记录重拉；queued/running/needs-you 重启恢复；未验收不自动删 worktree |
| 旧项目接入 | **逐项目显式绑定**——owner 在项目设置里绑定 root session ↔ Bot；未绑定项目行为不变，不批量迁移 |
| 事件自动化 | **最后一期**——建立在持久 Item/Worker 事件链上，接 cron/Git/文件事件触发 |

## 核心模型

```
项目（工作区，权限/资源边界）
├─ 绑定一个 root Bot（项目管家）
│  └─ 项目的 root session（REQ-062 绑定不变，session ↔ bot 关联）
├─ 临时 Worker（REQ-065 调度不变，无持久身份）
│  └─ 每 Item 一个 Worker session（留历史，不跨 Item 复用）
└─ Item（board_cards 演进：执行真相源）
   └─ Worker 执行（worker_tasks）+ Worktree（代码任务）+ needs-you（持久化）
```

角色边界：
- **Bot = 身份**：名称/职责/SOUL/已批准 MEMORY/默认 provider·model/技能引用；root/child 是项目角色不写死在身份上（本期 child Bot 不存在）
- **Session = 窗口**：承载一次 Bot 在特定项目里的对话上下文与原生历史；`sessions.bot_id` 关联（新列，可空）
- **Worker = 执行实例**：一次 Item 派工；关联执行记录 + worktree；完成后 Worker 终结，历史保留
- **Item = 执行真相**：谁负责/正在做什么/等谁/交付了什么；BACKLOG 管「为什么做」不与执行表混层
- **实时链**：Item 建立/派工 → Worker session 开工 → worktree 隔离 → 状态实时回流 → needs-you 进 owner 队列 → 应答继续 → review/验收合并 → Item done + 唤醒 root

## 分期（每期独立可验收、独立发版）

### 第一期：Bot 身份与记忆

**目录与数据模型**

```
~/.planrla/bots/<bot-id>/
├─ bot.json      # { id, name, description, defaultProvider, defaultModel, skills: [...], createdAt }
├─ SOUL.md       # 人格/职责（owner 管理，Bot 只读）
└─ MEMORY.md     # 长期记忆（Bot 提议、owner 批准后写入；跨项目共享）
```

- `bot_id`：uuid；目录名即 id（与文件名一致性校验）
- DB 新表 `bots`（索引镜像：id/name/defaultProvider/defaultModel/createdAt——**不存人格内容**，内容唯一真相在文件）
- DB 新表 `bot_memory_audit`（提议/批准审计：bot_id/kind(proposed|approved|rejected)/content/origin_project_id/decided_at）
- `sessions` 加列 `bot_id TEXT`（可空，迁移幂等）
- DB 新表 `project_bot_bindings`（project_id + bot_id + role='root' + bound_at；一项目一 root Bot；替代/兼容现有 main_agent_session_id——绑定关系：项目 → root Bot → root session，三层都有记录）

**记忆审批流**

1. Bot 在会话中调 team MCP 新工具 `memory_propose`（content, rationale）
2. 服务端落 `bot_memory_audit`（status=proposed，记录 origin_project_id）
3. 前端项目设置/侧边栏出现待批准标记（复用 needs-you 通知形态）
4. owner 批准 → 原子写入 `MEMORY.md`（追加一行，格式照 Orca 惯例「- 日期 内容 · from: 项目名」）+ audit 置 approved
5. 拒绝 → audit 置 rejected；**MEMORY.md 永远只有 owner 批准过的行**（Bot 提议的直接落盘是禁止的）

**身份注入**

- root session 关联 Bot 后，每轮 query 的 system context 注入：`SOUL.md` 全文 + `MEMORY.md` 全文（两者都不大，不做检索；后续量大再考虑摘要）
- 注入位置：claude-sdk.js 的 systemPrompt 通道（preset 'claude_code' 保留——项目 CLAUDE.md 继续由 SDK 原生加载，Bot 身份与项目 CLAUDE.md 并存）
- **每轮注入**（不依赖 transcript 持久化）——照 REQ-063 验证的「续轮重注入」机制
- 非关联会话、非 claude provider 会话零变化（注入层守卫）

**绑定与 UI**

- 项目设置新增「Bot 绑定」卡：列出全局 Bots（新建/编辑 bot.json 的表单）、绑定/解绑 root Bot
- 绑定动作：选 Bot + 现有 root session（或先绑定 main_agent_session_id 再绑 Bot）→ 写 `project_bot_bindings` + `sessions.bot_id`
- 侧边栏团队树 root 节点显示 Bot 徽标（复用 REQ-065b 色块头像）
- REST：`GET/POST/PUT/DELETE /api/bots`（CRUD bot.json + bots 表）、`POST /api/projects/:id/bot-binding`、`GET /api/bots/:id/memory-audit`、`POST /api/bots/:id/memory-approve/:auditId | memory-reject/:auditId`

**迁移与兼容**

- 无既有 Bot：全新能力，无迁移负担
- `sessions.bot_id` 为空 = 现状行为（不注入）；逐项目显式绑定，绝不批量
- team MCP 工具 `spawn_worker` 等五工具行为不变（Worker 人格仍走 spawn prompt——本期不给 Worker Bot 身份）

### 第二期：Item / Worker / Worktree 统一执行链

**board_cards 演进（执行 Item）**

```sql
ALTER TABLE board_cards ADD COLUMN created_by TEXT;        -- root session id（溯源已有 session_ref，保留）
ALTER TABLE board_cards ADD COLUMN needs_attention TEXT;   -- 'needs-you' | 'review' | 'conflict' | null（看板醒目态）
ALTER TABLE worker_tasks ADD COLUMN board_card_id TEXT;    -- 执行记录挂 Item
ALTER TABLE worker_tasks ADD COLUMN worktree_path TEXT;    -- 本次执行的工作区
ALTER TABLE worker_tasks ADD COLUMN worktree_branch TEXT;
ALTER TABLE worker_tasks ADD COLUMN accepted_at TEXT;      -- 验收合并时间（留痕）
```

- 派工联动升级：TruthBoard 卡片「派工」→ 复用 `send_to_session(async)`；同时若判定为代码任务（root 派工时声明 `codeChange: true`，或 Bot 在派工参数里说明）→ 先 `ensureWorktree`（复用 kanban worktree-setup，branch 前缀 `worker/<cardId>`）再 spawn Worker session，worktree 信息写入 worker_tasks
- Worker session 与 worker_tasks 一一对应；`worker_tasks.board_card_id` 挂回 Item；卡片执行中态显示 worker + worktree branch
- **Worktree 生命周期**：创建（代码任务派工）→ 保留（running/needs-you/review/返工/conflict 全程）→ 清理（验收合并成功 no-ff，或 Item 关闭）；验收合并复用 kanban acceptance 模块（合并目标=项目主仓当前分支，约束同现有：只有已交付任务能验收合并、主仓 dirty 拦截）
- 完成链：worker 完成 → worker_tasks 终态 + board_cards 置 review + needs_attention='review' → root 唤醒（现有 onWorkerFinished）→ owner 看板验收（合并 or 返工）→ accepted_at 落库 + worktree 清理 + Item done 留痕
- 冲突语义：验收合并 git 冲突 → needs_attention='conflict'，worktree 保留，卡片提示需人工处理（root 可派返工或 owner 手动解决）

**Worker session 一次性语义**

- 现 REQ-065 Worker 可持续收消息（多任务复用同一 session）。本期起：**派工目标 Worker = 每 Item 新建**；TruthBoard 派工不再选已有 worker，而是「新建执行」（名字默认 `Item 标题-短id`）
- 已有多任务复用路径（send_to_session 直接指定已有 worker）保留给 root 的自由对话式派工（约束不变），仅看板派工走一 Item 一 Worker

### 第三期：Needs-you 持久化 + 事件自动化

- `needs_you_requests` 表（request_id/worker_session_id/root_session_id/board_card_id/kind(permission|question)/payload_json/status(pending|answered|timeout)/created_at/answered_at）——内存 registry 变缓存层，重启恢复
- 现有 needs-you 链路（deliver 挂起 → onNeedsYou → root 转达 → 应答回流）加持久化落点与恢复扫描；UI 徽标计数改查表
- 事件自动化：`automation_rules` 表（项目 + 触发器[cron|git-push|file-change] + 过滤条件 + 动作[派工建 Item|唤醒 root]）——基于 Item/Worker 事件链追加，cron 复用现有 scheduler 基建；git-push/file-change 触发器接 chokidar/简单轮询（plan 阶段定案）
- 本期详细设计在二期交付后再补 spec 附录（此处只锁方向与表骨架）

## 错误处理与边界

| 场景 | 行为 |
|---|---|
| bot.json 损坏/缺失 | Bots 列表跳过该目录并告警；关联 session 退化不注入（fail-safe） |
| SOUL/MEMORY 读取失败 | 注入层跳过 + console.warn，不阻断会话 |
| Bot 目录被手动删除 | DB 索引残留 → 绑定失效告警，session 退化现状行为 |
| memory_propose 越权（Worker 调用） | 拒绝（仅 root Bot session 可提议） |
| worktree 创建失败 | 派工降级：无 worktree 继续执行 + 卡片标记（照 kanban 惯例不硬失败） |
| 验收合并失败（冲突/dirty） | needs_attention='conflict'，worktree 保留，不自动重试 |
| server 重启 | 二期：worker_tasks running 状态按 transcript 尾帧自愈（照 REQ-065 recover 逻辑）；三期：needs_you_requests pending 恢复扫描 |
| 双写一致性 | bot.json 与 bots 表：文件为准，表仅索引；审计表只增不改 |

## 测试策略

- 单元：bots 目录扫描/解析、绑定关系、注入内容拼装、memory 审批状态机、board_cards/worker_tasks 新列迁移幂等、worktree 生命周期状态转移
- 集成：team MCP memory_propose 全链（提议→批准→MEMORY.md 落盘行）、看板派工→worktree 创建→完成→验收合并→清理全链（临时 git 仓）
- 回归：未绑定 Bot 的会话 prompt 内容零变化（快照断言）；REQ-065 五工具行为不变；现有 630+ 测试基线
- 实机：绑定一个真实 Bot 到 repo-restored root session，验证人格注入 + 记忆提议审批

## 验收标准（第一期）

1. `~/.planrla/bots/` 新建 Bot（UI 表单 + 文件落盘一致）；项目设置绑定 root Bot → root session 关联
2. 绑定后 root 会话每轮注入 SOUL + 已批准 MEMORY（对话里 Bot 自称其身份）
3. Bot 调 memory_propose → 项目界面出现待批准 → owner 批准 → MEMORY.md 出现该行 + 审计可查；拒绝同理
4. 未绑定项目（其他全部）行为与 main 现状一致（零回归断言）
5. worker/普通会话调 memory_propose 被拒
6. `npm run typecheck` + 全量测试绿

## 明确不做（本期全范围）

- 持久子 Bot / 全局员工名册（Archie 裁决只用临时 Worker）
- Bot 记忆分层（全局/项目分作用域）——按裁决 MEMORY 跨项目共享
- Bot 技能目录的运行时挂载（bot.json 的 skills 引用先只存储展示）
- 跨项目 Bot 通信、Bot 市场/导入导出
- 自动记忆写入（无 owner 批准的任何 MEMORY 变更）
- Worker Bot 身份（session_roles 角色卡照旧，不迁 Bot）
- 三期事件触发器在本期实现（只锁表骨架方向）

## 与历史 REQ 的关系

- REQ-062 的「临时 worker spawn」语义曾被 REQ-063/065 迭代取代；本 REQ 的 Worker 执行链建立在 REQ-065 之上，不复活 062 的匿名 worker 概念
- REQ-063 的 project_agents 名册与 session_roles 角色卡保留兼容不动（存量数据继续有效）
- REQ-066 的内存 needs-you registry 在三期升级为持久化，链路语义不变
