# 2026-12-05 ChatComposer 原型落地回顾

## 交付
- 在 `feat/chat-composer-prototype` 的 `packages/chat` 真实 `ChatComposer` 对齐已批准 v2：46rem 容器、16px 卡片面、输入/工具轨间距、无分隔线、28px 品牌蓝发送按钮；保留现有控件、动态 placeholder、14px 字号、focus 环与 field-sizing。
- 按 Archie 对 item 15 的新决定，`ChatInterface` 通过现有 worker-summaries API 汇总当前会话及直接 manual worker 的 needs-you 数；初次响应前不闪烁，轮询保留已确认数据，数量 >0 自动挂 `ds-composer-glow`，归零自动卸载。无后端或数据模型改动。
- 真实 worktree UI 截图（normal/focus/glow-manual）在 `debug/ui-acceptance/chat-composer-{normal,focus,glow-manual}.png`；该目录为本地验收产物，不入库。
- item 15 仍为 In progress；未合并 main，等待 Archie 实际应用验收。

## 验证
- TDD：视觉/needs-you 源码测试及数量选择器测试先 RED，之后 GREEN；最终定向测试 6/6。
- `npm run typecheck` 通过；`npm run build` 通过（既有 CSS minifier 与 chunk-size warnings）。`npm test` 603/603；`npm run test:scripts` 26/26；`npm run test:scheduler` 18/18；`npm run test:kanban` 240/240；`git diff --check` 通过。
- Chat package 全测试 120/121：唯一既有失败是 `permissionDefaults.test.ts:45` 期望 `default`，而当前 `resolveSessionPermissionMode` 对无记忆的 Claude 返回 `bypassPermissions`；生产文件和该测试均未改动。单独 `packages/chat` typecheck 也受其现有 Node test 类型声明/既有测试类型错误阻断；根项目必需 typecheck 通过。
- 实机验收期间只点了输入框并临时挂 CSS 类，没有输入或发送内容。任务上下文报告的先前误发测试 prompt 已创建/更新本地会话；本次未删除、未修改该会话。
