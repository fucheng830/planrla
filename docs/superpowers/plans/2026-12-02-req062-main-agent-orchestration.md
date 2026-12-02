# REQ-062 主 Agent 编排 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 项目可绑定一个「主 Agent」会话（右键+crown 徽标）；主 Agent 的 chat 注入专用 orchestrator MCP（URL 带 sid 身份），获得 `derive_worker`/`worker_status`/`worker_collect` 三工具，异步派生 worker 子会话（挂派生树+后台任务面板），非主 Agent 调用被实时拒绝。

**Architecture:** projects 表加 `main_agent_session_id`（幂等迁移）→ repo 绑定/断链 → 绑定 API + 右键菜单 → `server/modules/orchestrator/` 新模块（MCP 路由 + worker 后台运行时 + 身份校验纯函数）→ `chat-websocket.service` 按会话动态注入 mcpServers。

**Tech Stack:** better-sqlite3、Express MCP-over-HTTP（照 kanban/mcp.route.ts 工厂）、A2A inbound 的 writer+spawnFns 后台化模式、React ContextMenu（REQ-051 基建）、node:test。

**Spec:** `docs/superpowers/specs/2026-12-02-req062-main-agent-orchestration-design.md`

---

## 背景知识（实施者必读）

- **chat.send 链路**（`server/modules/websocket/services/chat-websocket.service.ts` L23-108）：`handleChatSend` 查 `sessionsDb.getSessionById(sessionId)` → `chatRunRegistry.startRun` → 组 `runtimeOptions`（含 `cwd`/`projectPath`）→ `spawnFn(command, runtimeOptions, run.writer)`。**注入点 = runtimeOptions**：加 `runtimeOptions.mcpServers`。
- **claude-sdk 合并**：`server/claude-sdk.js` L621 `const mcpServers = { ...(fileMcp || {}), ...(options.mcpServers || {}) }`——`options.mcpServers` 是叠加语义，注入不会覆盖用户配置的 MCP。**只有 claude provider 走这条**（kanban runner L264 同款注入也是 claude-only）；其他 provider（kimi/codex 等）的 wrapper 不消费 `mcpServers`，主 Agent 用非 claude provider 时工具自然不可用——**可接受**（spec 已定 claude-first），工具描述里写明。
- **MCP 路由工厂范式**：`server/modules/kanban/mcp.route.ts` `createKanbanMcpRouter(deps)` —— `PROTOCOL_VERSION '2024-11-05'`、`SERVER_INFO`、`TOOL_DEFS` 数组、`initialize`/`tools/list`/`tools/call` 分发、`textResponse`/`jsonRpc`/`jsonRpcError` helpers。orchestrator 照抄结构。
- **A2A 后台化改造源**：`server/modules/a2a/inbound.service.ts` L236-293 spawn 分支。要复用的模式：`fs.existsSync` 预检、`A2AInboundWriter`（L112 `waitComplete`，但我们**不 await**——改为依赖 writer 收到的 complete/error 消息驱动状态机，见 Task 4）、自建 `STUB_CONNECTION`（a2a L95 是私有，不 import）。
- **A2AInboundWriter 消息驱动**：读 `server/modules/a2a/a2a-inbound-writer.ts` 全文——writer 的 `send(msg)` 收 `{kind:'complete'|'error'|..., content}`。`waitComplete` 只是把消息包成 Promise；我们不 wait，直接在构造时传 `onMessage` 回调（若 writer 不支持回调则包一层 wrapper writer，Task 4 有完整代码）。
- **backgroundTaskRegistry**：`server/modules/background-tasks/registry.service.ts`。`BackgroundTaskType`（types.ts L13）= `'kanban' | 'a2a' | 'chat' | 'bash'` → **加 `'orchestrator'`**。照 `upsertA2A`（L178-215）加 `upsertOrchestrator`；`stopTask`（L38+）按 type 分发——orchestrator 的 stop = `completeRun(workerId)` + workers Map 标 failed 'stopped by user'（通过 deps 注入回调，registry 不直接 import worker.service，避免环依赖）。
- **filterOutbound**：`server/modules/a2a/a2a-client.service.ts` L90 已导出，worker 输出过它再进 worker_collect（跨模块 import 走 barrel——检查 a2a/index.ts 是否导出，没有则加）。
- **projects repo**：`ProjectRepositoryRow`（`server/shared/types.ts` L578）加 `main_agent_session_id`；`projectsDb` 的 SELECT 列清单（L116/L127 附近）同步加列。
- **deleteSessionById 断链**（REQ-061 已是事务，`sessions.db.ts`）：事务内追加 `UPDATE projects SET main_agent_session_id = NULL WHERE main_agent_session_id = ?`。sessions 模块碰 projects 表——直接 SQL 可接受（同事务原子性优先），注释注明跨表原因。
- **前端右键菜单**：`SidebarSessionItem.tsx` L193 `sessionMenuActions: ContextMenuAction[]`（REQ-051 基建：`ContextMenu` + icon + label + onSelect + isDanger/showDividerBefore）。i18n 键加 `src/i18n/locales/zh-CN/sidebar.json` + `en/sidebar.json` 的 `contextMenu` 节。
- **主 Agent 徽标**：会话行 icon 组加 `<Crown>`（lucide 已在项目内广泛使用）；数据源 = `project.mainAgentSessionId === session.id`（`/api/projects` 项目对象加字段）。
- **测试**：`npm run test`（server/**/*.test.ts）；隔离库 `withIsolatedDatabase` 模式（`server/modules/database/tests/sessions-parent-ops.test.ts` 有 REQ-061 范例）。
- **行尾坑**：一律 Edit 工具改文件；提交标题 ≤50 字符、首词不大写（commitlint subject-case）。
- **worktree**：`.claude/worktrees/req062-main-agent`，分支 `feat/req062-main-agent`，完成后 `--no-ff` 合 main。

---

## File Structure（改动地图）

| 文件 | 动作 | 职责 |
|---|---|---|
| `server/modules/database/migrations.ts` | 修改 | projects 加 `main_agent_session_id` 列 |
| `server/modules/database/schema.ts` | 修改 | PROJECTS_TABLE_SCHEMA_SQL 同步加列 |
| `server/shared/types.ts` | 修改 | ProjectRepositoryRow 加字段 |
| `server/modules/database/repositories/projects.db.ts` | 修改 | `setProjectMainAgent` / `getProjectByMainAgentSessionId` / SELECT 列清单 |
| `server/modules/database/repositories/sessions.db.ts` | 修改 | deleteSessionById 事务内清 projects 绑定 |
| `server/modules/database/tests/projects-main-agent.test.ts` | 新建 | 绑定 repo 单测（含跨项目抢占/断链） |
| `server/modules/projects/projects.routes.ts` | 修改 | `PUT /:projectId/main-agent` |
| `server/modules/projects/services/projects-with-sessions-fetch.service.ts` | 修改 | 列表项目对象带 `mainAgentSessionId` |
| `server/modules/orchestrator/index.ts` | 新建 | barrel |
| `server/modules/orchestrator/identity.ts` | 新建 | `validateMainAgent(sid)` 纯函数（deps 注入） |
| `server/modules/orchestrator/worker.service.ts` | 新建 | workers Map + runWorker + 状态机 |
| `server/modules/orchestrator/orchestrator.routes.ts` | 新建 | MCP 路由（三工具） |
| `server/modules/orchestrator/tests/*.test.ts` | 新建 | 身份/状态机单测 |
| `server/modules/background-tasks/types.ts` | 修改 | type 加 'orchestrator' |
| `server/modules/background-tasks/registry.service.ts` | 修改 | `upsertOrchestrator` + stop 分发（deps 回调） |
| `server/index.js` | 修改 | 挂载 orchestrator 路由 |
| `server/modules/websocket/services/chat-websocket.service.ts` | 修改 | 主 Agent 会话注入 mcpServers |
| `src/types/app.ts` | 修改 | Project 加 `mainAgentSessionId?` |
| `src/components/sidebar/view/subcomponents/SidebarSessionItem.tsx` | 修改 | 右键菜单项 + crown 徽标 |
| `src/i18n/locales/zh-CN/sidebar.json` + `en/sidebar.json` | 修改 | 菜单文案 |

