# REQ-058 项目目录树右侧扩展栏 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (or subagent-driven-development) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **REQ-ID:** REQ-058

**Goal:** 为每个项目在右侧扩展栏打开独立文件树，保留当前聊天，并让跨项目文件使用自身的项目 ID 读写。

**Architecture:** 把扩展栏控制器提升到 `AppContent`，以 `files:<projectId>` 标识项目文件标签并携带各自 `Project`。`ExtensionPanel` 保留已打开文件树的 React 实例；文件点击向编辑器明确传递所属项目 ID。手机目录树和编辑器作为先后叠放的全屏层，返回时保留树状态。

**Tech Stack:** React 18、TypeScript、Tailwind、Node 22 `node:test`、Chrome DevTools MCP。

**边界:** 用户明确要求 UI 直接在 `main` 修改，不建 worktree；保留既有未提交的“移除收藏”改动；不提交/推送，除非用户另外要求。不得访问或输出 `.env` 值，不改认证/支付；不在真实用户文件上运行写入测试。原始文件有混合行尾，编辑前后使用 `git diff` 检查并保留原有内容。

## 文件责任

- `src/components/extension-panel/hooks/useExtensionPanel.ts`：控制器 hook；与纯状态机协作。
- `src/components/extension-panel/hooks/extensionPanelState.ts`（新）：静态/项目标签身份与状态转换。
- `src/components/extension-panel/hooks/extensionPanelState.test.ts`（新）：标签去重、激活、关闭及上下文回归。
- `src/components/app/AppContent.tsx`：控制器唯一所有者；传递侧栏打开动作及主区控制器。
- `src/components/sidebar/types/types.ts`、`view/Sidebar.tsx`、`view/subcomponents/SidebarProjectItem.tsx`：传递项目文件打开动作；补足手机行入口。
- `src/components/main-content/types/types.ts`、`view/MainContent.tsx`：消费提升后的控制器，管理桌面/手机树与编辑器层。
- `src/components/extension-panel/view/ExtensionPanel.tsx`：渲染静态标签与各项目的持久挂载文件树；保留既有扩展行为。
- `src/components/code-editor/hooks/useEditorSidebar.ts`、`view/EditorSidebar.tsx`、`view/subcomponents/EditorTabs.tsx`：为文件打开显式指定项目，并以项目+路径识别打开的文件。
- `src/components/code-editor/utils/editorFileKey.ts` 与 `.test.ts`（新）：文件身份与跨项目同路径回归。

### Task 1: 扩展栏纯状态机

- [ ] 新增 `extensionPanelState.test.ts`，先断言：打开 B 后 `activeTabId === 'files:b'` 且 `fileProjects['files:b'] === B`；重复打开 B 不重复标签；打开 C 后 B/C 独立；关闭 B 不删除 C；`browser` 等静态标签的 open/toggle/close 行为不变。
- [ ] 用 `"C:/Users/HONOR/AppData/Local/nvm/v22.23.2/node.exe" --import tsx --test src/components/extension-panel/hooks/extensionPanelState.test.ts` 运行，确认因缺失状态机失败。
- [ ] 在 `extensionPanelState.ts` 定义 `StaticExtensionTabId`、``ExtensionTabId = StaticExtensionTabId | `files:${string}```、`ExtensionPanelState` 与 `extensionPanelReducer`。`openFiles` 动作通过 ``const id = `files:${project.projectId}` as const`` 追加去重标签并激活；`closeTab` 仅移除目标文件上下文；已有静态 `openTab`/`toggleTab`/`togglePanel` 语义保持。
- [ ] 改 `useExtensionPanel.ts` 使用 `useReducer(extensionPanelReducer, initialExtensionPanelState)`，对外保留 `isOpen`、`openTabs`、`activeTabId`、`openTab`、`closeTab`、`toggleTab`、`togglePanel`、`closePanel`、`setActiveTabId`，新增 `fileProjects` 与 `openProjectFiles(project)`。
- [ ] 重新运行上述测试，预期全部通过。

### Task 2: 跨项目编辑器身份

- [ ] 新增 `editorFileKey.test.ts`：断言 `getEditorFileKey({ projectId: 'a', path: '/same/file.ts' }) !== getEditorFileKey({ projectId: 'b', path: '/same/file.ts' })`，同项目同路径键相同；先运行确认失败。
- [ ] 新增 `editorFileKey.ts`，用 `JSON.stringify([file.projectId ?? '', file.path])` 生成无分隔符碰撞的稳定标识。
- [ ] 扩展 `useEditorSidebar.handleFileOpen(filePath, diffInfo = null, projectId = selectedProject?.projectId)`，按文件 key 而非裸路径查找/激活/关闭文件，保持聊天来源的默认行为。将当前活动标识和 `EditorSidebar`、`EditorTabs` 的切换/关闭回调同步调整为文件 key。
- [ ] 运行文件 key 测试，确认同路径不同项目不会共用标签，再运行 `npm run typecheck`。

