# REQ-099 左侧项目仅手动注册复盘

## 结果

- Provider 磁盘同步只写入活动且已注册的项目；未知或已归档 cwd 返回 `null`，不创建项目/会话行。
- 保留 `createAppSession`、`deriveSession`、kanban worktree 归属及 REQ-061 事后补链路径。
- 新增默认 dry-run、`--all-auto` 显式范围和 `--apply` 写入门槛的存量项目归档脚本；白名单支持 projectId 与 project_path，实际修改前在线备份数据库。
- 侧栏没有项目自动发现提示；A2A LAN「自动发现」文案与本需求无关。中英文 README 的旧会话发现表述已修正。

## 验证

- 新增同步过滤测试和归档脚本测试；项目数据库、搜索、Kimi/OpenCode 同步定向测试通过。
- `npm test`：629/629；指定项目/Agent/迁移/tombstone 回归：20/20；`npm run typecheck`、`npm run build`、`npm run test:scripts`、`git diff --check` 通过。
- 未对生产数据库运行归档；等待 Archie 使用生产 DB 路径和保留白名单验收。

## 经验

provider synchronizer 在 upsert 前可能先绑定待分配的 app session，因此仅在 `createSession` 内过滤还不够；`findLatestPendingAppSession` 也必须只认活动注册项目。对数据库批量归档使用 SQLite 在线备份，而非直接复制主 DB 文件，避免 WAL 状态造成备份不一致。
