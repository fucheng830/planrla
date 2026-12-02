# REQ-061 会话派生树（Session Derivation Tree）设计

- **日期**: 2026-12-02
- **状态**: spec（评审通过）
- **来源**: user:archie（Orca 截图对标，2026-12-02）
- **关联**: REQ-062 主 Agent 编排（后续 REQ，本设计为其打地基）

## 背景与目标

Archie 给出 Orca 多级树截图：单窗口内左侧树展示「项目 → 子项目 → 任务」嵌套，节点带状态点与子项计数，父子关系即执行因果。planrla 需借鉴为：**会话按真实派生关系成树**，在侧边栏树状呈现。

本期（REQ-061）只做树的地基：父子关系落库 + 派生记录 + 树状渲染 + 状态聚合。主 Agent（树根绑定、聊天内派生工具）是 REQ-062，不在本期范围。

### 决策记录（brainstorming 2026-12-02）

| 决策点 | 结论 |
|---|---|
| 主 Agent 与 kanban 关系 | 主 Agent 是叠加的新能力（项目管家），kanban 流水线不动 |
| 树节点语义 | 节点 = 项目下全部会话（改造现有侧边栏，非新视图） |
| 父子关系来源 | 仅真实派生关系（`parent_session_id`），不做手动拖拽嵌套 |
| 切片策略 | 先树（061）后脑（062），两个 REQ 分开发版 |

## 数据模型

`sessions` 表新增两列（幂等列迁移，沿用 `migrations.ts` 现有 ALTER TABLE 检查模式）：

```sql
parent_session_id TEXT NULL,  -- 派生来源会话的 session_id
derive_kind TEXT NULL         -- 派生渠道: 'a2a' | 'kanban'
```

- 无父（NULL）= 顶层节点；全部现存会话迁移后为 NULL → 现状不变，零回归
- 父会话被删除 → 子会话 `parent_session_id` 置 NULL 自动升顶层（孤儿收敛，不丢会话）。删除路径需同步处理（`sessions.db.ts` 的 `deleteSessionById` 事务内先 `UPDATE sessions SET parent_session_id = NULL WHERE parent_session_id = ?`）
- `derive_kind` 第一版只记录不展示，为 REQ-062 区分节点类型留钩子
- 索引：`CREATE INDEX IF NOT EXISTS idx_sessions_parent ON sessions(parent_session_id)`

## 派生记录点（服务端）

两个派生渠道的记录机制不同（已核实代码），分开处理：

### A2A spawn：创建时记录

- `sessionsService.createAppSession(provider, projectPath, opts?)` 增加可选第三参 `{ parentSessionId?, deriveKind? }`，透传 repo 层 INSERT 落列（`sessions.db.ts` `createAppSession` L170）
- 调用方改造：**A2A inbound spawn**（`server/modules/a2a/inbound.service.ts` L241）传 `parentSessionId = 发起委派的会话 id`（remote 端被 a2a_call 打的那个会话，非被 spawn 的新会话自己），`deriveKind = 'a2a'`
- 其余 `createAppSession` 调用方不传 → NULL → 顶层：手动建会话（`provider.routes.ts` L504）、cron-prompts driver（L206/L280，定时任务非派生）
- 磁盘扫描发现的会话（各 provider synchronizer 调 `sessionsDb.createSession`）天然无父 → 顶层，不动

### kanban stage 派生：事后补链

kanban runner 不走 `createAppSession`（直接 `spawnFns` 派生 provider 会话，app 行由磁盘扫描器事后发现），无法创建时传父。改为**spawn 完成后补链**：

- repo 新增 `setSessionParent(sessionId, parentSessionId, deriveKind)`（UPDATE 两列；父不存在时置 NULL 不报错）
- runner 里 provider 原生 sid 落定处（`sessionMap.set(sessionKey, sid)`，runner.ts L207/L412 附近）：`getAppSessionIdByProviderSessionId(provider, sid)` 解析 app 会话 id → `setSessionParent(appId, task.mainSessionKey 对应会话, 'kanban')`
- **竞态处理**：磁盘扫描器可能还没建行（6s 轮询），解析返回 null 时短重试（如 3 次 × 2s）；仍失败则跳过补链（会话保持顶层）+ log warn——可接受的降级
- 任务无 mainSessionKey 对应会话（纯模板流水线无聊天语义父）→ 不补链，保持顶层

## 树 API

`GET /api/providers/sessions/tree?project=<path>`

- 返回项目内全部会话的**平表**（现有会话对象 + `parent_session_id` / `derive_kind` 两字段），**树在前端组装**
- 理由：服务端免递归查询；孤儿收敛/环检测放前端好单测；单项目会话量级（几十）平表无压力
- 复用现有 sessions 列表路由的鉴权与项目过滤逻辑，只加两个字段

## 前端树渲染（侧边栏改造）

改造 `src/components/sidebar/view/subcomponents/SidebarProjectSessions.tsx`（现为平铺列表）：

- **树组装**（纯函数，可单测）：平表 → 树；visited 集合做环检测，成环边丢弃并 `console.warn`（防御，正常派生不会成环）
- **排序**：顶层节点沿用现有排序（置顶 → 时间）；子节点按创建时间正序挂父下
- **缩进**：层级线缩进，视觉上到 4 层封顶（数据允许更深，纯视觉截断）
- **状态点**：沿用现有会话运行状态（后台任务注册表 running/complete/error）；**父节点状态 = 自己 + 后代聚合**（自己 idle 但任一后代 running → 显示 running）
- **折叠/展开**：默认展开第一层；展开状态记忆在 localStorage（key 含 project path）
- **点击行为**：任何节点点击 = 切到该会话聊天，与现状一致
- **范围限定**：只改项目内会话列表渲染。不动 rail、不动项目行本身、不动非项目区（REQ-057 刚验收，避免回归）

## 错误与边界

| 场景 | 行为 |
|---|---|
| 环（a→b→a） | 组树时丢弃成环边 + console.warn，涉事会话按顶层处理 |
| 父会话已删 | 删除路径置 NULL（孤儿升顶层），树里自然无此节点 |
| kanban 补链竞态（扫描器未建行） | 短重试 3×2s 后仍无则放弃补链 + warn，会话保持顶层（降级可接受） |
| 派生后改名/归档 | 树关系不受影响（用 session_id 关联，非名字）；归档会话照现有 isArchived 过滤逻辑 |
| 旧数据 | 全部 parent=NULL → 全顶层，渲染与现状完全一致 |
| 深层级 | 视觉缩进 4 层封顶，功能（点击/状态）不受限 |

## 验收标准

1. A2A spawn 出的会话在侧边栏挂在发起会话下（derive_kind='a2a'）
2. kanban stage 派生的会话挂在任务主会话下（derive_kind='kanban'，事后补链路径）；无 mainSessionKey 会话的任务派生仍顶层
3. 手动新建会话仍是顶层（零回归）
4. 删除父会话，子会话自动升顶层（数据与 UI 双验证）
5. 状态点聚合正确：子 running → 父显示 running
6. 折叠/展开状态跨刷新保持（localStorage）
7. `npm run typecheck` 0 error + 既有 sidebar 测试不回归 + 树组装纯函数单测过（含环、孤儿、4 层缩进）

## 明确不做（本期）

- 主 Agent 概念、树根绑定、聊天内派生工具 → REQ-062
- 手动拖拽嵌套、组织性文件夹 → 永久不做（决策记录）
- 节点子项计数徽标、右侧聚合面板（需要你/已关闭/自动化…）→ REQ-062+ 视需要
- derive_kind 的 UI 区分展示 → REQ-062
