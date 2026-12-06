# REQ-099 手动注册项目设计

**状态**：Archie 已批准设计（2026-12-06）
**需求**：[BACKLOG REQ-099](../../process/BACKLOG.md#L276)

## 背景与目标

Provider 会话同步器扫描 Claude Code、Codex、Cursor、Gemini、Kimi、OpenCode、ZCode 等会话存储，并从记录中的 cwd 推断项目路径。当前 `sessionsDb.createSession` 调用 `projectsDb.createProjectPath`，导致任意磁盘 cwd 都能隐式进入项目表和左侧项目列表。项目列表改为仅显示用户经显式添加链路注册的工作区；同步器只在活动已注册项目下写入会话。

存量项目采用用户裁决：生产验收时将白名单外项目全部标记 `isArchived=1`，不删除数据。归档后的项目不会被磁盘同步复活。

## 方案与边界

对未注册 cwd 的同步会话有两种做法：写入会话但挂 tombstone，或跳过会话入库。采用**跳过**：项目尚未注册时，其会话也不应出现在侧边栏；不引入额外的墓碑会话实体。已存在但 `isArchived=1` 的项目按同样规则跳过，防止手动归档后被同步恢复。

仅改磁盘同步入口 `sessionsDb.createSession`：先只读查找活动项目，找不到则返回 `null` 且不写入 session/project 行；找到则使用数据库中的规范路径并按现有逻辑 upsert。Windows 盘符路径查找沿用项目仓储已有的大小写不敏感语义。`createAppSession` 与 `deriveSession` 的注册行为不变，保留应用内显式建会话、kanban worktree 归属和 REQ-061 派生/事后补链。`normalizeProjectPathForProvider` 的 kanban worktree → 项目根路径归属逻辑不变；`projectsDb.createProjectPath` 的 worktree/tombstone 防御逻辑不改。

手动 `createProject` 仍执行路径校验并显式持久化项目行。前端不需要新增发现/过滤逻辑；会检查并修正文档中与自动扫描项目相关、因新规则失实的描述。

## 存量归档脚本

新增 `server/scripts/archive-auto-projects.js` 一次性 Node 脚本。必须显式传 `--db <path>` 与 `--all-auto`；支持重复 `--keep <projectId-or-projectPath>`，路径与 ID 均可列入保留白名单。缺少白名单目标时在写入前报错，避免路径拼写错误导致误归档。默认 dry-run，只报告候选项目；只有传 `--apply` 才会修改数据库。写入前通过 SQLite 在线备份生成一致性备份文件；事务内只把非白名单且当前活动的项目更新为 `isArchived=1`。重复执行不改变已归档行，因而幂等。脚本不删除项目、会话或磁盘文件。

## 验收标准

1. 已注册且活动的项目会话同步正常；未知 cwd 与已归档项目的磁盘会话不落库，且不会创建项目行。
2. Windows 路径大小写差异仍映射至同一活动项目；kanban worktree cwd 仍归属项目根；`createAppSession`、`deriveSession` 和 REQ-061 事后补链行为不变。
3. 手动 `createProject` 路径仍可用。
4. 归档脚本默认 dry-run；需 `--all-auto --apply` 才写库；`--keep` 可通过 projectId 或 project_path 保留；执行前备份；重复执行幂等；未匹配白名单值时拒绝修改。
5. 新增单测锁定未注册路径不再创建 project/session 行；既有数据库、项目 agent、tombstone、迁移及 provider 同步测试不回归；`npm run typecheck`、`npm run build`、全量测试和 `git diff --check` 通过。
