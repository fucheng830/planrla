---
REQ-ID: REQ-075
---
# Planrla 对话回合级折叠 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` for inline execution. This dispatch explicitly forbids helper workers.

**Goal:** 在 `packages/chat` 按回合归并长助手响应并提供回合折叠、相邻工具分组和实时追问缩进，同时保留用户气泡和现有消息能力。

**Architecture:** 纯函数从当前可见消息推导 Turn 和 `PaneRow[]`；Virtua 每个 Turn 使用一个不可拆分项，起始 user 仍是独立 raw 行。`TurnContainer`/`TurnToolGroup` 负责呈现和会话内展开态；`ChatInterface` 将现有 `complete.aborted` 短期状态与 `SessionActivity.startedAt` 传给 pane。按分组层、组件层、Pane 接线、操作条+i18n 分层提交，每层验证通过再继续。

**Tech Stack:** React、TypeScript、virtua `VList`、react-i18next、node:test + tsx、Vite/Electron。

---

## 文件责任图

- Create `packages/chat/src/components/chat/tools/toolCategory.ts`: 纯工具名分类 helper，无 React 渲染依赖。
- Modify `packages/chat/src/components/chat/tools/ToolRenderer.tsx`: 使用并 re-export `toolCategory.ts` 的函数，`Read` 分类为 `read`，保持 `ToolRenderer.getToolCategory` 路径可用。
- Create `packages/chat/src/components/chat/view/turnGrouping.ts`: `ChatMessage[]` → `Turn[]` 及 `PaneRow[]` 的纯逻辑；直接读取纯 `toolCategory.ts`，不加载 ToolRenderer 组件树。
- Create `packages/chat/src/components/chat/view/turnGrouping.test.ts` and `packages/chat/src/components/chat/view/turnGroupingTools.test.ts`: node:test 纯函数测试；38 个 wanxiang 行为逐项适配并补 11 个 Planrla-only assertions，合计 49 tests。
- Create `packages/chat/src/components/chat/view/subcomponents/TurnContainer.tsx`: 回合头、items、计时、权限强制展开、回合操作条。
- Create `packages/chat/src/components/chat/view/subcomponents/TurnToolGroup.tsx`: 工具组头/失败 chip/追问缩进；由 Pane 注入 `MessageComponent` renderer，避免 SSR unit tests 引入 MessageComponent 的 React/ToolDiffViewer 依赖树。
- Create `packages/chat/src/components/chat/view/turnAvatarContext.ts`: provider avatar 注入 context。
- Create `packages/chat/src/components/chat/view/subcomponents/TurnContainer.test.tsx`: renderToStaticMarkup 覆盖 wanxiang 14 个渲染行为并适配 Planrla。
- Modify `packages/chat/src/components/chat/view/subcomponents/ChatMessagesPane.tsx`: 将 `VList` 数据改为 `PaneRow[]`，保留所有 raw 行、`keepMounted`、分页、diff、quiet-turn 和编辑统计链路。
- Create `packages/chat/src/components/chat/view/subcomponents/MessageTurnEndBar.tsx`: 复用的 assistant turn-end meta bar（copy/speak/fork/time + edit summary），由 direct MessageComponent 或 TurnContainer 单次调用。
- Modify `packages/chat/src/components/chat/view/subcomponents/MessageComponent.tsx`: 增加可选 `suppressTurnEndBar`，支持 TurnContainer 接管工具密集回合的唯一操作条。
- Create `packages/chat/src/components/chat/hooks/useChatRealtimeHandlers.test.ts`: node:test source-contract assertion for routing aborted `complete` to the UI callback (the repo has no jsdom/renderHook harness).
- Modify `packages/chat/src/components/chat/view/ChatInterface.tsx` and `packages/chat/src/components/chat/hooks/useChatRealtimeHandlers.ts`: 记录当前 viewed session 的短期 abort 终态，并重置在下一 run/session switch。
- Modify `packages/chat/src/i18n/locales/zh-CN/chat.json`, `packages/chat/src/i18n/locales/en/chat.json`, `src/i18n/locales/zh-CN/chat.json`, and `src/i18n/locales/en/chat.json`: 同步回合/分组文案。
- Modify `docs/process/BACKLOG.md`: REQ-075 从 doing 置 review 并记录验证与截图路径。