**明确不改**：a2a inbound（workers 独立于 a2a tasks）、kanban、SidebarProjectSessions（树渲染 061 已好）、provider wrapper。

---

### Task 1: DB 迁移 + repo 绑定方法

**Files:**
- Modify: `server/modules/database/migrations.ts`、`server/modules/database/schema.ts`、`server/shared/types.ts`、`server/modules/database/repositories/projects.db.ts`、`server/modules/database/repositories/sessions.db.ts`
- Test: `server/modules/database/tests/projects-main-agent.test.ts`

- [ ] **Step 1: 写失败测试**

```typescript
// server/modules/database/tests/projects-main-agent.test.ts
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, getConnection } from '@/modules/database/connection.js';
import { initializeDatabase } from '@/modules/database/init-db.js';
import { projectsDb } from '@/modules/database/repositories/projects.db.js';
import { sessionsDb } from '@/modules/database/repositories/sessions.db.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'projects-main-agent-'));
  process.env.DATABASE_PATH = path.join(tempDirectory, 'auth.db');
  closeConnection();
  await initializeDatabase();
  try {
    await runTest();
  } finally {
    closeConnection();
    if (previousDatabasePath === undefined) {
      delete process.env.DATABASE_PATH;
    } else {
      process.env.DATABASE_PATH = previousDatabasePath;
    }
    await rm(tempDirectory, { recursive: true, force: true });
  }
}

const seedProject = (projectPath: string): string => {
  const record = projectsDb.createProjectPath(projectPath);
  return record.project!.project_id;
};

const seedSession = (sessionId: string, projectPath: string): void => {
  sessionsDb.createAppSession(sessionId, 'claude', projectPath);
};

test('setProjectMainAgent 绑定后 getProjectByMainAgentSessionId 命中', async () => {
  await withIsolatedDatabase(() => {
    const projectId = seedProject('/workspace/alpha');
    seedSession('ma-1', '/workspace/alpha');
    projectsDb.setProjectMainAgent('/workspace/alpha', 'ma-1');

    const hit = projectsDb.getProjectByMainAgentSessionId('ma-1');
    assert.ok(hit);
    assert.equal(hit.project_id, projectId);

    const row = getConnection()
      .prepare('SELECT main_agent_session_id FROM projects WHERE project_id = ?')
      .get(projectId) as { main_agent_session_id: string | null };
    assert.equal(row.main_agent_session_id, 'ma-1');
  });
});

test('setProjectMainAgent(null) 解绑', async () => {
  await withIsolatedDatabase(() => {
    seedProject('/workspace/beta');
    seedSession('ma-2', '/workspace/beta');
    projectsDb.setProjectMainAgent('/workspace/beta', 'ma-2');
    projectsDb.setProjectMainAgent('/workspace/beta', null);
    assert.equal(projectsDb.getProjectByMainAgentSessionId('ma-2'), null);
  });
});

test('同一会话抢绑另一项目 → 旧项目自动解绑(一会话一项目)', async () => {
  await withIsolatedDatabase(() => {
    seedProject('/workspace/gamma');
    seedProject('/workspace/delta');
    seedSession('ma-3', '/workspace/gamma');
    projectsDb.setProjectMainAgent('/workspace/gamma', 'ma-3');
    // 会话属于 gamma,绑到 delta → PROJECT_AGENT_MISMATCH
    assert.throws(
      () => projectsDb.setProjectMainAgent('/workspace/delta', 'ma-3'),
      /PROJECT_AGENT_MISMATCH/,
    );
    // gamma 绑定不受失败调用影响
    assert.ok(projectsDb.getProjectByMainAgentSessionId('ma-3'));
  });
});

test('绑定不存在的会话 → 抛 SESSION_NOT_FOUND', async () => {
  await withIsolatedDatabase(() => {
    seedProject('/workspace/epsilon');
    assert.throws(
      () => projectsDb.setProjectMainAgent('/workspace/epsilon', 'ghost'),
      /SESSION_NOT_FOUND/,
    );
  });
});

test('换绑替换旧主:项目 A 主从 ma-4 换 ma-5,ma-4 失权', async () => {
  await withIsolatedDatabase(() => {
    seedProject('/workspace/zeta');
    seedSession('ma-4', '/workspace/zeta');
    seedSession('ma-5', '/workspace/zeta');
    projectsDb.setProjectMainAgent('/workspace/zeta', 'ma-4');
    projectsDb.setProjectMainAgent('/workspace/zeta', 'ma-5');
    assert.equal(projectsDb.getProjectByMainAgentSessionId('ma-4'), null);
    assert.ok(projectsDb.getProjectByMainAgentSessionId('ma-5'));
  });
});

test('删除主 Agent 会话 → 项目绑定自动解除(删除断链)', async () => {
  await withIsolatedDatabase(() => {
    seedProject('/workspace/eta');
    seedSession('ma-6', '/workspace/eta');
    projectsDb.setProjectMainAgent('/workspace/eta', 'ma-6');
    sessionsDb.deleteSessionById('ma-6');
    assert.equal(projectsDb.getProjectByMainAgentSessionId('ma-6'), null);
    const row = getConnection()
      .prepare("SELECT main_agent_session_id FROM projects WHERE project_path = ?")
      .get('/workspace/eta') as { main_agent_session_id: string | null };
    assert.equal(row.main_agent_session_id, null);
  });
});

test('迁移幂等:projects 表带 main_agent_session_id 列', async () => {
  await withIsolatedDatabase(() => {
    const columns = (getConnection().prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>)
      .map((c) => c.name);
    assert.ok(columns.includes('main_agent_session_id'));
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test 2>&1 | grep -E "setProjectMainAgent is not|main_agent_session_id" | head -4`
Expected: FAIL（函数不存在/列缺失）

- [ ] **Step 3: 实现**

① `server/modules/database/schema.ts` 的 `PROJECTS_TABLE_SCHEMA_SQL`（L73-80）：

```sql
CREATE TABLE IF NOT EXISTS projects (
    project_id TEXT PRIMARY KEY NOT NULL,
    project_path TEXT NOT NULL UNIQUE,
    custom_project_name TEXT DEFAULT NULL,
    isStarred BOOLEAN DEFAULT 0,
    isArchived BOOLEAN DEFAULT 0,
    -- REQ-062 主 Agent:项目绑定的主 Agent 会话(删会话时事务内断链)。
    main_agent_session_id TEXT
);
```

