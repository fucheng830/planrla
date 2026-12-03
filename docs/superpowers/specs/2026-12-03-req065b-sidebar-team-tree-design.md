# REQ-065b 侧边栏团队树重设计 设计

- **日期**: 2026-12-03
- **状态**: spec v4（三方案评审定稿后，并入星尘/Orca 形态借鉴点——Archie 2026-12-03 裁决「修订 065b spec 并入」）
- **来源**: user:archie（REQ-065 交付后对侧边栏现状提出整体重设计）
- **视觉基准**: `C:/Users/HONOR/Pictures/req065_sidebar_final.png`（定稿视觉稿）+ 星尘工作台/Orca 实机截图（借鉴形态）
- **依赖**: REQ-061 会话树（accepted）、REQ-065 worker-summary 端点（已合并）；徽标槽位的数据源依赖 REQ-066（Needs-you 队列，本 spec 只留槽位，随 065b 后立即立项）

## 背景与目标

现状侧边栏按项目平铺会话列表，REQ-065 交付后追加了 Bot 徽标，但大管家/员工/普通会话的区分度、worker 任务进展可见性仍不足（Archie 截图框选侧边栏提出整体重设计）。三方案（A 团队树 / B 双区驾驶舱 / C 活动流）评审后裁决：

- **用户意图 = 导航为主**（找会话/切项目是主场景，监控是辅助）
- **员工状态密度 = 节点内联摘要**（worker 节点两行：第一行名字+状态点，第二行灰色小字「已完成 目录归档 · 10:36」/「执行中:整理资料…」）
- **活动流 = 看板第三个 tab**（真相源/活动流/SDLC；数据源 worker_tasks；本期范围外，见 REQ-065c 待池）

**2026-12-03 借鉴并入**（Archie 提供星尘工作台与 Orca 实机截图，裁决并入）：

- **root 聚合徽标**（星尘总管家卡「统筹 3 岗位 · 1 在跑」→ 缩为一行内徽标）：主 Agent 节点名右侧加 `N 在跑 · M 待` 小徽标（N=running worker 数，M=needs-you/排队数），守导航为主不做大卡
- **worker 岗位色块头像**（星尘岗位 Bot 彩色圆头像）：worker 节点 🤖 替换为**确定性色块**（名字 hash → 6 色板），root 用 Crown 现状保留
- **待办徽标槽位**（星尘「1待」橙徽标 / Orca「需要你」）：worker 节点右侧预留徽标槽位，本期先显示排队消息数（queued>0 时显示），REQ-066 交付后切换为真实 needs-you 数

## 设计（对照定稿视觉稿）

### 树结构（沿用 REQ-061 sessionTree，强化节点渲染）

```
📁 content (2)
  👑 你好  [2在跑·1待]           ← 主 Agent(Crown,现状保留)+聚合徽标(新增)
  🤖 1号员工  ●空闲        [1待]  ← worker 两行制+色块头像+徽标槽位
     已完成 目录归档 · 10:36      ← 内联摘要第二行(灰字)
  💬 普通独立会话                 ← 非 manual 派生的会话(气泡图标,现状)
📁 hrms (0)
📁 wanxiang (175)
最近
  📁 content / 1号员工   今天 10:42
  💬 产品迭代讨论        昨天 16:20
```

> 注：顶部示意含「最近」区仅作历史对照；Archie 已裁决**移除最近区**（树即唯一导航结构），实施不含最近区。

### 与现状的 diff

| 项 | 现状 | 目标 |
|---|---|---|
| worker 节点 | 单行(名字截断+Bot 徽标) | **两行制**:名字+状态点 / 摘要小字 |
| worker 头像 | 统一 🤖 emoji | **岗位色块**:名字 hash → 6 色板圆点(借鉴星尘) |
| root 徽标 | 无 | **聚合徽标** `N在跑·M待`(running/needs-you 数,借鉴星尘总管家卡缩为一行) |
| 徽标槽位 | 无 | worker 行右侧 queued>0 显示数字徽标;REQ-066 后切 needs-you 数(借鉴星尘「1待」/Orca「需要你」) |
| 摘要数据 | 无 | `worker-summary` 端点(已存在),节点选中或 hover 拉取;**可见即拉**(视口内 worker 全量拉,15s 轮询) |
| 名字 | prompt 截断(旧会话) | spawn 命名(新会话);**旧会话一次性迁移**:有名册锚匹配的 worker 会话 custom_name 改为名册名(启动脚本/迁移执行一次) |
| 「最近」区 | — | **移除**（Archie 裁决：不要最近区；树即唯一导航结构） |
| 会话操作菜单 | 现状 | worker 节点沿用同一右键菜单(改名/归档/删除),无新增 |

### 数据链路

- 树:REQ-061 sessionTree(已有),判定同 REQ-065(worker=parent=root+manual)
- 摘要:批量拉取——新增 `GET /providers/sessions/worker-summaries?ids=a,b,c`(批量版,避免 N+1);返回每 id 的 currentTask/lastTask/queued
- 轮询:15s,仅对可见 worker id 集合;沿用 worker-summary 的 store 查询
- 聚合徽标:前端由同批 summary 派生(Σ running / Σ queued),**不新增端点**

## 验收标准

1. content 项目树形:「你好(👑+[N在跑·M待]) → 1号员工(色块头像 两行制+状态点+摘要)」渲染正确
2. worker 色块头像:同一名字颜色稳定(跨刷新不变),不同名字可区分
3. 旧 worker 会话名一次性迁移为名册名(启动迁移,幂等)
4. worker 派工后节点第二行实时变化(running→completed 摘要切换,15s 内)
5. root 聚合徽标:≥1 worker running 时显示「N在跑」;全部 queued 时显示「M待」;全空闲不显示
6. worker queued>0 时行右侧显示数字徽标;队列清空后消失
7. hover/选中 worker 显示任务详情 tooltip
8. 普通会话/主 Agent 节点视觉与现状一致(零回归)
9. typecheck + 全量测试绿

## 明确不做

- B 驾驶舱置顶卡(导航为主裁决下不做);C 活动流(REQ-065c 看板第三 tab,单独小任务)
- needs-you 真实数据(REQ-066 立项承接,本期徽标槽位用 queued 数顶替)
- 树拖拽重排、跨项目移动
- Bot 自动化/定时触发(远期,借鉴 Orca 自动化区,不入池)

## 工作量预估

server 批量摘要端点(~40 行)+迁移脚本(~30 行)+SidebarProjectSessions/SidebarSessionItem 渲染改造+色块/徽标(~110 行)+测试(~70 行)。一个会话可完成。