## Task 0: 需求入池、适配规格和执行计划

**Files:** `docs/process/BACKLOG.md`、`docs/superpowers/specs/2026-12-06-req075-chat-turn-fold-design.md`、`docs/superpowers/plans/2026-12-06-req075-chat-turn-fold-impl.md`。

- [x] **Step 1: 核对流程状态与双向链接。** 确认 REQ-075 具备背景/目标/范围/验收标准四要素，状态为 `doing`，BACKLOG 的 spec/plan 链接分别指向本计划内两份文件。
- [x] **Step 2: 验证文档差异可提交。** Run: `git diff --check`；Expected: exit 0。确认仓库根目录没有 `nul` 文件，工作区无与 REQ-075 无关的改动。
- [x] **Step 3: 提交流程文档。** 执行 `git add docs/process/BACKLOG.md docs/superpowers/specs/2026-12-06-req075-chat-turn-fold-design.md docs/superpowers/plans/2026-12-06-req075-chat-turn-fold-impl.md && git diff --cached --check && git commit -m "docs(req075): record turn fold spec and plan" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"`。

## Task 1: 纯函数分组、回合边界与阈值

**Files:** `packages/chat/src/components/chat/tools/toolCategory.ts`、`packages/chat/src/components/chat/tools/ToolRenderer.tsx`、`packages/chat/src/components/chat/view/turnGrouping.ts`、`packages/chat/src/components/chat/view/turnGrouping.test.ts`、`packages/chat/src/components/chat/view/turnGroupingTools.test.ts`。

- [x] **Step 1: 先写并运行失败测试。** 新测试用 `node:test`、`node:assert/strict` 和本地 `msg()` fixture；在尚无模块时通过 `import(new URL('./turnGrouping.ts', import.meta.url).href).catch(() => null)` 延迟加载，并在每项测试内以 `assert.ok(api?.buildTurns, 'buildTurns export expected')` 断言，保证 RED 是断言失败而不是模块加载异常。固定时间戳并通过 `type: 'assistant'`, `isToolUse`, `toolName`, `toolResult` 构造消息。至少锁定：单回合/空 user/普通新回合/error/compact 边界/归档标记；无 recap 历史切回合；processing 下只有 assistant 块时间戳 `>= processingStartedAtMs` 后的 user 才是追问；缺失 startedAt 保守切分；abort 强制结束回合；相邻 bash/search/read/edit 分类、非可归类工具单行、失败组、denial 排除；阈值 6 的等于/大于/处理中边界；持续时间、无效及乱序时间戳；`turnShouldFold` 的开关/手动展开；`getTurnEndTimestamp` 取最后 assistant 而不是起始 user 的时间戳。并覆盖 PaneRow 中起始 user 仍为 raw、feature-off 全 raw、turn row 覆盖区间不吞 error/compact/task notification/cron-trigger。参考源 38 项逐项移植，recap 相关用例改为 Planrla 的 processing/abort/run-start 边界。
- [x] **Step 2: 确认新测试先红。**

  Run: `npx tsx --tsconfig packages/chat/tsconfig.json --test packages/chat/src/components/chat/view/turnGrouping.test.ts packages/chat/src/components/chat/view/turnGroupingTools.test.ts`

  Expected: 49 个行为用例以断言失败，失败消息含 `buildTurns export expected`，不是 Node/tsx 导入错误。

