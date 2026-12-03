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

## 4. 开源与商业模式（2026-12-03 补充调研）

### 4.1 Mira（Mirasim, Inc. → mira.pro）——闭源商业化 + BYOK 不抽成

- **代码**：闭源。不开源 IDE 本体，但可运行开源 agent（Claude Code/Codex/OpenCode 等）与本地模型
- **主体**：Mirasim, Inc.（Delaware；文档提及关联计费主体 Dadao），无公开融资记录（Crunchbase 无数字）
- **定价**（改版过渡期，以结账页为准）：
  - **Free $0**：BYOK（自带订阅/API key 调用**零抽成、不耗 credits**）+ 11 个内置 agent 工作区 + 桌面/手机/iPad 同步；团队空间 ≤3 人
  - **Personal Plus $19/月**：35 平台实时数据 + token 包加赠 50% + 优先队列
  - **Space Plus $19/空间/月**（含 6 人，加人 $6/人/月）：跨空间派活、权限、发布 agent
  - **云空间 $49/月起**（含 Space Plus；合盖续跑；加人 $30/人/月）
  - **Enterprise $30/人/月起**：SSO/SCIM/审计/席位池/**可自托管（按合同）**
  - **Credits**：$1=1 credit（6 个月有效），模型按倍率扣（Opus 5.5 ≈2.5×）；宣称同价 token 量最高 10× 于 Cursor
- **模式本质**：Freemium 协作工作台——免费层吃透个人 BYOK 用户，向「团队协作 + 云端常驻空间 + 企业合规」收钱

### 4.2 Orca（Stably AI / Lovecast Inc.）——MIT 全开源，YC 的分发打法

- **代码**：**MIT 全开源**（[stablyai/orca](https://github.com/stablyai/orca)，153.4k★ / 27.7k commits /「ship daily」），Electron+Vite+TS pnpm monorepo；云端/中继基础设施留在私有仓库
- **主体**：Stably AI（YC W22，标准 $500K deal；Amino 等跟投，总额未证实）；现有收入来自**另一条产品线**——AI Playwright QA 测试（Free/$60 Team/$250 Growth/企业定制）
- **Orca 本身**：零定价、零抽成，纯 BYO（bring your own everything）；无官方付费版
- **模式本质**：**开源获客漏斗**——用免费 orchestration 客户端铺量，变现路径（未官方官宣）：托管云 runtime、企业功能（SSO/审计）、托管基础设施、向 Stably QA 产品导流
- **启示**：153k★ 的 MIT 客户端 + 私有云组件 = 「open-core 未完成的 open-core」；桌面端签名走 SignPath

### 4.3 Codeon（中环柯昂（深圳）科技）——AGPL 开源 + 托管模型双发行

- **代码**：[boona13/codeon](https://github.com/boona13/codeon) **AGPL-3.0-or-later**（网络服务使用须开源）；仓库仅 3 commits / 5★，README 自述「原为付费产品，开源版移除了授权/注册/Stripe/Supabase 层」
- **官网版（codeon.zhkeang.com）与开源版是两个发行**：官网版闭源、需手机号登录、已签名安装包（macOS/Windows/Android/iOS/浏览器扩展），页面完全不提 GitHub
- **收费**：官网版「免费开始」+ **托管模型内置**：Pride Mini 不限用量；Pride/Pride Max 每日额度（北京时间 0 点重置），Pride Max 多模型并行作答+交叉复核
- **技术栈**：Electron + Monaco + Claude Agent SDK + node-pty/MCP
- **模式本质**：**国内「免费额度 + 托管模型」打法**——软件免费，模型绑定自家托管（类似 manus 早期/国内套壳定价惯例），开源版用作开发者信任背书（AGPL 防白嫖商用转售）
- **隐私**：后端与中继宣称可私有化自托管，模型上游可自行配置

### 4.4 三种模式对照

| 维度 | Mira | Orca (Stably) | Codeon |
|---|---|---|---|
| 代码 | 闭源 | **MIT 全开源**（云组件私有） | AGPL 开源版 + 闭源官网版双发行 |
| 主体 | Mirasim Inc.(DE)，无公开融资 | YC W22，靠 QA 产品线养 | 深圳私营，未披露 |
| 软件收费 | Free + $19~$249/月 | $0 | $0（两版都是） |
| 模型收费 | BYOK 零抽成 或 credits（倍率制） | 纯 BYO | **托管额度制**（Mini 不限/Max 限量） |
| 变现重心 | 团队协作 + 云空间 + 企业 | 开源漏斗 → 云/企业/QA 导流 | 模型托管绑定 |
| 对 planrla 参照 | 「BYOK 不抽成 + 协作收费」与我们桌面+手机端定位最接近 | MIT 开源是我们 GPL-3.0 开源的直接竞对标尺 | 托管额度制是国内个人用户习惯打法 |

**对 planrla 的三条启示**：
1. 我们 GPL-3.0 开源 + BYOK（opencodex/各家 key 自带）的形态，市场上已被 Orca（MIT）和 Mira Free 档双重验证——「软件免费不抽成」是行业默认，**变现空间在协作/云常驻/企业**，而非软件本身
2. Orca 153k★ 证明 orchestration 客户端开源能获得巨大分发；我们 REQ-065 的多员工编排走同样的开源路线不吃亏
3. Codeon 的「托管模型额度制」是国内个人用户付费习惯的唯一跑通路径——若 planrla 未来做托管版，这是参照模板

---

**来源**: [Mira Docs — Sessions](https://mirasim.ai/docs/sessions) · [Mira Docs — Concepts](https://mirasim.ai/docs/concepts) · [Mira Docs — Reference](https://mirasim.ai/docs/reference) · [Mira Pricing](https://mirasim.ai/pricing) · [Mira About](https://mirasim.ai/about) · [Mirasim Crunchbase](https://www.crunchbase.com/organization/mirasim) · [Orca Docs — Agents & sessions](https://orca.dev/docs/model/agents-sessions) · [Orca Docs — Worktrees](https://orca.dev/docs/model/worktrees) · [Orca Docs — Settings](https://orca.dev/docs/settings) · [stablyai/orca GitHub](https://github.com/stablyai/orca) · [YC — Stably AI](https://www.ycombinator.com/companies/stably-ai-orca/jobs) · [Stably Pricing](https://www.stably.ai/pricing) · [Codeon 官网](https://codeon.zhkeang.com/) · [boona13/codeon GitHub](https://github.com/boona13/codeon)
