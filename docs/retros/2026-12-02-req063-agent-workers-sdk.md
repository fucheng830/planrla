# REQ-063 员工代理（SDK 版）实施回顾

- **日期**：2026-12-02
- **状态**：实施完成，待 Archie 验收（三道门已过；真实派工链路待授权）
- **分支**：`feat/req063-agent-workers`（worktree `req063-agent-workers`，未合并）
- **范围**：`project_agents` 名册、team MCP（roster/dispatch_agent）、SDK resume 链、orchestrator 退役、项目设置员工卡

## 交付

- 名册表 `project_agents`（UNIQUE(project_id,name)）+ repo + 项目 CRUD 四端点（重名 409）。
- `team` 模块：`roster.compile.ts`（名册→SDK agents，null 键省略）、`identity.ts`（自 orchestrator 迁入）、`dispatch.service.ts`（同步 query 循环+并发锁+resume 锚推进）、`team.routes.ts`（loopback-only MCP）。
- 主 Agent 轮注入：`planrla-team` MCP（URL 带 sid + `pm` 权限模式）+ `runtimeOptions.agents` 名册编译；名册空则跳过（零回归）。
- 员工会话挂树（`deriveSession` parent=主 Agent，kind='manual'），后续轮 resume 不新建行。
- orchestrator 三工具/workers Map/stopOrchestrator 全部退役；`upsertOrchestrator` 保留由 team 路由复用（面板 worker 卡兼容）。
- 项目设置 → agents → workers：列表/新建/编辑/删除，zh-CN+en i18n；name 编辑态只读（改名=新员工）。

## Task 6 代码复核修复（重要）

实施后复核发现三处偏差，均已修复（`4407b01f`）：

1. **角色卡没进派工 query**：dispatch 只传了 prompt+resume，名册的 `prompt`/`tools`/`model` 被丢——员工跑成无角色裸 Claude。修复：`agentRow` 带全角色卡，员工轮注入 SDK `agents` 单条目映射；**续轮 resume 同样重注入**（角色定义不随 transcript 持久化，SDK 文档明确 resume 时须传同一 agents 定义）。
2. **`mapCliOptionsToSDK` 剥掉 `agents`**：主 Agent 轮 `runtimeOptions.agents` 注入等于无效（sdkOptions 从零构建）。修复：显式透传。
3. **员工权限静默 bypass**：原实现硬编码 `permissionMode:'bypassPermissions'`，与 spec「沿用主 Agent 会话默认」矛盾。修复：chat 注入点把主 Agent 本轮生效权限模式编码进 MCP URL（`?pm=`），路由白名单校验后透传；缺失/非法时执行器兜底 `dontAsk`（拒绝未预批调用——员工轮无 writer/ws 可接权限请求，绝不静默放权）。主 Agent bypass → 员工 bypass（bypass 下 SDK 不走 canUseTool，行为一致）。

另有边界修复：resume 锚在但 app 会话行被删（用户手删树上员工会话）时，原实现会 `assignProviderSessionId('')` 空挂——现视为首轮重建行。

## 验证

- `npm run test`：560/560 PASS（新增 dispatch 6 例、team MCP 路由 6 例）。
- `npm run typecheck`、`npm run build`（14.8s，仅既有 CSS/Browserslist 警告）、`git diff --check` 全过。
- API 冒烟（临时库 + 3005 独立 server）：登录 → 建项目 → 名册 CRUD（重名 409、PUT 编辑生效）→ 主 Agent 绑定 → MCP initialize/tools_list/roster 返回两人（trained/busy/model 字段齐）→ 假 sid 拒 → WORKER_NOT_FOUND 列可用名 → 清理（解绑/删会话/删项目/停 server/清临时库与测试项目目录）。
- **真实派工链路（验收标准 6）待 Archie 授权**：一轮派工 + 二轮记忆验证。

## 经验与后续

- **SDK `agents` 的 resume 语义**：`resume: sessionId` 恢复的是 transcript 上下文，`agents` 角色定义是 per-query 的——续轮必须重传同一定义，否则员工失忆角色（上下文还在但人格/约束丢失）。
- **wrapper 层的 options 透传是隐形契约**：`mapCliOptionsToSDK` 这类"从零构建映射对象"的函数会静默剥掉未知键；给 `runtimeOptions` 加新 SDK 能力时必须同步改映射函数（已在 `claude-sdk.js` 注释标注）。
- **员工轮权限无 UI 可接**：SDK 在 headless/无回调时 default 模式会拒绝一切需审批调用——`dontAsk` 是语义正确的兜底；`bypassPermissions` 只应继承自主 Agent 的明确选择。
- **roster/名册 UI 用 `SettingsProject.name` 当 DB projectId**（与 MCP/skills 卡一致的既有映射），后续若 settings 工程改造需统一。
- i18n 键名直接用了 `workers.*`（顶层），避开与既有 `agents.*`（登录账户区）命名冲突。

## 真实链路验收（2026-12-02，Archie 授权后）

- **验收中发现并修复**（`9589db4d`）：主 Agent default 模式下 team MCP 两工具每轮弹权限确认并超时。修复：注入时把 `mcp__planrla-team__roster/dispatch_agent` 合并进 `toolsSettings.allowedTools`——注意 `mapCliOptionsToSDK` 只认 `toolsSettings` 通道，顶层 `allowedTools` 被忽略（本轮第二次踩「wrapper 通道」坑，同 mapCliOptionsToSDK 剥 `agents` 一族）。
- Round 1：`roster` 返回两名员工（model/trained/busy 齐）→ `dispatch_agent` 派 1号员工同步回收诗句「雁字裁云天作纸，霜林蘸日写秋声」；员工会话挂树（parent=主 Agent，derive_kind='manual'），历史 API 可打开。
- Round 2（二轮记忆）：resume 锚推进正确，两轮派工落在同一员工 transcript（42 行、2 个 user turn），员工答出自己诗句最后一字「声」。
- 有趣观察：未强制指定工具时主 Agent 自发用 SDK 原生 Agent tool（`agents` 注入生效，员工跑在 subagents 内嵌目录）——产品语义上两条路都通，但只有 `dispatch_agent` 有持久 resume 链。**已修**（`67a7dae6`）：编译名册时在每个员工 description 末尾自动追加「用 dispatch_agent 派我」引导，prompt 不受污染；用户无需手动改名册。
- 验收环境：临时库 + 3016 独立 server + 临时项目目录，全流程后已清理（server 停、库删、项目目录删）。

## 待办（验收后）

- Archie 授权后跑真实链路：绑定主 Agent →「roster 看看手下有谁，派 1 号写一句诗」→ 二轮记忆验证。
- 合并 main + worktree 清理按 finishing-a-development-branch 流程，待验收。
- main 仓库 spike 期临时材料（`tmp/req063-spike.md`、`tmp/req063-spike/`、`tmp/req063-socket-probe.py`）已于验收合并后清理（未入 git，tmp 目录 gitignore 内）；BACKLOG 无临时档链接残留。
