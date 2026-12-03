# Planrla 需求池(SSOT)

> 流程与状态机见 [README.md](./README.md)。战略层见 `docs/product/V1_PRODUCT_ROADMAP.md`。
> 字段:ID | 标题 | 里程碑 | P | 类型 | 状态 | 来源 | spec | plan | 版本
> `来源` 取值见 [FEEDBACK_TRIAGE.md](./FEEDBACK_TRIAGE.md):self / user:discord / user:issue#N / user:hosted / data / align:<竞品> / churn。**新 REQ 必填,历史 released 不溯。**
> 状态:backlog / ready / spec / plan / doing / review / accepted / released / blocked / dropped / **parked**(暂搁,不进近期队列) / **superseded**(方案被新 REQ 取代)

> **2026-07-18 SSOT 校正**(交叉 `git tag --contains` + `git log main..<branch>` + specs/plans 盘点):
> ① REQ-020 A2A **S1 已合 main**(`e15acb9`,代码在 `server/modules/a2a/`)→ spec→review;
> ② REQ-009 **已深做 17 commits**(RequirementsView + REQ-014 入口)在 `feat/req009-requirements`,未入 main → backlog→doing;
> ③ REQ-005 **spec+plan 齐全**在 `feat/provider-diag`(4 commits 纯文档,0 实现)→ backlog→plan;
> ④ REQ-029/031/032 **已发版**(v0.8.3 / v0.8.4)且方案被 **REQ-041 virtua 取代** → 标 superseded,清 Ready 区僵尸;
> ⑤ REQ-038/039 **漏录补登**(皆 spec,分支 0 commits;039 疑被 041 取代);
> ⑥ REQ-030 spec 断链(req029→req030)修复 + Ready 区撞号僵尸清除;
> ⑦ REQ-028「第 6 provider」→「第 7」(Kimi 已第 6,随 v0.8.6)。

## In Progress(在做 / 待验收)
| ID | 标题 | 里程碑 | P | 类型 | 状态 | 来源 | spec | plan | 版本 |
|----|------|--------|-----|------|------|------|------|------|------|
| REQ-020 | A2A 双向节点(Google 标准,S1 client→S2 server→S3 内部→S4 派生) | v0.8.7 | P2 | feat | released | self | S1 [spec](../superpowers/specs/2026-07-11-req020-a2a-s1-client-tools-design.md) | [plan](../superpowers/plans/2026-07-17-req020-a2a-s1.md) | **S1+S2+S3+S4 全合 main,四切片完整**;S1 client(c57bd7e)/ S2 inbound(ddafb46)/ S3 内部协作(52c34b5)/ S4 派生(94b30d2);loopback only |
| REQ-009 | 项目级工作台(需求/方案/任务/验收/归档) | — | P1 | feat | blocked | self | _(分支内)_ | _(分支内)_ | **2026-12-02 核验置 blocked**:`feat/req009-requirements` 分支已不存在(疑随 12-01 仓库重建事故丢失,17 commits 无副本),RequirementsView/NewRequirementModal 代码在 main 无处可寻;仅存 `docs/product/PROJECT_WORKBENCH_FUNCTIONAL_REQUIREMENTS.md` 功能文档。等 Archie 决定:按产品文档重开(重新规格化)或 dropped |
| REQ-030 | AI 自动重命名(10 轮触发 + 守卫长度修复) | v0.10.0 | P2 | feat | released | self | [spec](../superpowers/specs/2026-07-11-req030-ai-auto-rename-design.md) | [plan](../superpowers/plans/2026-07-11-req030-ai-auto-rename.md) | `feat/req030-auto-rename` 9 commits(Task 7 review),未入 main |
| REQ-040 | 状态校验工具 check-req-status(状态机↔git 自动绑定) | v0.9 | P1 | feat | accepted | self | [spec](../superpowers/specs/2026-07-16-req040-status-git-binding-design.md) | [plan](../superpowers/plans/2026-07-16-req040-status-git-binding.md) | `a476b7b` 在 main。**2026-12-02 验收置 accepted**:真实对账运行抓出 9 条 BACKLOG 滞后(REQ-027/052/053/055 等全靠它纠正);发现并修复解析缺陷(claimedStatus 整行 find-first 被行内 `[spec](…)` 链接误命中 → 改只扫状态列第 6 格),工具单测 22/22 PASS |
| REQ-027 | UX 对齐 Codex · 渲染层交互(① diff 高亮 + ② plan 展示 + ④ diff 评论) | v0.8.0 | P1 | feat | released | align:codex | [spec](../superpowers/specs/2026-07-08-req027-ux-align-codex-design.md) | [plan](../superpowers/plans/2026-07-08-req027-ux-align-codex.md) | 随 v0.8.0 发;2026-12-02 check-req-status 判定 released@v0.8.0,状态补正 |
| REQ-045 | 侧边栏项目行 a11y/嵌套修复(div onClick→button + 解 Button 嵌套) | v0.10.0 | P2 | fix | released | self | _(kimi 分析即 spec)_ | _(待写)_ | dogfood A2A 委派 kimi 分析侧边栏给的第 1 条(最优先)。`src/components/sidebar/view/subcomponents/SidebarProjectItem.tsx` 外层 `<Button>`(L250)内嵌 5 个 `<div onClick>`(star L262/保存 L329/取消 L338/rename L350/delete L360)→ HTML 非法嵌套(button in button)+键盘 Tab 不可达+读屏不识别+`stopPropagation` 跨浏览器不一致(真功能 bug)。**改法**:① 外层 Button→`<div role="button" tabIndex={0} onKeyDown>`;② 5 处 div→`<button type="button" aria-label>`;③ hover 改 `focus-within:opacity-100`;④ 选中态加 `aria-current`(并入 kimi 第 3 条)。**验收**:键盘 Tab 达每个操作 + 读屏播报 + 无点击穿透 + 视觉无回归。 |
| REQ-046 | 后台任务管理面板(统一列表:kanban/a2a/chat/agent Bash) | v0.11.0 | P1 | feat | released | self | [spec](../superpowers/specs/2026-07-27-bg-task-panel-design.md) | _(待写)_ | server `background-task-registry` 聚合四类后台任务 + 前端 `BackgroundTaskPanel`(方案 A 统一列表)+ agent Bash 解析 SDK tool_use events(方案 1+ 启发式完成态)+ 顺带修 REQ-034 aux flags 实时。直击 quant #3 后台管理混乱(孤儿/乱杀)。详见 spec。
| REQ-047 | 侧边栏 Markdown 文档编辑器(手动 + AI 辅助,对标 Codex) | v0.11.0 | P2 | feat | released | self | [2026-07-28-req047-md-editor-design](../superpowers/specs/2026-07-28-req047-md-editor-design.md) | _(待写)_ | **背景**:Codex 新功能(@gengdaJ 帖 2026-07-28)——侧边栏直接编辑 .md,手动 + AI 编辑(选段让 agent 改,3-5s),用户不再切 Obsidian/VSCode。planrla 流程全是 .md(spec/plan/BACKLOG/release/README/docs),改这些得切外部编辑器,上下文断。**目标**:侧边栏 .md 编辑面板:浏览项目 .md 树 + CodeMirror md 编辑(源码/预览)+ AI 辅助(选段 silent agent 改,复用 REQ-030/046 silent 通道 + stopTask,≤5s)+ 保存。**范围**:侧边栏新面板(portal,同 BackgroundTaskPanel)+ .md 浏览(项目树/最近)+ CodeMirror md 复用(chat 代码块已在)+ preview + AI 选段改(silent chat.send + 写回)+ server 文件 API(GET/PUT /api/files)。**验收**:打开 .md + 编辑(源码/预览)+ AI 选段改(≤5s,inline)+ 保存落盘;不破坏 chat/sidebar。
| REQ-044 | A2A 错误处理两缺陷(middleware 把 400 藏成匿名 500 + a2a_call metadata 位置) | v0.10.0 | P1 | fix | released | self | _(快修)_ | _(快修)_ | **真实根因(纠正前期误判)**:前期疑 spawn try 外抛,实测**正斜杠路径 spawn 完全跑通**(kimi 2+2 回 "4" 23s;sidebar UI 分析 111s)→ spawn 代码无 bug,createAppSession/startRun 一直正确(诊断脚本早证明)。真因:① 客户端发坏 JSON(Windows 反斜杠 `D:\..` 在 `metadata.projectPath` 序列化时变成非法转义)→ body-parser `JSON.parse` 抛 SyntaxError(`statusCode:400`, `type:'entity.parse.failed'`)→ **全局 middleware(`server/index.js:1641`)只认 `AppError`,SyntaxError 落入匿名 `500 INTERNAL_ERROR`**,错误信息全丢 → 诊断地狱(误为 spawn bug 误查 ~40 工具调用)。② A2A `metadata.projectPath` 对 Windows 反斜杠路径不健壮。**范围**:① middleware 透传带 `statusCode` 的非 AppError 错误(已改 server/index.js,+11 行);② **a2a_call MCP 失败根因已定位 + 修复中**:`a2a-client.service.ts:312 buildSendPayload` 把 spawn/provider/projectPath 放 `params.message.metadata`,但 `inbound.service.ts` handleTaskSend 读 `params.metadata`(顶层)→ 不匹配 → spawn 不触发 → `metadata.sessionId required` failed 静默无 log。curl 工作因手写 body 放了顶层 `params.metadata`。**修复**:buildSendPayload 把 spawn/provider/projectPath 移到 `params.metadata`(A2A spec:task 级 metadata 在 SendTaskParams.metadata,message 级在 Message.metadata);③ 已回滚误改的 spawn try 扩大(inbound.service.ts 基于不存在前提)。 |