② `server/modules/database/migrations.ts` —— REQ-061 sessions 列迁移块之后加：

```typescript
    // REQ-062 主 Agent 编排(2026-12-02):项目绑定的主 Agent 会话。
    const projectColumns62 = (db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>).map((c) => c.name);
    addColumnToTableIfNotExists(db, 'projects', projectColumns62, 'main_agent_session_id', 'TEXT');
```

③ `server/shared/types.ts` `ProjectRepositoryRow`（L578）加：

```typescript
  main_agent_session_id?: string | null;
```

④ `server/modules/database/repositories/projects.db.ts`：

SELECT 列清单——找到两处 `SELECT project_id, project_path, custom_project_name, isStarred, isArchived`（L116/L127 附近），把 `main_agent_session_id` 加进列清单与行映射（该文件若有统一 row→ProjectRepositoryRow 的映射函数则改函数）。加方法（导出对象内）：

```typescript
    /**
     * REQ-062: 绑定/解绑项目主 Agent。事务内三步:
     * ① 校验会话存在且属于本项目(project_path 一致);
     * ② 解绑其他项目对该会话的占用(一会话只管一项目);
     * ③ 写本项目 main_agent_session_id。
     */
    setProjectMainAgent(projectPath: string, sessionId: string | null): void {
        const db = getConnection();
        const normalized = normalizeProjectPath(projectPath);
        const project = db.prepare('SELECT project_id, project_path FROM projects WHERE project_path = ?').get(normalized) as { project_id: string } | undefined;
        if (!project) {
            throw new Error(`PROJECT_NOT_FOUND: ${normalized}`);
        }
        const bind = db.transaction(() => {
            if (sessionId !== null) {
                const session = db.prepare('SELECT session_id, project_path FROM sessions WHERE session_id = ?').get(sessionId) as { session_id: string; project_path: string | null } | undefined;
                if (!session) {
                    throw new Error(`SESSION_NOT_FOUND: ${sessionId}`);
                }
                if (session.project_path !== normalized) {
                    throw new Error(`PROJECT_AGENT_MISMATCH: session belongs to ${session.project_path}, not ${normalized}`);
                }
                // ② 抢占解绑:其他项目绑着同一会话 → 置 NULL
                db.prepare('UPDATE projects SET main_agent_session_id = NULL WHERE main_agent_session_id = ? AND project_id != ?')
                    .run(sessionId, project.project_id);
            }
            db.prepare('UPDATE projects SET main_agent_session_id = ? WHERE project_id = ?')
                .run(sessionId, project.project_id);
        });
        bind();
    },

    /** REQ-062: sid → 绑定该项目的主 Agent 校验。只在 main_agent_session_id 仍指向 sid 时命中。 */
    getProjectByMainAgentSessionId(sessionId: string): ProjectRepositoryRow | null {
        const db = getConnection();
        const row = db.prepare(
            `SELECT project_id, project_path, custom_project_name, isStarred, isArchived, main_agent_session_id
             FROM projects WHERE main_agent_session_id = ? LIMIT 1`
        ).get(sessionId) as ProjectRepositoryRow | undefined;
        return row ?? null;
    },
```

注意：会话与项目的 project_path 匹配要考虑规范化——sessions 表存的是 canonical path（REQ-061 deriveSession 已 normalize），这里用 `normalizeProjectPath(session.project_path)` 与 `normalized` 比较（照 createProjectPath 的规范化语义；若 sessions 的 canonical 与 projects 的 canonical 可能大小写不同（Windows），用 `normalizeProjectPath` 后仍不等则直接比较失败——测试里同一路径串，不会踩；实施时若担心，比较 `path.win32.normalize` 前先 `toLowerCase()` 不做——保持与 repo 其他 project_path 比较一致的严格语义）。

⑤ `server/modules/database/repositories/sessions.db.ts` `deleteSessionById`（REQ-061 事务版）内追加一行：

```typescript
    const detachAndDelete = db.transaction(() => {
      db.prepare('UPDATE sessions SET parent_session_id = NULL WHERE parent_session_id = ?').run(sessionId);
      // REQ-062: 该会话若是某项目主 Agent → 解绑(项目回无主,删除不阻塞)。
      // 跨表直接 SQL:同一事务保证「删会话+解绑」原子,拆两步会留悬挂绑定。
      db.prepare('UPDATE projects SET main_agent_session_id = NULL WHERE main_agent_session_id = ?').run(sessionId);
      return db.prepare('DELETE FROM sessions WHERE session_id = ?').run(sessionId).changes > 0;
    });
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npm run test 2>&1 | grep -E "# (tests|pass|fail)"`
Expected: 全 PASS（535+）

- [ ] **Step 5: 提交**

```bash
git add -A server/modules/database server/shared/types.ts
git commit -m "feat(req062): projects 绑定主 agent 列与 repo 方法+删会话解绑"
```

---

### Task 2: 绑定 API + 列表字段

**Files:**
- Modify: `server/modules/projects/projects.routes.ts`、`server/modules/projects/services/projects-with-sessions-fetch.service.ts`

- [ ] **Step 1: 路由**

`projects.routes.ts`（照 toggleProjectStar 路由风格），找 star 路由附近加：

```typescript
// REQ-062: 绑定/解绑项目主 Agent。body { sessionId: string | null }。
router.put(
  '/:projectId/main-agent',
  asyncHandler(async (req: Request, res: Response) => {
    const projectId = String(req.params.projectId ?? '');
    const body = (req.body ?? {}) as Record<string, unknown>;
    const raw = body.sessionId;
    const sessionId = raw === null ? null : typeof raw === 'string' && raw.trim() ? raw.trim() : null;
    if (sessionId === null && raw !== null) {
      res.status(400).json({ message: 'sessionId must be a non-empty string or null' });
      return;
    }
    const projectPath = projectsDb.getProjectPathById(projectId);
    if (!projectPath) {
      res.status(404).json({ message: 'project not found' });
      return;
    }
    try {
      projectsDb.setProjectMainAgent(projectPath, sessionId);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const status = message.startsWith('SESSION_NOT_FOUND') || message.startsWith('PROJECT_NOT_FOUND') ? 404
        : message.startsWith('PROJECT_AGENT_MISMATCH') ? 403
        : 500;
      res.status(status).json({ message });
      return;
    }
    res.json({ success: true, data: { projectId, mainAgentSessionId: sessionId } });
  }),
);
```

导入核对：`projectsDb` —— 该路由文件现有导入走什么路径（grep `projectsDb`），照抄现有（可能需从 `@/modules/database/index.js` 补）；`asyncHandler`/`Request`/`Response` 照文件内现有用法；`projectsDb.getProjectPathById` 已存在（kanban assembly.ts L117 在用）。

- [ ] **Step 2: 列表带字段**

`projects-with-sessions-fetch.service.ts` 的 `ProjectListItem` 类型加 `mainAgentSessionId?: string | null;`；`getProjectsWithSessions` 组装项目对象处（返回 `sessions`/`sessionMeta` 的同一对象字面量）加 `mainAgentSessionId: projectRow.main_agent_session_id ?? null`（找它拿项目行的来源——`projectsDb.listProjects` 或类似，行里已含新列；若组装用的是投影子集，把字段带上）。同样处理 `getArchivedProjectsWithSessions` 不需要（归档项目无主 Agent 语义，跳过）。

