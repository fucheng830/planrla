# item55 消息 UI 对齐 Orca 复盘

## 交付

- 助手头调整为 18px provider logo 容器、7px 间距、12px muted 名称；消息内容最大宽度改为 46rem。
- OneLineDisplay/CollapsibleSection 工具卡统一 10px 圆角、13px 头部、20px Lucide 类别图标块；工具名为 12px mono，摘要使用 muted 单行截断。
- 历史交互提示改为 primary 队列卡风格，保留选项 `disabled`，移除 `cursor-not-allowed` 并使用 `opacity-60`；AskUserQuestion 独立配置为普通 collapsible question-answer 卡，无 amber 语义，无需另行转换。
- Reasoning 摘要改为 12px muted hover 底色，内容增加 primary/35 左边线并使用 13px。
- `motion.css`、用户气泡与用户 meta 行均未改动；BACKLOG REQ-069 已补 item55 交付记录。

## 验证

- `node --experimental-strip-types --test packages/chat/src/components/chat/view/subcomponents/chatMotion.test.ts`：10/10 通过。
- MessageComponent 源码断言（宽度、头部、历史交互禁用态、用户 meta 外置）通过；变更的 4 份 locale JSON 均可解析；`git diff --check` 通过。
- `npm run typecheck` 未能运行：当前 worktree 缺少依赖，shell 报 `tsc` 不是可识别的命令。包内 `tsx` 定向测试同样因缺少 `tsx` 依赖无法启动；Node 原生测试运行器不支持直接加载 `.tsx`。

## 后续

在有安装依赖的环境重新运行 `npm run typecheck` 与 MessageComponent 定向测试，并由 Archie 完成视觉验收。此次没有安装依赖，也没有执行 build 或真实应用截图验收。
