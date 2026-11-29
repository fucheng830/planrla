# 2026-11-29 · 工作台 rail 边界与 provider 头部去重

## 发现

- 同一 1920×855 视口下，四个工作台页的 `WorkbenchRail` 与 `AppContent` 侧栏外框各自绘制 1px 右边线（x=63、x=64），形成相邻双线；颜色相同并不能消除实现叠加造成的粗细差。
- MessageHub 嵌入页左 padding 为 0，shell 边线继续紧贴 rail。相关嵌入式 rail、shell、calendar grid 和 `.ds-panel` 的计算 `box-shadow` 均为 `none`，阴影不是这次视觉差异的原因。
- 助手消息头已显示 provider logo 和本地化名称，旁边再放原始 provider ID chip（如 `claude`）属于重复信息。

## 处理

- 工作台页隐藏 rail 内侧右边线，由 app 侧栏外框提供唯一分隔线；会话页保留 rail 与项目面板之间的内线。
- MessageHub 嵌入页恢复 12px 左侧留白，避免 shell 边框贴叠 rail。
- 移除助手消息头的重复 provider ID chip，保留各 provider 的 logo 与名称。

## 验证与注意

- 定向回归测试 2/2 通过；`npm run typecheck`、`npm run build` 与 `git diff --check` 通过。
- CDP：工作台四页 rail 内线为 0px、外框为 1px；MessageHub shell 与外框相距 12px；会话页仍保留独立的 rail/侧栏边线。
- 构建仍报告 Browserslist 数据过期、生成 CSS minify 警告及大 bundle 警告。
- 浏览器会话消息请求返回 401，当前没有实际助手消息 DOM 可供 chip 的现场截图核验；对应源码回归测试与构建通过。未改认证配置。
