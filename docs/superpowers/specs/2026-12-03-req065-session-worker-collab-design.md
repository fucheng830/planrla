# REQ-065 Session-as-Worker 对等会话协作 + 看板任务真相源 设计

- **日期**: 2026-12-03
- **状态**: spec（brainstorming 设计经 Archie 逐节确认）
- **来源**: user:archie（REQ-063 名册模型交付后的方向裁决：员工应是真实 session 而非角色卡；要求对齐 Claude Code 原生 cross-session messaging 的发现+通信语义；一次做齐含异步唤醒、排队、多 provider、看板任务真相源）
- **依赖**: REQ-061 会话树（accepted）、REQ-062 主 Agent 绑定基建（superseded 但绑定/注入点复用）、REQ-063（accepted，dispatch 运行时与权限透传复用；名册部分退役）、REQ-020 A2A（handleTaskSend 内核复用）

## 背景与目标

REQ-063 把员工做成「设置表单里的角色卡 + 隐藏 resume 链」，Archie 裁决方向偏差：**员工应是真实 session**——树上可见、聊天可打开、有原生对话历史。主 Agent（root）是项目唯一根节点，拥有调度权：任意新建子 session、给子 session 发任务、跟进执行；要求实现 Claude Code 原生协作的**发现（find neighbors）与通信（send message）**机制，并做好这套体系的**规则与约束**。

同时把 wanxiang 项目实践中验证的 backlog 文档机制（`docs/plans/backlog.md`：唯一任务真相源、三档分类、裁决留痕）**产品化**进看板——看板从「任务派发流水」升级为「任务可视化真相源」。

### 决策记录（brainstorming 2026-12-03）

| 决策点 | 结论 |
|---|---|
| 架构路线 | **MCP 工具制**：主 Agent 轮注入 spawn_worker/list_peers/send_to_session 三工具，服务端新增 orchestrator 模块；不做自然语言意图解析 |
| worker 完成唤醒 | **服务端注入**：worker 干完自动向 root 注入结果消息并驱动新轮（无人值守闭环）；root 忙则唤醒消息排队 |
| REQ-063 名册 | **退役**：`project_agents` 表保留不删（旧数据兼容），名册 UI 卡与 roster/dispatch_agent 两工具删除 |
| 多 provider | worker 可为任意 provider（spawnFns 全家桶）；默认继承 root |
| 消息排队 | busy 入队顺序消费（worker_message_queue 表），不做 busy 即拒 |
| worktree 隔离 | **不做**（另行入池 REQ-066，todos.dev 式每任务 worktree） |
| 看板关系 | **看板=任务真相源**，与 worker 体系联动（同 REQ 交付）；kanban 旧 SDLC stage 流水保留不动 |
| 档位 | 三档制：随时可动 / 等条件 / 发版随车；完成移档留痕 |

## 核心模型

### 角色与权利（session-as-worker）

一个 session 就是一个员工。项目内会话分两类角色，靠现有字段判定，**零 schema 迁移**：

| 角色 | 判定 | 权利 |
|---|---|---|
| **root（主 Agent）** | `projects.main_agent_session_id` 绑定的会话 | 唯一根：spawn_worker、给本项目任何 worker 发消息、收完成唤醒、读写看板 |
| **worker（员工）** | `parent_session_id = root` 且 `derive_kind='manual'` | 只能干活：收消息、执行、回结果、被查询 |

### 约束（硬规则，工具入口逐一校验）