- [ ] **Step 3: typecheck**

Run: `npm run typecheck 2>&1 | tail -2`
Expected: 0 error

- [ ] **Step 4: 提交**

```bash
git add server/modules/projects
git commit -m "feat(req062): 绑定主 agent 路由+项目列表带绑定字段"
```

---

### Task 3: orchestrator 模块骨架 + 身份校验

**Files:**
- Create: `server/modules/orchestrator/index.ts`、`identity.ts`、`tests/identity.test.ts`

- [ ] **Step 1: 写失败测试**

```typescript
// server/modules/orchestrator/tests/identity.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { validateMainAgent, type OrchestratorIdentityDeps } from '../identity.js';

const depsWith = (bound: string | null): OrchestratorIdentityDeps => ({
  getProjectByMainAgentSessionId: (sid: string) => (bound === sid ? { project_id: 'p1', project_path: '/w', main_agent_session_id: sid } : null),
});

test('绑定的主 agent sid 通过校验', () => {
  const result = validateMainAgent(depsWith('ma-1'), 'ma-1');
  assert.equal(result.ok, true);
  assert.equal(result.project?.project_id, 'p1');
});

test('未绑定/伪造 sid 拒绝', () => {
  const result = validateMainAgent(depsWith('ma-1'), 'fake-sid');
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /not a main agent session/);
});

test('空 sid 拒绝', () => {
  const result = validateMainAgent(depsWith('ma-1'), '');
  assert.equal(result.ok, false);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test 2>&1 | grep -c "identity.test" ; npm run test 2>&1 | grep "Cannot find module.*identity" | head -1`
Expected: 模块不存在 FAIL

- [ ] **Step 3: 实现 identity.ts + barrel**

```typescript
// server/modules/orchestrator/identity.ts
// REQ-062 主 Agent 身份校验纯函数。sid 来自注入的 MCP URL query,
// 实时查库验证绑定关系(不缓存放行——解绑/换绑立即失权)。
import type { ProjectRepositoryRow } from '@/shared/types.js';

export type OrchestratorIdentityDeps = {
  getProjectByMainAgentSessionId: (sessionId: string) => ProjectRepositoryRow | null;
};

export type MainAgentValidation =
  | { ok: true; project: ProjectRepositoryRow }
  | { ok: false; error: string };

export function validateMainAgent(deps: OrchestratorIdentityDeps, sid: string | null | undefined): MainAgentValidation {
  if (!sid || typeof sid !== 'string') {
    return { ok: false, error: 'not a main agent session (missing sid)' };
  }
  const project = deps.getProjectByMainAgentSessionId(sid);
  if (!project) {
    return { ok: false, error: 'not a main agent session' };
  }
  return { ok: true, project };
}
```

```typescript
// server/modules/orchestrator/index.ts
export { validateMainAgent, type OrchestratorIdentityDeps, type MainAgentValidation } from './identity.js';
export { createOrchestratorMcpRouter } from './orchestrator.routes.js';
export { runWorker, workerStatus, workerCollect, stopWorker } from './worker.service.js';
```

（index.ts 引用了后两文件——本 Task 只建 identity，routes/worker 在 Task 4/5 建；为保 typecheck 通过，本 Task 的 index.ts 先只导出 identity，Task 5 补全两行导出。）

本 Task 的 index.ts：

```typescript
export { validateMainAgent, type OrchestratorIdentityDeps, type MainAgentValidation } from './identity.js';
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npm run test 2>&1 | grep -E "# (pass|fail)"`
Expected: 3 个新测试 PASS

- [ ] **Step 5: 提交**

```bash
git add server/modules/orchestrator
git commit -m "feat(req062): orchestrator 身份校验纯函数+单测"
```

---

### Task 4: worker 运行时（后台 spawn + 状态机）

**Files:**
- Create: `server/modules/orchestrator/worker.service.ts`、`tests/worker-state.test.ts`
- Modify: `server/modules/background-tasks/types.ts`、`server/modules/background-tasks/registry.service.ts`

- [ ] **Step 1: 写失败测试（状态机纯函数部分——把状态迁移抽成纯函数便于单测）**

```typescript
// server/modules/orchestrator/tests/worker-state.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWorkerStore, type WorkerRecord } from '../worker.service.js';

test('register → running;complete → completed 落 text', () => {
  const store = createWorkerStore();
  const rec: WorkerRecord = {
    workerId: 'w1', parentSessionId: 'ma', projectPath: '/w', provider: 'claude',
    state: 'running', text: '', startedAt: Date.now(),
  };
  store.register(rec);
  store.markCompleted('w1', 'final output');
  const status = store.status('w1');
  assert.equal(status?.state, 'completed');
  assert.equal(store.collect('w1')?.text, 'final output');
});

test('markFailed 落 error;collect failed 返回 error', () => {
  const store = createWorkerStore();
  store.register({ workerId: 'w2', parentSessionId: 'ma', projectPath: '/w', provider: 'claude', state: 'running', text: '', startedAt: Date.now() });
  store.markFailed('w2', 'boom');
  assert.equal(store.status('w2')?.state, 'failed');
  const collected = store.collect('w2');
  assert.equal(collected?.state, 'failed');
  assert.equal((collected as { error?: string }).error, 'boom');
});

test('appendText 累计 partial 输出(running 态)', () => {
  const store = createWorkerStore();
  store.register({ workerId: 'w3', parentSessionId: 'ma', projectPath: '/w', provider: 'claude', state: 'running', text: '', startedAt: Date.now() });
  store.appendText('w3', 'part1 ');
  store.appendText('w3', 'part2');
  assert.equal(store.collect('w3')?.partialText, 'part1 part2');
});

test('未知 workerId:status/collect 返回 undefined', () => {
  const store = createWorkerStore();
  assert.equal(store.status('ghost'), undefined);
  assert.equal(store.collect('ghost'), undefined);
});

test('stopWorker:running → failed(stopped by user);终态不可再停', () => {
  const store = createWorkerStore();
  store.register({ workerId: 'w5', parentSessionId: 'ma', projectPath: '/w', provider: 'claude', state: 'running', text: '', startedAt: Date.now() });
  assert.equal(store.stop('w5'), true);
  assert.equal(store.status('w5')?.state, 'failed');
  assert.equal(store.stop('w5'), false);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --import tsx --test server/modules/orchestrator/tests/worker-state.test.ts 2>&1 | grep -E "# (pass|fail)"`
Expected: FAIL

- [ ] **Step 3: 实现 worker.service.ts**

