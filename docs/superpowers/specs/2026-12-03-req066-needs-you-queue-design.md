# REQ-066 Worker Needs-you 队列（权限请求/提问挂起-应答闭环）设计

- **日期**: 2026-12-03
- **状态**: spec v1.1 定稿（开放问题五项已全部定案，Archie 2026-12-03 拍板「全部按推荐来」）
- **来源**: user:archie（REQ-065 交付后 dontAsk 一律拒绝的卡死风险；竞品研究确认 Needs-you 就地应答为三家共同核心）
- **依赖**: REQ-065 session-as-worker（accepted，orchestrator/deliver/队列/唤醒链路全复用）、REQ-065b 侧边栏团队树（accepted，徽标槽位本期切真实 needs-you 数）

## 背景与目标

REQ-065 交付后，worker 轮权限沿用 `?pm=` 透传，缺省 `dontAsk`（`server/modules/team/deliver.ts:74`）。SDK 的 `dontAsk` 语义是「未预授权一律直接 deny，无交互提示」——worker 遇到 Bash/写文件等需审批操作时被静默拒绝，任务半途失败，root 只能事后收一条 failed 唤醒；用户全程无感知、无法介入。竞品调研（`docs/product/2026-12-03-agent-ide-competition-research.md`）确认 Needs-you 就地应答是 Mira（Turn Island 落卡就地答）/Orca（Needs You 看板列）/Codeon（授权卡）三家共同核心，也是星尘「1待」徽标的数据源——planrla 当前最大差距。

**目标**：worker 的权限请求/向用户提问不再静默拒绝，而是作为 needs-you 事件**挂起等待**：①徽标实时可见（REQ-065b 槽位切真实数）②用户可在三处就地应答（worker 会话横幅/消息盒子/总览）③应答回传 worker，同一轮继续执行 ④root 同步知情（复用完成唤醒链路投递通知）。

### 现状链路核实（2026-12-03，代码级）

- `claude-sdk.js:697` 每轮注册 `canUseTool` 回调，其中已实现完整审批管道：发 `permission_request` → `waitForToolApproval` 挂起 → `resolveToolApproval`（前端 `chat.permission-response` WS 触发）→ 返回 allow/deny。**`default` 权限模式下这条管道直接可用**；`dontAsk`/`bypassPermissions`/`auto` 模式下 SDK 在 permission-mode 步骤短路，canUseTool 不被调用。
- 非交互工具审批默认 55s 超时（`TOOL_APPROVAL_TIMEOUT_MS`），交互工具（AskUserQuestion/ExitPlanMode）`timeoutMs=0` 无限等。
- worker 的审批事件当前会进 `pendingChatApprovals` + 广播 `chat-approval-updated`（`exposeChatApproval: options.emitHookEvents !== true`，deliver 路径未设 emitHookEvents → 恒 true）——**消息盒子/总览的前端审批卡与应答链已存在**，只是 dontAsk 下永远不会有事件产生。
- `deliverToSession` 传给 spawnFn 的 writer 是 `A2AInboundWriter`：只收集 assistant 文本，`permission_request`/`permission_cancelled` 事件落在 `send()` 尾部被静默丢弃，也不进 chat-run registry 的事件缓冲——worker 会话页前端即使订阅也看不到实时审批。
- worker 轮 run 在 registry 中（STUB_CONNECTION 启动），`chat.subscribe` 的 `attachConnection`（`chat-websocket.service.ts:232`）通用逻辑可把前端 ws 挂回 run——事件一旦走 run.writer 就能实时到达前端。
- 顺手发现的存量缺陷：`chat-websocket.service.ts:129` 的 `TEAM_MCP_TOOLS` 白名单还是 REQ-063 退役前的 `roster`/`dispatch_agent`，REQ-065 五工具（spawn_worker 等）均不在白名单——root 轮非 bypass 时 team 工具仍会弹审批框。随本 REQ 一并修正。

## 方案取舍（AGENTS.md：列 2-3 案再选型）