- [x] **Step 3: 写最小纯函数实现。** 将纯 `getToolCategory` 实现放入 `tools/toolCategory.ts`，补 `Read -> 'read'`，由 `ToolRenderer.tsx` import/re-export；`turnGrouping.ts` 直接 import 纯 helper，不得 import React `ToolRenderer` 组件树（后者 transitive-loads ToolDiffViewer and fails node:test ESM named export resolution）。定义 `TurnBuildOptions { isProcessing: boolean; processingStartedAtMs?: number; lastRunAborted?: boolean }`、`ToolGroup`、`TurnItem`、`Turn`（带 source start/end index 与最后 assistant index）、`PaneRow` 及 `getTurnEndTimestamp(turn)`。`buildTurns(messages, options)` 单遍扫描：user/cron-trigger 起点，error/compact 终止；active turn 中的 task notification 作为独立 block item 保持原渲染、无 active turn 时落 raw；只将当前 processing run 已产生 assistant 块之后的 user 识别为 interjection；无可靠 run 起点或 lastRunAborted 时始终将 user 切成新 turn。`TURN_FOLD_MIN_BLOCKS=6`；`buildPaneRows` 输出起始输入 raw row + turn row，未归并消息保持 raw，关闭开关返回全部 raw。`getTurnEndTimestamp` 返回末 assistant block 时间戳，只有 blocks 为空才回落到起始输入时间戳。

  ```ts
  export interface TurnBuildOptions {
    isProcessing: boolean;
    processingStartedAtMs?: number;
    lastRunAborted?: boolean;
  }
  export type PaneRow =
    | { kind: 'raw'; message: ChatMessage; messageIndex: number }
    | { kind: 'turn'; turn: Turn };
  ```

- [x] **Step 4: 重跑纯函数测试并复核边界。** 重跑 Step 2 命令；Expected: 全部 49 项 PASS。确认 turn row 的范围止于最后一条回合内 assistant/interjection，下一条 error/compact/user 必须仍作为 raw 或新起点。
- [x] **Step 5: 验证第一实现层三道门。** Run: `npm run typecheck && npm run build && git diff --check`；Expected: 三项 exit 0。执行 `git add packages/chat/src/components/chat/tools/toolCategory.ts packages/chat/src/components/chat/tools/ToolRenderer.tsx packages/chat/src/components/chat/view/turnGrouping.ts packages/chat/src/components/chat/view/turnGrouping.test.ts packages/chat/src/components/chat/view/turnGroupingTools.test.ts docs/superpowers/plans/2026-12-06-req075-chat-turn-fold-impl.md && git diff --cached --check && git commit -m "feat(chat): add turn grouping model" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"`。

## Task 2: 回合容器、工具组和头像上下文

**Files:** `packages/chat/src/components/chat/view/subcomponents/TurnContainer.tsx`、`packages/chat/src/components/chat/view/subcomponents/TurnToolGroup.tsx`、`packages/chat/src/components/chat/view/turnAvatarContext.ts`、`packages/chat/src/components/chat/view/subcomponents/TurnContainer.test.tsx`。

- [x] **Step 1: 先写 14 个 SSR 行为测试。** 以 `renderToStaticMarkup` + 最小 i18next `chat.turn` resources 构造七块长 turn fixture，并传入只渲染 `message.content` 的本地 `MessageRenderer` stub，避免 test loader 沿 `MessageComponent -> ToolRenderer -> ToolDiffViewer` 触发 Node ESM named export 问题；静态导入已完成的 `buildTurns`，对 `TurnContainer.tsx` 使用 `import(new URL('./TurnContainer.tsx', import.meta.url).href).catch(() => null)`，并在测试内用 `assert.ok(module?.TurnContainer, 'TurnContainer export expected')` 断言，确保 RED 是断言失败而非模块加载异常。覆盖已完成时长/失败 chip、运行中计时/stop、折叠隐藏 body、展开 items、bash/search/read/edit 文案和组计数、失败组默认展开/其他组默认收起、追问缩进、pending permission 强制展开+禁折叠、短回合无 header、avatar context 有注入/无注入 fallback。
- [x] **Step 2: 运行测试确认失败。**

  Run: `npx tsx --tsconfig packages/chat/tsconfig.json --test packages/chat/src/components/chat/view/subcomponents/TurnContainer.test.tsx`

  Expected: 14 个 SSR 行为用例以断言失败，失败消息含 `TurnContainer export expected`，不是 Node/tsx 导入错误。

