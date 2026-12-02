# REQ-063 员工代理（SDK Subagent 版）设计

- **日期**: 2026-12-02
- **状态**: spec（评审通过）
- **来源**: user:archie（REQ-062 方向修正后续；wanxiang 大管家/员工实践 + 开销讨论后裁决「走 SDK」）
- **依赖**: REQ-061 会话派生树（accepted）、REQ-062 主 Agent 绑定基建（superseded 但绑定/树/注入点保留复用）

## 背景与目标

REQ-062 的「主 Agent spawn 匿名临时 worker」被方向修正否决（wanxiang 实践是持久对等会话）；但**持久交互式 CLI 进程托管**也被否决（常驻开销 ~400MB/人实测不可接受，且进程托管方案被 Archie 评价「都不好」）。最终裁决：**走 Agent SDK**。

本设计定义「员工代理」：**有持久角色卡 + 持久上下文（resume 链）的 SDK subagent**。员工不是常驻进程（零常驻内存，跑时暂占，与普通 chat 同成本），也不是匿名一次性 worker（每号员工固定角色、跨轮记得自己干过什么）。

### 决策记录（brainstorming 2026-12-02）

| 决策点 | 结论 |
|---|---|
| 会话组组织 | 树形态：员工会话 parent=主 Agent，`derive_kind='manual'` 复用 REQ-061；员工聊天可正常打开看历史 |
| 进程生命周期 | 否决进程托管/半托管/不托管——走 SDK，按消息起停，零常驻 |
| 同名员工并发 | 第二次派工返回「忙」（per (project, agent) 内存锁） |
| 派工同步性 | 第一版 `dispatch_agent` 同步返回结果；异步+完成唤醒留 REQ-064 |
| 员工 provider | 仅 claude（`agents` 为 claude-sdk 特性）；其他 provider 明确报错 |
| REQ-062 orchestrator | 三工具与 workers Map 退役删除；后台面板 worker 卡片类型保留兼容 |

## 核心语义

```
用户 → 主 Agent（普通 planrla chat 会话，REQ-062 绑定）
         │  该轮 query() 注入:
         │  ① agents: { '1号员工': AgentDefinition, ... }   ← 名册编译
         │  ② team MCP (sid 身份，REQ-062 注入点复用)
         ▼
主 Agent 调 dispatch_agent({name:'1号员工', prompt:'做X'})
         │  server: 查名册 → query({prompt, options:{resume: 员工.provider_session_id}})
         ▼
员工 subagent 跑（transcript 落盘、挂树）→ 结果文本同步返回给主 Agent
         │  server: 更新 project_agents.provider_session_id = 新会话 id（resume 链推进）
         ▼
主 Agent 收到结果，继续对话
```

- **resume 链**：每号员工固定一条 provider 会话链，跨轮保留上下文（「上次干到哪」）——与 REQ-062 匿名 worker 的本质区别
- **零常驻**：`query()` 按消息起停；无 CLI 进程、无收件箱管道、无探活三件套

## 数据模型

```sql
CREATE TABLE IF NOT EXISTS project_agents (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    prompt TEXT NOT NULL,
    tools_json TEXT,
    model TEXT,
    provider_session_id TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (project_id, name)
);
CREATE INDEX IF NOT EXISTS idx_project_agents_project ON project_agents(project_id);
```

- 幂等迁移（`addColumnToTableIfNotExists` 不适用于建表——整表 `CREATE TABLE IF NOT EXISTS`，schema.ts 同步）
- `provider_session_id`：员工 resume 链锚点（SDK 的 provider-native 会话 id，非 app session id）；每次派工完成后更新
- 员工的**可见会话行**：首次派工时 `sessionsService.deriveSession`（parent=主 Agent，kind='manual'）建 app 会话行并 `assignProviderSessionId` 挂 provider id——树上可见、聊天可打开。同号员工后续轮次 resume 同一条链，**不新建行**

### CRUD API

`GET / POST / PUT / DELETE /api/projects/:projectId/agents`

- POST/PUT 校验：name 非空且项目内唯一；prompt 非空；tools_json 为字符串数组或 null；model 为 null 或字符串
- DELETE：若该员工 `provider_session_id` 非空，仅清名册行（员工会话行留树上，可手动删——照普通会话删除逻辑）

## team MCP（取代 orchestrator）

