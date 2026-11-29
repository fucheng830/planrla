---
REQ-ID: REQ-056
title: UI 主色统一 — 恢复品牌蓝并归并深灰按钮
status: done
created: 2026-11-29
---

# REQ-056 实施计划

工作目录：`.claude/worktrees/req056-ui-primary-color`（分支 `feat/req056-ui-primary-color`）。

## Task 1 — 主题 token 恢复品牌蓝

文件：`src/index.css`

- 浅色 `:root`（约 L33-45）：
  - `--primary: 217 91% 55%;`
  - `--primary-foreground: 210 40% 98%;`
  - `--ring: 217 91% 55%;`
- 深色 `.dark`（约 L105-117）：
  - `--primary: 217 91% 65%;`
  - `--primary-foreground: 222.2 47.4% 11.2%;`
  - `--ring: 217 91% 65%;`
- 保留背景/卡片/边框等 ZCode 中性灰 token 不动。

## Task 2 — 设置页 agent 登录按钮

文件：`src/components/settings/view/tabs/agents-settings/sections/content/AccountContent.tsx`

- `claude`、`codex`、`opencode`、`kimi`、`zcode` 的 `buttonClass` 统一为：
  `'bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/80'`
- `cursor`、`gemini` 保留品牌色，但在 `buttonClass` 内补 `text-white`。
- 渲染处 `className={`${config.buttonClass} text-white`}` 改为 `className={config.buttonClass}`（避免深色模式下 primary 蓝底被白字覆盖后对比不足）。

## Task 3 — 引导向导登录按钮

文件：`src/components/onboarding/view/subcomponents/AgentConnectionsStep.tsx`、`.../AgentConnectionCard.tsx`

- `claude`、`codex`、`opencode`、`kimi` 的 `loginButtonClassName` 统一为：
  `'bg-primary text-primary-foreground hover:bg-primary/90'`
- `cursor`（紫）、`gemini`（青）保留品牌色并补 `text-white`。
- `AgentConnectionCard.tsx` 的按钮 className 去掉尾部硬编码 `text-white`。

## Task 4 — MCP provider 按钮

文件：`src/components/mcp/constants.ts`

- `codex`、`opencode` 的 `MCP_PROVIDER_BUTTON_CLASSES` 改为：
  `'bg-primary text-primary-foreground hover:bg-primary/90'`
- 其余 provider 不动。

## Task 5 — 预检

```bash
npm run typecheck
```

要求退出码 0，且 `git diff --check` 无空白错误。

## 不做

- 不提交、不推送、不改 BACKLOG 以外的流程文档
- 不碰 `packages/` 下 chat/kanban 组件（主色 token 已统一覆盖）
- 不动深色表面（遮罩/终端/代码块）