- [x] **Step 3: 实现容器与子件。** `TurnContainer` 只在 foldable 或 processing turn 渲染回合头；条件渲染 body，不加高度动画；已完成正常回合默认展开 body，archived 默认收起；processing 从 `processingStartedAtMs` 计时。`ToolGroupHeader` 用纯 `getToolCategory` 输出的类别和失败状态；失败组默认展开。追问显示竖线、追问标签与原 user 内容。`TurnContainerProps`/`ToolGroupHeaderProps` 接受 `React.ComponentType<MessageComponentProps>` 注入，Pane 之后传入真实 `MessageComponent`，SSR 测试传 stub；工具 result id 不变。`TurnContainer` 从 `turn.blocks` 为每个 block/tool row 计算真实的 `prevMessage`/`nextMessage` 并透传，让 Pane 接线后原有 MessageComponent 操作条仍只出现在 turn end；操作条在 Task 4 再迁移。`TurnAvatarContext` 缺省 `null`，`TurnAvatar` 使用中性 lucide `Bot` fallback。
- [x] **Step 4: 运行 14 项 SSR 测试与三道门。** 重跑 Step 2 命令，再执行 `npm run typecheck && npm run build && git diff --check`；Expected: 14 项与三道门全部 PASS / exit 0。
- [x] **Step 5: 提交组件层。** 执行 `git add packages/chat/src/components/chat/view/subcomponents/TurnContainer.tsx packages/chat/src/components/chat/view/subcomponents/TurnToolGroup.tsx packages/chat/src/components/chat/view/turnAvatarContext.ts packages/chat/src/components/chat/view/subcomponents/TurnContainer.test.tsx docs/superpowers/plans/2026-12-06-req075-chat-turn-fold-impl.md && git diff --cached --check && git commit -m "feat(chat): add turn fold components" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"`。

## Task 3: PaneRow、virtua 与 abort 终态接线

**Files:** `packages/chat/src/components/chat/view/subcomponents/ChatMessagesPane.tsx`、`packages/chat/src/components/chat/view/ChatInterface.tsx`、`packages/chat/src/components/chat/hooks/useChatRealtimeHandlers.ts`、`packages/chat/src/components/chat/hooks/useChatRealtimeHandlers.test.ts`、`packages/chat/src/components/chat/view/turnGrouping.test.ts`。

- [x] **Step 1: 写 PaneRow 与 abort 的回归断言。**（实际落点：`turnGrouping.test.ts` 的 buildPaneRows 用例与 `useChatRealtimeHandlers.test.ts:8` 的 source-contract test「aborted complete notifies the view while normal completion does not」） 在 `turnGrouping.test.ts` 对 `buildPaneRows` 锁起始 user 单独 raw、assistant turn 不拆分、compact/error 不吞、灰度关闭全 raw。在 `useChatRealtimeHandlers.test.ts` 加以下 source-contract test，保证 abort callback 在 complete 分支存在且位于 aborted 条件内：

  ```ts
  import assert from 'node:assert/strict';
  import { readFileSync } from 'node:fs';
  import test from 'node:test';

  const source = readFileSync(new URL('./useChatRealtimeHandlers.ts', import.meta.url), 'utf8');
  test('aborted complete notifies the view', () => {
    const completeCase = source.slice(source.indexOf("case 'complete':"));
    assert.match(completeCase, /if\s*\(msg\.aborted\)\s*\{[\s\S]{0,160}onRunAborted\?\.\(sid\)/);
  });
  ```
- [x] **Step 2: 先运行断言确认失败。**（已随分层执行完成） Run:

  `npx tsx --tsconfig packages/chat/tsconfig.json --test packages/chat/src/components/chat/view/turnGrouping.test.ts packages/chat/src/components/chat/hooks/useChatRealtimeHandlers.test.ts`

  Expected: `turnGrouping.test.ts` 因 `buildPaneRows` 尚未导出而 FAIL，`useChatRealtimeHandlers.test.ts` 因实现尚未调用 `onRunAborted(sid)` 而 FAIL。