挂 `/api/mcp/team`（loopback-only + sid 身份校验，REQ-062 的 `validateMainAgent` 复用；主 Agent `chat.send` 动态注入点原样保留，URL 带 sid）。两工具：

| 工具 | 入参 | 语义 |
|---|---|---|
| `roster` | 无 | 返回项目名册 `[{name, description, model, busy, lastActivity}]`——大管家知道手下有谁 |
| `dispatch_agent` | `{name, prompt}` | ① 校验 sid 仍是项目主 Agent；② 查名册（无此人→报错列出可用名）；③ 并发锁检查（同 (project,name) 在跑→`AGENT_BUSY`）；④ `deriveSession`（首次）或复用既有员工会话链；⑤ `query({prompt, options:{resume, agents 不注入员工轮, maxTurns:200, permissionMode 沿用主 Agent 会话默认}})`；⑥ 收集完整回复文本（filterOutbound）同步返回；⑦ 更新 resume 锚 |

- `dispatch_agent` 的员工轮**不再注入 team MCP**（员工不能转派；`agents` 注入只发生在主 Agent 轮）
- 名册为空 → 注入层跳过（主 Agent 退化普通会话，零回归）

## REQ-062 组件退役

| 组件 | 处置 |
|---|---|
| `orchestrator.routes.ts`（derive_worker/worker_status/worker_collect） | 删除文件；`server/index.js` 挂载移除；chat-websocket 注入的 MCP 名从 `planrla-orchestrator` 改 `planrla-team`、URL 指向新路由 |
| `worker.service.ts`（workers Map/WorkerWriter/stopWorker） | 删除；`backgroundTaskRegistry.upsertOrchestrator`/`stopOrchestrator` deps 保留类型（兼容已存面板数据）但不再有生产者 |
| `orchestrator/identity.ts`（validateMainAgent） | 保留，被 team MCP 复用 |
| 员工停止 | 不再需要（同步跑完即停）；`abortSession` 链路保留给普通 chat |

## 并发与边界

| 场景 | 行为 |
|---|---|
| 同名员工并发派工 | 内存锁（Map<`${projectId}:${name}`, true>），第二调用 `AGENT_BUSY` |
| 派工不存在员工名 | 报错并列出名册可用名 |
| 非 claude 项目/主 Agent | `dispatch_agent` 明确报错（claude-only） |
| 名册空 | 注入层跳过，普通会话 |
| 员工跑飞 | `maxTurns: 200` SDK 原生截断 |
| 派工超时 | 第一版不设（REQ-064） |
| 员工 resume 链丢失（CLI 清理会话） | resume 失败 → 自动降级为新会话起跑 + console.warn（角色 prompt 仍在，损失上下文不损失角色） |
| 主 Agent 会话删除 | 绑定断链（REQ-062 逻辑）；名册行保留（项目级资产）；树上员工会话照 REQ-061 升顶 |

## UI（第一版最小）

- 项目设置区新增「员工代理」卡：名册列表（名字/描述/模型/最近活动）+ 新建/编辑/删除表单
- 主 Agent 聊天无新 UI（派工走工具调用，结果在对话流里）；树上员工会话照 REQ-061 呈现
- 员工忙状态：后台任务面板复用 worker 卡片形态（type `orchestrator` 保留），dispatch 期间 upsert running、完成转 completed——沿用 REQ-062 面板代码

## 验收标准

1. 项目建 2 名员工名册 → 主 Agent 聊天 `roster` 返回两人（名字/描述）
2. 「派 1 号做 X」→ `dispatch_agent` 同步返回结果文本；树上出现 1 号会话挂主 Agent 下
3. 「再派 1 号做 Y（涉及 X 的上下文）」→ resume 生效，回答体现对 X 的记忆（人工判断）
4. 名册为空项目 chat 行为与 main 现状一致（零回归）
5. 并发同名派工第二返回 `AGENT_BUSY`；删名册后 dispatch 报「无此人」
6. 真实链路验收（Archie 授权后）：真实 Claude 派工一轮 + 二轮记忆验证
7. `npm run typecheck` + 全量测试绿；REQ-062 退役组件无残留引用（typecheck 兜底）

## 明确不做（本期 → REQ-064+）

- 异步派工 + 完成唤醒主 Agent
- 派工超时治理
- 员工间直接通信（员工 A 派员工 B）
- 非 claude provider 的员工（等 SDK 或 CLI 对等能力）
- 员工名册的导入导出/模板库