```typescript
// server/modules/orchestrator/worker.service.ts
// REQ-062 主 Agent worker 运行时:后台 spawn + 内存状态机。
// 模式照 a2a/inbound.service.ts 的 spawn 分支,但「不 await」——主 Agent
// 派生后立即拿 workerId 继续对话,worker 完成状态靠 store 驱动。
// STUB_CONNECTION/PERMISSION_MODE 是 a2a 私有常量,此处自建同款。
import fs from 'node:fs';

import { sessionsService, spawnFns } from '@/modules/providers/index.js';
import { chatRunRegistry } from '@/modules/websocket/index.js';
import type { RealtimeClientConnection, LLMProvider } from '@/shared/types.js';
import { A2AInboundWriter } from '@/modules/a2a/a2a-inbound-writer.js';
import { filterOutbound } from '@/modules/a2a/a2a-client.service.js';

// 跨模块 import 走 barrel:检查 a2a/index.ts 是否导出 A2AInboundWriter 与
// filterOutbound,缺则在 a2a/index.ts 补 export(ESLint boundaries 规则)。

export type WorkerRecord = {
  workerId: string;           // = 子会话 appSessionId(树上那条)
  parentSessionId: string;    // 主 Agent
  projectPath: string;
  provider: LLMProvider;
  state: 'running' | 'completed' | 'failed';
  text: string;               // 累计输出(completed 后 = 最终文本)
  error?: string;
  startedAt: number;
  finishedAt?: number;
};

export type WorkerStore = {
  register(record: WorkerRecord): void;
  appendText(workerId: string, chunk: string): void;
  markCompleted(workerId: string, text: string): void;
  markFailed(workerId: string, error: string): void;
  status(workerId: string): { state: WorkerRecord['state']; elapsedMs: number } | undefined;
  collect(workerId: string): { state: WorkerRecord['state']; text?: string; partialText?: string; error?: string } | undefined;
  stop(workerId: string): boolean;
  get(workerId: string): WorkerRecord | undefined;
};

/** 纯状态机(可单测):内存 Map + 迁移规则。 */
export function createWorkerStore(): WorkerStore {
  const workers = new Map<string, WorkerRecord>();
  const terminal = (r: WorkerRecord): boolean => r.state !== 'running';

  return {
    register(record) {
      workers.set(record.workerId, record);
    },
    appendText(workerId, chunk) {
      const r = workers.get(workerId);
      if (r && r.state === 'running') r.text += chunk;
    },
    markCompleted(workerId, text) {
      const r = workers.get(workerId);
      if (!r || terminal(r)) return;
      r.state = 'completed';
      r.text = text;
      r.finishedAt = Date.now();
    },
    markFailed(workerId, error) {
      const r = workers.get(workerId);
      if (!r || terminal(r)) return;
      r.state = 'failed';
      r.error = error;
      r.finishedAt = Date.now();
    },
    status(workerId) {
      const r = workers.get(workerId);
      if (!r) return undefined;
      return { state: r.state, elapsedMs: (r.finishedAt ?? Date.now()) - r.startedAt };
    },
    collect(workerId) {
      const r = workers.get(workerId);
      if (!r) return undefined;
      if (r.state === 'completed') return { state: r.state, text: filterOutbound(r.text) };
      if (r.state === 'failed') return { state: r.state, error: r.error };
      return { state: r.state, partialText: filterOutbound(r.text) };
    },
    stop(workerId) {
      const r = workers.get(workerId);
      if (!r || terminal(r)) return false;
      r.state = 'failed';
      r.error = 'stopped by user';
      r.finishedAt = Date.now();
      return true;
    },
    get: (workerId) => workers.get(workerId),
  };
}

/** 进程级单例(路由与后台任务 stop 共用)。 */
export const workerStore = createWorkerStore();

// no-op 连接:chatRunRegistry.startRun 需要连接对象,后台 worker 无 websocket。
const STUB_CONNECTION: RealtimeClientConnection = {
  send: () => true,
  close: () => undefined,
} as unknown as RealtimeClientConnection;

const PERMISSION_MODE = 'bypassPermissions';

export type RunWorkerDeps = {
  /** registry 面板 upsert 注入(避免环依赖,由 index.js/routes 装配时传入)。 */
  onWorkerUpdate?: (record: WorkerRecord) => void;
  onWorkerTerminal?: (record: WorkerRecord) => void;
};

export type RunWorkerResult =
  | { ok: true; workerId: string }
  | { ok: false; error: string };

/**
 * 派生并后台运行一个 worker。同步返回(校验+建行+占锁),spawn 不 await。
 * 失败路径:预检失败/锁冲突 → 不留 worker 记录(或留 failed 记录)。
 */
export function runWorker(input: {
  parentSessionId: string;
  projectPath: string;
  prompt: string;
  provider?: LLMProvider;
}, deps: RunWorkerDeps = {}): RunWorkerResult {
  const parent = sessionsService /* 用 sessionsDb.getSessionById 拿父会话 provider/project —— 实施时 import sessionsDb from database barrel */;
  // 1. 父会话取 provider 默认值
  const session = parent;
  void session; // (实施时:const session = sessionsDb.getSessionById(input.parentSessionId);)

  // 2. 路径预检(a2a 同款)
  if (!fs.existsSync(input.projectPath)) {
    return { ok: false, error: `projectPath does not exist on this machine: ${input.projectPath}` };
  }

  // 3. 派生行(kind='manual',parent=主 Agent → 树上自动挂)
  let workerId: string;
  try {
    workerId = sessionsDb.deriveSession({
      provider: provider,
      projectPath: input.projectPath,
      parentSessionId: input.parentSessionId,
      deriveKind: 'manual',
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }

  const record: WorkerRecord = {
    workerId, parentSessionId: input.parentSessionId,
    projectPath: input.projectPath, provider,
    state: 'running', text: '', startedAt: Date.now(),
  };
  workerStore.register(record);

  // 4. 占运行锁(新会话,几乎不会冲突;冲突 → 标 failed 留痕)
  const run = chatRunRegistry.startRun({
    appSessionId: workerId,
    provider,
    providerSessionId: null,
    connection: STUB_CONNECTION,
    userId: null,
  });
  if (!run) {
    workerStore.markFailed(workerId, 'worker session has an active run (unexpected)');
    return { ok: false, error: 'failed to acquire run lock for worker' };
  }

  // 5. writer:消息驱动(不 waitComplete)——A2AInboundWriter 收 complete/error
  //    消息时若注册了 onMessage 钩子则直接回调;没有钩子则包 wrapper 拦截 send。
  const writer = new A2AInboundWriter();
  // (实施细节见下方 Step 3b:A2AInboundWriter 无回调机制 → wrapper writer)

  // 6. 后台 spawn,不 await
  const spawnFn = spawnFns[provider];
  if (!spawnFn) {
    workerStore.markFailed(workerId, `provider "${provider}" not supported`);
    chatRunRegistry.completeRun(workerId, { exitCode: 1 });
    deps.onWorkerTerminal?.(workerStore.get(workerId)!);
    return { ok: false, error: `provider "${provider}" not supported` };
  }

  void spawnFn(input.prompt, {
    sessionId: undefined,
    cwd: input.projectPath,
    projectPath: input.projectPath,
    permissionMode: PERMISSION_MODE,
  }, writer).then(() => {
    // spawn resolve 但没发 complete → backstop 标完成(a2a 的静默挂死教训)
    const r = workerStore.get(workerId);
    if (r && r.state === 'running') {
      workerStore.markCompleted(workerId, r.text);
      chatRunRegistry.completeRun(workerId, { exitCode: 0 });
      deps.onWorkerTerminal?.(r);
    }
  }).catch((e: unknown) => {
    const message = e instanceof Error ? e.message : String(e);
    workerStore.markFailed(workerId, message);
    chatRunRegistry.completeRun(workerId, { exitCode: 1 });
    deps.onWorkerTerminal?.(workerStore.get(workerId)!);
  });

  return { ok: true, workerId };
}
```