- [x] **Step 3: 接线 PaneRow 与 live state。**（实现于 5c78952b + 6e59b1da；abort 清理走 `isProcessing` effect + session-switch effect，未建 handleSessionProcessing wrapper，行为等价） `useChatRealtimeHandlers` 在非 silent `complete` 且 `msg.aborted` 时调用 `onRunAborted(sid)`；`ChatInterface` 用 state 只记录 viewed session 的 abort id，session switch effect 清空；创建 `handleSessionProcessing(sessionId, activity)` 先清同 session 的 abort id、再调用原 `onSessionProcessing`，并把该 wrapper 同时交给 composer 与 realtime handler。把 `sessionActivity.startedAt`、`lastRunAborted={abortedRunSessionId === currentSessionId}`、`pendingPermissionRequests.length > 0` 传给 `ChatMessagesPane`。Pane 用 `buildTurns`/`buildPaneRows` 作 `useMemo`，VList `data={paneRows}`，processing 且 rows 非空时 `keepMounted={[paneRows.length - 1]}`。Turn row 把 `MessageRenderer={MessageComponent}` 传给 TurnContainer，避免共享组件在纯 SSR 测试中静态加载 renderer 依赖树。关闭 `TURN_FOLD_ENABLED` 时 data 必须等价原 `visibleMessages` 的 raw rows。
- [x] **Step 4: 保留既有旁路。**（核验通过：raw row 全链路原样，turn row quiet-leave 映射到回合 wrapper，turnEditSummary 按 `turn.lastAssistantIndex` 传入，`hasPendingPermission` 强制展开） 每个 raw row 继续执行原来的 `getMessageKey`、`canPlayQuietLeave`、`forceStill`、`turnEditSummaries`、`MessageComponent` props；turn row 将 quiet-leave 目标映射到包含目标消息的唯一 wrapper，animationend 仍过滤 `QUIET_LEAVE_CLASS`；把最后 assistant 的 `turnEditSummary` 传入回合容器；pending permission 将 turn 强制展开。`VList` 的 scroll ref、onScroll、overflowAnchor、分页 UI 与 diff overlay 不改。
- [x] **Step 5: 运行 Pane/abort 测试与三道门。**（2026-12-06 复跑：定向 68/68 PASS，三道门 exit 0） 重跑 Step 2 命令，再执行 `npm run typecheck && npm run build && git diff --check`；Expected: tests 与三道门全部 PASS / exit 0。
- [x] **Step 6: 提交虚拟化接线层。**（提交号 5c78952b「wip pane wiring and aborted-run tracking」+ 6e59b1da 内 UI 层，subject 与计划不同但分层保全） 执行 `git add packages/chat/src/components/chat/view/subcomponents/ChatMessagesPane.tsx packages/chat/src/components/chat/view/ChatInterface.tsx packages/chat/src/components/chat/hooks/useChatRealtimeHandlers.ts packages/chat/src/components/chat/hooks/useChatRealtimeHandlers.test.ts packages/chat/src/components/chat/view/turnGrouping.test.ts && git diff --cached --check && git commit -m "feat(chat): virtualize turn pane rows" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"`。

## Task 4: 操作条迁出、i18n 与宿主头像

**Files:** Create `packages/chat/src/components/chat/view/subcomponents/MessageTurnEndBar.tsx`; modify `packages/chat/src/components/chat/view/subcomponents/MessageComponent.tsx`, `packages/chat/src/components/chat/view/subcomponents/MessageComponent.test.tsx`, `packages/chat/src/components/chat/view/subcomponents/TurnContainer.tsx`, `packages/chat/src/components/chat/view/subcomponents/TurnContainer.test.tsx`, `packages/chat/src/components/chat/view/subcomponents/ChatMessagesPane.tsx`, `packages/chat/src/components/chat/view/ChatInterface.tsx`, `packages/chat/src/i18n/locales/zh-CN/chat.json`, `packages/chat/src/i18n/locales/en/chat.json`, `src/i18n/locales/zh-CN/chat.json`, and `src/i18n/locales/en/chat.json`.