| 方案 | 机制 | 优点 | 缺点 | 结论 |
|---|---|---|---|---|
| **A. 挂起式（复用 canUseTool 管道）** | worker 轮权限缺省从 dontAsk 切 `default`；canUseTool 挂起等待；审批事件经 writer 转发进 registry；应答走既有 `chat.permission-response` | 零新协议；前端三处 UI（横幅/消息盒子/总览）+ 应答链全部复用既有实现；worker 同一轮继续，上下文不丢；与 Mira/Orca/Codeon 的挂起语义一致 | 需解决审批等待与 deliver 业务超时的冲突；SDK 侧 stream-close 超时需验证 | **选此** |
| B. 拒绝-转达-重派 | 维持 dontAsk；拒绝 message 附请求内容；worker 失败 → root 唤醒转达 → 用户答 → root 把答案 send_to_session 给 worker 新一轮 | 不动超时逻辑 | worker 一轮作废、上下文按失败处理；体验是「失败-重试」不是「挂起-继续」；三家竞品均不这么做 | 弃 |
| C. `permissionPromptToolName` MCP 工具 | SDK 原生选项：权限请求路由到指定 MCP 工具，服务端挂起 HTTP 等应答 | 完全 SDK 原生，不经 writer | 与现有 waitForToolApproval/pendingChatApprovals/chat.permission-response 全不兼容，前端三处 UI 全要新做；HTTP 长挂起有超时风险；引入第二套审批通道 | 弃 |

**决策记录**：

| 决策点 | 结论 |
|---|---|
| 捕获机制 | 方案 A：worker 轮权限缺省 `default`，canUseTool 管道挂起等待（SDK 0.3.165 实测类型：PermissionMode 含 default/dontAsk） |
| 权限矩阵 | root bypass → worker bypass（不变）；显式 `pm=dontAsk` → 仍直拒（逃生舱保留）；其余（含缺省）→ worker `default` + needs-you 挂起 |
| needs-you 存储 | **内存 registry（orchestrator 层，app session 维度）**，不建表——server 重启时 worker 轮（SDK query）本就中断，持久行必成孤儿；audit 诉求由 transcript/worker_tasks 履历承接（见「数据模型」） |
| root 知情 | 复用完成唤醒链路：needs-you 事件向 root 投递通知消息（root 忙则入 root 队列）；root 轮收到后在输出中可提醒用户，但**用户应答不依赖 root**（直接回 worker 挂起点） |
| 应答 API | 复用 `chat.permission-response` WS + `resolveToolApproval`（按 requestId，session 无关） |
| 徽标数据源 | worker-summaries 端点新增 `needsYouCount`，前端槽位从 queued 数切 needs-you 数 |
| 非 Claude provider | 第一期不接（codex 的 approvalPolicy 无审批事件回调、kimi/gemini 同理），维持 dontAsk 现状——已定案（决策记录 C） |

## 核心模型

「Needs-you」= worker 轮内一次**挂起中的审批等待**。生命周期：

```
worker SDK query (permissionMode=default)
  └─ canUseTool(toolName, input)                      [claude-sdk.js 既有]
      ├─ ws.send(permission_request)                  [ws = WorkerRunWriter, 本 REQ 新增]
      │    ├─ 转发 run.writer → registry 事件缓冲/attach 后实时到前端
      │    └─ onNeedsYou(appSessionId, {requestId, toolName, input})  [deliver 注入]
      ├─ waitForToolApproval(requestId)               [既有; exposeChatApproval=true
      │    → pendingChatApprovals + chat-approval-updated 广播]        → 消息盒子/总览
      └─ (挂起; deliver 业务超时暂停计时)
orchestrator.onNeedsYou:
  ├─ 内存 registry 记 pending(appSessionId → request 列表)   → 徽标数据源
  └─ root 空闲 → notifyRoot(needs-you 摘要); root 忙 → 入 root 队列(worker_message_queue target=root)
用户应答(三处任一):
  chat.permission-response {requestId, allow, updatedInput?}   [既有 WS 协议]
    → resolveToolApproval → canUseTool 返回 allow/deny → SDK 同轮继续
    → 恢复业务超时; registry 移除; 徽标归零
```

worker 提问（AskUserQuestion）走同一条管道：default 模式下 canUseTool 的 `requiresInteraction` 分支天然处理（`timeoutMs=0` 无限等待，前端 `AskUserQuestionPanel` 专用渲染，选项经 `updatedInput.answers` 回传）——无需专门逻辑。

## 技术方案

### ① 捕获：worker 轮权限矩阵 + WorkerRunWriter

**deliver.ts** 权限三态（替换现行二元判断）：

```ts
const permissionMode = input.pm === 'bypassPermissions' ? 'bypassPermissions'
  : input.pm === 'dontAsk' ? 'dontAsk'
  : 'default';   // needs-you 捕获（缺省/acceptEdits/plan/auto 归一）
```

