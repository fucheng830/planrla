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

- **手机全屏链路(2026-12-01 补验,390×844 模拟)**:已通过——全屏树 → 展开目录 → 点文件 → 编辑器全屏 → 关闭编辑器回到同一棵树(展开状态保留)→ 标题栏返回回到原会话。未测:加载态可返回、安全区/软键盘、真机。
- 编辑器读写的 projectId(2026-12-01 补验):在 content 的树里打开 `.planning\.active_plan`,读 `GET` 与写 `PUT` 都走 `/api/projects/cdc80852…/file`,即文件树所属项目,未误用主对话项目。**其中那次 PUT 是验证失误**:保存拦截正则写错(`file\?`,PUT 无查询串),请求真实到达服务器,把该文件原样写回(内容不变,mtime 变为 2026-12-01 10:07:55)。教训:此类验证应使用临时测试文件,不要用真实文件。
- 关闭文件树标签后**重新打开**同一项目(2026-12-01 API 重启后补验):通过。服务端日志显示三次 `scan dir="."` 都返回 869 个条目(36~73ms),树最终列出目录。此前写的「未在健康环境下验证」已作废。
- **文件树加载期间显示误导性的空状态(前端小瑕疵,未修)**:打开树后、列表出现前,会先显示约 1~2 秒「未找到文件 / 检查项目路径是否可访问」。`FileTreeBody.tsx:76` 以 `!hasAnyEntries` 判空,请求返回前恒成立;`FileTree.tsx:171` 的 loading 判定在 StrictMode 双发请求的间隙不成立。验证时多次把这个过渡态误读成最终态,先后错怪了 API 拥塞、条目数过多、产品缺陷——**都不是**。教训:读 UI 状态要等到稳定(列表出现或明确的错误),不要匹配到第一个文案就下结论。
- **dev API 持续高 CPU/内存(独立问题,已立项 REQ-059,未修)**:运行 6.7 小时后内存 1.3GB、CPU 常驻约 1.3 核。根因在 `server/modules/search/session-search-indexer.ts` 的 `buildIndexForSession`——会话 jsonl 每次变化都整份重新读取、`JSON.parse` 并重写 `session_search` 行,无节流无增量;本机有多个 300MB~1.5GB 的活跃会话文件持续写入。`ccd5c4bb` 修的标题整读只是让它不再 OOM 退出。重启后 10 分钟实测 `/health` p99 仍为 4.48s(每 10~30 秒一次 1~5 秒的卡顿)。
- 关闭扩展面板(右上 × 或 PanelRight 切换)在桌面隐藏整栏;标签状态保留、重开恢复,与既有静态标签一致。
- 图片/视频文件从树打开分别走 FileTree 内置 ImageViewer 与 VideoPreviewPanel,未逐一验收层级。
- 静态标签回归(2026-12-01 补验):Markdown/代码审查/内置浏览器/看板/定时/浏览器 6 个标签逐个激活,各只显示自己的内容,无错误边界。
- Review 标签丢 diff:**已修**(`ac03dcb4`)。原因是 `ExtensionPanel` 里 `GitPanel` 的 `onFileOpen` 适配器只转发 `filePath`、丢掉第二个 `diffInfo` 参数;改为 `createReviewFileOpenHandler` 把它放进选项对象。浏览器验证:`FeedChatPanel.tsx` 显示「1/4 个更改」,删除/新增标记与前后导航可用。
- 主界面空状态出现未翻译 key `providerSelection.readyPrompt.zcode`（既有问题，非本需求引入，未处理）。
- Android 原生界面（另一套 Compose UI）不在本次范围，未同步。

## 过程事故

- 2026-11-30 晚更正：本文档初版写「dev server 未重启，5199/3001 全程 200」，**不属实**。实际 5199 Vite 中途退出过一次（ECONNREFUSED），3001 API 因堆内存耗尽（JS heap out of memory）崩溃。**根因与修复（2026-12-01，`ccd5c4bb`）**：会话标题回退把整个 jsonl 读进内存再 `split`；超过约 500MB 的会话文件直接抛 `RangeError` 并被 `catch` 静默吞掉，所以日志里没有报错、只见内存上涨。改为从文件末尾倒读。详见 `server/shared/utils.ts` 的 `readSessionTitleFromEnd`。
- 2026-11-30 20:52（北京时间）仓库 `repo/` 顶层条目整体消失（`.git`、`docs/`、`electron/`、`index.html` 等 344 个文件），原因未查明，非本会话操作。本需求当时未提交的 spec、plan 和本文档随之丢失，2026-12-01 从会话记录原样恢复，代码改动在重建仓库后提交为 `c144c84b`。