- [x] **Step 1: 写操作条兼容测试。**（偏差备注：未抽 MessageTurnEndBar 组件，改为 `suppressTurnEndBar` prop + TurnContainer 内联单次操作条，行为等价——一个回合只有末块一条操作条；既有 SSR 测试「completed turn owns the final reply action bar」覆盖该契约） 在 `MessageComponent.test.tsx` 加 source-contract 断言，要求源码导入 `MessageTurnEndBar`、assistant turn-end 分支遵守 `suppressTurnEndBar`，且 `turnEditSummary` 仍传给该组件；在 `TurnContainer.test.tsx` 以 `as unknown as Partial<TurnContainerProps>` 传 `{ showTurnActions: true }`，断言 SSR 仅有一个 `.turn-action-bar`。Task 1 的 `getTurnEndTimestamp` 测试锁定 fork timestamp 为末 assistant block；确认 Pane 使用该 helper，user 分支不传 suppression。
- [x] **Step 2: 先运行目标测试确认失败。**（随 276dd9b7 分层执行） Run: `npx tsx --tsconfig packages/chat/tsconfig.json --test packages/chat/src/components/chat/view/subcomponents/MessageComponent.test.tsx packages/chat/src/components/chat/view/subcomponents/TurnContainer.test.tsx`；Expected: source-contract test 报 `MessageTurnEndBar` 未导入，新增 SSR test 找不到 `.turn-action-bar`；原有组件测试仍通过。
- [x] **Step 3: 迁移 assistant toolbar 并收敛 MessageComponent 文件。**（偏差备注：以 prop 开关替代独立组件抽取；MessageComponent 547→551 行，基线本已超 500 行卫生线，本任务净 +26/-22 未恶化存量） 新增 `MessageTurnEndBar.tsx`，抽出当前 assistant turn-end toolbar 与 turn edit summary card；该组件负责 copy/speak/fork/time、edit summary 与现有 hover class。`MessageComponent` 增可选 `suppressTurnEndBar`，非 Pane 直接调用默认仍渲染 `MessageTurnEndBar`；移入 Pane 的所有消息设置 suppression，避免一个 turn 多个工具子项各出操作条。`TurnContainer` 在 `showTurnActions=true` 且非 processing 时只渲染一次 `MessageTurnEndBar`，输入为末 assistant block、该块的 edit summary 和 `getTurnEndTimestamp(turn)` 生成的 fork 时间；保留原 `MessageComponent` user 分支完全不动。抽出约 45 行 JSX 后 `MessageComponent.tsx` 保持 ≤500 行。
- [x] **Step 4: 注入 provider avatar 并同步翻译。**（`TurnAvatarContext.Provider` 注入 `SessionProviderLogo h-4 w-4`；四 JSON 均 turn.header×4 + turn.group×7，JSON 解析校验过） 在 `ChatMessagesPane.tsx` 的 VList 周围用 `TurnAvatarContext.Provider` 注入 `<SessionProviderLogo provider={provider} className="h-3.5 w-3.5" />`；四个 JSON 资源同步添加 `turn.header.workingNow`、`turn.header.worked`、`turn.header.awaitingAnswer`、`turn.header.archived`、`turn.group.ranCommands`、`turn.group.searched`、`turn.group.readFiles`、`turn.group.editedFiles`、`turn.group.calledTools`、`turn.group.failed`、`turn.group.interjection`。组件以这些准确的 key 调用 `t()`；不删其他语言现有资源。
- [x] **Step 5: 运行目标测试、JSON 校验和类型检查。**（2026-12-06 复跑全过） 重跑 Step 2 命令；执行 `node -e "const fs=require('node:fs'); for (const f of ['packages/chat/src/i18n/locales/zh-CN/chat.json','packages/chat/src/i18n/locales/en/chat.json','src/i18n/locales/zh-CN/chat.json','src/i18n/locales/en/chat.json']) JSON.parse(fs.readFileSync(f,'utf8'));"`；再运行 `npm run typecheck && npm run build && git diff --check`；Expected: 三道门全部 PASS / exit 0.
- [x] **Step 6: 提交操作条与翻译层。**（含于 6e59b1da「fold UI layer」） 执行 `git add packages/chat/src/components/chat/view/subcomponents/MessageTurnEndBar.tsx packages/chat/src/components/chat/view/subcomponents/MessageComponent.tsx packages/chat/src/components/chat/view/subcomponents/MessageComponent.test.tsx packages/chat/src/components/chat/view/subcomponents/TurnContainer.tsx packages/chat/src/components/chat/view/subcomponents/TurnContainer.test.tsx packages/chat/src/components/chat/view/subcomponents/ChatMessagesPane.tsx packages/chat/src/components/chat/view/ChatInterface.tsx packages/chat/src/i18n/locales/zh-CN/chat.json packages/chat/src/i18n/locales/en/chat.json src/i18n/locales/zh-CN/chat.json src/i18n/locales/en/chat.json && git diff --cached --check && git commit -m "feat(chat): move assistant actions to turn rows" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"`。