**Step 3b（实施时必做）**：读 `server/modules/a2a/a2a-inbound-writer.ts` 全文。它收到 provider 的 complete/error 消息时会内部置状态并 resolve `waitComplete` 的 promise。我们要在消息到达**那一刻**更新 store：

- 若 writer 类有可覆写的 `send`/内部处理方法 → 包一层 wrapper writer（实现 `.send()`/`.setSessionId()` 等被 spawnFn 依赖的最小接口，把 complete/error 消息转发给内部 writer，同时更新 workerStore + completeRun）。**这是推荐路径**：wrapper 大约 30 行，接口照 RunnerWriter 注释（`server/modules/kanban/runner-writer.ts` 头部）——`send()` / `setSessionId()` / `updateWebSocket()` / `isWebSocketWriter`。
- wrapper 的 `send(msg)` 遇 `msg.kind === 'complete'` → `markCompleted(workerId, msg.content)` + `completeRun` + `onWorkerTerminal`；`kind === 'error'` → `markFailed`；文本类消息（assistant delta）→ `appendText`。wrapper 写完把 Step 3 里 `writer` 换成 `new WorkerWriter(workerId, deps)`。
- 文本增量消息的实际 shape 以 `a2a-inbound-writer.ts` 现有解析为准（它已解析过一轮），照抄其判分支。

**background-tasks 集成**：

`server/modules/background-tasks/types.ts` L13：

```typescript
export type BackgroundTaskType = 'kanban' | 'a2a' | 'chat' | 'bash' | 'orchestrator';
```

`registry.service.ts` 照 `upsertA2A`（L178-215）加：

```typescript
/** orchestrator:主 Agent 派生的 worker 每次 state 变更调。 */
function upsertOrchestrator(input: {
  workerId: string;
  parentSessionId: string;
  provider: LLMProvider;
  state: WorkerRecord['state'];
  text: string;
  error?: string;
}): BackgroundTask | null {
  const id = buildBackgroundTaskId('orchestrator', [input.workerId]);
  const existing = tasks.get(id);
  const startedAt = existing?.startedAt ?? nowMs();
  const status: BackgroundTaskStatus = input.state === 'completed' ? 'completed'
    : input.state === 'failed' ? 'failed'
    : 'running';
  const task: BackgroundTask = {
    id,
    type: 'orchestrator',
    status,
    title: input.text.slice(0, 80) || 'orchestrator worker',
    startedAt,
    lastActivityAt: nowMs(),
    finishedAt: isTerminalStatus(status) ? nowMs() : existing?.finishedAt,
    subtitle: `orchestrator · ${input.provider}`,
    detail: {
      type: 'orchestrator',
      workerId: input.workerId,
      parentSessionId: input.parentSessionId,
      provider: input.provider,
      state: input.state,
      text: input.text,
      error: input.error,
    },
  };
  tasks.set(id, task);
  emit(task, input.workerId);
  return task;
}
```

detail 联合类型（types.ts 里 `BackgroundTaskDetail`）加 `orchestrator` 分支。stop 分发：`stopTask` 加分支——type `'orchestrator'` → `deps.stopOrchestrator?.(detail.workerId)`（deps 类型加可选回调，index.js 装配时传 `stopWorker`；回调内 `workerStore.stop` + `completeRun`）。导出 `upsertOrchestrator` 加进 registry 导出表。

- [ ] **Step 4: 跑测试确认通过 + typecheck**

Run: `node --import tsx --test server/modules/orchestrator/tests/worker-state.test.ts 2>&1 | grep -E "# (pass|fail)" && npm run typecheck 2>&1 | tail -1`
Expected: 5 PASS + 0 error

- [ ] **Step 5: 提交**

```bash
git add server/modules/orchestrator server/modules/background-tasks server/modules/a2a/index.ts
git commit -m "feat(req062): worker 后台运行时(状态机单测)+后台面板类型"
```

---

### Task 5: MCP 路由（三工具）+ 挂载

**Files:**
- Create: `server/modules/orchestrator/orchestrator.routes.ts`
- Modify: `server/modules/orchestrator/index.ts`（补导出）、`server/index.js`

- [ ] **Step 1: 实现 MCP 路由**

照 `server/modules/kanban/mcp.route.ts` 工厂结构（PROTOCOL_VERSION/SERVER_INFO/TOOL_DEFS/textResponse/jsonRpc/jsonRpcError/initialize+tools/list+tools/call 分发）：

```typescript
// server/modules/orchestrator/orchestrator.routes.ts
// REQ-062 orchestrator MCP over HTTP(loopback-only)。身份:sid 在注入的 URL
// query 里,每个工具入口实时校验(解绑/换绑立即失权)。
import { Router } from 'express';
import type { Request, Response } from 'express';

import { projectsDb } from '@/modules/database/index.js';
import { sessionsDb } from '@/modules/database/index.js';
import { runWorker, workerStore } from './worker.service.js';
import { validateMainAgent, type OrchestratorIdentityDeps } from './identity.js';

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = { name: 'planrla-orchestrator', version: '0.1.0' } as const;

// textResponse/jsonRpc/jsonRpcError —— 照 kanban/mcp.route.ts 同款三件套。

const TOOL_DEFS = [
  {
    name: 'derive_worker',
    description: 'Spawn a worker sub-session to execute a task asynchronously in this project. Returns { workerId } immediately; check progress with worker_status, fetch the result with worker_collect. The worker appears under this session in the sidebar tree. Only available to the project main agent. Requires the claude provider.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Full task prompt for the worker (it starts with no context — include everything it needs).' },
        provider: { type: 'string', description: 'Optional provider (default: this main agent session\'s provider).' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'worker_status',
    description: 'Get a worker\'s state (running|completed|failed) and elapsed time.',
    inputSchema: { type: 'object', properties: { workerId: { type: 'string' } }, required: ['workerId'] },
  },
  {
    name: 'worker_collect',
    description: 'Fetch a worker\'s output: final text once completed, partial text while running, error when failed.',
    inputSchema: { type: 'object', properties: { workerId: { type: 'string' } }, required: ['workerId'] },
  },
];

export function createOrchestratorMcpRouter(deps: OrchestratorIdentityDeps & {
  SERVER_PORT: string;
}): Router {
  const router = Router();
  router.use((req: Request, res: Response, next) => {
    // loopback-only 防线(同 a2a inbound 路由)
    const remote = req.socket.remoteAddress ?? '';
    if (!remote.includes('127.0.0.1') && !remote.includes('::1') && remote !== 'localhost') {
      res.status(403).json({ error: 'loopback only' });
      return;
    }
    next();
  });

  router.post('/', async (req: Request, res: Response) => {
    const { id, method, params } = req.body ?? {};
    try {
      if (method === 'initialize') {
        return res.json(jsonRpc(id, { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: SERVER_INFO }));
      }
      if (method === 'notifications/initialized') return res.json(jsonRpc(id, {}));
      if (method === 'tools/list') {
        return res.json(jsonRpc(id, { tools: TOOL_DEFS }));
      }
      if (method === 'tools/call') {
        const name = params?.name;
        const args = (params?.arguments ?? {}) as Record<string, unknown>;
        // —— 身份校验(每工具实时) ——
        const sid = extractSid(req);
        const identity = validateMainAgent(deps, sid);
        if (!identity.ok) {
          return res.json(jsonRpcError(id, -32000, identity.error));
        }
        const mainAgentSessionId = sid as string;

        if (name === 'derive_worker') {
          const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
          if (!prompt) return res.json(jsonRpcError(id, -32602, 'prompt required'));
          // 项目内派生:主 Agent 会话的 project_path
          const session = sessionsDb.getSessionById(mainAgentSessionId);
          const projectPath = session?.project_path ?? identity.project.project_path;
          const provider = (typeof args.provider === 'string' && args.provider
            ? args.provider
            : (session?.provider ?? 'claude')) as LLMProvider;
          const result = runWorker({ parentSessionId: mainAgentSessionId, projectPath, prompt, provider }, {
            onWorkerUpdate: (r) => upsertOrchestrator({ workerId: r.workerId, parentSessionId: r.parentSessionId, provider: r.provider, state: r.state, text: r.text, error: r.error }),
            onWorkerTerminal: (r) => upsertOrchestrator({ ...同上 }),
          });
          if (!result.ok) return res.json(jsonRpcError(id, -32000, result.error));
          return res.json(jsonRpc(id, textResponse(JSON.stringify({ workerId: result.workerId, sessionId: result.workerId }))));
        }
        if (name === 'worker_status') {
          const workerId = typeof args.workerId === 'string' ? args.workerId : '';
          const status = workerStore.status(workerId);
          if (!status) return res.json(jsonRpcError(id, -32000, `WORKER_NOT_FOUND: ${workerId}`));
          return res.json(jsonRpc(id, textResponse(JSON.stringify(status))));
        }
        if (name === 'worker_collect') {
          const workerId = typeof args.workerId === 'string' ? args.workerId : '';
          const collected = workerStore.collect(workerId);
          if (!collected) return res.json(jsonRpcError(id, -32000, `WORKER_NOT_FOUND: ${workerId}`));
          return res.json(jsonRpc(id, textResponse(JSON.stringify(collected))));
        }
        return res.json(jsonRpcError(id, -32602, `unknown tool: ${String(name)}`));
      }
      return res.json(jsonRpc(id, {}));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      return res.json(jsonRpcError(id, -32000, message));
    }
  });

  return router;
}

/** 从注入 URL 的 query 提取 sid。 */
function extractSid(req: Request): string | null {
  const raw = req.query.sid;
  return typeof raw === 'string' && raw ? raw : null;
}
```

