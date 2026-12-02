# REQ-062 主 Agent 编排实施回顾

- **日期**：2026-12-02
- **状态**：Archie 验收通过；已本地合入 main（`5cded95e`），尚未推远端
- **分支**：`feat/req062-main-agent`（已清理）
- **范围**：项目主 Agent 绑定、orchestrator MCP、异步 worker、派生树与后台任务面板联动

## 交付

- `projects.main_agent_session_id` 幂等迁移、绑定查询/更新、删主 Agent 会话时事务解绑。
- 项目绑定 API、项目列表字段；会话右键设为/取消主 Agent、Crown 徽标、简中/英文文案。
- `chat.send` 只对未归档 Claude 主 Agent 注入 orchestrator MCP URL；每次工具调用以 sid 实时校验身份。
- MCP 工具 `derive_worker`、`worker_status`、`worker_collect`；worker 立即异步派生、输出来自 provider writer、结果留在进程内 Map。
- worker 在 REQ-061 会话树与后台任务面板显示；后台面板 stop 调 provider abort，未获 provider 确认不会假报停止。

## 验证

- `npm run test`：546/546 PASS。
- 新增侧边栏主 Agent 源码测试：3/3 PASS。
- `npm run typecheck`：通过。
- `npm run build`：成功；输出含仓库既有 Browserslist 过期、CSS minify 解析与大 chunk 警告。
- 临时 SQLite + 3005 端口 API 冒烟：绑定主 Agent、MCP tools/list 返回三工具、绑定 sid 对 worker_status 通过身份校验、假 sid 被拒、未知 worker 返回 WORKER_NOT_FOUND、非法 provider 在 spawn 前被拒；最后解绑并删除测试 session，停服务并清临时库。
- Archie 授权后执行一次真实 Claude worker 验收：派发立即返回 workerId，状态到 completed，worker_collect 返回精确文本 `REQ062-WORKER-OK`；测试主会话和 worker 均解绑/删除清理。未触碰远端发布。
- 既有 `sidebarRailSelection.test.tsx` 有 1 个失败；此前 REQ-061 已在干净 HEAD 复现同一失败（overview key 断言），与 REQ-062 无关。

## 经验与后续

- `projectsHaveChanges()` 必须比较新增 `mainAgentSessionId`，否则 silent refresh 会拿到新绑定但保留旧 React 对象，徽标不更新。
- worker writer 必须把 provider-native session id 写回 `sessions`；只记录在 worker Map 会让会话历史映射断开。
- workers Map 重启即丢，子 session 与派生父子关系仍落库；后续若需要重启恢复 worker 结果，单独设计持久化需求。
- 解绑/换绑/归档立即阻断新工具调用；已启动 worker 不受身份变化影响。

## 方向修正（2026-12-02，Archie 反馈）

REQ-062 验收后 Archie 展示其 wanxiang 实践（项目大管家 + 1-8号员工）并指出实现方向偏离。回访 wanxiang 会话记录（transcript `70272981`=项目大管家、`48b589fd`=5号员工等）核实：该模式的本质是**持久命名对等会话 + Claude Code 原生 cross-session messaging**（`ListAgents` 发现 peer、`SendMessage` 投递到 `\\.\pipe\LOCAL\cc-msg-*` 收件箱并唤醒接收方），会话间是同事关系而非主从。官方文档核实（agent-teams / cross-session-messaging / agent-sdk）：

1. agent teams 仅在交互式 CLI 会话可用；Agent SDK（`query()`，即 planrla `server/claude-sdk.js` 的路线）与 `-p` 模式下**不存在 teammates**，命名 subagent 只是普通 subagent——REQ-062 的 derive_worker 走 SDK 路线，永远到不了对等会话模式。
2. 原生 agent teams 也不对应该实践：teammate 由 lead 孵化、一队绑一会话、不能收编既有持久会话。
3. 对等会话消息是纯文本；原生 Task 工具的任务列表只在单队内共享，跨会话任务板需要自建存储。

**结论**：REQ-062 置 superseded（基建保留：REQ-061 树、绑定/徽标、后台面板）；orchestrator MCP 三工具与临时 worker 语义由 **REQ-063（对等会话编排）** 取代——planrla 托管持久命名 CLI 会话组，经 `CLAUDE_CODE_MESSAGING_SOCKET` 投递消息，先做两会话互发的 Windows 管道 spike。教训：**做编排特性前先确认目标平台的原生协作协议，自造协议前先问「用户在原生工具里是怎么干活的」。**