**WorkerRunWriter**（`A2AInboundWriter` 子类或带回调扩展，新文件 `server/modules/team/worker-run-writer.ts`）：`send()` 遇 `kind === 'permission_request' | 'permission_cancelled'` 时转发给注入的 `forward` 回调（deliverToSession 里绑 `run.writer.send`），其余事件走 A2AInboundWriter 既有行为（文本收集/等完成/超时）。**不改 claude-sdk.js 的 canUseTool 主逻辑**——它发的 `ws.send(permission_request)` 落到 WorkerRunWriter 即被路由。

**审批等待超时**：
- claude-sdk.js 一处小改：canUseTool 的非交互工具默认 55s 超时改为可注入——`options.permissionApprovalTimeoutMs`（仅 deliver 路径传大值，默认 24h 对齐 kanban `interactiveHookTimeoutSec`；chat 路径不传，行为不变）。
- deliverToSession 的 `waitComplete(120s)` 业务超时在审批挂起期间**暂停计时**：WorkerRunWriter 收到 `permission_request` 时挂起/重启 writer 计时器为 needs-you 窗口（默认 24h，`PLANRLA_NEEDS_YOU_TIMEOUT_MS` 可配），应答回流（permission_cancelled 或后续文本帧）后恢复剩余业务窗口。实现细节（重置 vs 双计时器）plan 阶段定，验收只看行为。
- **超时语义（决策记录 D）**：needs-you 窗口耗尽按 deny 处理——canUseTool 返回 deny（message 注明「等待批准超时」），worker 同轮按拒绝继续；同时向 root 投递一条超时通知（复用 ③ 的通知链路），registry 移除 pending、徽标归零。

### ② 存储：内存 needs-you registry（不建表）

orchestrator 新增 `needsYou` 内存结构：`Map<appSessionId, Array<{requestId, toolName, inputPreview, receivedAt}>>`。增删点：onNeedsYou 挂起时插入、resolveToolApproval 应答后（writer 感知 `permission_cancelled`/超时）移除、worker 轮终态（completeRun）时清空该 session 的 pending。

**为什么不复用 worker_message_queue / 不建新表**：`worker_message_queue` 是「给目标 session 的入站指令 FIFO」（root→worker 派工、worker→root 唤醒），needs-you 是「worker 出站、等待用户应答的挂起请求」，方向与消费者都相反，塞进去会污染队列消费逻辑。新表（如 worker_needs_you）能保 audit，但 server 重启时挂起的 SDK query 必然死亡，行只能标孤儿——而 transcript 与 worker_tasks 履历已天然记录「问了什么、怎么答的、结果如何」。内存 registry 生命周期与 worker 轮严格一致，徽标/查询端点直接消费。**升级路径**：二期若要审计报表再落表，接口留 `listNeedsYou(appSessionId)` 单点。

### ③ root 知情：复用完成唤醒链路

`orchestrator.onNeedsYou(workerAppSessionId, summary)`：
1. registry 记 pending（②）。
2. 组装通知消息：「worker『1号员工』正在等待批准：工具 Bash，摘要：rm -rf node_modules…。请在员工会话页或消息盒子应答；你可以在回复中提醒用户。」root 空闲 → `notifyRoot` 直接驱动（`metadata.source='needs-you'`，root 轮不注入 team MCP 防递归，同 REQ-065 唤醒语义）；root 忙 → 入 root 队列（`worker_message_queue` target=root，既有持久化，重启恢复消费——「排队不丢」即指此）。
3. **入队去重**：root 队列中已有同 worker 的未消费 needs-you 通知时不重复入队（一个 worker 串行只挂一个请求，天然低频；跨 worker 各一条）——已定案：**每 needs-you 一条通知，不合并**（决策记录 B）。

### ④ 应答 API 与前端 UI

应答协议零新增：`chat.permission-response`（WS，`chat-websocket.service.ts:272` 既有 handler）按 requestId 解析，与 session 无关——worker 会话页横幅、消息盒子审批卡、总览页审批卡三处的应答按钮全部现成。需要做的是**让 worker 的审批事件到达这三处**：