### Task 3: 接通项目侧栏与扩展标签

- [ ] 在 `AppContent` 创建一次 `const extensionPanel = useExtensionPanel()`，向两个 `Sidebar` 调用传入 `onOpenProjectFiles`，给 `MainContent` 传入控制器；手机触发后仅关闭手机侧栏抽屉，不改变主项目/会话。
- [ ] `Sidebar.tsx` 将 `onOpenFileTree` 由 `handleProjectSelect(project); setSearchMode('files')` 改为 `onOpenProjectFiles(project)`，不覆盖已有的收藏按钮未提交改动。为手机项目行加入可访问的 Browse files 按钮，阻止事件冒泡以免改变展开状态。
- [ ] `ExtensionPanel` 对静态 tab 继续使用 `TAB_META`，对 `files:<id>` 通过 `fileProjects[id]` 显示项目名与 `FileTree`。每个已打开的树保持挂载并用 `hidden` 切换可见性；关闭扩展栏时保留文件树实例，其他静态面板保持原有关闭行为。
- [ ] 文件树回调使用 `handleFileOpen(path, null, fileProject.projectId)`；对已移除或路径不可用的项目显示 FileTree 现有错误态，不切换对话或调用删除接口。
- [x] 在桌面真实应用中打开 A 对话、B 的文件树；核对 B 标题/根路径和 A 主对话；重复打开 B 不重复，打开 C 后标签独立，静态浏览器标签仍工作。（2026-12-01 复核：主对话 wanxiang；wanxiang 树根路径正确(`.claude/.codex…`)、planrla 树根路径正确(`_recovery-20261201/repo…`)；重复打开 wanxiang 不新增标签；关闭 wanxiang 后 planrla 树仍可见；静态 6 个标签逐一通过。**未覆盖**:content 树的根路径——复测时 dev API 被 CPU 拖慢，根目录未返回，见 BACKLOG REQ-058「独立问题」）

### Task 4: 移动端全屏流程

- [ ] 文件树打开时以固定全屏面板覆盖手机主界面，关闭树返回原对话；从树打开文件时以编辑器全屏层覆盖树，关闭编辑器恢复同一树实例及其状态。
- [ ] 移动端只在手机文件视图使用全屏层；桌面扩展栏保留拖宽，既有手机的非文件扩展与编辑器路径不倒退。
- [x] 使用小视口 CDP 检查：打开手机侧栏 → Browse files → 项目文件树全屏 → 打开文件 → 关闭编辑器回到原树 → 关闭树回到原会话。测试不得写用户文件。（2026-12-01，390×844 模拟，全程只读，通过）

### Task 5: 最终验收

- [x] 运行 `node --import tsx --test src/components/extension-panel/hooks/extensionPanelState.test.ts src/components/code-editor/utils/editorFileKey.test.ts src/components/sidebar/view/subcomponents/projectRowClick.test.ts src/components/sidebar/view/subcomponents/sidebarAlwaysVisible.test.ts src/components/sidebar/view/subcomponents/projectFavorites.test.ts`，输出零失败。（2026-12-01，HEAD `ac03dcb4`：17/17 通过，exit 0）
- [x] 运行 `npm run typecheck && npm run build && git diff --check`，记录构建警告并检查退出码。（2026-12-01，HEAD `ac03dcb4`：typecheck exit 0、build exit 0、`git diff --check` exit 0；build 输出 58 行含 warning 字样，均为既有 chunk 体积提示）
- [ ] CDP 验证桌面 B/C 文件树、跨项目打开文件的实际读请求 projectId、关闭树不改变主对话；对保存路径使用模拟响应或隔离临时项目，禁止修改真实文件。（**未按此步骤完成**：读请求 projectId 与关闭标签不改变主对话已验证；但保存验证违反了「禁止修改真实文件」——拦截正则写错导致一次 `PUT` 真实写回 `content\.planning\.active_plan`，内容未变、mtime 被更新。有意的保存验证未做）
- [ ] 检查移动端全屏与返回链路；更新 `docs/process/BACKLOG.md` 的 REQ-058 状态为 `review`（仅在验证达到时），保留 REQ-057 已有未提交条目；写 `docs/retros/2026-11-30-project-file-tree-extension.md` 记录证据与未完成项。（移动端链路与两份文档已完成；保存验证一步未完成，故 REQ-058 保持 `review`）