| 规则 | 行为 |
|---|---|
| 树深度 = 1 | worker 调 spawn_worker / send_to_session → 拒绝 `WORKER_NO_DISPATCH_RIGHTS` |
| root 唯一 | 沿用 REQ-062 绑定/解绑/删除断链 |
| 派生上限 | 每 root ≤ 8 个活跃（未归档）worker，超限 `WORKER_LIMIT_REACHED`（常量可配） |
| 消息大小 | 单条 ≤ 32KB，超限 `MESSAGE_TOO_LARGE` |
| 队列深度 | 每 worker ≤ 10 条排队，满 `QUEUE_FULL` |
| worker 资格 | send_to_session 目标必须是本项目 root 的直接子 worker（parent + 项目路径双校验） |
| 权限透传 | worker 轮权限沿用 `?pm=`（root bypass → bypass；否则 dontAsk） |
| 会话删除联动 | worker 会话被手动删除 → 其 queue 残留条目清理、worker_tasks 履历保留（历史记录）、root 绑定断链沿用 REQ-062 逻辑；root 删除 → 全部 worker 照 REQ-061 升顶为顶层会话，队列清理 |

**人格化（worker 三层身份）**：
1. **身份层**：`custom_name = spawn 命名`；每轮派工的系统提示词自动注入身份声明——「你是『{name}』，{project} 项目的员工，由主 Agent『{rootName}』调度。你只接受主 Agent 的任务，完成后报告结果。你的历史对话就是你的工作记录。」
2. **角色层**：`spawn_worker(prompt, tools?, model?)` 可选角色卡写入 `session_roles`，每轮派工注入（复用 REQ-063 验证的续轮重注入机制——SDK 角色定义不随 transcript 持久化）
3. **记忆层**：worker session 原生对话历史即记忆（resume 自然延续），用户随时打开看员工干过什么

## 数据模型

### 新表（三张，幂等 CREATE TABLE IF NOT EXISTS，schema.ts + migrations 同步）

```sql
-- worker 可选角色卡(spawn_worker 传了 prompt 才有行)
CREATE TABLE IF NOT EXISTS session_roles (
    session_id TEXT PRIMARY KEY,
    role_prompt TEXT NOT NULL,
    tools_json TEXT,
    model TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- worker 任务履历(派工一律落行;list_peers 联查;每 worker 保留最近 20 条滚动清理)
CREATE TABLE IF NOT EXISTS worker_tasks (
    task_id TEXT PRIMARY KEY,
    worker_session_id TEXT NOT NULL,
    root_session_id TEXT NOT NULL,
    message TEXT NOT NULL,
    result TEXT,
    state TEXT NOT NULL DEFAULT 'queued',   -- queued|running|completed|failed|timeout
    mode TEXT NOT NULL,                     -- sync|async
    started_at DATETIME,
    finished_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_worker_tasks_worker ON worker_tasks(worker_session_id, created_at DESC);

-- 消息排队(busy 入队,空闲按序消费)
CREATE TABLE IF NOT EXISTS worker_message_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_session_id TEXT NOT NULL,
    message TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'async',     -- 消费时按此 mode 执行
    enqueued_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    status TEXT NOT NULL DEFAULT 'pending'  -- pending|consuming|done
);
CREATE INDEX IF NOT EXISTS idx_wmq_target ON worker_message_queue(target_session_id, id);
```

### 看板真相源（复用 kanban 任务表或新表，plan 阶段定案）

现有 kanban 任务表（SDLC 流水）不动。真相源卡片需要：`lane`（ready/blocked/release-train 三档）、`verdicts`（裁决记录 JSON 数组：日期+裁决内容）、`session_ref`（溯源：root/worker session id）、`result_summary`（完成留痕）。倾向独立 `board_cards` 表（与 SDLC task 解耦，模型干净）；若 plan 勘察发现 kanban 表结构可平滑扩展则复用。

### 退役

- `project_agents` 表：保留不删（历史兼容）；`roster`/`dispatch_agent` MCP 工具删除；名册 UI 卡（AgentWorkersSection）移除
- REQ-063 的 `session_roles` 语义承接名册的角色卡职能

## 三个 MCP 工具（主 Agent 操作面）

team MCP（`/api/mcp/team`）改造：删 `roster`/`dispatch_agent`，新增三工具。URL `?sid=` 身份 + `?pm=` 权限透传沿用；每工具入口校验调用者是 root（worker 调用即 `WORKER_NO_DISPATCH_RIGHTS`）。