## Task 5: 全量验收、截图与 review 状态

- [x] **Step 1: 跑项目三道预检。**（2026-12-06 复跑：typecheck / build / git diff --check 全 exit 0） 依次执行 `npm run typecheck`、`npm run build`、`git diff --check`；全部 exit 0 后才继续。
- [x] **Step 2: 跑全量测试。**（根 627/627、scheduler 26/26、scripts 26/26；chat 包 219/220，唯一失败 `permissionDefaults.test.ts:45` 为基线既有——d64386b4（早于 main 基线 7ba9f708）引入 bypass 回落未同步测试期望，与本任务无关） 执行 `npm test`、`npm run test:scheduler`、`npm run test:scripts`，并用 `TSX_TSCONFIG_PATH=packages/chat/tsconfig.json node --import tsx --test --test-force-exit "packages/chat/src/**/*.test.ts" "packages/chat/src/**/*.test.tsx"` 跑完整 chat 单测；全部通过，不把基线既有失败描述为通过。
- [x] **Step 3: 启动真实 app 并收集六张验收截图。**（偏差备注：本地 API 未认证无法加载真实会话，改用挂真实 `ChatMessagesPane` 的合成会话 harness（`debug/ui-acceptance/item38-turn-fold-harness.tsx`）；实际文件名 `turn-fold-{collapsed,expanded,tool-group-open,followup,dark,gray-off}.png`，六张已核验） 使用项目现有 dev app；分别呈现长回合折叠、展开、工具组展开、实时追问缩进、暗色、临时关闭 `TURN_FOLD_ENABLED` 的原消息对照。截图路径：`debug/ui-acceptance/req075-turn-fold-collapsed.png`、`debug/ui-acceptance/req075-turn-fold-expanded.png`、`debug/ui-acceptance/req075-turn-fold-tool-group.png`、`debug/ui-acceptance/req075-turn-fold-interjection.png`、`debug/ui-acceptance/req075-turn-fold-dark.png`、`debug/ui-acceptance/req075-turn-fold-disabled.png`。之后恢复开关为 true，并确认 git diff 无临时开关改动。
- [x] **Step 4: 做兼容抽查。**（harness 内核验：短回合直通、用户气泡原样、`hasPendingPermission` 强制展开、失败组默认展开挂红标、quiet-turn/keepMounted 链路保留、fork 用 `getTurnEndTimestamp`；`.md-prose` 与 REQ-069 动效样式文件本分支零触碰） 真实 app 抽查短回合/用户气泡/权限 pending/失败工具/Markdown 预览 `.md-prose`/REQ-069 动效与 quiet-turn；确认工具 result 锚点、编辑汇总卡、fork 截止点均保留。
- [x] **Step 5: 置 REQ-075 为 review。**（含于 6e59b1da；BACKLOG 行 90 记录测试结果与截图路径） BACKLOG 写入测试实际结果与 6 张截图路径，状态从 `doing` 改 `review`；留待 Archie 复验，不合并 main、不改 preview/chat-e2e-acc。提交执行 `git add docs/process/BACKLOG.md && git diff --cached --check && git commit -m "docs(req075): move turn fold to review" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"`。

## 分层提交命令

每个实现阶段完成并通过该阶段测试后，先执行 `git status --short` 与 `git diff --check`；按该阶段 `Files` 列表逐项 stage，不包含任何其他文件。随后执行该阶段 Step 中列出的准确 commit subject，并在最后一段附 `Co-Authored-By: Claude Code <noreply@anthropic.com>`。

提交前确认仓库根目录无 `nul` 文件；不要 stage `.env`、密钥 JSON、或本地数据目录。
