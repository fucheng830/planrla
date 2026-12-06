# REQ-075 Planrla 对话回合级折叠设计

> 日期：2026-12-06 · 来源：Orca item 38 · 参考 `C:/workspace/项目/wanxiang` 的 master 实现、`docs/superpowers/specs/2026-12-05-chat-turn-fold-design.md` 与 `docs/design/chat-turn-fold-20261205/回合折叠原型-2026-12-05.html`

## 目标

在 Planrla `packages/chat` 的消息列表上，为长回合增加折叠头、相邻同类工具组和实时追问缩进，降低工具密集型对话的纵向噪音。用户消息气泡、短回合直通、权限请求可见性、既有工具展开和文件 diff 链路保持不变。

## 设计与边界

1. **纯前端推导**：不改变 transcript/schema。`ChatMessage[]` 在 `ChatMessagesPane` 中推导为 Turn 与 raw 行；已完成且 assistant 块数 `> TURN_FOLD_MIN_BLOCKS`（6）的 Turn 可整回合折叠。进行中回合保持展开、显示实时计时与停止入口；压缩边界前回合默认收起。短回合不显示回合头；error 与 compact summary 是 raw 终止边界；当前 Turn 中的 task notification 作为单独 `MessageComponent` item 保持原渲染、不终止 Turn，无 Turn 时仍 raw；REQ-071 `cron-trigger` 保持原样 raw 卡，并作为其后助手 Turn 的起始输入，不能被折叠或工具组吞并。
2. **用户气泡不折叠**：起始 user 消息仍作为独立 raw `PaneRow` 按原 `MessageComponent` 渲染；后续 assistant 块与活动中的追问聚为一个 turn row。折叠只影响 assistant 回合体，不隐藏问题本身。
3. **追问判定适配**：Planrla `ChatMessage` 没有受支持的 `isRecap` 字段，历史消息不凭序列形状猜追问。仅当会话仍在 processing、当前 turn 已有 assistant 块且该块时间戳落在当前 `SessionActivity.startedAt` 之后时，夹在 assistant 块之间的 user 消息才作为实时追问；这样新 run 的首条 user 不会被误判为上一回合追问。缺少可靠时钟时安全回落为新回合。历史会话一律切成新回合。服务端 `complete` 已提供 `aborted:boolean`，前端保留短期终止标记，并在新 run 开始时重置；abort 标记优先结束当前回合。不新增后端字段，也不承诺历史回溯识别。
4. **工具分组**：相邻 `bash/search/read/edit` 工具行合组；`Read` 从 `ToolRenderer.getToolCategory` 归为 `read`。为让纯 grouping 单测不加载整个 React 工具渲染树，将分类函数收敛为 `tools/toolCategory.ts` 纯模块并由 `ToolRenderer` 原路径 re-export。task/todo/plan/agent/question/default 保持独立行。失败调用所在组默认展开并显示失败计数；用户拒绝/权限超时不作为工具失败。
5. **虚拟化**：`virtua` 的 `VList` 数据从单条消息改为 `PaneRow[]`（raw message 或 turn）。保持 stable message keys、分页、quiet-turn 离场、diff 弹层和流式最后行 `keepMounted` 的语义；回合项不可拆分到不同虚拟行。
6. **兼容**：回合操作条承接原最后 assistant 块的复制/朗读/fork/时间动作，fork 截止点仍为最后 assistant 块；现有编辑汇总卡仍显示。将操作条与编辑汇总抽为共享 `MessageTurnEndBar`，供直出消息与 TurnContainer 分别单次调用，避免拆坏 Archive 等直接 `MessageComponent` 用法，并将已超 500 行的 MessageComponent 收敛到文件卫生上限内。权限请求 pending 时强制展开并禁用折叠。保留 `.md-prose` 与 REQ-069 动效 class/token，不做无关重排。
7. **头像与翻译**：以 `TurnAvatarContext` 注入 Planrla `SessionProviderLogo`，上下文未提供时显示中性图标。新增 i18n 仅维护 zh-CN/en，并在宿主 `src/i18n` 与 `packages/chat/src/i18n` 两侧同步。
8. **灰度**：提供 `TURN_FOLD_ENABLED` 集中开关（初始启用）与常量 `TURN_FOLD_MIN_BLOCKS = 6`。关闭时 PaneRow 全部退化成 raw，原消息渲染与虚拟化形态保留。

## 不做

- 不新增 recap 字段、消息持久化或后端 reason 字段；不回溯修正历史追问。
- 不改无关 providers、工具卡主体、动画样式、Markdown 渲染或 transcript。
- 不做全局折叠记忆、自动失败自愈推断、工具行大规模样式重写。
- 不合并 main；交付截图并等待 Archie 复验。

## 验收标准

- 移植并改写万象 `turnGrouping` 38 条纯函数测试与 `TurnContainer` 14 条渲染测试，覆盖 Planrla 无 recap 回落、aborted 短期分流、失败组、Read 分类、PaneRow 用户气泡保留和虚拟化关闭回退。
- `npm run typecheck`、`npm run build`、全量测试、相关 chat tests 和 `git diff --check` 全通过。
- 真实 app 截图交付：折叠态、展开态、工具组展开、实时追问缩进、暗色、灰度开关关闭对照。
- REQ-073 `.md-prose` 与 REQ-069 动效无回归；不合 main，等待 Archie 验收。
