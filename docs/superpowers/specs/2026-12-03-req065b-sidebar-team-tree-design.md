# REQ-065b 侧边栏团队树重设计 设计

- **日期**: 2026-12-03
- **状态**: spec（三方案评审后定稿：A 团队树骨架 + 节点内联摘要；活动流 = 看板第三 tab 另行小任务）
- **来源**: user:archie（REQ-065 交付后对侧边栏现状提出整体重设计）
- **视觉基准**: `C:/Users/HONOR/Pictures/req065_sidebar_final.png`（定稿视觉稿）
- **依赖**: REQ-061 会话树（accepted）、REQ-065 worker-summary 端点（已合并）

## 背景与目标

现状侧边栏按项目平铺会话列表，REQ-065 交付后追加了 Bot 徽标，但大管家/员工/普通会话的区分度、worker 任务进展可见性仍不足（Archie 截图框选侧边栏提出整体重设计）。三方案（A 团队树 / B 双区驾驶舱 / C 活动流）评审后裁决：

- **用户意图 = 导航为主**（找会话/切项目是主场景，监控是辅助）
- **员工状态密度 = 节点内联摘要**（worker 节点两行：第一行名字+状态点，第二行灰色小字「已完成 目录归档 · 10:36」/「执行中:整理资料…」）
- **活动流 = 看板第三个 tab**（真相源/活动流/SDLC；数据源 worker_tasks；本期范围外，见 REQ-065c 待池）

## 设计（对照定稿视觉稿）

### 树结构（沿用 REQ-061 sessionTree，强化节点渲染）

```
📁 content (2)
  👑 你好                        ← 主 Agent(Crown,现状保留)
  🤖 1号员工  ●空闲               ← worker 两行制
     已完成 目录归档 · 10:36      ← 内联摘要第二行(灰字)
  💬 普通独立会话                 ← 非 manual 派生的会话(气泡图标,现状)
📁 hrms (0)
📁 wanxiang (175)
最近
  📁 content / 1号员工   今天 10:42
  💬 产品迭代讨论        昨天 16:20
```

### 与现状的 diff

| 项 | 现状 | 目标 |
|---|---|---|
| worker 节点 | 单行(名字截断+Bot 徽标) | **两行制**:名字+状态点 / 摘要小字 |
| 摘要数据 | 无 | `worker-summary` 端点(已存在),节点选中或 hover 拉取;**可见即拉**(视口内 worker 全量拉,15s 轮询) |
| 名字 | prompt 截断(旧会话) | spawn 命名(新会话);**旧会话一次性迁移**:有名册锚匹配的 worker 会话 custom_name 改为名册名(启动脚本/迁移执行一次) |
| 「最近」区 | 现状保留 | 增加项目前缀路径显示(`content / 1号员工`) |
| 会话操作菜单 | 现状 | worker 节点沿用同一右键菜单(改名/归档/删除),无新增 |

### 数据链路

- 树:REQ-061 sessionTree(已有),判定同 REQ-065(worker=parent=root+manual)
- 摘要:批量拉取——新增 `GET /providers/sessions/worker-summaries?ids=a,b,c`(批量版,避免 N+1);返回每 id 的 currentTask/lastTask/queued
- 轮询:15s,仅对可见 worker id 集合;沿用 worker-summary 的 store 查询

## 验收标准

1. content 项目树形:「你好(👑) → 1号员工(🤖 两行制+状态点+摘要)」渲染正确
2. 旧 worker 会话名一次性迁移为名册名(启动迁移,幂等)
3. worker 派工后节点第二行实时变化(running→completed 摘要切换,15s 内)
4. hover/选中 worker 显示任务详情 tooltip
5. 「最近」区显示项目前缀
6. 普通会话/主 Agent 节点视觉与现状一致(零回归)
7. typecheck + 全量测试绿

## 明确不做

- B 驾驶舱置顶卡(导航为主裁决下不做);C 活动流(REQ-065c 看板第三 tab,单独小任务)
- 树拖拽重排、跨项目移动

## 工作量预估

server 批量摘要端点(~40 行)+迁移脚本(~30 行)+SidebarProjectSessions/SidebarSessionItem 渲染改造(~80 行)+测试(~60 行)。一个会话可完成。
