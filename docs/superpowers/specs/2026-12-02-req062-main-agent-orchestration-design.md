# REQ-062 主 Agent 编排（Main Agent Orchestration）设计

- **日期**: 2026-12-02
- **状态**: spec（评审通过）
- **来源**: user:archie（Orca 截图对标，2026-12-02；REQ-061 会话派生树验收通过后推进）
- **依赖**: REQ-061 会话派生树（已合 main `5ac62ee0`，accepted）

## 背景与目标

REQ-061 落了派生树的「地基」：`parent_session_id` 落库、树 API、侧边栏树渲染、`POST /sessions/derive` 统一入口——但挂父的数据源是空的（A2A/kanban 只标 kind 不挂父）。本需求（062）补「脑」：**每个项目可绑定一个「主 Agent」会话，它获得三个编排 MCP 工具，能在聊天里派生 worker 子会话干活并收取结果**，worker 自然挂在派生树上（parent = 主 Agent）。

Orca 对标语义：主聊天管项目整体，子任务由派生的 Agent 具体执行。

### 决策记录（brainstorming 2026-12-02）

| 决策点 | 结论 |
|---|---|
| 主 Agent 身份 | 项目元数据绑定（projects 表加列），非树根推断 |
| 绑定入口 | 会话右键菜单「设为主 Agent」+ crown 徽标 |
| 删除行为 | 删主 Agent 会话 → 绑定自动解除，不阻塞删除 |
| worker 收尾 | 纯异步 + 轮询（`derive_worker` 立即返回，`worker_status`/`worker_collect` 查）；完成后主动唤醒主 Agent 留 REQ-063 |

## 数据模型

`projects` 表加一列（幂等迁移，`addColumnToTableIfNotExists` 模式；schema.ts 的 `PROJECTS_TABLE_SCHEMA_SQL` 同步加列供新装库）：

```sql
main_agent_session_id TEXT NULL
```

- 一个项目同时只有一个主 Agent；新绑定**替换**旧的（旧会话失去身份，不通知、不阻塞）
- 一个会话只能是一个项目的主 Agent：绑定时查 `main_agent_session_id = sessionId` 的其他项目行，存在则先解绑（置 NULL）+ `console.info`
- 绑定校验（repo 层 `setProjectMainAgent`）：会话必须存在；会话 `project_path` 必须与项目一致（主 Agent 管自己项目，跨项目绑定 403 语义 `PROJECT_AGENT_MISMATCH`）
- **删除断链**：`deleteSessionById`（REQ-061 已改事务）扩展一步：`UPDATE projects SET main_agent_session_id = NULL WHERE main_agent_session_id = ?`——项目回到无主状态，删除不阻塞

### repo 新方法

```typescript
// projects.db.ts
setProjectMainAgent(projectPath: string, sessionId: string | null): void
// 内部事务:① sessionId 非空时校验会话存在+project_path 一致(不一致抛 PROJECT_AGENT_MISMATCH);
// ② 解绑其他项目对该会话的占用;③ 绑定/解绑本项目。
getProjectByMainAgentSessionId(sessionId: string): ProjectRow | null
// orchestrator 身份校验用:sid → 项目行(含 main_agent_session_id 回查确认)。
```

## 绑定 API + UI

### API

`PUT /api/projects/:projectId/main-agent`（body: `{ "sessionId": "<id>" }`；解绑传 `{ "sessionId": null }`）

- 复用 projects 路由现有鉴权；`projectId` → 项目行 → `setProjectMainAgent`
- `/api/projects` 列表响应的项目对象带 `mainAgentSessionId`（`getProjectsWithSessions` 组装处加字段）

### UI（侧边栏）

- `SidebarSessionItem` 右键 ContextMenu 加一项：
  - 会话已是本项目主 Agent → 「取消主 Agent」
  - 不是 → 「设为主 Agent」（校验会话属于当前项目；跨项目会话不显示该项）
  - 已是**别的**项目的主 Agent → 直接抢绑（替换语义与后端一致，菜单项文案不变）
- 主 Agent 会话行常驻 crown 图标徽标（lucide `Crown`，放现有图标组，颜色用 primary）
- 右键菜单基建：REQ-051 已有（`ContextMenu` + `ContextMenuAction`），加一个 action 即可