| REQ-048 | 看板创建任务 404(taskTemplateId 找不到→错误信息丢 message+模板不同步) | v0.11.0 | P1 | fix | released | self | _(快修)_ | _(快修)_ | **根因已定位**(hub 实测 dev server 3001):`POST /api/tasks` → `service.createTask` 第一步 `requireTemplate(taskTemplateId)`(service.ts:40 / :323-326),模板在磁盘 `~/.planrla/kanban-templates/` 找不到时抛 `TASK_TEMPLATE_NOT_FOUND` statusCode **404** → 路由 `res.status(e.statusCode??500)` 透传 404(kanban.routes.ts:137)→ 前端裸报 `createTask failed: 404`。路由挂载/proxy/认证全健康(缺 token 返 401 非 404),kanban 路由非近期回归。磁盘当前仅 2 模板(dogfood-goal/fe-dev-pipeline)。三处缺陷:① `api.ts createTask` 丢 body.message(对比 parsePrd/submitReview 都读);② `KanbanContext.createTask` 失败不 reloadTemplates;③ `CreateTaskDialog` tplId=useState(templates[0]?.id) 只 mount 一次,不跟随 templates 变化。**派 Kimi 改**(worktree `feat/req048-kanban-create-404`)。 |
| REQ-049 | 对话 fork(从当前对话分支新对话,对标 Codex /fork) | v0.11.0 | P2 | feat | released | align:codex | [spec](../superpowers/specs/2026-07-29-req049-fork-conversation-design.md) | _(待写)_ | **背景**:Codex `/fork`(app/desktop)+ `codex fork --last`(CLI)复制 session history 到新 thread_id,用户强烈要(issue #9499 fork current / #14024 fork at message)。planrla 用户同样要「从当前对话分支新对话」:不想丢原对话又想试另一条思路。**目标**:点 fork → 复制当前对话全历史 → 新 session → 自动切到新对话;原对话完全不变。**范围**:① server `POST /api/providers/sessions/:sessionId/fork`(stream copy jsonl + DB 新行 + null provider_session_id + jsonl_path 指向副本);② `sessionsService.fetchHistory` 分叉:`provider_session_id IS NULL && jsonl_path 已设` 时直接读副本(provider 读法扩 jsonl_path 入参);③ 前端 sidebar session 项 hover 操作组加 fork 按钮(GitBranch icon,Edit 旁)+ 调 fork API → onNavigateToSession(newId)。详见 spec。**验收草稿**:① fork 后新对话历史 = 原对话副本;② 原对话任何字段/历史不变;③ 新对话首条消息走新 provider session(resume:false);④ 大对话流式复制不爆内存;⑤ typecheck + 既有测试不回归。 |
| REQ-052 | 会话压缩归档(压缩后主视图只显压缩后上下文,历史进「历史消息查询」) | v0.15.0 | P1 | feat | released | self | [spec](../superpowers/specs/2026-08-28-req052-compact-archive-design.md) | _(待写)_ | 长会话对话太多渲染/加载问题:方案 A 虚拟边界(JSONL `isCompactSummary` 行 + SDK `compact_boundary` 事件)+ `fetchHistory` 增 view 口径(active/archived/all,默认 all 零回归)+ 归档查询视图按纪元分页;P1 sidecar 快照抗 CLI 清理。**2026-12-02 核验置 released(v0.15.0,check-req-status 佐证)**:代码+DELIVERY 双份(压缩归档/令牌卡)均在 main,13/13 playwright 断言证据在档,状态滞后于现实补正。**复盘遗留(2026-08-29,合并前已修 4 项:缓存表接读路径+差异化写+剪枝、live 缓冲清理按 session 过滤)**:①全局搜索命中归档段跳转降级(主视图 view=active 无目标→静默滚最近时间戳)且「加载全部」语义已变为当前纪元全部;②`archivedMessages` tri-state(null=惰性)契约需类型注释钉死(验收已踩一次 count>0);③live compact_boundary 的 trigger/preTokens 落库(upsert COALESCE 已预留,无生产者);④CLI 清理检测提示(基准表有数据无消费 UI);⑤live refetch 400ms 与 CLI flush 竞态待 dogfood 验证 |
| REQ-053 | 令牌按钮 hover 详情卡片 + 点击自动压缩上下文(仿 /compact) | v0.15.0 | P2 | feat | released | self | [spec](../superpowers/specs/2026-08-28-req052-token-usage-compact-design.md) | _(待写)_ | **背景**:聊天输入框令牌按钮点击弹 `/cost` 模态,详情重交互;长会话无一键压缩入口,用户得切 CLI 手敲 /compact。**目标**:hover ≥150ms 浮出详情卡片(总 token/输入输出拆分/上下文占用比/可见消息数,蓝白对齐命令面板),移开即消失;点击按钮 = 触发当前会话自动压缩(claude CLI /compact 语义),按钮 loading,完成用量刷新;`/cost` 斜杠命令保留。**范围**:前端 `TokenUsageSummary.tsx` 重构(portal popover)+ 压缩状态链路;服务端 WS 新增 `chat.compact`(复用 per-turn query,prompt='/compact')+ 能力矩阵 `supportsCompact`(claude true,其余「暂不支持」提示);i18n zh-CN/en。**验收草稿**:① hover popover 出现/消失 + 四项数据 + 提示文案;② 点击触发压缩,loading 起止正确,完成后摘要消息与用量刷新;③ 不支持 provider 显示暂不支持;④ tsc + eslint 0 error;⑤ playwright 无头截图留存 `debug/ui-acceptance/`;⑥ spike 证 headless `/compact` 生效。**注**:原 REQ-052 号被压缩归档需求占用,本行编号顺延为 REQ-053(代码内部注释保留 REQ-052 原号,不影响功能) |
| REQ-055 | 聊天文件引用右键操作(复制路径/内置编辑器/VS Code/Cursor/文件管理器/终端,对标 cholf5 DSH file-actions) | v0.15.0 | P2 | feat | released | align:dsh-plugin | _(待写)_ | _(待写)_ | **背景**:X 帖 cholf5/status/2102204899102806083 给 DSH 加交付文件卡片菜单(复制路径/编辑器打开/文件管理器/终端运行)开源 dsh-plugin-file-actions;planrla server 本就跑在用户本机,具备同等能力无需插件 hack。**目标**:聊天区内右键任意「像文件路径」的行内代码/title 按钮 → 弹菜单:内置编辑器打开、复制相对/绝对路径、探测到的外部编辑器(VS Code/Cursor)打开、文件管理器显示(explorer /select)、终端打开所在目录。**范围**:① server 新模块 `server/modules/file-actions/`(probe 路由 + open 路由:argv 直传无 shell、路径强制锁项目根、复用 /files/content 安全模型);② 前端 `src/components/chat/view/FileRefContextMenu.tsx`(document 级 contextmenu 委托 + portal 菜单,复用 MainContent 包裹层);③ i18n zh-CN/en。**验收**:① probe 返回本机可用编辑器;② 逃逸路径(../)403;③ 项目内真实文件唤起 VS Code 成功(argv 直传已验证);④ reveal 唤起 explorer;⑤ typecheck + eslint 0 error;⑥ 左键官方行为不受影响**2026-12-02 核验置 released(v0.15.0,check-req-status 佐证)**:代码在 main(`570b7ad2`,已挂载 `/api/file-actions` + MainContent 包裹);②逃逸路径 403 实测通过(PATH_NOT_ALLOWED);①③④为 9 月实施时已验证项;⑤当前 main typecheck+全量测试绿。 |

### REQ-048 四要素
- **背景**:dogfood 实测「看板创建任务」报 `createTask failed: 404`。hub 实测当前 dev server(3001)`POST /api/tasks` 直连/经 vite 均正常(缺 token 返 401),路由挂载/proxy/认证全健康,kanban 路由非近期回归(最后 `1ed6a8e` task-master 退役)。**根因**=`service.createTask`→`requireTemplate(taskTemplateId)`(service.ts:323-326)在磁盘 `~/.planrla/kanban-templates/` 找不到该 id 时抛 `TASK_TEMPLATE_NOT_FOUND` 404 → 路由 `res.status(e.statusCode??500)` 透传 404。磁盘当前仅 2 模板(dogfood-goal/fe-dev-pipeline)。前端 templates 与后端不同步(WS 只同步 tasks 不同步 templates)+ tplId 只取 mount 一次 → 用过期 id 创建即 404,且错误是裸 404 用户无法理解。
- **目标**:创建任务时模板找不到,给可读错误(`template xxx not found`)而非裸 404;前端 createTask 失败自动同步模板列表;tplId 跟随实际 templates 不用过期 id。
- **范围**:① `src/components/kanban/api.ts` `createTask` 读 `body.message`(对齐 parsePrd/submitReview 写法);② `src/components/kanban/KanbanContext.tsx` `createTask` catch 块失败时调 `reloadTemplates()` 同步;③ `src/components/kanban/CreateTaskDialog.tsx` `tplId` 跟随 `templates[0]?.id`(useMemo/受控默认,避免过期 id)。仅这 3 文件,不动后端(后端 404 语义正确)。
- **验收草稿**:① 用后端不存在的 templateId 创建 → 错误提示「template xxx not found」(非裸 404);② 模板被删后前端 createTask 失败自动刷新 templates 下拉;③ CreateTaskDialog 打开时 tplId 恒等于当前 templates[0] 实际 id;④ `npm run typecheck` 过 + 既有 kanban 测试不回归。
- **来源**:self(dogfood 实测 + hub 代码层定位)。

### REQ-052 四要素
- **背景**:对话历史直接读 Claude JSONL(整读+整归一化,首屏切尾 20 条);压缩(compact)后摘要行 `isCompactSummary:true` 追加、原始行仍留文件里,压缩前历史照样整读整渲染——长会话「对话太多」卡。SDK 的 `compact_boundary` 事件现被归一化层静默丢弃。
- **目标**:压缩触发事件(live+历史双通道);主视图默认只渲染最后一个边界后的消息(摘要渲染为压缩卡);边界前历史进「历史消息查询」按纪元分页查看;主视图开销从 O(全会话) 收敛到 O(当前纪元)。
- **范围**:types 增 `compact_boundary` kind + `view` 口径;claude provider 边界识别(raw 文件顺序)与 active/archived 分支;routes 增 `view/epoch` + `GET …/compactions`;`session_compactions` 缓存表;前端 view=active + realtime 清槽换血 + 压缩卡 + ArchiveMessagesPanel(UI 组件 A2A 委托 Kimi)。默认 all,kanban digest / session-query MCP / REQ-049 fork 零回归。
- **验收草稿**:① compact 后主视图只剩边界后消息,重进亦然,`hasMore` 在纪元起点截断;② 历史入口按纪元翻页可见全部旧消息,不影响主视图;③ 既有长会话打开即生效零迁移;④ 默认 REST 行为不变,MCP/digest/fork 测试锁定;⑤ 大会话首屏响应体收敛 + typecheck/测试过。
- **来源**:self(渲染性能诉求,kanban task #4)。

### REQ-049 四要素
- **背景**:Codex `/fork`(桌面 + `codex fork --last` CLI)复制 session `history.jsonl` → 新 `thread_id` session;社区两 issue(#9499 fork current / #14024 fork at message)证明刚需。planrla 用户跑长对话想「试另一条思路但不丢原对话」,当前只能复制粘贴或新建空对话重述背景,上下文断。**本版范围 = 整体 fork**(全历史复制);fork at message(at point)第二阶段不做。
- **目标**:在 sidebar session 项点 fork 按钮 → 后端流式复制原对话 jsonl + 建 DB 新行 → 前端自动切到新对话(历史 = 原对话副本);**原对话任何字段/历史/文件零变化**(fork = copy,不是 move)。
- **范围**:① server `POST /api/providers/sessions/:sessionId/fork`(`sessions.service.ts` 加 `forkSession`,流式 `fsp.copyFile` 原 jsonl_path → 同目录 `<uuid>.jsonl` 副本 + DB `createAppSession` 新行 + 更新 `jsonl_path` 指副本 + `custom_name = "<原标题> · fork"`);② `sessionsDb` 加 `updateSessionJsonlPath`;③ `sessionsService.fetchHistory` 分叉:当前 `provider_session_id IS NULL` 直接返空,改为 `NULL && jsonl_path 已设` 时走 provider 的「按 jsonl_path 直读」分支(provider sessions 读法扩 `jsonlPath` 入参,claude/codex/gemini/cursor/opencode/kimi 至少 claude 实现,其余 fallback 空历史不报错);④ 前端 `src/stores/useSessionStore.ts` 加 `forkSession`(调 API)+ `SidebarSessionItem.tsx` hover 操作组加 fork 按钮(GitBranch,Edit 前)+ 调 store.forkSession → 拿新 id → `onForked(newId)` 回调由上层 navigate;⑤ i18n zh-CN/en `tooltips.forkSession`。不动 chat 顶栏(无现成顶栏组件,改 chat 风险大,fork 入口集中在 sidebar)。
- **验收草稿**:① fork 后新对话打开历史 = 原对话全消息副本;② fork 前后原对话 custom_name / provider_session_id / jsonl_path / 消息 全不变;③ 新对话 `provider_session_id` 初始 null,首条消息后 provider runtime 新建 provider session(resume:false);④ 100MB jsonl fork 流式复制不爆内存(copyFile,非 readFile);⑤ `npm run typecheck` 过 + 新增 fork 测试通过 + 既有 sessions/sidebar 测试不回归。
- **来源**:align:codex(`/fork` 对标)。

## Ready(四要素齐,待规格化)
| ID | 标题 | P | 类型 | 状态 | 来源 |
|----|------|----|------|------|------|
| REQ-037 | kanban agent stage 无超时,偶发挂死(prompt 后静默) | P1 | fix | accepted | self | 代码已在 main:超时兜底+envStrip+backstop(runner.ts)、hook_event 活性通道(claude-hooks.ts);测试 claude-hooks.test.ts。2026-11-29 状态回填 |
| REQ-034 | kanban aux flags 不实时更新(agent 进度 UI 不可见) | P1 | fix | accepted | released | 代码已在 main:aux-bridge.ts(ExitPlanMode→hasPlan、TodoWrite→hasTodos、task 工具→hasTask)+ TaskCard AuxBadges;测试 aux-bridge.test.ts。2026-11-29 状态回填 |
| REQ-036 | kanban worktree HEAD 与 task.worktreeBranch 不一致 | P3 | fix | ready(降级) | self |
| REQ-054 | LoopX Wish Console 接入 Planrla 后端 | P1 | feat | review | user:archie | [spec](../superpowers/specs/2026-09-18-req054-loopx-wish-planrla-integration-design.md) · [plan](../superpowers/plans/2026-09-18-req054-loopx-wish-implementation.md) · targeted 11/11 + UI 7/7; global baseline 4 fails |
| REQ-056 | UI 主色统一:恢复品牌蓝主色,深灰/黑按钮归并到 primary | P1 | fix | accepted | released | [spec](../superpowers/specs/2026-11-29-req056-ui-primary-color-design.md) · [plan](../superpowers/plans/2026-11-29-req056-ui-primary-color.md) · 2026-11-29 已合并 main |
| REQ-057 | 工作台 UI 视觉一致性（快捷键提示、rail 边界等） | P1 | fix | accepted | released | 2026-11-29 直接 main；CDP 确认 rail 单线；11-30 侧栏项目行/列表布局调整已提交 `f91215bf`；12-01 修复其回归：rail「会话」不再切进无出口的旧会话列表 `905f83ef`；2026-12-01 Archie 验收通过（遗留：折叠态点击未验证——桌面已无折叠入口） |
| REQ-058 | 项目目录树移入右侧扩展栏（每项目独立文件标签） | P1 | feat | accepted | released | [spec](../superpowers/specs/2026-11-30-req058-project-file-tree-extension-design.md) · [plan](../superpowers/plans/2026-11-30-req058-project-file-tree-extension.md) · [retro](../retros/2026-11-30-project-file-tree-extension.md) · 代码 `c144c84b`；Review 标签 diff 已修 `ac03dcb4`；API OOM 已修 `ccd5c4bb`；2026-12-01 Archie 验收通过（遗留：保存路径有意验证未做，记录在 retro） |
| REQ-059 | 会话搜索索引改为增量更新(大会话全量重建拖慢 API) | P1 | fix | accepted | released | [spec](../superpowers/specs/2026-12-01-req059-session-search-incremental-index-design.md) · [plan](../superpowers/plans/2026-12-01-req059-session-search-incremental-index.md) · [retro](../retros/2026-12-01-req059-search-index-incremental.md) · 已实施 `c1fb2455..46979f1c`（8 任务 TDD + E2E 补漏）；E2E 验收 7/8 PASS，2026-12-01 Archie 接受（标准 2 字面 FAIL：p99=610ms vs 目标 100ms，改善 7 倍且不再 OOM；尖峰治理另立需求） |
| REQ-060 | 工作台页面重排：rail 精简为会话+设置，总览/消息盒子/研发流程/日程任务入扩展栏+顶栏快捷按钮 | v0.17.0 | P1 | feat | released | user:archie | 2026-12-01 Archie 口头需求直接 main 实施 `a8fad631..c383b49d`（走查驱动，未走 spec/plan——布局微调批）；含 browserUse 入口隐藏、报告问题/加入社区移入设置-关于、rail logo 移除；主实施段随 v0.16.0 验收，走查续批次(后台任务扩展栏 tab/万向图片上传/输入区清理)随 v0.17.0 发版，[发版录](../releases/v0.17.0.md) |
| REQ-061 | 会话派生树（侧边栏会话按真实派生关系成树，parent_session_id + 派生记录 + 树状渲染 + 状态聚合） | — | P1 | feat | accepted | user:archie | [spec](../superpowers/specs/2026-12-02-req061-session-derivation-tree-design.md) · [plan](../superpowers/plans/2026-12-02-req061-session-derivation-tree.md) | 同左 8 任务 | **背景**:Archie 给出 Orca 截图（2026-12-02）要求借鉴「主 Agent 管项目、子 Agent 执行」模式。决策（brainstorm 12-02）：主 Agent 是叠加能力不动 kanban；节点=项目下全部会话（改造侧边栏）；父子仅真实派生（不做手动拖拽）；先树（061）后脑（062）两片各发版。**设计修正（实施中核实）**:kanban stage 共享 provider 会话（mainSessionKey 生产无赋值）、A2A spawn payload 无发起方身份——两者第一版只标 derive_kind 不挂父（保持顶层），挂父由 REQ-062 接。**已实施**（feat/req061-session-tree，8 任务 TDD，`5ac62ee0` 合 main）:迁移加 parent_session_id/derive_kind 列+索引、repo deriveSession/setSessionParent/删父断链（事务）、服务层+`GET /sessions/tree` 平表+`POST /sessions/derive` HTTP 入口、watcher 实时事件带新字段、sessionTree 组树纯函数（环/孤儿/聚合，7 单测）、SidebarProjectSessions 树渲染（层级线+聚合状态+折叠 localStorage）、REST 分页列表带派生字段。**验证**:528/528 测试 PASS（新增 15）、三道门过、真库冒烟 derive→树回读 LINK-OK→清理。**2026-12-02 Archie 验收通过**（真库演示子树：缩进+折叠按钮+子数徽标可见）。**不做**:主 Agent/拖拽嵌套/子项计数徽标（REQ-062+）。 |
| REQ-062 | 主 Agent 编排（项目绑定主 Agent 会话为树根，聊天内派生工具 spawn worker 并挂树，状态聚合上报） | — | P1 | feat | superseded | user:archie | [spec](../superpowers/specs/2026-12-02-req062-main-agent-orchestration-design.md) · [plan](../superpowers/plans/2026-12-02-req062-main-agent-orchestration.md) · [retro](../retros/2026-12-02-req062-main-agent-orchestration.md) | 同左 8 任务 | 依赖 REQ-061（已 accepted）。主 Agent = 项目管家。决策（brainstorm 12-02）：身份=项目元数据绑定（projects.main_agent_session_id，替换语义+删除断链）；绑定入口=会话右键+crown 徽标；worker 收尾=纯异步轮询（derive_worker 立即返回 workerId，worker_status/worker_collect 查）。**已实施并验收**（feat/req062-main-agent，Task 1-8，merge `5cded95e`）：绑定/断链 repo+API、orchestrator MCP 三工具（loopback-only）、主 Agent Claude chat.send 动态注入 MCP(sid)、异步 worker 挂树+后台面板、右键绑定+Crown 徽标+i18n。验证：546/546 测试+typecheck+build 过；临时库 API 冒烟全过；真实 Claude worker 验收 `REQ062-WORKER-OK` 回收成功。**2026-12-02 方向修正（Archie 指出偏离）**：Archie 展示 wanxiang 实践（项目大管家+1-8号员工）——正确模式是**持久命名对等会话 + Claude Code 原生 cross-session messaging**（ListAgents/SendMessage，消息经 inbox socket 唤醒接收方），而非 SDK spawn 临时 worker（官方文档核实：Agent SDK 会话不存在 agent teams，命名 subagent 只是普通 subagent）。本 REQ 的绑定/树/后台面板基建保留复用，orchestrator MCP 三工具与临时 worker 语义被 REQ-063（对等会话编排）取代 → superseded。 |

| REQ-063 | 员工代理（SDK subagent 版：持久角色卡+resume 链，按消息起停零常驻，取代 REQ-062 临时 worker 与进程托管两案） | — | P1 | feat | accepted | user:archie | [spec](../superpowers/specs/2026-12-02-req063-agent-workers-sdk-design.md) · [plan](../superpowers/plans/2026-12-02-req063-agent-workers-sdk.md) · [retro](../retros/2026-12-02-req063-agent-workers-sdk.md) | 同左 6 任务（feat/req063-agent-workers，`c4ed7c03..2e65bbc2`+复核修复 `4407b01f`） | **演进**:REQ-062（匿名临时 worker）superseded → 对等持久 CLI 会话案（进程托管 ~400MB/人实测不可接受，Archie 否决）→ spike 实测后 **Archie 裁决走 Agent SDK**（2026-12-02）。**定案**:员工=有持久角色卡+持久上下文的 SDK subagent——`project_agents` 名册表（name/prompt/tools/model/resume 锚）；主 Agent 轮 query() 注入 `agents` 名册 + team MCP（`/api/mcp/team`，sid 身份复用 REQ-062，URL `pm` 透传主 Agent 权限模式）；`dispatch_agent({name,prompt})` 同步跑 `query({resume:员工链, agents:角色卡})`，**续轮重注入角色定义**（SDK agents 不随 transcript 持久化）；员工会话挂树（parent=主 Agent）+ 后台面板复用 worker 卡；名册 CRUD API+项目设置员工卡（增删改查+i18n）。**Task 6 复核修复**:①角色卡进派工 query（原实现丢失，员工裸跑）②`mapCliOptionsToSDK` 透传 `agents`（原被剥）③员工权限不静默 bypass（沿主 Agent pm，缺省 dontAsk）。**退役**:orchestrator 三工具与 workers Map 删除，identity 保留复用。**验证**:560/560 测试+typecheck+build+diff-check 过；临时库 API 冒烟（CRUD/409/绑定/roster/假 sid/WORKER_NOT_FOUND）全过并清理。**2026-12-02 Archie 验收通过**:真实链路两轮全过（roster→派工回收诗句「雁字裁云天作纸，霜林蘸日写秋声」→二轮 resume 答出末字「声」）；验收中发现并修复 team MCP 权限弹框（`9589db4d`，toolsSettings 通道）。**不做**:异步唤醒/超时/员工互派/非 claude（REQ-064+）。 |
| REQ-064 | 聊天用户气泡重复：WS 用户回显行与本地乐观行并存不去重 | — | P1 | fix | accepted | user:archie | _(走查驱动,免 spec)_ | _(待写)_ | **背景**:2026-12-02 Archie 截图（content 项目会话）发一条「你好」渲染两条相同用户气泡；磁盘 JSONL 仅 1 条 user 行（已核 4c370430 会话），纯前端合并层缺陷。**根因**:①发送时 `local_*` 乐观行 + SDK 流推回的 WS 用户回显行（id 为 `generateMessageId` 随机 id，与 REST 行 id 永不相同）并存于 `realtimeMessages`，`computeMerged` 只按 id 对 server↔realtime 去重，realtime **数组内部**无用户行折叠（`dedupeAdjacentAssistantEchoes` 仅 assistant）；②extra 过滤只对 `local_*` 前缀做 server-echo 指纹匹配，孤儿 WS 回显行（local 已被 prune 后到达）漏网；③complete 后 `refreshFromServer` prune 在 JSONL 落盘滞后时 prune 不掉，idle 后无重试触发 → 重复气泡永久停留。**修复**（feat/req064-dup-user-bubble，TDD）:`useSessionStore.ts` 合并层——新增 `dedupeRealtimeUserEchoes`（realtime 内部：同窗口同文本非 local 行被 local 行吸收，图片元数据行优先保留，local 行之间永不折叠故手动重发保留）+ `computeMerged` extra 过滤扩展到全部 realtime 用户行；6 新单测覆盖（含 assistant 折叠回归）。**验证**:6/6 新测试 PASS、typecheck + build 过、diff --check 过；2026-12-02 同步 main 后回归 561/561 PASS（合并 `f350a359`，BACKLOG 三行冲突已解）。**注**:合并 main 后由三道门+Archie「继续做下一个」授权置 accepted；气泡重复场景以 6 单测覆盖（原复现会话 content 项目）。**遗留**（不阻塞）:带引用 hints 的发送文本与回显文本指纹不等属候选 #2 独立问题，另立需求。 |
| REQ-065 | Session-as-Worker 对等会话协作：session 即员工，A2A 邻居发现 + 消息通信 + 异步完成唤醒（主 Agent=项目唯一根，可新建子 session/发任务/跟进；多 provider 员工；消息排队；一层树约束）+ 看板任务真相源（wanxiang backlog 产品化：三档泳道/裁决留痕/派工联动） | — | P1 | feat | review | user:archie | [spec](../superpowers/specs/2026-12-03-req065-session-worker-collab-design.md) · [plan](../superpowers/plans/2026-12-03-req065-session-worker-collab.md) · [retro](../retros/2026-12-03-req065-session-worker-collab.md) | 6 任务全交付（feat/req065-session-worker，`2a991a42..181b1aca`+`0381b5a3`）| **背景**:REQ-063 名册模型交付后 Archie 指出方向性偏差——员工不该是设置表单里的角色卡,而应是**真实 session**（树上可见/聊天可打开/有原生历史）;主 Agent=项目唯一根,拥有调度权:任意新建子 session、给子 session 发消息、跟进;要求对齐 Claude Code 原生 cross-session messaging 的发现+通信语义,并一次做齐（含异步唤醒与排队）。**目标**:①`spawn_worker`——主 Agent 新建子 session（deriveSession 挂树+命名,多 provider）;②`list_peers`——邻居发现（同项目 session:id/名字/provider/角色/忙闲/最后活动）;③`send_to_session`——给指定 session 发消息（复用 handleTaskSend 内核:startRun 抢锁+spawnFn resume+InboundWriter;worker 豁免 a2a_exposed 白名单）;④**异步+完成唤醒**——registry 加完成回调,worker 干完自动唤醒 root（投递结果摘要触发 root 新轮）;⑤**消息排队**——busy 时入队顺序消费;⑥可视化——worker 子会话带徽标+spawn 命名,名册页退役或降级只读。**约束（规则与约束是本需求核心）**:树深度=1（worker 不得 spawn/不得给其他 worker 发消息）;root 唯一性沿用 main_agent 绑定;派生上限;消息长度上限;权限 ?pm= 透传沿用。**验收草稿**:①主 Agent 对话「新建一个员工」→ 树上立即出现子 session;②「看看手下有谁」→ list_peers 返回全部 worker 与状态;③「派 1 号做 X」→ 异步返回,worker session 打开可见对话;④worker 完成 → root 自动收到结果并继续（无人值守）;⑤root 忙时给 worker 发消息 → 排队按序消费;⑥worker 可为 codex/kimi 等 provider;⑦约束:worker 调 spawn/send 被拒。**不做**:worktree 隔离执行（另行入池）、跨项目通信、worker 互派、孙节点。

### REQ-054 四要素
- **背景**:LoopX Wish Console 当前是独立的 React/Vite 视觉原型,使用本地 mock 数据;Planrla 已具备 Express REST、WebSocket、Agent、任务编排和插件 server 能力,需要让愿望控制面进入真实执行链路。
- **目标**:以 Planrla 为执行与实时通信底座,让 LoopX 首阶段可以读取/创建愿望,启动/暂停执行并接收实时事件,同时保持插件边界,不破坏 Planrla 现有 chat/kanban 功能。
- **范围**:①LoopX React 入口可作为 Planrla plugin tab 分发;②Planrla host module 暴露受保护的 `/api/loopx/wishes`、run、events 和 pause/resume API;③复用 Planrla 认证、任务/Agent 和 WebSocket 能力;④LoopX UI 将 mock adapter 替换为可配置 Planrla adapter,离线时保留 demo fallback;⑤OpenViking、决策辅助和真实回滚策略只留接口,不在首阶段完成。
- **验收标准草稿**:①插件可被 Planrla 扫描并启用;②UI 可从 Planrla 读取/创建愿望;③启动执行后能看到 Planrla 任务状态和实时事件;④暂停/恢复状态可往返;⑤未配置 Planrla 时现有 demo 仍可运行;⑥LoopX 与 Planrla 各自 typecheck/build 通过,且不修改用户当前未提交的无关改动。
- **来源**: user:archie(已批准按插件方向执行)。

### REQ-056 四要素
- **背景**:2026-11-07 提交 `763cca1a` 把 `--primary` 从品牌蓝(`217 91% 55%` / 深色 `217 91% 65%`)改成黑白(ZCode zai 基调),但 `--ds-accent`(工作台)、`--nav-*`(导航高光)、logo 仍是蓝色 → 界面同时存在黑主色与蓝主色;另 Codex/OpenCode/Kimi/ZCode 的登录按钮写死 `bg-gray-800`/`bg-zinc-900`,不随主题,深浅色下都是深色。
- **目标**:全站单一主色 = 品牌蓝;主按钮/选中态/焦点环统一;写死的深灰按钮归并到 `bg-primary`。
- **范围**:① `src/index.css` 浅/深两套 `--primary`/`--primary-foreground`/`--ring` 恢复蓝色;② `AccountContent.tsx`、`AgentConnectionsStep.tsx`+`AgentConnectionCard.tsx`、`mcp/constants.ts` 中 Codex/OpenCode/Kimi/ZCode 的登录按钮改 `bg-primary text-primary-foreground`;③ 其余 provider 品牌色(Cursor 紫 / Gemini 青·靛 / Kimi MCP 靛 / ZCode MCP 翠)保留;④ 不动弹窗遮罩、终端、代码块等深色表面。
- **验收草稿**:① 浅色下所有 `bg-primary` 按钮为 `hsl(217 91% 55%)`,深色 `hsl(217 91% 65%)`;② Codex/OpenCode/Kimi/ZCode 登录按钮与 Claude 一致;③ `npm run typecheck` 通过;④ 首页/设置/引导/MCP 四处无黑色主按钮残留;⑤ 深色模式下主按钮文字对比正常。
- **来源**:self(Archie 2026-11-29 UI 走查)。

### REQ-057 四要素
- **CDP 根因（2026-11-29）**:四个工作台页 `nav` 的 `border-right` 为 1px（x=63），同时 `AppContent` 外层侧栏也有 1px `border-right`（x=64），形成相邻双线；MessageHub shell 从 x=65 开始且左 padding 为 0，卡片边线继续贴叠；rail、shell、`.ds-panel` 的计算阴影均为 `none`。
- **背景**:`ChatComposer.tsx` 底部 footer 是 `justify-between` 且无 gap;提示文字 `hidden lg:block` 没有 `min-w-0`/`leading` 约束,在 1100px 下换成两行、左缘紧贴工具组;斜杠命令角标 `absolute -right-1 -top-1` 越出按钮 4px,压住「回车发送」。
- **目标**:提示文字不再占用 footer;完整文案进输入框占位,不丢快捷键信息;footer 只保留工具与发送按钮。
- **范围**:`ChatComposer.tsx`:移除 footer 内的提示 div;新增 `hintText` 并拼到 textarea 的 `placeholder` 第二行(`${placeholder}\n${hintText}`);命令入口由对话气泡图标改为 lucide `SlashIcon`；footer/右侧容器/发送按钮恢复原类名。`MessageComponent.tsx`:助手 turn 头显示真实 provider 名与 `SessionProviderLogo`,不重复显示 provider code chip；`MainContentHeader.tsx`:工作台视图不重复显示顶栏；新会话时顶栏无上内边距并提高到 56px,让标题组垂直居中；`MainContentTitle.tsx`:新会话标题与项目副标题间距 8px；`SidebarContent.tsx`:折叠 rail 宽度从 48px 对齐 `WorkbenchRail` 的 64px,修复消息盒子左边界压到菜单按钮；工作台页去掉 rail 内侧 border-r,由 AppContent 外框提供唯一分隔线（会话页保留内侧边线）；`message-hub.css`:嵌入页左侧留 12px 间距,避免卡片边线贴叠 rail；`AgentSelectorSection.tsx`:Provider tabs 紧凑且窄宽度换行防 ZCode 被裁；已连接状态统一用绿色圆点,与当前选中 pill 区分；`calendar-schedule.css`:日程布局居中限宽；插件安装按钮归并 `bg-primary`。`turnEditSummary.ts`（新增）+ `ChatMessagesPane.tsx`：turn 文件编辑卡「+0 -0」修复——历史消息 `toolInput` 是 JSON 字符串，原内联统计只认对象导致增删行数恒为 0；改为统一解析，且 `count` 由工具调用次数改为去重文件数。`Settings.tsx`：设置弹窗关闭按钮组加 `ml-auto`,贴到标题栏最右(原先紧贴标题)。**2026-11-30 追加（提交 `f91215bf` / `252d34c8`）**：`SidebarProjectList.tsx` + `SidebarProjectItem.tsx` + `projectRowClick.ts`（新增）——项目行点击可收起，单击未选中项目时选中与展开同拍完成（原先依赖控制器自动展开 effect，收起过的项目需点两次）；移除展开时的自动滚动（否则第二次点击会误开刚露出的会话）；`SidebarProjectSessions.tsx`：会话列表缩进 `ml-[22px]` 与项目名左对齐；`SidebarHeader.tsx` + `useSidebarController.ts`：移除「隐藏侧边栏」入口，桌面侧栏常显；`SidebarProjectItem.tsx` + `ProjectActionsMenu.tsx`（新增）：移除收藏操作；项目行改为「文件夹图标（随展开状态切 FolderOpen）+ 项目名 + 新建对话笔按钮 + More 菜单（重命名/浏览文件/移除项目）」；`SidebarHeader.tsx`：移除「项目|会话|回收站」chip 行；`SidebarProjectList.tsx`：移除独立「新聊天」按钮；`SidebarContent.tsx`：会话并入「最近」分组（复用 `FlatSessionRow` 紧凑单行，模块限高 20vh 内部滚动，最多 30 条），回收站入口移到该分组标题行，归档视图补返回按钮；`zh-CN/sidebar.json`：新增 `projects.newSession`；`index.css`：搜索框补 1px 边框；`BackgroundTasksPanel.tsx`：关闭/刷新按钮改为图标。
- **验收草稿**:输入框占位显示两行(主提示 + 快捷键)、footer 无提示文字、无重叠;命令入口显示 `/` 图标且保留 tooltip/角标点击行为;助手头仅显示各 provider 自己的 logo+名称,不重复显示 provider code chip;工作台页面无空顶栏、日程居中限宽、收件箱与左侧菜单树有可见间距且两侧边界清晰、Agent provider tabs 中 ZCode 完整可见;新会话标题组 header 高 56px,组垂直中心与 header 中心一致,标题与副标题间距 8px;CDP 同尺寸验证四个 workbench tab 的 rail 右边界恰为单条 1px（sessions 保留内侧 rail 线与侧栏外边线）；rail、wrapper、card 无阴影；MessageHub shell 与 rail 保持至少 12px 间距；打开含文件编辑的历史会话，turn 编辑卡显示非零增删行数且文件数与去重后的列表一致；设置弹窗关闭按钮位于标题栏最右；tsc/build 通过。**11-30 追加**:侧栏「项目」视图下点击项目行,单击即切换展开/收起,收起过的项目再点一次即展开(不需要第二次点击);项目展开时文件夹图标为打开状态、收起为关闭状态;项目行只有「新建对话 + More」两个按钮,More 菜单含重命名/浏览文件/移除项目且可用;项目列表不显示收藏按钮、不显示独立「新聊天」按钮;搜索框下方无「项目|会话|回收站」chip 行;「最近」分组显示会话并带完整右键菜单,模块高度不超过视口 20%,可内部滚动;「最近」标题行的回收站图标可进入归档视图,返回按钮可回到项目列表;搜索框有 1px 边框;后台任务面板关闭/刷新为图标按钮。**12-01 追加(提交 `905f83ef`)**:rail「会话」在聊天页下高亮,在总览/收件箱/流程/日程页下不高亮(高亮随页面,不随侧栏模式);点「会话」只切回聊天页,侧栏保持项目列表+「最近」,不进入旧的会话平铺列表;其它 rail 入口行为不变。
- **回归记录(2026-12-01)**:`f91215bf` 移除「项目|会话|回收站」chip 行时漏改 rail 的「会话」入口——它仍把侧栏模式设为 `'sessions'`,进入已废弃的平铺会话视图,而 chip 行是该视图唯一出口,导致点一下后项目列表与「最近」全部消失、再点也退不出,只能刷新;同时该入口在主视图下不高亮(`activeRailId` 返回 `searchMode='projects'`,rail 无此项)。判定逻辑抽到 `sidebarRailSelection.ts`(展开态与折叠态共用),折叠态移除已失效的 `onSearchModeChange` prop。验证:新增 10 条测试(去掉修复时 3 条失败),相关 33 条全过,typecheck/build/diff --check 通过,ESLint 0 error;浏览器在聊天页/消息盒子/研发流程/日程任务间来回切换,项目行始终 9 个,平铺列表不再出现。**未验证**:折叠态的点击(桌面已无折叠入口,只做了渲染级测试)。**遗留**:`'sessions'` 模式的平铺列表渲染(`SidebarContent.tsx` 约 70 行)已无入口,属死代码,未清理。
- **来源**:self(Archie 2026-11-29 UI 走查;11-30 追加项来自 Archie 当日反馈)。

### REQ-058 四要素
- **背景**:项目行的「Browse files」现在把左侧侧栏切换到 files 模式,目录树取代项目/会话列表;而 `MainContent` 已有右侧 `ExtensionPanel` 动态标签,用户希望目录树出现在右侧扩展栏,并在保留主对话的同时浏览其他项目。
- **目标**:从项目行打开对应目录树的右侧扩展标签;不改变当前主对话/选中项目;每个项目的目录树标签可独立保留。
- **范围**:①复用现有 `ExtensionPanel` 及其标签栏/关闭/拖拽宽度;每项目一个 file-tree 标签,重复点击激活同一项目标签,不同项目独立;②从侧栏打开项目目录树时不再切换左侧 searchMode 或主会话;③ FileTree 使用标签绑定的项目上下文;点击文件仍打开现有 EditorSidebar,但 `CodeEditorFile.projectId` 必须来自文件树所属项目,不能误用当前聊天项目;④移动端以全屏文件面板打开并返回原会话;⑤其他扩展标签行为不变,关闭文件标签不修改项目/文件数据。
- **验收标准草稿**:①从项目 A 的对话点击项目 B 的 Browse files,右侧出现 B 的文件树标签且主对话 A 保持不变;②同项目重复点击只激活既有标签,不同项目产生独立标签;③在 B 文件树点文件,EditorSidebar 使用 B 的 projectId 读取/保存文件,当前聊天仍为 A;④关闭标签不移除项目或文件;⑤移动端 Browse files 打开全屏文件面板,关闭后回到原会话;⑥现有浏览器/看板等扩展标签回归通过,新增测试、typecheck、build 通过。
- **状态说明(2026-12-01)**:代码 `c144c84b`;Review 标签丢 diff 已修 `ac03dcb4`;会话标题回退整读大文件导致 API 内存溢出已修 `ccd5c4bb`。状态保持 `review`,`accepted` 由 Archie 对照下列证据判定。
- **验收证据(2026-12-01,HEAD `ac03dcb4`)**:
  - ① 主对话不变 + ② 去重与多标签:桌面 1920 宽,主对话为「电脑维护」时打开 wanxiang/planrla 两个文件树标签,重复点击只激活,主对话 URL 与项目不变。
  - ③ 跨项目读写用文件树所属项目:主对话项目为 wanxiang,在 content(`cdc80852…`)的文件树点击 `.planning\.active_plan`。浏览器内观察到 `GET /api/projects/cdc80852…/file?filePath=…\.active_plan` 与 `PUT /api/projects/cdc80852…/file` 都用 content 的 projectId,未误用 wanxiang。**该次 PUT 是验证失误**:保存拦截的正则写错(`file\?`,而 PUT 无查询串),没拦住,请求真实到达服务器,把 `.active_plan` 原样写回(内容 39 字节不变,mtime 变为 10:07:55)。此后手机端复验只做了读取。
  - ④ 关闭标签不改数据:桌面打开 wanxiang/planrla 两个文件树标签后关闭 wanxiang,只剩 planrla 且其树内容可见,主对话不变,侧栏里 wanxiang 项目行仍在。**关闭后重新打开**(2026-12-01 API 重启后补验,服务端日志 `scan dir="." took 36~73ms (869 entries)`):content 的树首次打开、关闭、再打开,三次服务端都返回 869 个条目,树最终都列出了目录。**另记一个前端小瑕疵(非阻塞)**:打开文件树后,列表出现前会先显示约 1~2 秒的「未找到文件 / 检查项目路径是否可访问」(`FileTreeBody.tsx:76` 的条件是 `!hasAnyEntries`,请求返回前即成立;`FileTree.tsx:171` 的 loading 判定 `loadingDir.has('')` 在 StrictMode 双发请求的间隙不成立)。提示文案有误导性,用户会以为项目路径坏了。此前把它归因于「API 拥塞」是错的。
  - ⑤ 手机全屏链路(390×844 模拟):项目卡片「…」→ 浏览文件 → 全屏树(覆盖整个视口,侧栏自动收起,标题为 content)→ 展开 `.planning` → 点 `.active_plan` → 编辑器全屏(读请求仍用 `cdc80852…`)→ 关闭编辑器 → 回到同一棵树且 `.planning` 仍为展开 → 点标题栏返回 → 回到 wanxiang「新会话」,URL 未变。
  - ⑥ 静态标签回归:Markdown/代码审查/内置浏览器/看板/定时/浏览器 6 个标签逐个激活,各只显示自己的内容,无错误边界。
  - 预检:`npm run typecheck` exit 0;`npm run build` exit 0;`git diff --check` exit 0;定向测试前端 16/16、服务端标题倒读 7/7。
- **未覆盖**:软键盘与安全区(刘海)下的真机表现未测,仅桌面浏览器的移动模拟;图片/视频从树打开的层级未逐一验收;保存路径仅上述一次误触,未做有意的保存验证。
- **验收期间发现的独立问题(不属于 REQ-058,未修)**:dev API 进程(pid 随启动变化)运行 6.7 小时后内存 1.3GB、CPU 常驻约 1.3 个核(5 秒墙钟消耗 6.6~6.9 秒 CPU),`/health` 延迟在 0.13~4.0s 间抖动。**根因(已实测确认)**:`server/modules/search/session-search-indexer.ts` 的 `buildIndexForSession` 每次会话 jsonl 变化都调用 `extractSessionText` 把**整个文件**逐行 `JSON.parse` 后重写 `session_search` 行,无节流、无增量;`sessions-watcher.service.ts` 每 6 秒轮询,文件一变就触发。探针实测单次耗时:1537MB→10.7s(提取出 11MB 文本)、1525MB→9.7s、723MB→5.4s、517MB→4.2s;其中一个 1.5GB 文件正在被写入,于是不断触发全量重建。`ccd5c4bb` 修掉的标题整读只是让它不再 OOM 退出,这一处才是 CPU 与内存持续偏高的来源。运行进程日志佐证(`tmp/server-run.log`):启动以来触发会话同步 1955 次,末尾连续出现 `[perf] session sync (file) took 7385ms/7355ms`(同步本身无重活,是 `await` 让出时被索引重建占住事件循环所致),以及 `[api] POST /list took 5345ms`。**已立项为 REQ-059**(改增量更新);2026-12-01 11:10 重启过一次 dev API,约 40 分钟后 CPU 又回到 5 秒墙钟 5 秒以上,重启只能临时缓解。

### REQ-059 四要素
- **背景**:会话全文搜索(`2026-07-02-session-fulltext-search-design.md`)要解决的痛点是「想到某个主题,找不到之前聊过的 session」,做成了 FTS5 按 session 建索引。原 spec 对增量的预期是「单 session <1s」「利用 `updated_at` 检测变化,避免无谓重建」,实现都没做到:`session-search-indexer.ts` 的 `buildIndexForSession` 在会话 jsonl **每次变化**时都把整个文件逐行读、逐行 `JSON.parse`,再整段重写 `session_search` 的一行;`sessions-watcher` 每 6 秒轮询,无节流、无合并、无并发上限。会话文件比 spec 写作时大得多,本机 1920 个会话里有 20 个超过 20MB,最大两个各 1.5GB。
- **实测(2026-12-01,本机)**:
  - 单次重建耗时:1537MB→6.3~10.7s、723MB→2.9~5.4s、517MB→4.2s。其中**只把文件逐行读一遍就要约 5 秒**(1537MB),`JSON.parse` 只占 1.3 秒左右。
  - dev API 重启后约 10 分钟,连续 3 分钟每 250ms 探测 `/health`:688 个样本,**中位数 208ms,p90 2.65s,p99 4.48s,最大 5.45s**;卡顿(>500ms)约 30 次,形态是每 10~30 秒一次、每次 1~5 秒的线性下降——即一个长任务独占事件循环。空闲时直连 `/health` 为 2~3ms。
  - 不重启的后果:运行 6.7 小时后内存 1.3GB、CPU 常驻约 1.3 核;停止前一刻(约 8.5 小时)内存 2845MB、5 秒墙钟消耗 8.8 秒 CPU。
  - `ccd5c4bb` 修的标题整读只是让它不再 OOM 退出;本条才是 CPU/内存持续偏高的来源。
- **已否决的方向(都有实测依据,规格化时不必重试)**:
  - **跳过工具结果行**(1.5GB 文件里 98% 的体积是 `tool_result`,解析后提取出的文本为空):判据 v2 能做到搜索结果完全不变、跳过 72.9% 的字节,但实测耗时 6.3s→5.5s,几乎没赢——瓶颈是读取,不是解析。而且零误伤的判据必须扫完整行,并依赖 Claude Code 的内部行格式。
  - **只做合并 + 串行**:能消除叠加与并发抢占,但 1.5GB 的会话每次安静下来仍要独占 CPU 5~6 秒。Archie 2026-12-01 选择做真增量。
  - **按大小跳过会话**:与原始需求矛盾——最大的会话恰恰是用户投入最多的,不应搜不到。
- **目标**:会话有新内容时,只处理**新增的部分**并更新索引,使单次开销与「新增多少」成正比,而不是与「会话累计多大」成正比;对相同有效索引语料保持 BM25 会话级排序、snippet 与 session 级召回一致。清理已删除会话的 493 条孤儿索引时会改变 BM25 统计母体,该排序变化经 Archie 同意接受。
- **范围(设计修订版待 Archie 复核,详见 spec)**:
  - ① `session_search` 改为每会话多块;按消息边界分块,不拆消息,4000 字符为目标值(超长消息独占块)。记录 JSONL 字节 offset;追加走增量,变短则对该会话 staging 全量重建后原子替换。
  - ② 排序按会话整体 BM25 重算:FTS5 `instance` token offset **连续序列**精确计短语频次;SQLite 自身分词;token 长度用 FTS5 token 统计并补每个块边界 2 个跨换行 token;非正 IDF 使用 FTS5 的 `1e-6` 下限。真实数据 32 查询清理孤儿后严格次序通过(数值并列以 session_id 稳定打破)。
  - ③ watcher 变更合并、索引队列串行;候选块的 trigram offset 批量查询,**不截断候选**以保持排序精确。
  - ④ 旧库用 `session_search_v2` 影子表;旧表继续服务查询,source 扫描后事务内换表并切 `app_config.session_search.phase`;`runMigrations` 不扫 JSONL。
  - ⑤ Claude 与 Codex;归档会话也包含。已有索引但源 JSONL 不存在时保留旧块并标 `source_missing`;当前 219 个已索引且文件仍在的会话也需全量重扫以建立可信 offset。
  - ⑥ 删除 `sessions` 已不存在的 493 条孤儿索引(Archie 同意接受由此带来的 BM25 统计变化);补齐有源文件的 433 个未索引会话(含归档)。
  - 不做:语义搜索、消息级定位、把 thinking 纳入索引、扩展到其它 provider。
- **验收标准草稿**:① 1.5GB 会话追加消息只读 offset 之后的字节,单次 1~2KB 追加写入 p99 <100ms;② bootstrap 完成且大文件持续写入时 `/health` 连续 30 分钟 p99 <100ms、无 >500ms 尖峰,堆不随时间增长;③ 清理孤儿后的同一有效语料上 32 个固定 query 命中集合相同, BM25 分差 >1e-9 的相对次序相同,并列以 session_id 稳定排序;查询覆盖大小写/Unicode/宽泛词;④ 首次重扫后所有有源文件的 Claude/Codex 会话(含归档)都有索引,孤儿不在 FTS;⑤ 截断/删除源文件按 spec 恢复;同大小原地改写属已知不覆盖边界;⑥ 旧表迁移可中断续跑,切换原子;⑦ 查询 ≤1600 命中 p99 <1.5s且不截断候选;typecheck/build/diff-check 通过。首次迁移重扫约 652 个文件/7.1GB,旧索引在切换前继续服务。
- **来源**:user:archie(2026-12-01,REQ-058 验收期间发现,选定「立新需求做真增量」)。
- **调研结论(2026-12-01,详见 spec)**:Archie 选择「首次完整重扫」,排序优先精确。整行替换大会话写入要 2~6 秒;多行按消息边界追加块约 2.8ms。短语频次用 FTS5 `instance` 的 token offset **连续序列**精确计数(取 trigram 次数最小值会误计);query trigram 必须由 SQLite 自身分词;BM25 用 FTS5 IDF 下限 `1e-6`;会话长度用 FTS token 数并补每个块边界 2 个跨换行 token。清理孤儿后,32 个中文/大小写/Unicode/宽泛 query 的命中集与严格次序一致(数值并列按 session_id 稳定排序);1084 个命中约 0.86s。旧索引无 read_offset,首次要重扫 **652 个源文件/约 7.1GB**(219 个已索引且文件在 + 433 个未索引且文件在);迁移用影子表,扫描期间旧表继续服务,完成后原子切换。Archie 明确同意清理 493 个孤儿并接受它造成的 BM25 排序变化;源文件缺失但 sessions 行仍在的旧索引保留。另记:2026-12-01 12:39 dev API 再次 OOM(堆 3.3GB,存活 89 分钟),现以 4GB 上限恢复运行。
- **来源**:user:archie(2026-11-30 UI 反馈)。

### REQ-037 四要素
- **背景**:dogfood task 3/4(agent stage)prompt 后零产出零 event,静默挂死。**根因(经 task 5 确认)= GLM 代理**:planrla server 继承环境 `ANTHROPIC_BASE_URL=http://127.0.0.1:15721`(GLM 代理)+ `DEFAULT_*_MODEL_NAME=glm-5.x`,`claude-sdk.js:160` 把 `...process.env` 全传给 SDK → spawn 的 claude CLI 走 GLM → **GLM 对工具密集的 agent 任务(tsc+test+MCP task_next)塌方挂死**(参见 memory [[planrla-glm-proxy-tool-failure-rootcause]])。task 1/2(简单镜像)勉强能跑;task 3/4(4 阶段+tsc+MCP)塌。**task 5 重启 server 清 GLM env 后,4 阶段流水线完整跑通(success)**,100% 确认根因。`claude-sdk.js:692` for-await 无超时只是放大症状。
- **目标**:agent stage 不因 GLM/代理塌方而静默挂死;agent 任务走真 Anthropic(不继承宿主 GLM env);挂死有超时兜底 + aux.sessionError 可见。
- **范围**:① **spawn env 剖离 GLM**——`mapCliOptionsToSDK` 的 `sdkOptions.env` 不传 `ANTHROPIC_BASE_URL`/`DEFAULT_*_MODEL_NAME`(或为 agent 配独立真 Anthropic key),主 chat 保留 GLM;② **runner stage 超时兜底**(`Promise.race` 默认 10min → abort + `updateTaskAuxFlags({sessionError:'stage timeout'})` + task fail + worktree 清理);③ CLI 子进程 stderr 捕获到 server 日志。推荐 ①+②。
- **验收草稿**:① 在 GLM 代理环境下建 agent 任务 → 不挂(agent 走真 Anthropic);② 模拟 spawn 不 yield → stage 超时触发 → task fail + worktree 释放 + aux.sessionError='stage timeout';③ 主 chat 仍走 GLM(剖离只影响 agent);④ server 日志含挂起子进程 stderr。

### REQ-034 四要素
- **背景**:dogfood 实测——agent 全程在 worktree 写码 + commit,但 `task.auxFlags` 全程全 false、`updatedAt` 卡在建任务时刻,UI 徽章看不到任何进度。根因:`runner.spawnFn = queryClaudeSDK`(进程内 claude SDK),SDK 的 events(thinking / tool_use / TodoWrite / Plan)没经 `RunnerWriter` → `auxBridge` 桥接到 `task.auxFlags`。
- **目标**:agent 执行过程中 auxFlags(hasPlan/hasTodos/hasTask/askUserWaiting/sessionError)实时反映;UI 徽章 + updatedAt 随 agent 事件推进。
- **范围**:主改 `runner-writer.ts` + `aux-bridge.ts` + `claude-sdk.js` 的 event emit/转发。对照 MindFS `appcontext.go:805-869` aux 桥接。不改 store schema(aux 列已在)。先实测确认 queryClaudeSDK 是否 emit events、writer 是否接。
- **验收草稿**:① 建 agent 任务,跑过程中 UI aux 徽章实时变化(TodoWrite→hasTodos 亮、出错→sessionError 亮);② `task.updatedAt` 随事件推进;③ 既有测试不回归。

### REQ-036 四要素
- **背景**:dogfood task 1 疑 worktree 实际 HEAD=main 与 task.worktreeBranch 不一致;task 2/3 两次未复现。
- **目标**:worktree HEAD 与 task.worktreeBranch 恒一致。
- **范围**:`worktree-setup.ts` 的 `git worktree add` 命令(`-b <branch> <base>` 构造)+ 排查 agent 执行中是否 checkout 别处。
- **验收草稿**:① 建任务后 `git -C worktree branch --show-current == task.worktreeBranch`;② agent commit 后 HEAD 仍在 branch、working tree 含改动。
- **来源**:self(dogfood 实测)。**降级 P3**:2 次未复现,疑 agent 偶发 checkout,非系统性。

## Spec / Plan 就绪,待执行
| ID | 标题 | P | 状态 | 来源 | 备注 |
|----|------|----|------|------|------|
| REQ-005 | Provider 诊断面板 | P1 | plan | self | spec + plan 齐在 `feat/provider-diag` 分支(4 commits 纯文档,0 实现);待派 subagent。M3 里程碑 |
| REQ-038 | kanban pending reply(待回复状态/提醒) | — | spec | self | released |

## Backlog(待细化)
| ID | 标题 | P | 类型 | 状态 | 来源 | 备注 |
|----|------|----|------|------|------|------|
| REQ-021 | UX 对齐 Codex 母项(动效 + 网页/图片预览 + 交互优化) | P1 | feat | backlog | align:codex | 独立 UX 专项,可先行;REQ-027 是其首切片(在 review);母项 REQ-022 parked |
| REQ-028 | Grok Build CLI provider(SuperGrok 订阅 OAuth) | P2 | feat | backlog | self | **第 7 个 provider**(Kimi 已第 6,随 v0.8.6);[spike](../design-drafts/req028-supergrok-xai-oauth-spike.md) 方向 v2:走 CLI agent provider(仿 opencode spawn,非 http 异类);官方 OAuth 干净;⚠️ tier 403 + streaming-json schema 待实测 |

## Parked(暂搁,不进近期队列)
| ID | 标题 | 来源 | 搁置原因 |
|----|------|------|----------|
| REQ-006 | License 试用/离线授权 | self | 商业化,等核心锁型(M6) |
| REQ-007 | 桌面更新渠道(stable/beta/internal) | self | 商业化,等核心锁型(M6) |
| REQ-015 | 跨对话上下文共享(母,L2/L3/C3/C4 后续阶段) | self | 首切片 REQ-016 已发;母剩余阶段待排 |
| REQ-022 | 对齐 Codex 全特性集(母) | align:codex | 需先 Codex 特性审计 → Archie 标优先级,再拆子 REQ;UX 子集已拆 REQ-021/027 |

## Blocked(冻结/待想清楚)
| ID | 标题 | P | 类型 | 状态 | 冻结原因 |
|----|------|---|------|------|----------|
| _(暂无)_ | | | | | |

## Released / Superseded
| ID | 标题 | 版本 | spec | 备注 |
|----|------|------|------|------|
| REQ-051 | Android 侧边栏 web UI 对齐 + 桌面端切换迁移 + Kimi stream_delta | v0.14.0 | _(追溯录,无 spec)_ | 22 commit:侧边栏图标/头部/列表/空状态/logo(PNG 替 Canvas)对齐 web 卡片风格;桌面端切换迁侧边栏底部(Material 图标替 emoji);Kimi 完整回复切 stream_delta;登录卡片填满(之前窄留白 UI 问题);多个 fix。stream-text 抽取进行中未进本版 |
| REQ-050 | ZCode (Z.AI) provider(第 8 个 provider) | v0.12.0 | _(追溯录,无 spec)_ | zcode-cli.js 桥 + 7 个 provider 模块(list/zcode/)+ ZcodeLogo;session-query/a2a MCP 跳过(ZCode 不允许外部改配置)。ZCode 实现在 v0.11.1 tag 之后,语义 minor 故发 v0.12.0 |
| REQ-042 | 系统通知(renderer 触发 + reply/action 回调,2026-07-21 spec) | v0.9.0 | P2 | feat | released | self | [spec](../superpowers/specs/2026-07-21-req042-system-notification-reply-design.md) | _(走查/kanban 驱动)_ | v0.9.0 发版录 | **2026-12-02 补录**:check-req-status 报 ORPHAN(有 spec 无条目)——代码 `581c0900..7113be6f` 已随 v0.9.0 交付,历史整理时丢行,按 spec 文件与 commit 链补最小条目 |
| REQ-043 | kanban goal-stop-hook(stage 级 /goal 式自主) | v0.9.0 | [spec](../superpowers/specs/2026-07-22-req043-kanban-goal-stop-hook-design.md) · [plan](../superpowers/plans/2026-07-22-req043-kanban-goal-stop-hook.md) | Stop hook 顶层 `{decision:'block'}` + task_complete MCP + maxTurns(默认 300)兜底;catch-all matcher(spike 证 glob 不命中 MCP 全名);`2fc2021` 合 main;typecheck + 208/208 + final review 可合并 |
| REQ-041 | 聊天列表迁移 virtua 消除翻页抖动 | v0.8.6 | [spec](../superpowers/specs/2026-07-17-req041-virtua-migration-design.md) · [plan](../superpowers/plans/2026-07-17-req041-virtua-migration.md) | 根因 react-virtual 异步 measureElement 两次 commit,补偿层(RAF/RO/批次)全证伪;改 virtua VList 同帧补偿。Archie electron 已验。**取代 REQ-029/031/032** |
| REQ-029 | loadEarlier 翻页 scroll RAF 补偿 | v0.8.3 | _(plan `2026-07-10-req029-scroll-raf.md`)_ | ⚰️ **superseded**:方案(RAF 补偿)被 REQ-041 证伪取代 |
| REQ-031 | 对话底部大片留白(virtualizer 高度虚高) | v0.8.4 | [spec](../superpowers/specs/2026-07-13-req031-chat-bottom-whitespace-design.md) | ⚰️ **superseded**:被 REQ-041 virtua 取代 |
| REQ-032 | 消除初始滚动冲底(F1 首帧锚定 + F3 estimateSize 滚动平均) | v0.8.3 | [spec](../superpowers/specs/2026-07-11-req032-chat-initial-scroll-rush-design.md) | ⚰️ **superseded**:被 REQ-041 virtua 取代 |
| REQ-039 | chat render perf | _(未发版)_ | [spec](../superpowers/specs/2026-07-16-req039-chat-render-perf-design.md) | ⚰️ **superseded**:方案被 REQ-041 virtua 取代(分支 0 commits 占位);`feat/req039-perf` 可删 |
| REQ-035 | kanban worktree 装 node_modules(junction) | v0.8.3 | _(dogfood `d5af7fe` + task 5 实测;含 removeWorktree inverse)_ | |
| REQ-016 | 跨会话上下文 MCP 定点查询 + 全局搜索(L2+L3) | v0.8.0 | [spec](../superpowers/specs/2026-07-08-req016-mcp-query-design.md) | L2 `query_session` + L3 `search_conversations`(FTS5)+ `/search` 命令 + 结果卡片 |
| REQ-013 | 会话重命名(chat 触发 MCP 工具) | v0.8.0 | [spec](../superpowers/specs/2026-07-09-req013-session-rename-chat-mcp-design.md) | |
| REQ-026 | Sessions 切换按钮去双徽标(只留 completed 计数) | v0.7.1 | _(ad-hoc)_ | |
| REQ-024 | 合并「对话」与 Running sessions 侧边栏视图 | v0.7.0 | [spec](../superpowers/specs/2026-07-06-merge-chat-running-sessions-design.md) | |
| REQ-025 | 侧边栏状态 UI 统一(Projects / Sessions / 搜索) | v0.7.0 | [spec](../superpowers/specs/2026-07-07-req025-sidebar-status-ui-unify-design.md) | |
| REQ-023 | 桌面端外链系统浏览器打开 | v0.6.2 | [spec](../superpowers/specs/2026-07-06-external-link-handling-design.md) | accepted(已发,从 In Progress 移入) |
| REQ-011 | 桌面端自动更新(Tasks 1-9,含 e2e) | v0.6.0/v0.6.1 | [spec](../superpowers/specs/2026-07-03-req011-auto-update-design.md) | v0.6.0→v0.6.1 升级 e2e 实测通过;R2 更新源 live |
| REQ-018 | 桌面端 i18n 完整改造 + Android UI 修复 + 云设备管理 | v0.5.0 | _(ad-hoc 7716098)_ | 80 文件 +1944/-699 |
| REQ-017 | Linux headless server Docker 镜像(server-only) | v0.5.0 | _(ad-hoc 36bf31f)_ | |
| REQ-008 | Android 多主机扫描/管理 | ~v0.5.0 | _(已核对:HostScanner.kt 真实现)_ | |
| REQ-012 | 桌面 native ABI 修复(sync-native-abi + npmRebuild=false) | v0.4.1 | _(ad-hoc dfaf4be)_ | |
| REQ-002 | 文件树增量加载 + react-window 虚拟化 | v0.4.0 | _(feat/file-tree-v2 破例直发)_ | |
| REQ-010 | 桌面打包模式禁用 restartRequired 误报 | v0.3.0 | [spec](../superpowers/specs/2026-07-02-req010-restart-required-fix-design.md) | |
| REQ-001 | 官网落地页(Cloudflare Pages + release feed) | v0.3.0 | [spec](../superpowers/specs/2026-07-02-landing-page-design.md) | |
| REQ-000 | 桌面端三态主题(system/light/dark) | v0.2.0 | _(未走本流程)_ | |
| REQ-004 | WebSocket 消息节流/合并 | main(M2) | _(M2-C ws-batch 覆盖:`2e64af3`)_ | |
| REQ-003 | 会话列表分页/缓存 | main(M2) | _(M2-D projects-perf 覆盖:batched SQL + N+1 消除)_ | |

> 注:v0.1.0 / v0.2.0 / v0.3.0 / v0.4.0 已含的其他完成项(桌面体验默认值 / 自绘标题栏 / 三态主题 UI / fr i18n / 项目性能优化 / 发版流程基建)未逐条回填 BACKLOG,见 CHANGELOG.md 与 `V1_PRODUCT_ROADMAP.md`「P0 完成记录」。