### ① spawn_worker(name, prompt?, provider?, model?, firstMessage?)

1. 校验：调用者是 root；活跃 worker 数 < 8；`name` 在项目内唯一（custom_name 撞车 → `WORKER_NAME_TAKEN`）
2. `deriveSession(parent=root, kind='manual')` 建行 → `custom_name = name` ——**立即可见于树**
3. `prompt`/`model`/`tools` 有值 → 写 `session_roles`
4. provider 缺省继承 root；白名单外报错
5. `firstMessage` 有值 → 立即走 send_to_session（sync/async 由调用方指定）
6. 返回 `{sessionId, name, provider}`

### ② list_peers()

返回本项目全部会话（root + workers）：

```json
[{
  "sessionId": "...", "name": "1号员工", "provider": "claude",
  "role": "root" | "worker",
  "busy": true,
  "currentTask":  { "message": "…(200字截断)", "startedAt": "...", "turnDurationMs": 45000, "taskId": "..." },
  "lastTask":     { "message": "…", "result": "…(500字截断)", "finishedAt": "...", "state": "completed|failed|timeout" },
  "queuedMessages": 2,
  "lastActivity": "..."
}]
```

实现：sessions 表（parent/kind 判角色）+ `worker_tasks` 联查（current=running 行、last=最近终态行）+ run 锁查 busy + queue 计数。

### ③ send_to_session(sessionId, message, mode = 'sync' | 'async')

- 目标校验：本项目 root 的直接子 worker（root 也可以给自己记笔记？**否**——root 只能给 worker 发）
- **sync**：复用 `handleTaskSend` 内核（startRun 抢锁 → spawnFn 以 provider-native id resume → A2AInboundWriter 收文本 → completeRun），阻塞返回结果；120s 超时转 timeout 语义（worker_tasks 落 timeout，worker 继续跑到自然完成）
- **async**：落 worker_tasks(running) 即返回 `{taskId}`；完成后服务端注入唤醒（第 3 节）
- worker 轮注入内容 = 身份声明 + session_roles 角色卡（若有）+ 任务消息；worker 轮不注入 team MCP（不能转派）
- 目标 busy（sync 或消费中）→ 入 `worker_message_queue`

## worker-orchestrator 模块（server/modules/team/orchestrator.ts）

worker 生命周期唯一管理者，四个职责：

### 队列消费
`tryDispatch(worker)`：worker 空闲且队列非空 → 出队首条（status=consuming）→ sync 或 async 执行。驱动点：入队时（worker 恰好空闲）、`completeRun` 完成钩子（上一条干完）。

### 完成唤醒
registry `completeRun` 后触发 orchestrator 的 `onWorkerFinished(appSessionId, summary)`：
1. 回写 worker_tasks（终态 + result 摘要 500 字截断）
2. 组装唤醒消息：「worker『1号员工』已完成『盘点资料』，结果：…(摘要)。可继续分派或追问。」
3. root 空闲 → 直接注入（`handleTaskSend` 同款管线，`metadata.source='worker-wakeup'`）驱动 root 新轮
4. root 忙 → 唤醒消息入 root 专属队列（与 worker 队列同表，target=root id），root 空闲后消费

### 崩溃恢复
worker_tasks/queue 全落库。server 重启时：running 状态的任务按 worker 的 provider_session_id 查 transcript 尾帧判定真实终态（completed/failed），不能臆断；queue 里 consuming 状态回滚为 pending 重新消费。root 侧唤醒队列同理。

### root 唤醒的驱动细节
- 唤醒注入走 A2A S3 分支同构管线（startRun 抢 root 锁 → spawnFn resume → writer 收文本）；root 的新轮产出**前端正常可见**（writer 桥接到 chat websocket 流——实现上用 `attachConnection` 把 root 的真连接挂回 run，或镜像 A2AInboundWriter 后由前端 chat.subscribe 拉取，plan 阶段定案，两条路都通）
- 唤醒消息带 `metadata.source='worker-wakeup'`：root 轮不注入 worker 唤醒工具（防递归），仅常规工具