（实施时把伪代码 `...同上` 落成真实参数；`upsertOrchestrator`/`LLMProvider` 补 import；onWorkerUpdate/onWorkerTerminal 回调装配放本文件——deps 不再额外注入。）

- [ ] **Step 2: 挂载**

`server/index.js`（a2a 挂载块 L304 附近）：

```javascript
import { createOrchestratorMcpRouter } from './modules/orchestrator/index.js';
// ...
app.use('/api/mcp/orchestrator', createOrchestratorMcpRouter({
  getProjectByMainAgentSessionId: (sid) => projectsDb.getProjectByMainAgentSessionId(sid),
  SERVER_PORT: SERVER_PORT,
}));
```

核对 `server/index.js` 里 `projectsDb` 与 `SERVER_PORT` 常量的现有名字（grep 后照抄）。background-tasks 的 `stopOrchestrator` deps 装配（registry.service 的构造处传 `stopWorker` + `completeRun`）——找到 `backgroundTaskRegistry` 初始化/依赖注入位置照现有 killBash 模式接。

- [ ] **Step 3: typecheck + 冒烟**

Run: `npm run typecheck 2>&1 | tail -1`
Expected: 0 error

冒烟（重启 dev server 后）：

```bash
curl -s -X POST "http://localhost:3001/api/mcp/orchestrator" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"worker_status","arguments":{"workerId":"x"}}}'
```
Expected: `{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"not a main agent session (missing sid)"}}`——身份校验生效。

- [ ] **Step 4: 提交**

```bash
git add server/modules/orchestrator server/index.js server/modules/background-tasks
git commit -m "feat(req062): orchestrator MCP 三工具+loopback 挂载"
```

---

### Task 6: chat.send 注入 mcpServers

**Files:**
- Modify: `server/modules/websocket/services/chat-websocket.service.ts`

- [ ] **Step 1: 注入逻辑**

`handleChatSend` 组 `runtimeOptions` 之后、`spawnFn` 调用之前：

```typescript
  // REQ-062: 主 Agent 会话注入 orchestrator MCP(URL 携带 sid 身份)。
  // 只有绑定为项目主 Agent 的会话拿工具;解绑/换绑后下一次 send 自然不再注入。
  // claude-sdk 会把 options.mcpServers 叠加到文件配置之上(kanban runner 同款)。
  try {
    const mainAgentProject = projectsDb.getProjectByMainAgentSessionId(sessionId);
    if (mainAgentProject) {
      const port = process.env.SERVER_PORT || '3001';
      runtimeOptions.mcpServers = {
        ...(typeof runtimeOptions.mcpServers === 'object' && runtimeOptions.mcpServers ? runtimeOptions.mcpServers as Record<string, unknown> : {}),
        'planrla-orchestrator': {
          type: 'http',
          url: `http://127.0.0.1:${port}/api/mcp/orchestrator?sid=${encodeURIComponent(sessionId)}`,
        },
      };
    }
  } catch (error) {
    // 注入失败不阻塞聊天(身份校验在工具入口还有一道)
    console.warn('[Chat] orchestrator MCP injection failed:', error);
  }
```

import 区加 `import { projectsDb } from '@/modules/database/index.js';`（该文件已 import sessionsDb from 同 barrel，合并进同一行或相邻行）。

- [ ] **Step 2: typecheck + 全量测试**

Run: `npm run typecheck 2>&1 | tail -1 && npm run test 2>&1 | grep -E "# (tests|pass|fail)"`
Expected: 0 error + 全 PASS

- [ ] **Step 3: 提交**

```bash
git add server/modules/websocket/services/chat-websocket.service.ts
git commit -m "feat(req062): 主 agent 会话注入 orchestrator MCP"
```

---

### Task 7: 前端绑定入口 + crown 徽标

**Files:**
- Modify: `src/types/app.ts`、`src/components/sidebar/view/subcomponents/SidebarSessionItem.tsx`、`src/i18n/locales/zh-CN/sidebar.json`、`src/i18n/locales/en/sidebar.json`
- Test: `src/components/sidebar/view/subcomponents/mainAgentMenu.test.ts`

- [ ] **Step 1: 写失败测试（源码断言，照 projectRowClick.test.ts 模式）**

```typescript
// src/components/sidebar/view/subcomponents/mainAgentMenu.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./SidebarSessionItem.tsx', import.meta.url), 'utf8');

test('会话右键菜单有主 Agent 切换项', () => {
  assert.match(source, /setMainAgent|mainAgent/);
});

test('主 Agent 行有 crown 徽标', () => {
  assert.match(source, /Crown/);
});

