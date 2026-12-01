# 2026-11-30 · REQ-058 项目目录树右侧扩展栏

## 实现方式

- 扩展栏控制器改为 `useReducer` 纯状态机（`extensionPanelState.ts`），由 `AppContent` 唯一持有，`Sidebar`（打开项目树）与 `MainContent`（渲染面板）共享。项目树标签 ID 为 `files:<projectId>`，携带各自 `Project` 上下文。
- `ExtensionPanel` 对每个已打开的文件树保持 `FileTree` 挂载（hidden 切换），展开目录/搜索/滚动状态在标签切换时保留；静态标签（browser/kanban/cron 等）行为不变。
- `useEditorSidebar.handleFileOpen` 增加第三参数 `projectId`；文件身份改为 `JSON.stringify([projectId, path])`（`editorFileKey.ts`），同一文件从不同项目打开各自成 tab。聊天来源的打开（含 ToolRenderer 的 diffInfo 第二参数）默认仍用当前项目。
- 手机端：Browse files 入口在项目行「…」菜单内；文件层为 fixed 全屏覆盖层，标题栏含返回（关闭层回原会话）与多项目切换；树保持挂载。
- `Sidebar.onOpenFileTree` 不再 `handleProjectSelect + setSearchMode('files')`，主对话与侧栏模式不动。

## 验证（桌面 CDP，1920 宽）

- 电脑维护会话中打开 wanxiang/planrla 树：右栏两标签独立，重复点击去重只激活；主界面 URL 与所选项目不变。
- wanxiang 树中点击 `.claude/settings.local.json`：编辑器打开且 tab title 为 wanxiang 路径，树标签仍可见，主对话仍为电脑维护新会话。
- 关闭编辑器 → 树仍可见（wanxiang/planrla 标签保留）。
- 定向测试 16/16（新增 extensionPanelState 4 + editorFileKey 3）；`npm run typecheck`、`npm run build`、`git diff --check` 通过；ESLint 0 error。

## 未完成/风险

- **手机全屏链路未做浏览器验收**（仅实现代码）：小视口下打开树→打开文件→关编辑器回树→关树回会话的完整验证、加载态可返回、安全区/软键盘均未实测。
- 编辑器读取请求的 projectId 未直接断言（fetch 拦截未抓到缓存请求）；以 tab title 的 wanxiang 路径作代理证据。保存路径完全未测。
- 关闭扩展面板（右上 × 或 PanelRight 切换）在桌面隐藏整栏；标签状态保留、重开恢复，与既有静态标签一致。
- 图片/视频文件从树打开分别走 FileTree 内置 ImageViewer 与 VideoPreviewPanel，未逐一验收层级。
- `ExtensionPanel` 里 `GitPanel` 的 `onFileOpen` 适配器只转发 `filePath`，丢掉了第二个 `diffInfo` 参数——Review 标签打开文件时不再带 diff，**待修**。
- 主界面空状态出现未翻译 key `providerSelection.readyPrompt.zcode`（既有问题，非本需求引入，未处理）。
- Android 原生界面（另一套 Compose UI）不在本次范围，未同步。

## 过程事故

- 2026-11-30 晚更正：本文档初版写「dev server 未重启，5199/3001 全程 200」，**不属实**。实际 5199 Vite 中途退出过一次（ECONNREFUSED），3001 API 因堆内存耗尽（JS heap out of memory）崩溃。**根因与修复（2026-12-01，`ccd5c4bb`）**：会话标题回退把整个 jsonl 读进内存再 `split`；超过约 500MB 的会话文件直接抛 `RangeError` 并被 `catch` 静默吞掉，所以日志里没有报错、只见内存上涨。改为从文件末尾倒读。详见 `server/shared/utils.ts` 的 `readSessionTitleFromEnd`。
- 2026-11-30 20:52（北京时间）仓库 `repo/` 顶层条目整体消失（`.git`、`docs/`、`electron/`、`index.html` 等 344 个文件），原因未查明，非本会话操作。本需求当时未提交的 spec、plan 和本文档随之丢失，2026-12-01 从会话记录原样恢复，代码改动在重建仓库后提交为 `c144c84b`。