| UI 位置 | 现状 | 本 REQ 改动 |
|---|---|---|
| worker 会话页横幅 | `chat.subscribe` ack 携带 `pendingPermissions`（registry run 的 providerSessionId → `getPendingApprovalsForSession`），PermissionRequestsBanner 渲染 | 零改动即工作（worker 轮 run 已在 registry；事件经 WorkerRunWriter 进缓冲后，实时帧与 reload 重放也可用） |
| 消息盒子（InboxPage） | `pendingChatApprovals` REST + `chat-approval-updated` 广播，`approval-<requestId>` 线程应答 | 零改动即工作（deliver 路径 `exposeChatApproval=true` 已成立） |
| 总览页（OverviewPage） | 同上数据源 | 零改动即工作 |
| 侧边栏徽标 | REQ-065b 槽位显示 `queuedMessages` | `worker-summaries` 端点加 `needsYouCount`（registry 查询）；前端 `WorkerSummaryShape` 加字段，槽位与 `workerDotKind` pending 态、`rootAggregateBadge` 的「M待」切 needs-you 数（`workerVisuals.ts` 纯函数改数据源） |
| root 会话 | — | root 收到 needs-you 通知消息（③），在其输出中转达（事后 REST 可见，REQ-065 现状） |

### ⑤ 回传 worker 继续

`resolveToolApproval` → `waitForToolApproval` 的 promise 结算 → canUseTool 返回 `{behavior: allow|deny, ...}`（allow 带用户选择时 `updatedInput.answers`）→ SDK 同一轮继续执行；拒绝时 deny message 送达 worker，模型自行调整（换路径/汇报放弃）。之后走 REQ-065 既有完成唤醒，无新增。

### 顺手修正

`chat-websocket.service.ts` `TEAM_MCP_TOOLS` 常量更新为 REQ-065 五工具名（`mcp__planrla-team__spawn_worker` 等）——现状白名单全是退役名，root 轮非 bypass 时 team 工具会误弹审批。

## 数据模型

**零 schema 迁移**。内存 registry 形状：

```ts
type NeedsYouEntry = {
  requestId: string;
  appSessionId: string;   // worker 的 app id（徽标查询键）
  rootSessionId: string;
  workerName: string;
  toolName: string;
  inputPreview: string;   // 200 字截断，filterOutbound 脱敏
  receivedAt: string;
};
// orchestrator.needsYou: Map<appSessionId, NeedsYouEntry[]>（一 worker 串行至多 1 条活跃，数组留余量）
```

`GET /api/providers/sessions/worker-summaries` 每条增 `needsYouCount: number`。

## UI 收口

| 位置 | 改动 |
|---|---|
| 侧边栏 worker 徽标 | queued 数 → needs-you 数（琥珀徽标语义不变，tooltip 文案换「N 项等待你处理」） |
| root 聚合徽标「M待」 | Σ needs-you>0 的 worker 数 |
| worker 状态点 pending 态 | queued>0 → needsYouCount>0 |
| worker 会话页 | 挂起期间打开即见审批横幅（既有 PermissionRequestsBanner），就地应答 |
| 消息盒子/总览 | worker 审批卡自动出现（既有审批 category），应答按钮复用；**审批卡显示 worker 会话名**（InboxPage approvalSessions 的 sender 从 app id 前 8 位改为 `project.sessions` 映射 custom_name——决策记录 E） |
| i18n | zh-CN sidebar/worker 相关词条微调 |

## 验收标准

1. worker 派工含需审批操作（如 Bash 写路径）→ 任务不再静默失败：worker 轮挂起，侧边栏 worker 徽标出现数字，root 收到 needs-you 通知消息（内容含 worker 名/工具/摘要）
2. 用户在 worker 会话页横幅点「允许」→ worker 同一轮继续执行至完成，root 收完成唤醒，徽标归零
3. 用户点「拒绝」→ worker 收 deny 并在后续输出中体现调整（换路/放弃），履历 result 可见
4. AskUserQuestion：worker 提问 → 前端选项面板（消息盒子/worker 会话页）→ 选择回传 → worker 按答案继续；消息盒子审批卡的发送者显示 worker 会话名（如「1号员工」而非 8 位 app id，决策记录 E）
5. root 忙时 needs-you 通知入 root 队列不丢（重启后按 REQ-065 恢复消费）
6. worker 挂起 > 5 分钟：徽标保持、横幅保持、worker 轮不被 deliver 业务超时砍断（needs-you 窗口内）
7. 显式 `pm=dontAsk` 仍直拒（逃生舱回归）；root bypass 透传 worker bypass（不产生 needs-you）
8. 非 Claude worker（codex）行为与现状一致（dontAsk 拒绝，不产生 needs-you）——范围声明回归
9. REQ-065 既有链路回归：派工/排队/完成唤醒/list_peers/看板联动不回归
10. `npm run typecheck` + 全量测试绿

## 明确不做（本期）