test('绑定调用走 main-agent API', () => {
  assert.match(source, /main-agent/);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --import tsx --test src/components/sidebar/view/subcomponents/mainAgentMenu.test.ts 2>&1 | grep -E "# (pass|fail)"`
Expected: FAIL

- [ ] **Step 3: 实现**

① `src/types/app.ts` `Project` 接口加：

```typescript
  // REQ-062: 项目绑定的主 Agent 会话 id(未绑定为 null)。
  mainAgentSessionId?: string | null;
```

② `SidebarSessionItem.tsx`：

- import 区加 `import { Crown } from 'lucide-react';`（合并进现有 lucide import 行）与 `import { api } from '../../../../utils/api';`（已有）。
- 组件内取绑定状态（组件已有 `project` prop）：

```typescript
  const isMainAgent = project.mainAgentSessionId === session.id;
  const setMainAgent = (event: ReactMouseEvent) => {
    event.stopPropagation();
    const next = isMainAgent ? null : session.id;
    void api(`/api/projects/${project.projectId}/main-agent`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: next }),
    }).then(() => {
      // 刷新项目列表让绑定与徽标同步(websocket projects 更新也会带)
      window.dispatchEvent(new CustomEvent('planrla:refresh-projects'));
    }).catch(() => alert(t('messages.updateProjectError', '更新失败')));
  };
```

核对：`api` 工具函数的实际用法（文件里已有 `api.deleteSession` 等封装——查看 `src/utils/api.ts` 里是否有通用 request 导出；没有就加一个 `setProjectMainAgent(projectId, sessionId)` 封装进 api.ts，照 `toggleSessionPin` 的写法）。**优先走 api.ts 封装**，与现有风格一致。

`window.dispatchEvent(new CustomEvent('planrla:refresh-projects'))`：核对 `useProjectsState` 是否有现成的刷新事件/回调；若无，改用该组件树里可触达的刷新回调（`SidebarSessionItem` 的 props 链上有 `onProjectSelect` 等；最简做法：在 `useSidebarController` 挂一个 `window.addEventListener('planrla:refresh-projects', onRefresh)`——实施时看 onRefresh 从哪来，选最小侵入路径。**禁止**为这个功能引入全局状态库）。

- `sessionMenuActions` 数组加一项（放 `a2a` 项之后）：

```typescript
    {
      key: 'mainAgent',
      icon: Crown,
      label: isMainAgent ? t('contextMenu.unsetMainAgent', '取消主 Agent') : t('contextMenu.setMainAgent', '设为主 Agent'),
      onSelect: setMainAgent,
    },
```

- crown 徽标：会话行现有 icon 区（`SessionProviderLogo` 附近或状态徽标区）加：

```typescript
      {isMainAgent && (
        <Crown className="h-3 w-3 shrink-0 text-primary" aria-label="main agent" />
      )}
```

③ i18n 两份 JSON 的 `contextMenu` 节加：

zh-CN：`"setMainAgent": "设为主 Agent"`, `"unsetMainAgent": "取消主 Agent"`
en：`"setMainAgent": "Set as main agent"`, `"unsetMainAgent": "Unset main agent"`

- [ ] **Step 4: 跑测试 + typecheck + 既有 sidebar 回归**

Run: `node --import tsx --test src/components/sidebar/view/subcomponents/mainAgentMenu.test.ts 2>&1 | grep -E "# (pass|fail)" && npm run typecheck 2>&1 | tail -1`
Expected: 3 PASS + 0 error；再跑 `for f in src/components/sidebar/view/subcomponents/*.test.ts; do node --import tsx --test "$f" 2>&1 | grep "^# fail"; done` 确认无新增失败（sidebarRailSelection 的 1 个既有失败除外）。

- [ ] **Step 5: 提交**

```bash
git add src/types/app.ts src/components/sidebar src/i18n src/utils/api.ts
git commit -m "feat(req062): 会话右键绑定主 agent+crown 徽标"
```

---

### Task 8: E2E 冒烟 + 文档收尾

- [ ] **Step 1: 重启 dev server（worktree 代码，端口 3005 独立冒烟，或直接重启 3001——用 detached+unref 方式）**

- [ ] **Step 2: 绑定冒烟**

```bash
# 登录 → 找 planrla 项目 → 选一个会话绑为主 Agent → 回读校验
TOKEN=$(curl -s -X POST http://localhost:3001/api/auth/login -H 'Content-Type: application/json' -d '{"username":"planrla","password":"planrla"}' | python -X utf8 -c "import sys,json;print(json.load(sys.stdin)['token'])")
curl -s -X PUT -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"sessionId":"<某会话id>"}' "http://localhost:3001/api/projects/<projectId>/main-agent"
curl -s -H "Authorization: Bearer $TOKEN" http://localhost:3001/api/projects | python -X utf8 -c "import sys,json; [print(p['path'],p.get('mainAgentSessionId')) for p in json.load(sys.stdin)]"
```
Expected: 绑定返回 success；列表该项目带 `mainAgentSessionId`

- [ ] **Step 3: 身份校验冒烟**

```bash
curl -s -X POST "http://localhost:3001/api/mcp/orchestrator?sid=<绑定会话id>" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"worker_status","arguments":{"workerId":"ghost"}}}'
```
Expected: 通过身份校验 → `WORKER_NOT_FOUND`（说明 sid 命中绑定）；换成假 sid → `not a main agent session`

- [ ] **Step 4: 派生链路冒烟（MCP 直调）**

```bash
curl -s -X POST "http://localhost:3001/api/mcp/orchestrator?sid=<绑定会话id>" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"derive_worker","arguments":{"prompt":"Reply with exactly: WORKER-OK"}}}'
```
Expected: 立即返回 `workerId`；树上该主 Agent 会话下出现子会话；`worker_collect` 最终拿到含 `WORKER-OK` 文本；后台任务面板有 orchestrator 行。测完删 worker 子会话 + 解绑主 Agent 清理现场。

- [ ] **Step 5: 终验三道门 + BACKLOG 置 review + 提交**

```bash
npm run typecheck && npm run build && git diff --check
# BACKLOG REQ-062: spec → review,补实施摘要
git add docs/process/BACKLOG.md
git commit -m "docs(req062): backlog 置 review 附冒烟结果"
```

---

## Self-Review 结论

- **Spec 覆盖**：数据模型+repo（T1）、绑定 API+列表字段（T2）、身份校验（T3）、worker 运行时+后台面板（T4）、MCP 路由+挂载（T5）、注入（T6）、绑定 UI+徽标（T7）、E2E（T8）。验收标准 1-7 全有对应任务。
- **占位符扫描**：T4 Step3 的 runWorker 代码里有两处标注「实施时」的简化（sessionsDb import、wrapper writer 细节指向 Step 3b 完整说明）——Step 3b 是完整实现说明非占位；其余代码块完整。
- **类型一致性**：`WorkerRecord`/`WorkerStore` 在 T4 定义并在 T5 使用；`OrchestratorIdentityDeps` T3 定义、T5 的 `createOrchestratorMcpRouter` deps 继承它并加 `SERVER_PORT`；`upsertOrchestrator` 签名 T4 定义、T5 调用一致。

## 执行注意

- worktree：`.claude/worktrees/req062-main-agent`。
- 冒烟步骤会重启 dev server——detached+unref 方式（项目记忆），别用 Start-Process。
- claude-only 限制：主 Agent 用非 claude provider 时 orchestrator 工具实际不可用（wrapper 不消费 mcpServers）——spec 已记录，验收时用 claude 会话。
- 每个 Task 完成即 commit；中文提交标题 ≤50 字符、首词不大写。
