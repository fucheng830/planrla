# item56 摘除 SDLC 研发流程页复盘

## 结果

- 删除 `WorkflowPage`、`WorkflowTaskCard`、`CreateTaskCard` 与 `workflowModel`；清除扩展栏渲染分支、旧 tab 状态守卫及关联的 AppTab/持久化导航链。
- OverviewPage 移除「进入研发流程」入口，将空态创建、看板和失败风险入口导向看板页签；待处理消息仍导向消息盒子。
- 将 DeliverablePanel 移入 `packages/kanban`，在 SDLC Kanban 已交付且有 worktree 分支的任务详情中展示 diff、交付文档/摘要、验收合并与返工动作；复用既有 API，服务端零改动。TruthBoard 已完成卡片仍只读留痕。
- REQ-074 已追加 item56 摘除记录。

## 验证

- `npm run typecheck` 通过；`npm test` 630/630；`npm run build` 通过；定向 UI/导航断言 19/19；`git diff --check` 通过。
- 构建输出有既有 Browserslist/CSS/大 chunk 警告。
- 5199 已被预先运行的服务占用；独立启动的 Vite 退到 5200，随后已停止。未对预存的 5199 实例操作，因此 5199 实机验收未完成。
- `WorkbenchComponents.test.tsx` 未能在 Node/tsx 下运行：其 `SchedulePage` 导入 scheduler CSS，Node 报 `ERR_UNKNOWN_FILE_EXTENSION .css`；typecheck 覆盖该测试文件的类型检查。

## 经验

TruthBoard 的 `board_cards.task_id` 指向 worker dispatch 履历，不是 SDLC Kanban task id；现有交付 API 需要后者及对应 rootId。两套任务不能仅凭字段名假设有关联，保持服务端不变时应把交付验收留在真实 Kanban Task 详情中。操作指定实机端口前先确认监听者，避免覆盖或误操作已有用户实例。