- worktree 隔离执行（竞品研究旧编号曾指此，已另池；本 REQ 只做 needs-you）
- 手机端审批（REQ-060 系列承接；现有 action_required 通知推送会自然触达，不做专用审批页）
- 自动审批策略/白名单学习（「记住此授权」复用既有 rememberEntry 机制，无新策略）
- 非 Claude provider 的 needs-you（codex approvalPolicy 无审批回调；kimi/gemini 同）
- Stalled 停滞检测（竞品研究列为后续，另行入池）
- needs-you 持久化表与审计报表（内存 registry；升级路径已留）
- root 代替用户应答（root 只知情转达；应答权在用户）

## 风险与验证点

| 风险 | 说明 | 缓解/验证 |
|---|---|---|
| SDK 侧 canUseTool 长挂起 | `CLAUDE_CODE_STREAM_CLOSE_TIMEOUT` 已全局设 300s（`claude-sdk.js:784`）；审批等待超 300s 时 SDK 是否断流未验证 | plan 阶段 spike：default 模式下 canUseTool 挂起 10min 观察流行为；必要时调大该 env 或把 needs-you 窗口与它对齐 |
| 业务超时与挂起计时的竞态 | 120s 窗口 vs 审批等待的实现细节（重置/双计时器） | 行为验收（标准 6）+ orchestrator 单测覆盖计时状态机 |
| registry 事件缓冲内存 | worker 挂起期间事件持续进 run.events（MAX_BUFFERED_EVENTS_PER_RUN 封顶已有） | 既有封顶机制兜底；挂起期间事件量低（无输出） |
| 用户 abort 与挂起的交互 | worker 挂起时用户在 worker 会话页点停止 → abort 语义未定义 | 第一期：abort-session 走既有路径（completeRun aborted → deliver 返回 timeout 语义）；canUseTool 的 signal 分支已处理（`decision.cancelled` → deny）。列为边界测试 |
| A2AInboundWriter 子类化回归 | REQ-065 文本收集语义必须不变 | writer 既有单测 + 新增转发单测（permission_request 转发/其余吞、文本回归） |
| pm 缺省语义变化 | dontAsk → default 是**安全收紧方向的反向**（原来拒的现在问） | 本就是 REQ-066 目的（「替代 dontAsk 直拒」）；矩阵在 deliver 单测钉死 |
| 徽标轮询滞后 | 15s 轮询 + 内存 registry | chat-approval-updated 广播已实时；徽标 15s 内可接受（065b 既定节奏） |

## 开放问题定案（Archie 2026-12-03 拍板：全部按推荐来）

原开放问题五项全部定案，正文各处已同步引用（决策记录 A-E）：

| # | 问题 | 定案 |
|---|---|---|
| A | 挂起式权限矩阵细粒度 | 不做 acceptEdits 透传，按本 spec 权限矩阵执行：root bypass → worker 也 bypass（不产生 needs-you）；显式 `pm=dontAsk` → 仍直拒（逃生舱）；其余（含缺省）→ worker `default` + needs-you 挂起 |
| B | root 通知粒度 | 每 needs-you 一条通知，同 worker 去重；不做队列内合并摘要 |
| C | 非 Claude provider | 第一期不接，维持 dontAsk 现状（codex approvalPolicy 无审批事件回调、kimi/gemini 同理）；后续 provider 侧有审批回调时另行立项 |
| D | needs-you 挂起上限 | 24h（`PLANRLA_NEEDS_YOU_TIMEOUT_MS` 可配，对齐 kanban `interactiveHookTimeoutSec`）；超时按 deny 处理并通知 root |
| E | 消息盒子审批卡 worker 名标注 | 本 REQ 顺手做：InboxPage 审批卡（`InboxPage.tsx` approvalSessions，当前 sender 只显示 app id 前 8 位）改从 `project.sessions` 映射显示 worker 会话名（custom_name），不留给 065c |

## 工作量预估

deliver 权限三态 + WorkerRunWriter 转发（~80 行）+ claude-sdk 超时注入（~10 行）+ orchestrator onNeedsYou/registry/去重（~90 行）+ worker-summaries 扩展（~15 行）+ 前端 workerVisuals/徽标/i18n（~40 行）+ InboxPage 审批卡 worker 名标注（~15 行，决策记录 E）+ TEAM_MCP_TOOLS 修正（~5 行）+ 测试（writer 转发/orchestrator 矩阵与计时/端点/前端纯函数，~150 行）。一到两个会话可完成（文件卫生：新增文件 2 个，均远小于 500 行）。