## 看板 = 任务真相源（wanxiang backlog 产品化）

### 三档泳道 + 留痕

| 档 | 语义 | 完成行为 |
|---|---|---|
| 随时可动（ready） | 无外部条件 | → 执行中 → 待确认 → 完成留痕 |
| 等条件（blocked） | 外部依赖/需拍板；卡上必须写明「等什么」 | 条件满足（人工拖回或 root 改档）→ 随时可动 |
| 发版随车（release-train） | 下次发版一并执行 | 随发版批量完成留痕 |

完成**不删除**：卡片进「已完成（近 7 天）」区，带完成日期 + 提交号/结果摘要——wanxiang 的划线留痕文化。

### 富信息卡片

- 主题名、描述/修向、**裁决记录**（verdicts JSON：`[{date, verdict}]`，何时谁拍了什么板）、**会话溯源**（sessionRef → 点击跳 root/worker 会话）、大项专项可展开拆账（子卡列表）
- 卡片状态机：`待办(三档) → 执行中(worker 投影) → 待确认(result 在卡上) → 完成(留痕)`

### 与 worker 体系联动

- 「随时可动」卡一键派工：选 worker → `send_to_session(async)` → 卡实时显示「执行中 on 1号员工」（worker_tasks 投影）→ 完成自动落「待确认」
- root 可读写看板：team MCP 增 `board_read` / `board_update`（建卡/改档/记裁决）——大管家「拆分任务」自然落卡，闭环 todos.dev 式 Chief 体验
- 看板 UI 在现有 `@planrla/kanban` 面板新增「真相源」视图（与 SDLC 流水视图 tab 切换，SDLC 保留不动）

## UI 收口

| 位置 | 改动 |
|---|---|
| 侧边栏树 | worker 子会话带「员工」徽标（deriveKind=manual + parent=root 判定）；名字=spawn 命名 |
| 树上 worker 行 | 悬停/点击显示 currentTask/lastTask 摘要（worker_tasks 数据） |
| 看板 | 新增真相源视图（三档泳道+富卡+派工联动）；SDLC 视图保留 |
| 设置页 | 名册卡退役移除 |
| 通知 | worker 完成唤醒落 inbox（复用通知管道，可选） |

## 验收标准

1. 主 Agent 对话「新建一个员工叫 1号」→ 树上立即出现命名子会话（带员工徽标）
2. 「看看手下有谁」→ list_peers 返回全部 worker 含 currentTask/lastTask/queuedMessages
3. async 派工 → 立即返回 taskId；worker session 打开可见对话（人格注入生效：自称 1号员工）；完成 → root 自动收到唤醒并继续（无人值守）
4. sync 派工 → 阻塞返回结果文本
5. root 忙时再派 → 消息排队，空闲后按序消费
6. worker 调 spawn_worker/send_to_session → `WORKER_NO_DISPATCH_RIGHTS` 拒绝
7. 多 provider：spawn codex worker 并派工成功
8. worker 会话被用户手动删除 → 名单/list_peers 一致收缩；锚与履历随会话清理
9. 看板：建三档卡 → 一键派工联动 → 执行中投影 → 完成留痕（含裁决记录与溯源跳转）全链路
10. server 重启 → running 任务状态自愈（transcript 尾帧判定），队列恢复消费
11. `npm run typecheck` + 全量测试绿

## 明确不做（本期）

- worktree 隔离执行 / checkpoint 提交 / 冲突自查回合（REQ-066，todos.dev 式）
- 跨项目通信、worker 互派、孙节点（多层树）
- kanban 旧 SDLC stage 流水的改造
- root 之间通信
- worker 唤醒的去重/节流治理（单 worker 串行，天然无并发唤醒；多 worker 并发完成时唤醒消息按 root 队列顺序进，不做合并）