## Orchestrator MCP server

### 模块与挂载

新模块 `server/modules/orchestrator/`：

```
orchestrator/
  index.ts            — barrel
  orchestrator.routes.ts — createOrchestratorMcpRouter(deps): Router（照 kanban/mcp.route.ts 工厂）
  worker.service.ts   — runWorker 后台运行 + workers 内存 Map + 状态机
  identity.ts         — sid → 项目行 → 是否主 Agent 校验（纯函数，可单测）
  tests/              — 身份校验 / 状态机 / 绑定 repo 单测
```

挂载（`server/index.js`，照 a2a 模式）：

```javascript
app.use('/api/mcp/orchestrator', createOrchestratorMcpRouter({ getProjectByMainAgentSessionId }));
```

loopback-only 与 MCP 协议处理照抄 kanban/mcp.route.ts（`SERVER_INFO`/tools list/jsonRpc helpers）。**不启动时全局自动注册到所有 provider**（区别于 a2a）——注入是按会话动态的（见身份校验），全局注册会把工具暴露给所有会话，靠 sid 校验兜底不如干脆不给。

### 三个工具

| 工具 | 入参 | 返回 |
|---|---|---|
| `derive_worker` | `prompt`（必填）、`provider?`（默认继承主 Agent 会话 provider）、`projectPath?`（默认主 Agent 项目路径，跨目录派生第一版**不允许**，报错） | `{ workerId, sessionId }`（workerId = 子会话 appSessionId，两者相同——树上可见的那条） |
| `worker_status` | `workerId` | `{ state: 'running'\|'completed'\|'failed', elapsedMs }`（未知 id 报 `WORKER_NOT_FOUND`） |
| `worker_collect` | `workerId` | completed → `{ state:'completed', text }`（filterOutbound 过滤）；running → `{ state:'running', partialText }`；failed → `{ state:'failed', error }` |

### 身份校验（关键设计）

MCP over HTTP 无会话身份头。**方案：注入 URL 携带 sid**：

1. `chat-websocket.service.ts` 的 `chat.send` 处理路径：查 `sessionsDb.getSessionById(sessionId)` 后，追加一步——`projectsDb.getProjectByMainAgentSessionId(sessionId)` 非空 → 往该次 spawn 的 `options.mcpServers` 注入：

