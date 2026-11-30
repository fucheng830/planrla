# REQ-058 项目目录树移入右侧扩展栏 — 设计

> REQ-ID: REQ-058 · 日期: 2026-11-30 · 来源: user:archie（侧栏交互反馈）

## 背景

项目行的「Browse files」目前通过 `Sidebar.tsx` 选择该项目并把左侧 `searchMode` 切到 `files`，`SidebarContent` 因而用目录树替换项目/会话列表。用户希望目录树作为右侧扩展栏内容，不占用左侧对话列表区域，并能在查看其他项目文件时继续保留当前主对话。

项目已有右侧 `ExtensionPanel`（`MainContent.tsx`），支持可关闭、可调整宽度的标签；`FileTree` 也可接收指定的 `Project` 并通过 `onFileOpen` 打开文件。当前扩展栏状态由 `MainContent` 私有持有，项目侧栏无法直接请求打开指定项目的标签。另一个边界是 `useEditorSidebar.handleFileOpen` 默认把新文件绑定到当前主对话的 `selectedProject.projectId`；若浏览项目 B 时主对话仍是项目 A，必须显式传递文件树所属项目的 ID，避免编辑器从错误项目读写文件。

## 已确认决策

- 桌面端复用现有右侧 `ExtensionPanel`，不另建第二套面板。
- 每个项目拥有独立的目录树标签；同一项目重复打开时激活已有标签，不创建重复标签。
- 从项目 B 打开目录树时，保持主对话当前项目/会话不变。
- 选择文件时保留目录树标签，并通过现有 `EditorSidebar` 打开文件；编辑器使用目录树标签对应的项目 ID。
- 手机端使用全屏文件面板；返回/关闭后回到原会话。
- 关闭目录树标签只关闭视图，不删除/归档项目、会话或文件。

## 方案

### 扩展栏状态与打开请求

将 ExtensionPanel 的标签状态与打开操作放到 Sidebar 和 MainContent 都能访问的应用级边界（优先由 `AppContent` 持有并通过明确 props/callback 传递；若接口过长，可抽取专用 ExtensionPanel context）。不使用 `window` 自定义事件作为组件通信。

项目行的「Browse files」调用 `onOpenProjectFiles(project)`：

1. 为项目创建稳定的文件标签 ID（基于 `projectId`，例如 `files:<projectId>`）；
2. 若该项目标签已存在，仅激活它；否则追加标签并保存该标签的项目上下文；
3. 打开右侧扩展栏；不调用 `onProjectSelect`，不切换左侧列表模式，不更改主会话。

### 标签与目录树

扩展标签从单一静态 ID 列表扩展为可区分静态扩展标签与项目文件标签的描述类型。文件标签使用文件夹图标，标题显示项目名；标签状态绑定对应 `Project`（至少含 `projectId`、显示名和根路径），而不是读取可变的当前 `selectedProject`。其他现有扩展标签（Browser、Kanban、Cron、Markdown、Review 等）的开关、切换和关闭行为保持不变。

文件标签内容复用 `FileTree`，传入绑定项目并使用完整工具栏布局。目录加载、搜索、刷新、文件操作及错误态继续由 `FileTree` 现有逻辑负责。重复点击同一项目时不重置该标签内已展开的目录/搜索状态；标签关闭后再次打开时可按现有 `FileTree` 默认状态重新初始化。

### 文件打开与主对话隔离

点击文件时，保留现有 `EditorSidebar` 工作流，但 `handleFileOpen` 接受显式的 `projectId`（或等价的项目上下文），并将它写入 `CodeEditorFile.projectId`。来自项目文件标签的打开操作传该标签自己的 ID；聊天正文/其他来源的打开操作继续使用当前 `selectedProject.projectId`。因此编辑器 `/api/projects/:projectId/...` 的读写请求与文件来源项目一致，主聊天仍停留在原项目/会话。

桌面上目录树标签与 `EditorSidebar` 可以同时显示，沿用现有面板宽度约束与编辑器收窄/弹出处理；关闭文件编辑器后目录树标签仍可用。文件树的文件操作仍受其绑定项目根路径约束。

### 手机端

当 `isMobile` 时，文件标签显示为全屏文件面板，而不是与聊天挤成窄栏。面板关闭/返回仅关闭全屏视图并回到原会话；已开的项目文件标签状态保留。选择文件时复用现有移动端编辑器表现，文件对应的 `projectId` 仍来自打开它的文件标签。

## 不做

- 不持久化扩展栏标签到数据库/用户偏好；标签生命周期沿用当前应用会话级状态。
- 不改项目/文件 API、权限或磁盘读写规则。
- 不把打开文件树解释为切换主对话项目，也不关闭用户正在查看的其他扩展标签。
- 不在全局「+」菜单增加无项目上下文的文件树入口；文件树从项目行的 Browse files 操作打开。

## 验收草稿

1. 在项目 A 的会话中点击项目 B 的 Browse files：右侧扩展栏打开 B 的文件树标签，主对话项目/会话仍为 A。
2. 重复点击 B 只激活同一标签；点击 C 新建独立标签；切换 B/C 时各自根路径正确。
3. 关闭 B 标签不关闭/改变主会话、不影响 C 标签，也不改项目或文件数据。
4. 在 B 的目录树点击文件：EditorSidebar 打开该文件，`CodeEditorFile.projectId` 为 B 的 ID；文件读取和保存使用 B 的项目 API；主对话仍为 A。
5. Browser、Kanban、Cron、Markdown、Review 等现有扩展标签不回归；右栏拖拽调整宽度、关闭面板仍正常。
6. 手机端打开目录树为全屏面板，返回后原会话恢复；项目上下文正确。
7. `npm run typecheck`、`npm run build`、定向测试与 CDP 桌面/移动验收通过。
