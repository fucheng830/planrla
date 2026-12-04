# REQ-065 Session-as-Worker 对等会话协作 实施回顾

- **日期**: 2026-12-03
- **状态**: 已验收(2026-12-03 Archie 验收通过,真实链路完整验收)
- **分支**: `feat/req065-session-worker`(worktree `req065-session-worker`,未合并)
- **范围**: session 即员工 / spawn_worker+list_peers+send_to_session 三工具 / 异步+完成唤醒 / 消息排队 / 多 provider / 看板任务真相源 / REQ-063 名册退役

## 交付

- **三张新表**: `session_roles`(worker 角色卡)/ `worker_tasks`(任务履历,20 条滚动清理)/ `worker_message_queue`(FIFO 排队,task_id 关联履历);`board_cards`(真相源卡片,独立于 SDLC tasks)。
- **team MCP 五工具**: spawn_worker(建子 session+命名+角色卡+可选首单)/ list_peers(role/busy/currentTask/lastTask/queuedMessages)/ send_to_session(sync 阻塞|async 立即)/ board_read / board_update;roster/dispatch_agent 删除,REQ-063 名册卡退役。
- **worker-orchestrator**: executeTask 异步链 / tryDispatchQueue FIFO drain / 完成唤醒 root(root 忙则唤醒消息入 root 队列)/ recover 崩溃恢复(consuming 回滚 + running 履历标中断)/ 约束校验(一层树、上限 8、32KB、队列 10)。
- **registry `onComplete`** 订阅点(首次终态幂等、订阅者异常隔离)。
- **deliver.ts**: A2A S3 同构投递管线(startRun 抢锁 → spawnFn resume → InboundWriter → completeRun);worker 120s / root 唤醒 300s 超时窗口;`?pm=` 透传缺省 dontAsk。
- **看板真相源**: 三档泳道(随时可动/等条件必填「等什么」/发版随车)+ 富卡(裁决时间线/溯源/派工按钮/执行中 worker 名/完成留痕);kanban 面板双视图 tab(SDLC 流水保留)。
- **侧边栏**: worker 子会话 Bot 徽标(deriveKind=manual 判定);名字=spawn 命名。

## 冒烟发现并修复的三个真实缺陷(核心)

1. **provider id 捕获链断裂(E2E 根因)**: 首轮派工后 provider-native id 未落库,下轮 resume 用 app UUID → SDK 报 `No conversation found`。修复三件套:A2AInboundWriter 捕获 `session_created`/`setSessionId`(新增 `onProviderSessionId` 回调 + `getSessionId()`);deliverToSession 注入回调 `assignProviderSessionId` 落映射;migrations 的 legacy backfill(`SET provider_session_id = session_id`)只在**首次加列**时执行——原实现每次重启覆写,把无 transcript 的 app 会话 id 也盖成 provider id。回归测试 2 例钉死。
2. **队列消费链竞态**: 完成回调在 deliver 未返回时就触发 drain,同一队列双消费。重写为 executeTask/tryDispatchQueue + in-process guard(activeDeliveries/drainingQueues)+ 队列行带 task_id/permission_mode;root 唤醒消息不自唤醒(isRootSession 判定)。
3. **root 唤醒 300s 窗口**: 冒烟实测 root 唤醒轮是重活(汇总+决策+写记忆),120s 把健康轮误判 timeout。deliverToSession 支持 timeoutMs 覆盖,notifyRoot 装配 300s。

## 验证

- 572/572 测试 PASS(新增:worker store 5 例、registry onComplete 1 例、orchestrator 9 例、team-routes 6 例、writer 捕获 1 例、迁移回归 1 例、deliver 集成 1 例);typecheck/build/diff-check 过。
- **真实链路冒烟(3018 独立 server + 临时库 + 临时项目)**:
  - spawn_worker(claude)→ worker 会话挂树(deriveKind=manual)+ custom_name 命名 ✓
  - board 三档建卡(UTF-8)→ ready 卡派工 → 卡 running(worker 投影)✓
  - worker 真实完成(春诗:「东风轻叩残冰岸,一夜新绿上柳梢」)→ **root 自动唤醒并处理**(读结果/写记忆/准备汇报,transcript 814KB 实证)→ 无人值守闭环成立 ✓
  - worker provider id 捕获落库(app UUID → 7d24bf6e…)✓
- 冒烟中的两个假阳性已甄别:worker 收到乱码 = curl/GBK 脚本编码问题(UTF-8 HTTP 客户端正常);root timeout = 等待窗口不足(300s 修复)。

## 经验与后续

- **TAP 输出行号不可信**: tsx 转译的 sourcemap 让 node:test 的失败行号错位(指到 40 行,真凶在别处),console 打印才是真证据。本次在错误行号上浪费了多轮排查。
- **A2AInboundWriter 的 setSessionId 原是 no-op**: REQ-020 时代只做「收文本回远端」,session 持久化交给 sessionsDb——但那是 chat 路径 writer 的职责。session-as-worker 复用此 writer 后,捕获职责必须补上。复用组件时逐方法审职责注释。
- **迁移 backfill 必须一次性**: `addColumnToTableIfNotExists` + 无条件 UPDATE 的组合在每次重启时都会重放,把「NULL=有意为之」的状态破坏掉。一次性数据回填要挂在「列刚加」的分支里。
- **冒烟脚本编码**: Windows shell 下 curl -d 中文会 GBK 损坏,用 Python urllib/UTF-8 body 文件。产品链路(WebSocket/HTTP JSON)无此问题。
- **遗留(不阻塞)**: blocked 卡无 reason 时 store 抛普通 Error → REST 500(应 400/AggregatedError,记 UI 提示优化);recover 的 running 履记简化为标 failed(transcript 尾帧判定留后续);worktree 隔离执行 = REQ-066 待池。

## 待办(验收后)

- Archie 真实链路完整验收(标准 1-11 中 3/6/9 已冒烟预验,其余抽查)。
- 合并 main + worktree 清理;BACKLOG 置 released 随下个主题版。
- REQ-066(每任务 worktree 隔离 + 冲突自查回合)入池。