```javascript
'planrla-orchestrator': { type: 'http', url: `http://127.0.0.1:${port}/api/mcp/orchestrator?sid=${encodeURIComponent(sessionId)}` }
```

2. `orchestrator.routes.ts` 每个工具入口：`validateMainAgent(sid)` —— `getProjectByMainAgentSessionId(sid)` 为 null（未绑定/已解绑/伪造）→ `error: 'not a main agent session'`
3. claude-sdk 已合并 `options.mcpServers`（L621），claude.provider 的 spawn options 透传链路在 Task 实施时核实（chat 路径 `chat-websocket.service` → `spawnFns.claude` → `claude-sdk.js`；kanban runner 已证明注入可行）

**威胁模型**：server loopback-only；sid 必须命中当前绑定关系才放行；伪造 sid 需要已能本机执行代码（等于已突破），不新增攻击面。工具重试时 sid 过期（会话被解绑）→ 校验失败，符合预期（身份实时校验，不缓存放行）。

## Worker 运行时

`worker.service.ts`：

```typescript
type WorkerRecord = {
  workerId: string;            // = 子会话 appSessionId
  parentSessionId: string;     // 主 Agent
  projectPath: string;
  provider: LLMProvider;
  state: 'running' | 'completed' | 'failed';
  text: string;                // 累计输出（completed 后 = 最终文本）
  error?: string;
  startedAt: number;
  finishedAt?: number;
};
const workers = new Map<string, WorkerRecord>(); // 内存，重启丢失（同 a2a tasks，已知限制）
```

`runWorker({ parentSessionId, projectPath, prompt, provider })` 流程（复用 A2A inbound 的链路模式；注意 `STUB_CONNECTION`/`PERMISSION_MODE` 是 a2a 模块私有常量，worker.service **自建同款**，不从 a2a import）：

1. `sessionsService.deriveSession({ provider, projectPath, parentSessionId, deriveKind: 'manual' })` —— **deriveKind 用 `'manual'`**（derive_kind 白名单 a2a/kanban/manual；orchestrator 派生语义上属主 Agent 手动编排，不加新枚举值，避免 061 白名单变更）
2. `chatRunRegistry.startRun({ appSessionId: workerId, provider, providerSessionId: null, connection: 自建 no-op stub connection, userId: null })`——锁冲突（worker 会话恰有活动 run，几乎不可能：新会话）→ 立即标 failed
3. `spawnFns[provider](prompt, { sessionId: undefined, cwd: projectPath, projectPath, permissionMode: 'bypassPermissions' }, writer)` —— **不 await**；`.catch` → 标 failed
4. writer 完成（`A2AInboundWriter` 的 complete/error 消息）→ 更新 `workers` 记录（text 累计、state 迁移）+ `chatRunRegistry.completeRun(workerId)` + `backgroundTaskRegistry` upsert/remove
5. `backgroundTaskRegistry`：新增 type `'orchestrator'`（照 `upsertA2A` 加 `upsertOrchestrator`；面板 subtitle `orchestrator · <provider>`）——worker 在后台任务面板可见、可手动停（stop → completeRun + 标 failed 'stopped by user'）
6. 项目路径预检：`fs.existsSync`（a2a 同款，报可读错误）

**worker 与树**：deriveSession 已落 parent（= 主 Agent），树上自动出现、状态点聚合自动工作（061 的 aggregateStatus），**零额外 UI**。

**超时**：第一版不主动超时（后台面板可见 + 可手动停），记录为已知限制，REQ-063 治理。

## 错误与边界

| 场景 | 行为 |
|---|---|
| 非主 Agent（或 sid 伪造/已解绑）调工具 | `error: not a main agent session` |
| `derive_worker` 跨项目路径 | 报错（第一版锁项目内） |
| 项目路径不存在 | 预检报可读错误 |
| worker spawn 失败 | state=failed + error，`worker_collect` 可取 |
| worker 长跑不结束 | 无主动超时（已知限制）；后台面板手动停 |
| server 重启 | workers Map 丢失，面板行消失；**树上子会话仍在**（已落库）；`worker_status` 对丢失 id 报 WORKER_NOT_FOUND |
| 解绑主 Agent | 在跑 worker 不受影响继续跑完；不能再派新的（身份校验失败） |
| 换绑新主 Agent | 旧主 Agent 立即失权（实时校验）；其已派 worker 继续跑 |
| 主 Agent 会话删除 | 绑定自动解除（deleteSessionById 事务内）；其 worker 继续跑完（parent 已断链升顶，树上仍可见） |

## 验收标准

1. 项目绑定主 Agent：右键菜单出现/切换/取消正确，行有 crown 徽标，`/api/projects` 带 `mainAgentSessionId`
2. 对主 Agent 说「派个 worker 执行 X」→ 其调 `derive_worker` 立即返回 workerId → 侧边栏树上子会话挂主 Agent 下 → 后台任务面板出现 orchestrator 行
3. `worker_status`/`worker_collect` running/completed/failed 三态正确；worker 完成后树上状态点聚合正确
4. 非主 Agent 会话调任一工具 → `not a main agent session`；普通会话 chat 不带 orchestrator MCP（零干扰）
5. 删主 Agent 会话 → 项目绑定自动解除；删 worker 子会话正常断链升顶（061 逻辑复用）
6. 换绑：旧主失权、新主可派；解绑：worker 继续跑完
7. `npm run typecheck` + 全量测试 + 新增单测（身份校验/runWorker 状态机/setProjectMainAgent repo）全绿

## 明确不做（本期 → REQ-063+）

- worker 完成主动唤醒主 Agent（注入消息触发其继续）→ REQ-063
- worker 主动超时治理 → REQ-063
- worker_list 工具（后台任务面板已有全量视图）、worker 详情面板
- 跨项目派生、主 Agent 全局（跨项目共享一个主）
- derive_kind 新枚举 'orchestrator'（用 'manual'）
