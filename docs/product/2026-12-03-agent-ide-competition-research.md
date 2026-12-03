# 竞品研究：第三代 Agent IDE 交互模式（Mira / Orca / Codeon）

- **日期**: 2026-12-03
- **目的**: 为 REQ-065b（侧边栏团队树）与后续 REQ-065c（活动流）/REQ-066（worktree 隔离）提供交互设计参照
- **结论速览**: 三家分别代表「Needs-you 队列」「状态看板」「审批闭环」三种交互重心；planrla 已实现其中大半，差距集中在「Needs-you 就地应答」与「Stalled 停滞检测」

---

## 1. Mira（mirasim.ai）——第三代：调度员角色产品化

**定位**：你只管拍板，一群 AI 同时干活。核心创新是 **Needs-you 队列 + Turn Island**。

### 会话列表
- 按 workspace 分组，仓库与每个 worktree 各占一行，会话折叠其下（可切换 By conversation / By status）
- 搜索含转录全文匹配；⌘K 排序 = 等待你的会话 → 运行中 → 其余按最近活动
- 30 天未动会话移入底部「Older sessions」；并发上限（"Sessions at once"），超出显示 "Waiting for a slot"

### 会话状态五类
Running / **Needs you**（代理提问、请求权限或需决策，就地回答不重启）/ Queued（后续 prompt 排队）/ **Stalled**（长时间无进展，显示原因：静默 N 秒、某具名工具仍在跑、等模型、进程仅存活）/ Done / failed

### Turn Island（顶部悬浮岛）
- 仅显示你自己启动的回合；折叠态 = bot 脸（闲时闭眼/运行睁眼/需要你时看向右侧）+ 最重要一态
- 优先级：**Needs you > Failed > Finished**，否则显示运行数
- 展开态列出各回合；点击跳会话；权限请求/四选项/单行问题**从岛下落卡就地应答**
- 组标签运行时脉冲闪烁，等待用户时以不同方式脉冲

### 其他值得抄的
- 转录内联：sub-agent 独立块（简报/轨迹/结果）、Plan 实时进度计数、live usage 每回合一行（耗时+上下文百分比）
- 删除三档（仅 Mira 记录/加删代理转录/加删 worktree，Git 拒绝删有未提交更改的 worktree）
- "Copy resume command"（原 CLI 续聊）；外部会话导入原位续开不复制

## 2. Orca（orca.dev）——第二代：本地多 Agent 状态看板

**定位**：本地多开 Agent，核心是 **Agent Dashboard 状态看板**。

- Worktree 级看板四列：**Needs You**（琥珀 ？）/ **Working**（spinner）/ **Done**（绿点）/ **Idle**（~30 分钟无汇报即静默，默认隐藏）
- 点击卡片聚焦该 agent 的终端；可在侧边栏旁或弹窗打开（Settings → Experimental → Agent Dashboard）
- 侧边栏 worktree 行与 agent 行**都镜像状态指示**
- 每个 agent 独立 worktree（隔离执行——即我们 REQ-066 计划的方向）

## 3. Codeon（codeon.zhkeang.com）——审批闭环产品

**定位**：四步循环「理解 → 行动 → 验证 → 请示」，把**审批做成信任底座**。

- 每步变更都有 diff 可审；检查点自动创建（#1–#4），可回滚任意一步
- 请示卡片：「请求授权 · Bash」+ 命令明文 + 拒绝/允许；**手机远程审批**（会话实时直播/路上叫停/一键批拒）
- 会话状态徽章：运行中 / 等待授权 / 空闲 / 等你处理 / 已完成；「后台收件箱 · 已完成 2」提醒
- 面板元信息：变更计数 / 上下文用量百分比 / 检查点数

---

## 对照 planrla 现状（REQ-065 后）

| 能力 | Mira | Orca | Codeon | planrla 现状 |
|---|---|---|---|---|
| 多会话并行 | ✅ workspace+并发上限 | ✅ worktree/agent | ✅ 多会话徽章 | ✅ 多 worker 并行 |
| Needs-you 队列 | ✅ Turn Island 就地应答 | ✅ 看板列 | ✅ 授权卡片 | ❌ **最大差距**：worker 权限请求无就地应答（现在靠 dontAsk 拒绝） |
| 状态看板 | ✅ 组标签脉冲 | ✅ 四列 Dashboard | ✅ 会话徽章 | ✅ 看板真相源视图（REQ-065）+ 侧边栏徽标 |
| 事件时间线 | ✅ Turn Island 展开态 | ❌ | ✅ 后台收件箱 | 📋 REQ-065c 计划中 |
| worktree 隔离 | ✅ 每 session worktree | ✅ 核心 | ✅ 风险隔离 | ❌ REQ-066 待池 |
| Stalled 检测 | ✅ 带原因 | ✅ Idle 30min | ❌ | ❌ |
| 检查点/回滚 | ❌ | ❌ | ✅ 检查点+回滚 | ❌ |
| 移动端审批 | ❌ | ❌ | ✅ 手机批/拒 | ✅ 已有手机端（REQ-060 系列） |

## 对 REQ-065b 及后续的输入

1. **REQ-065b 侧边栏团队树**（本次 spec）与 Mira 的 workspace→sessions 分组、Orca 的侧边栏状态镜像同构；两家都验证了「树/列表行内直接镜像状态」是正确方向——我们已裁决的节点状态点+内联摘要成立。
2. **Needs-you 就地应答**是三家共同的核心（Mira Turn Island / Orca 看板列 / Codeon 授权卡）。planrla 现在员工轮 dontAsk 会拒绝一切需审批调用——建议 REQ-066 或 065c 加入「worker Needs-you 队列」：worker 权限请求/提问进入 root 唤醒队列，root 轮内就地向用户转达。
3. **Stalled 检测**（Mira 带原因的停滞/Orca Idle 30min）值得纳入 worker-summary 端点的后续增强（当前只有 running/completed/failed/timeout 四态）。
4. **worktree 隔离**（REQ-066）已被三家全部验证为核心能力，优先级应提升。

---

**来源**: [Mira Docs — Sessions](https://mirasim.ai/docs/sessions) · [Mira Docs — Concepts](https://mirasim.ai/docs/concepts) · [Mira Docs — Reference](https://mirasim.ai/docs/reference) · [Orca Docs — Agents & sessions](https://orca.dev/docs/model/agents-sessions) · [Orca Docs — Worktrees](https://orca.dev/docs/model/worktrees) · [Orca Docs — Settings](https://orca.dev/docs/settings) · [Codeon 官网](https://codeon.zhkeang.com/)
