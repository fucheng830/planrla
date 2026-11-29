# REQ-056 UI 主色统一 — 设计

> REQ-ID: REQ-056 · 日期: 2026-11-29 · 来源: Archie UI 走查

## 问题

提交 `763cca1a`（ZCode zai 双主题）把全局主色从品牌蓝改成黑白：

- `src/index.css` 浅色 `--primary: 0 0% 0%`，深色 `0 0% 100%`
- 但 `src/design-system/workbench.css` 的 `--ds-accent` 仍是 `217 91% 55%`，导航 token（`--nav-tab-glow` 等）仍是蓝，logo 也是蓝
- 结果：chat/sidebar 的按钮是黑的，工作台/导航是蓝的 —— 两个主色并存

另有三处 provider 登录按钮写死深灰，不跟主题：

- `AccountContent.tsx`：codex `bg-gray-800`，opencode/kimi/zcode `bg-zinc-900`（3 处）
- `AgentConnectionsStep.tsx`：codex `bg-gray-800`，opencode/kimi `bg-zinc-800`（2 处）
- `mcp/constants.ts`：codex `bg-gray-800`，opencode `bg-zinc-900`

## 决策

**恢复品牌蓝为唯一主色**（方案 A，2026-11-29 Archie 拍板）。

- 主色值沿用 `763cca1a` 之前的定义：
  - 浅色：`--primary: 217 91% 55%`，`--primary-foreground: 210 40% 98%`，`--ring: 217 91% 55%`
  - 深色：`--primary: 217 91% 65%`，`--primary-foreground: 222.2 47.4% 11.2%`，`--ring: 217 91% 65%`
- 写死的深灰/黑登录按钮改为 `bg-primary text-primary-foreground hover:bg-primary/90`
- provider 品牌色只保留在图标/卡片/非主按钮上；主按钮统一用 primary

## 不做

- 不改 `--ds-accent`、`--nav-*`、logo（它们本来就是蓝的，恢复 primary 后自然一致）
- 不改弹窗遮罩 `bg-black/*`、终端/Shell `bg-gray-900`、代码块 `bg-gray-900`、Tooltip、图片/视频查看器
- 不改 Cursor/Gemini 等仍使用品牌色的按钮（非黑灰）
- 不改 UpdateNotification 的深色 toast（属于深色表面内部按钮）

## 验收

1. 浅色下 `bg-primary` 计算色 = `rgb(36, 118, 246)` 附近（hsl 217 91% 55%）；深色 = hsl 217 91% 65%
2. 首页「项目」胶囊、「新聊天」、发送按钮为蓝色；设置/引导里 Codex、OpenCode、Kimi、ZCode 登录按钮与 Claude 一致
3. `npm run typecheck` 通过
4. 深色模式下白字在蓝底上的对比度正常（使用 `text-primary-foreground`）
