# REQ-061 会话派生树 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 侧边栏会话列表按真实派生关系（`parent_session_id`）树状渲染，父节点状态 = 自己+后代聚合；派生记录走统一入口 `deriveSession`，基建一步到位，挂父数据源 REQ-062 接入。

**Architecture:** SQLite 加两列（幂等迁移）→ repo 层 `deriveSession`/`setSessionParent`/delete 断链 → 树 API 返平表（含隐藏分页会话）→ 前端纯函数组树（环检测/孤儿收敛）→ `SidebarProjectSessions` 树状渲染（缩进+聚合+折叠 localStorage）。

**Tech Stack:** better-sqlite3（同步）、Express router、React + TypeScript、node:test（`npm run test` 只扫 `server/**/*.test.ts`；前端纯函数测试也放 server 可扫路径外——**不行**，沿用 sidebar 现有 `node:test` + `tsx` 模式直接 `node --import tsx --test <file>` 跑）。

**设计修正（2026-12-02 Archie 已确认）:** kanban stage 共享 provider 会话（`mainSessionKey` 生产无赋值，每任务一会话）、A2A spawn payload 无发起方身份——两者第一版**只标 `derive_kind` 不挂父**（保持顶层），挂父由 REQ-062 主 Agent 接入。

**Spec:** `docs/superpowers/specs/2026-12-02-req061-session-derivation-tree-design.md`

---

## 背景知识（实施者必读）

- **会话行两条产生路径**：① app 主动建（`sessionsService.createAppSession` → `sessionsDb.createAppSession`，session_id=randomUUID，provider_session_id=NULL）；② 磁盘扫描发现（各 provider synchronizer → `sessionsDb.createSession`，按 provider_session_id upsert）。侧边栏数据来自 `GET /api/projects`（分页，每项目首页 20 条）+ `POST /:provider/sessions/:id/load-more`。
- **前端数据流**：`useProjectsState.fetchProjects` → `api.projects()` → `Project[]`（`project.sessions: ProjectSession[]`）→ `useSidebarController` → `SidebarContent` → `SidebarProjectList` → `SidebarProjectItem` → `SidebarProjectSessions`（平铺，前 5 条+展开）→ `SidebarSessionItem`。运行状态来自 `activeSessions: ReadonlyMap<string, {taskStatus}>`（websocket 会话事件驱动）。
- **新会话实时进列表**：websocket `session_upserted` 事件（`sessions-watcher.service.ts` `buildSessionUpsertedEvent`）→ `upsertSessionIntoProject`。**该事件 payload 需要带上新列**，否则实时插入的会话缺 parent 字段，组树时被当顶层（刷新后才恢复，可接受的降级，但仍应带上）。
- **迁移模式**：`server/modules/database/migrations.ts` 里 `addColumnToTableIfNotExists(db, table, columns, name, type)`（L44）——先 `PRAGMA table_info` 拿列名数组再逐列加。
- **`SESSION_ROW_COLUMNS`**（`sessions.db.ts` L19）：所有查询的列清单常量，加列后同步更新。
- **测试**：`npm run test` = `node --import tsx --test "server/**/*.test.ts"`。DB 测试用 `withIsolatedDatabase` 模式（`server/modules/database/tests/sessions.db.integration.test.ts` 有范例）：mkdtemp 临时库 → `closeConnection()` → 改 `DATABASE_PATH` → `initializeDatabase()`。
- **前端纯函数测试**：sidebar 目录已有 `*.test.ts`（`node:test` + 相对 import），跑法 `node --import tsx --test src/components/sidebar/utils/xxx.test.ts`。
- **行尾坑**：仓库 `core.autocrlf=true`，部分老文件 CRLF/LF 混用——**一律用 Edit 工具改**，别用 `node -e` 脚本替换。
- **worktree 约定**：项目 CLAUDE.md 要求需求开发在 `.claude/worktrees/req061-session-tree` 进行，验收后 `--no-ff` 合 main。但 Archie 2026-11-30 曾决定 UI 走查类直接改 main——本计划含 schema 迁移，**走 worktree**。
- **文件卫生**：每文件 ≤500 行；`SidebarProjectSessions.tsx` 现 174 行，树渲染逻辑拆到独立文件避免超限。

---

## File Structure（改动地图）

| 文件 | 动作 | 职责 |
|---|---|---|
| `server/modules/database/migrations.ts` | 修改 | sessions 加 `parent_session_id`/`derive_kind` 两列 + 索引 |
| `server/modules/database/repositories/sessions.db.ts` | 修改 | SessionRow 类型、SESSION_ROW_COLUMNS、`deriveSession()`、`setSessionParent()`、`deleteSessionById` 断链、list 查询带新列 |
| `server/modules/providers/services/sessions.service.ts` | 修改 | `deriveSession()` 服务封装（校验父存在+同项目） |
| `server/modules/projects/provider-session.routes.ts` 或 sessions 路由所在文件 | 修改 | `GET /api/providers/sessions/tree?project=` 平表端点 |
| `server/modules/providers/services/sessions-watcher.service.ts` | 修改 | `session_upserted` payload 带 `parentSessionId`/`deriveKind` |
| `src/types/app.ts` | 修改 | `ProjectSession` 加 `parentSessionId?`/`deriveKind?` |
| `src/components/sidebar/utils/sessionTree.ts` | 新建 | 纯函数：平表→树（环检测/排序/聚合状态） |
| `src/components/sidebar/utils/sessionTree.test.ts` | 新建 | 树组装单测 |
| `src/components/sidebar/view/subcomponents/SidebarProjectSessions.tsx` | 修改 | 用组树结果渲染（缩进/折叠/Load more 兼容） |
| `src/components/sidebar/view/subcomponents/sessionTreeRender.test.ts` | 新建 | 渲染层结构断言（源码级，照 projectRowClick.test.ts 模式） |

**明确不改**：kanban runner（本版不挂父）、a2a inbound（本版不挂父）、`SidebarSessionItem.tsx`（行组件原样，只加缩进包裹）、rail/项目行。

---

### Task 1: DB 迁移——sessions 加两列

**Files:**
- Modify: `server/modules/database/migrations.ts`（在 cron_prompts 列迁移块之后加一段）

- [ ] **Step 1: 写失败测试**

新建 `server/modules/database/tests/sessions-parent-column.test.ts`：

```typescript
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection } from '@/modules/database/connection.js';
import { initializeDatabase } from '@/modules/database/init-db.js';
import { getConnection } from '@/modules/database/connection.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'sessions-parent-'));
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

test('sessions 表迁移后带 parent_session_id / derive_kind 列且默认 NULL', async () => {
  await withIsolatedDatabase(() => {
    const columns = (getConnection().prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>)
      .map((c) => c.name);
    assert.ok(columns.includes('parent_session_id'), 'parent_session_id column missing');
    assert.ok(columns.includes('derive_kind'), 'derive_kind column missing');

    const row = getConnection()
      .prepare(`SELECT parent_session_id, derive_kind FROM sessions LIMIT 1`)
      .get();
    // 空表 get() 返回 undefined；有行时两列必须为 NULL
    if (row) {
      assert.equal(row.parent_session_id, null);
      assert.equal(row.derive_kind, null);
    }
  });
});

test('迁移幂等：二次 initializeDatabase 不报错不加列', async () => {
  await withIsolatedDatabase(async () => {
    await closeConnection();
    await initializeDatabase(); // 第二次跑迁移
    const columns = (getConnection().prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>)
      .map((c) => c.name);
    assert.equal(columns.filter((c) => c === 'parent_session_id').length, 1);
    assert.equal(columns.filter((c) => c === 'derive_kind').length, 1);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test 2>&1 | grep -A2 "parent_session_id column missing" | head -5`
Expected: FAIL `parent_session_id column missing`

- [ ] **Step 3: 写迁移**

`server/modules/database/migrations.ts` —— 找到 cron_prompts 列迁移块（`addColumnToTableIfNotExists(db, 'cron_prompts', ...)` 最后一个调用之后、`db.exec(LAST_SCANNED_AT_SQL)` 等表级 schema 附近），加：

```typescript
    // REQ-061 会话派生树(2026-12-02):记录派生父子关系与渠道。
    // A2A/kanban 第一版只标 derive_kind 不挂父(设计修正见 spec),挂父由 REQ-062 主 Agent 接入。
    const sessionColumns = (db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>).map((c) => c.name);
    addColumnToTableIfNotExists(db, 'sessions', sessionColumns, 'parent_session_id', 'TEXT');
    addColumnToTableIfNotExists(db, 'sessions', sessionColumns, 'derive_kind', 'TEXT');
    // 注意:第二列的 columnNames 数组需重取(第一列加入后数组已过期)——
    // addColumnToTableIfNotExists 只查数组不查库,同表连续加列必须各自 PRAGMA。
    const sessionColumns2 = (db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>).map((c) => c.name);
    addColumnToTableIfNotExists(db, 'sessions', sessionColumns2, 'derive_kind', 'TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_parent ON sessions(parent_session_id)');
```

先检查 `migrations.ts` 里 sessions 相关 schema 常量（`SESSIONS_TABLE_SCHEMA_SQL` 在 `schema.ts`）——**同步把 `schema.ts` 的 `SESSIONS_TABLE_SCHEMA_SQL` 也加两列**（新装库直接建全列，迁移只管老库）：

`server/modules/database/schema.ts` 的 sessions 表定义里 `isPinned BOOLEAN DEFAULT 0,` 之后加：

```sql
    parent_session_id TEXT,
    derive_kind TEXT,
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npm run test 2>&1 | grep -E "sessions-parent|pass|fail" | head -8`
Expected: 2 个测试 PASS

- [ ] **Step 5: 提交**

```bash
git add server/modules/database/migrations.ts server/modules/database/schema.ts server/modules/database/tests/sessions-parent-column.test.ts
git commit -m "feat(req061): sessions 表加 parent_session_id/derive_kind 列(幂等迁移+索引)"
```

---

### Task 2: repo 层——deriveSession / setSessionParent / delete 断链

**Files:**
- Modify: `server/modules/database/repositories/sessions.db.ts`

- [ ] **Step 1: 更新类型与列清单**

`SESSION_ROW_COLUMNS`（L19）追加两列：

```typescript
const SESSION_ROW_COLUMNS =
  'session_id, provider, provider_session_id, project_path, jsonl_path, custom_name, isArchived, a2a_exposed, isPinned, parent_session_id, derive_kind, created_at, updated_at';
```

`SessionRow` 类型（L5）加：

```typescript
  parent_session_id: string | null;
  derive_kind: string | null;
```

**先写失败测试**（放 `server/modules/database/tests/sessions-parent-ops.test.ts`，沿用 `withIsolatedDatabase` 模式）：

```typescript
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, getConnection } from '@/modules/database/connection.js';
import { initializeDatabase } from '@/modules/database/init-db.js';
import { sessionsDb } from '@/modules/database/repositories/sessions.db.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'sessions-parent-ops-'));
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

const seed = (id: string, project = '/workspace/tree-proj'): void => {
  sessionsDb.createAppSession(id, 'claude', project);
};

test('deriveSession 落 parent+kind，getSessionsByProjectPath 返回两字段', async () => {
  await withIsolatedDatabase(() => {
    seed('parent-1');
    const child = sessionsDb.deriveSession({ provider: 'claude', projectPath: '/workspace/tree-proj', parentSessionId: 'parent-1', deriveKind: 'manual' });
    assert.ok(child.sessionId);

    const rows = sessionsDb.getSessionsByProjectPath('/workspace/tree-proj');
    const childRow = rows.find((r) => r.session_id === child.sessionId);
    assert.equal(childRow?.parent_session_id, 'parent-1');
    assert.equal(childRow?.derive_kind, 'manual');
  });
});

test('deriveSession 父不存在 → 抛 SESSION_PARENT_NOT_FOUND', async () => {
  await withIsolatedDatabase(() => {
    assert.throws(
      () => sessionsDb.deriveSession({ provider: 'claude', projectPath: '/workspace/tree-proj', parentSessionId: 'ghost', deriveKind: 'manual' }),
      /SESSION_PARENT_NOT_FOUND/,
    );
  });
});

test('deriveSession 父子跨项目 → 抛 SESSION_PARENT_PROJECT_MISMATCH', async () => {
  await withIsolatedDatabase(() => {
    seed('p-x', '/workspace/proj-x');
    assert.throws(
      () => sessionsDb.deriveSession({ provider: 'claude', projectPath: '/workspace/proj-y', parentSessionId: 'p-x', deriveKind: 'manual' }),
      /SESSION_PARENT_PROJECT_MISMATCH/,
    );
  });
});

test('setSessionParent 覆盖写；父 id 不存在静默置 NULL', async () => {
  await withIsolatedDatabase(() => {
    seed('base-1');
    seed('base-2');
    sessionsDb.setSessionParent('base-1', 'base-2', 'kanban');
    let row = sessionsDb.getSessionById('base-1');
    assert.equal(row?.parent_session_id, 'base-2');
    // 父不存在 → 置 NULL(REQ-062 补链竞态要用)
    sessionsDb.setSessionParent('base-1', 'ghost-id', 'kanban');
    row = sessionsDb.getSessionById('base-1');
    assert.equal(row?.parent_session_id, null);
  });
});

test('deleteSessionById 断链：删父后子 parent 置 NULL', async () => {
  await withIsolatedDatabase(() => {
    seed('dad');
    const kid = sessionsDb.deriveSession({ provider: 'claude', projectPath: '/workspace/tree-proj', parentSessionId: 'dad', deriveKind: 'manual' });
    sessionsDb.deleteSessionById('dad');
    const row = sessionsDb.getSessionById(kid.sessionId);
    assert.ok(row, 'child must survive parent delete');
    assert.equal(row?.parent_session_id, null);
  });
});

test('deriveKind 非法值拒绝(白名单 a2a/kanban/manual)', async () => {
  await withIsolatedDatabase(() => {
    seed('kdad');
    assert.throws(
      () => sessionsDb.deriveSession({ provider: 'claude', projectPath: '/workspace/tree-proj', parentSessionId: 'kdad', deriveKind: 'bogus' as never }),
      /INVALID_DERIVE_KIND/,
    );
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test 2>&1 | grep -E "deriveSession|setSessionParent|断链" | head -8`
Expected: 全部 FAIL（`deriveSession is not a function`）

- [ ] **Step 3: 实现**

`sessions.db.ts` —— 在 `createAppSession`（L170）之后加方法：

```typescript
  /**
   * REQ-061: 派生新会话(统一入口)。校验父存在且同项目后落 parent_session_id/derive_kind。
   * app 层入口是 sessionsService.deriveSession;repo 层不做项目规范化(调用方已保证
   * projectPath 与父一致,这里只校验)。
   */
  deriveSession(input: {
    provider: string;
    projectPath: string;
    parentSessionId: string;
    deriveKind: 'a2a' | 'kanban' | 'manual';
  }): string {
    const DERIVE_KINDS = new Set(['a2a', 'kanban', 'manual']);
    if (!DERIVE_KINDS.has(input.deriveKind)) {
      throw new Error(`INVALID_DERIVE_KIND: ${input.deriveKind}`);
    }
    const parent = this.getSessionById(input.parentSessionId);
    if (!parent) {
      throw new Error(`SESSION_PARENT_NOT_FOUND: ${input.parentSessionId}`);
    }
    const db = getConnection();
    const normalizedProjectPath = normalizeProjectPathForProvider(input.provider, input.projectPath);
    const projectRecord = projectsDb.createProjectPath(normalizedProjectPath);
    const canonicalProjectPath = projectRecord.project?.project_path ?? normalizedProjectPath;
    if (parent.project_path !== canonicalProjectPath) {
      throw new Error(`SESSION_PARENT_PROJECT_MISMATCH: parent=${parent.project_path} child=${canonicalProjectPath}`);
    }
    const sessionId = randomUUID();
    db.prepare(
      `INSERT INTO sessions (session_id, provider, provider_session_id, custom_name, project_path, jsonl_path, isArchived, parent_session_id, derive_kind, created_at, updated_at)
       VALUES (?, ?, NULL, NULL, ?, NULL, 0, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
    ).run(sessionId, input.provider, canonicalProjectPath, input.parentSessionId, input.deriveKind);
    return sessionId;
  },

  /**
   * REQ-061: 事后补链(kanban/A2A 竞态路径用)。父 id 解析不到(磁盘扫描器还没建行)
   * 时静默置 NULL——调用方决定是否重试,repo 不重试。
   */
  setSessionParent(sessionId: string, parentSessionId: string | null, deriveKind: 'a2a' | 'kanban' | 'manual'): void {
    const db = getConnection();
    if (parentSessionId !== null) {
      const parent = this.getSessionById(parentSessionId);
      if (!parent) {
        parentSessionId = null;
      }
    }
    db.prepare(
      'UPDATE sessions SET parent_session_id = ?, derive_kind = ?, updated_at = CURRENT_TIMESTAMP WHERE session_id = ?'
    ).run(parentSessionId, deriveKind, sessionId);
  },
```

注意：`randomUUID` 若文件未导入需加 `import { randomUUID } from 'node:crypto';`（查文件头，`createAppSession` 已用它则已有）。

`deleteSessionById`（L517）改为事务断链：

```typescript
  deleteSessionById(sessionId: string): boolean {
    const db = getConnection();
    const detach = db.transaction(() => {
      db.prepare('UPDATE sessions SET parent_session_id = NULL WHERE parent_session_id = ?').run(sessionId);
      return db.prepare('DELETE FROM sessions WHERE session_id = ?').run(sessionId).changes > 0;
    });
    return detach();
  },
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npm run test 2>&1 | tail -5`
Expected: 全部 PASS（含既有 DB 测试——`SESSION_ROW_COLUMNS` 变更可能影响 `sessions-provider-mapping.test.ts`，跑了看）

- [ ] **Step 5: 提交**

```bash
git add server/modules/database/repositories/sessions.db.ts server/modules/database/tests/sessions-parent-ops.test.ts
git commit -m "feat(req061): repo 层 deriveSession/setSessionParent + deleteSessionById 断链"
```

---

### Task 3: 服务层 deriveSession + 树 API

**Files:**
- Modify: `server/modules/providers/services/sessions.service.ts`
- Modify: `server/modules/providers/provider.routes.ts`（sessions 路由区，L500 附近）

- [ ] **Step 1: 服务层封装**

`sessions.service.ts`，`createAppSession` 之后加：

```typescript
  /**
   * REQ-061: 派生新会话。校验项目路径非空(沿用 createAppSession 契约)后
   * 落到 repo.deriveSession(父校验在 repo 层)。
   */
  deriveSession(input: {
    provider: LLMProvider;
    projectPath: string;
    parentSessionId: string;
    deriveKind: 'a2a' | 'kanban' | 'manual';
  }): CreateAppSessionResult {
    const normalizedProjectPath = input.projectPath.trim();
    if (!normalizedProjectPath) {
      throw new AppError('projectPath is required.', {
        code: 'PROJECT_PATH_REQUIRED',
        statusCode: 400,
      });
    }
    const sessionId = sessionsDb.deriveSession({
      provider: input.provider,
      projectPath: normalizedProjectPath,
      parentSessionId: input.parentSessionId,
      deriveKind: input.deriveKind,
    });
    return { sessionId, provider: input.provider, projectPath: normalizedProjectPath };
  },
```

- [ ] **Step 2: 树 API（平表端点）**

`provider.routes.ts`，`/sessions/running`（L509）之前加：

```typescript
// REQ-061 会话派生树:返回项目内全部会话(含归档外所有分页隐藏行)的平表,
// 树在前端组装(环检测/孤儿收敛放前端好单测)。parentSessionId/deriveKind
// 供前端组树;运行状态不在本端点(前端已有 activeSessions websocket 流)。
router.get(
  '/sessions/tree',
  asyncHandler(async (req: Request, res: Response) => {
    const projectPath = typeof req.query.project === 'string' ? req.query.project : '';
    if (!projectPath.trim()) {
      throw new AppError('project query parameter is required.', {
        code: 'PROJECT_PATH_REQUIRED',
        statusCode: 400,
      });
    }
    const rows = sessionsDb.getSessionsByProjectPathIncludingArchived(projectPath.trim());
    res.json(createApiSuccessResponse({
      sessions: rows.map((row) => ({
        id: row.session_id,
        provider: row.provider,
        parentSessionId: row.parent_session_id,
        deriveKind: row.derive_kind,
        isArchived: Boolean(row.isArchived),
        isPinned: Boolean(row.isPinned),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    }));
  }),
);
```

查文件头确认 `AppError`/`createApiSuccessResponse`/`sessionsDb` 已导入（该文件已有 `sessionsService`，`sessionsDb` 需从 `@/modules/database/index.js` 加）。

- [ ] **Step 3: 类型检查**

Run: `npm run typecheck 2>&1 | tail -3`
Expected: 0 error

- [ ] **Step 4: 手动冒烟（dev server 已在 3001 跑）**

```bash
curl -s "http://localhost:3001/api/providers/sessions/tree?project=/workspace/项目/planrla/repo" | head -c 300
```
Expected: JSON（`{"success":true,...sessions:[...]}` 或 401——401 也算端点活着，登录后验证放验收阶段）

注意：路由挂载前缀是 `/api/providers`（查 `server/index.js` 里 `app.use('/api/providers', ...)` 确认），401 说明鉴权拦截、路径对。

- [ ] **Step 5: 提交**

```bash
git add server/modules/providers/services/sessions.service.ts server/modules/providers/provider.routes.ts
git commit -m "feat(req061): deriveSession 服务封装 + GET /api/providers/sessions/tree 平表端点"
```

---

### Task 4: session_upserted 事件带新字段

**Files:**
- Modify: `server/modules/providers/services/sessions-watcher.service.ts`（`buildSessionUpsertedEvent` L164-196）

- [ ] **Step 1: payload 加字段**

`session` 对象里（`lastActivity` 之后）加：

```typescript
      parentSessionId: row.parent_session_id ?? null,
      deriveKind: row.derive_kind ?? null,
```

- [ ] **Step 2: 前端类型对齐**

`src/types/app.ts` 的 `ProjectSession`（L31）加：

```typescript
  // REQ-061 派生树:真实派生父子关系(watcher 实时事件与 REST 列表都带)。
  parentSessionId?: string | null;
  deriveKind?: 'a2a' | 'kanban' | 'manual' | null;
```

- [ ] **Step 3: typecheck**

Run: `npm run typecheck 2>&1 | tail -3`
Expected: 0 error

- [ ] **Step 4: 提交**

```bash
git add server/modules/providers/services/sessions-watcher.service.ts src/types/app.ts
git commit -m "feat(req061): session_upserted 实时事件带 parentSessionId/deriveKind"
```

---

### Task 5: 前端组树纯函数

**Files:**
- Create: `src/components/sidebar/utils/sessionTree.ts`
- Create: `src/components/sidebar/utils/sessionTree.test.ts`

- [ ] **Step 1: 写失败测试**

`sessionTree.test.ts`：

```typescript
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildSessionTree, aggregateStatus } from './sessionTree';
import type { TreeSessionInput } from './sessionTree';

const s = (id: string, overrides: Partial<TreeSessionInput> = {}): TreeSessionInput => ({
  id,
  parentSessionId: null,
  taskStatus: 'idle',
  isPinned: false,
  lastActivity: '2026-12-01T00:00:00Z',
  ...overrides,
});

test('平表成树:子挂父下,顶层按 pinned>时间排序,子按创建序', () => {
  const tree = buildSessionTree([
    s('a', { lastActivity: '2026-12-02T00:00:00Z' }),
    s('b', { isPinned: true }),
    s('a1', { parentSessionId: 'a' }),
    s('a2', { parentSessionId: 'a', lastActivity: '2026-12-01T01:00:00Z' }),
  ]);
  assert.deepEqual(tree.map((n) => n.id), ['b', 'a']);
  assert.deepEqual(tree[1].children.map((c) => c.id), ['a1', 'a2']);
});

test('孤儿收敛:parentSessionId 指向不存在会话 → 升顶层', () => {
  const tree = buildSessionTree([s('x', { parentSessionId: 'ghost' })]);
  assert.deepEqual(tree.map((n) => n.id), ['x']);
});

test('环检测:a↔b 成环,成环边丢弃,两节点都按顶层输出且不死循环', () => {
  const tree = buildSessionTree([
    s('a', { parentSessionId: 'b' }),
    s('b', { parentSessionId: 'a' }),
  ]);
  const ids = tree.map((n) => n.id).sort();
  assert.deepEqual(ids, ['a', 'b']);
});

test('自身父引用(parent==id)按顶层处理', () => {
  const tree = buildSessionTree([s('self', { parentSessionId: 'self' })]);
  assert.deepEqual(tree.map((n) => n.id), ['self']);
});

test('聚合状态:自己 idle 后代 running → running;后代 failed 而 running 兄弟存在 → running 优先', () => {
  const node = buildSessionTree([
    s('root'),
    s('c1', { parentSessionId: 'root', taskStatus: 'running' }),
    s('c2', { parentSessionId: 'root', taskStatus: 'failed' }),
  ])[0];
  assert.equal(aggregateStatus(node), 'running');
});

test('聚合状态:全 idle → idle;有 completed 后代无活跃 → completed 不上浮,idle 兜底', () => {
  const node = buildSessionTree([
    s('root2'),
    s('d1', { parentSessionId: 'root2', taskStatus: 'completed' }),
  ])[0];
  assert.equal(aggregateStatus(node), 'idle');
});

test('四级嵌套正常成树(视觉截断是渲染层职责,数据层不限制深度)', () => {
  const tree = buildSessionTree([
    s('l1'),
    s('l2', { parentSessionId: 'l1' }),
    s('l3', { parentSessionId: 'l2' }),
    s('l4', { parentSessionId: 'l3' }),
    s('l5', { parentSessionId: 'l4' }),
  ]);
  assert.equal(tree[0].children[0].children[0].children[0].id, 'l4');
  assert.equal(tree[0].children[0].children[0].children[0].children[0].id, 'l5');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --import tsx --test src/components/sidebar/utils/sessionTree.test.ts 2>&1 | tail -5`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 sessionTree.ts**

```typescript
// REQ-061 会话派生树:平表→树组装 + 状态聚合,纯函数零 React 依赖,可单测。
// 设计见 docs/superpowers/specs/2026-12-02-req061-session-derivation-tree-design.md。

import type { SessionTaskStatus } from '../../../../shared/taskStatus';

export type TreeSessionInput = {
  id: string;
  parentSessionId?: string | null;
  taskStatus?: SessionTaskStatus;
  isPinned?: boolean;
  lastActivity?: string;
};

export type SessionTreeNode<T extends TreeSessionInput> = T & {
  children: SessionTreeNode<T>[];
};

export type SessionTreeOptions = {
  /** 组树前过滤(如归档);返回 false 的会话整体剔除(后代升顶)。 */
  keep?: (session: TreeSessionInput) => boolean;
};

/**
 * 平表 → 树。顶层排序 pinned 优先、再按 lastActivity 降序(与现有侧边栏一致);
 * 子节点按输入序(调用方传创建序)。孤儿(parent 不在表内)升顶层;成环边丢弃
 * (涉事节点按顶层输出);parent==id 同环处理。
 */
export function buildSessionTree<T extends TreeSessionInput>(
  sessions: T[],
  options: SessionTreeOptions = {},
): SessionTreeNode<T>[] {
  const keep = options.keep ?? (() => true);
  const visible = sessions.filter(keep);
  const byId = new Map(visible.map((session) => [session.id, session]));

  // 每节点最多消费一条父边;成环/自引用/孤儿都落在 roots。
  const childrenOf = new Map<string, T[]>();
  const roots: T[] = [];
  for (const session of visible) {
    const parent = session.parentSessionId;
    if (
      parent &&
      parent !== session.id &&
      byId.has(parent) &&
      !createsCycle(visible, byId, session.id, parent)
    ) {
      const list = childrenOf.get(parent) ?? [];
      list.push(session);
      childrenOf.set(parent, list);
    } else {
      roots.push(session);
    }
  }

  const activityOf = (session: T): number =>
    session.lastActivity ? new Date(session.lastActivity).getTime() : 0;

  roots.sort((a, b) => {
    const aPinned = a.isPinned ? 1 : 0;
    const bPinned = b.isPinned ? 1 : 0;
    if (aPinned !== bPinned) return bPinned - aPinned;
    return activityOf(b) - activityOf(a);
  });

  const toNode = (session: T): SessionTreeNode<T> => ({
    ...session,
    children: (childrenOf.get(session.id) ?? []).map(toNode),
  });
  return roots.map(toNode);
}

/** parent→child 边成环检测:从 child 沿父链走到 root,若回到 parent 即成环。 */
function createsCycle<T extends TreeSessionInput>(
  visible: T[],
  byId: Map<string, T>,
  childId: string,
  parentId: string,
): boolean {
  let current: T | undefined = byId.get(parentId);
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    if (current.id === childId) return true;
    seen.add(current.id);
    current = current.parentSessionId ? byId.get(current.parentSessionId) : undefined;
  }
  return false;
}

const ACTIVE_STATUSES: ReadonlySet<SessionTaskStatus> = new Set(['running', 'waiting_for_input', 'needs_attention']);

/**
 * 状态聚合:自己或任一后代处于 running/waiting/needs_attention → 'running';
 * 否则返回自己原状态。completed/failed 不上浮(避免一条 3 天前的失败子会话
 * 把整个空闲父节点染红)。
 */
export function aggregateStatus<T extends TreeSessionInput>(node: SessionTreeNode<T>): SessionTaskStatus {
  if (node.taskStatus && ACTIVE_STATUSES.has(node.taskStatus)) {
    return node.taskStatus === 'needs_attention' ? 'needs_attention' : 'running';
  }
  for (const child of node.children) {
    const aggregated = aggregateStatus(child);
    if (ACTIVE_STATUSES.has(aggregated)) {
      return aggregated === 'needs_attention' ? 'needs_attention' : 'running';
    }
  }
  return node.taskStatus ?? 'idle';
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node --import tsx --test src/components/sidebar/utils/sessionTree.test.ts 2>&1 | tail -5`
Expected: 7 tests PASS

- [ ] **Step 5: 提交**

```bash
git add src/components/sidebar/utils/sessionTree.ts src/components/sidebar/utils/sessionTree.test.ts
git commit -m "feat(req061): sessionTree 组树纯函数(环检测/孤儿收敛/状态聚合)+7 单测"
```

---

### Task 6: SidebarProjectSessions 树状渲染

**Files:**
- Modify: `src/components/sidebar/view/subcomponents/SidebarProjectSessions.tsx`
- Create: `src/components/sidebar/view/subcomponents/sessionTreeRender.test.ts`

**前置说明**：现有组件把 `sessions` 平铺、`slice(0,5)` 折叠。树渲染改为：组树 → 渲染顶层节点（复用 `SidebarSessionItem`）→ 有 children 的节点下方渲染缩进 children（层级缩进视觉封顶 4 层）。**「展开显示」折叠逻辑保持**：先对顶层做现有 `slice(0,5)`，展开后再全量组树。缩进容器：`className="ml-3 border-l border-border/60 pl-1"`（沿用 sidebar 现有 muted 风格，具体类名以 `SidebarSessionItem` 相邻元素为准）。

- [ ] **Step 1: 写结构断言测试（源码级，照 projectRowClick.test.ts 模式）**

`sessionTreeRender.test.ts`：

```typescript
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./SidebarProjectSessions.tsx', import.meta.url), 'utf8');

test('渲染层必须走 buildSessionTree,不得直接平铺 sessions', () => {
  assert.match(source, /buildSessionTree\(/);
});

test('聚合状态必须接 aggregateStatus,父节点吃后代状态', () => {
  assert.match(source, /aggregateStatus\(/);
});

test('子会话必须有缩进容器(层级线)', () => {
  assert.match(source, /border-l/);
});

test('折叠状态必须持久化 localStorage(含 projectId)', () => {
  assert.match(source, /localStorage/);
  assert.match(source, /projectId/);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --import tsx --test src/components/sidebar/view/subcomponents/sessionTreeRender.test.ts 2>&1 | tail -5`
Expected: FAIL

- [ ] **Step 3: 改造组件**

`SidebarProjectSessions.tsx` 关键改动（保持现有 props 与折叠/Load more 逻辑，替换渲染段）：

1. imports 加：

```typescript
import { useMemo, useState } from 'react';
import { buildSessionTree, aggregateStatus } from '../../utils/sessionTree';
```

（`useState` 已有，补 `useMemo`。）

2. 组件顶部加折叠状态（组件实例级，展开/收起子树）：

```typescript
  const [expandedSubtrees, setExpandedSubtrees] = useState<Set<string>>(new Set());
  const toggleSubtree = (sessionId: string) => {
    setExpandedSubtrees((previous) => {
      const next = new Set(previous);
      if (next.has(sessionId)) {
        next.delete(sessionId);
      } else {
        next.add(sessionId);
      }
      localStorage.setItem(
        `planrla-tree-${project.projectId}`,
        JSON.stringify([...next]),
      );
      return next;
    });
  };
```

组件挂载时恢复（`useState` 惰性初始化替换上面的 `new Set()`）：

```typescript
  const [expandedSubtrees, setExpandedSubtrees] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(`planrla-tree-${project.projectId}`);
      return raw ? new Set(JSON.parse(raw) as string[]) : new Set();
    } catch {
      return new Set();
    }
  });
```

（两段合并：用惰性初始化版本，toggle 只写 localStorage。）

3. 渲染段替换——现有 `visibleSessions.map(...)` 改为组树渲染：

```typescript
  // REQ-061:折叠语义不变(顶层前 5 条);树由全量 sessions 组出,
  // 折叠时只展示前 5 个顶层节点的子树也随折叠隐藏。
  const tree = useMemo(() => buildSessionTree(
    sessions.map((session) => ({
      ...session,
      taskStatus: (activeSessions.get(session.id)?.taskStatus
        ?? completedSessions.get(session.id)?.status
        ?? 'idle') as SessionTaskStatus,
    })),
  ), [sessions, activeSessions, completedSessions]);

  const visibleTopLevel = expandedAll ? tree : tree.slice(0, 5);
  const hiddenCount = tree.length - visibleTopLevel.length;
```

渲染函数（组件内定义，`renderNode` 递归）：

```typescript
  const MAX_INDENT_DEPTH = 4;

  const renderNode = (node: ReturnType<typeof buildSessionTree>[number], depth: number): ReactNode => {
    const status = aggregateStatus(node);
    const hasChildren = node.children.length > 0;
    const isSubtreeOpen = expandedSubtrees.has(node.id);
    const session = node as unknown as SessionWithProvider;
    const activity = activeSessions.get(session.id);
    const completion = completedSessions.get(session.id);

    return (
      <div key={session.id}>
        <SidebarSessionItem
          project={project}
          session={session}
          selectedSession={selectedSession}
          isProcessing={status === 'running' || status === 'waiting_for_input'}
          taskStatus={status}
          currentTime={currentTime}
          editingSession={editingSession}
          editingSessionName={editingSessionName}
          onEditingSessionNameChange={onEditingSessionNameChange}
          onStartEditingSession={onStartEditingSession}
          onCancelEditingSession={onCancelEditingSession}
          onSaveEditingSession={onSaveEditingSession}
          onProjectSelect={onProjectSelect}
          onSessionSelect={onSessionSelect}
          onDeleteSession={onDeleteSession}
          onForkSession={onForkSession}
          t={t}
        />
        {hasChildren && (
          <button
            type="button"
            aria-expanded={isSubtreeOpen}
            onClick={() => toggleSubtree(session.id)}
            className="ml-[22px] flex items-center gap-1 px-2 py-0.5 text-xs text-muted-foreground/70 transition-colors hover:text-foreground"
          >
            {isSubtreeOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            {node.children.length}
          </button>
        )}
        {hasChildren && isSubtreeOpen && depth < MAX_INDENT_DEPTH && (
          <div className="ml-3 border-l border-border/60 pl-1">
            {node.children.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="ml-[22px] mt-0.5 space-y-0.5">
      {/* ...骨架/空态不变... */}
      {visibleTopLevel.map((node) => renderNode(node, 0))}
      {/* hiddenCount 展开/收起按钮、Load more 不变 */}
    </div>
  );
```

注意：
- `isProcessing` 原语义是「本会话活跃」——聚合后父节点会因后代 running 而显示 running 徽标（**这正是需求**），`SidebarSessionItem` 不用改。
- `taskStatus` 传聚合值；`activity`/`completion` 原变量若仅喂旧 `isProcessing`/`taskStatus` 则删掉，避免 unused 报错。
- 需 `import type { ReactNode } from 'react';` 与 `import type { SessionTaskStatus } from '../../../../shared/taskStatus';`。
- 文件若逼近 500 行，把 `renderNode` 提为同目录新文件 `SessionTreeRows.tsx`（props 传回调组），保持主文件 ≤500 行。

- [ ] **Step 4: 跑测试 + typecheck**

Run: `node --import tsx --test src/components/sidebar/view/subcomponents/sessionTreeRender.test.ts 2>&1 | tail -4 && npm run typecheck 2>&1 | tail -3`
Expected: 4 tests PASS + 0 error

- [ ] **Step 5: 既有 sidebar 测试回归**

Run: `for f in src/components/sidebar/view/subcomponents/*.test.ts src/components/sidebar/view/subcomponents/*.test.tsx; do node --import tsx --test "$f" 2>&1 | tail -1; done`
Expected: 全部 pass（`sidebarModeChips`/`SidebarProjectActions` 等涉及 SidebarProjectSessions mock 的若有断言变化，按失败信息修正 mock）

- [ ] **Step 6: 浏览器冒烟（dev server 5199）**

打开 `http://localhost:5199`，登录 planrla/planrla，展开任一项目：会话列表照常显示（当前全顶层，视觉与改造前等价）、点击会话正常切换。截图留 `debug/ui-acceptance/req061-step6.png`。

- [ ] **Step 7: 提交**

```bash
git add src/components/sidebar/view/subcomponents/SidebarProjectSessions.tsx src/components/sidebar/view/subcomponents/sessionTreeRender.test.ts
git commit -m "feat(req061): 侧边栏会话树状渲染(缩进层级线+聚合状态+折叠记忆)"
```

---

### Task 7: REST 列表带新列 + E2E 验证

**Files:**
- Modify: `server/modules/projects/services/project-session-grouping.ts`（`SessionBatchRow` + `mapRowToSummary`）
- Modify: `server/modules/projects/services/projects-with-sessions-fetch.service.ts`（`SessionSummary` + `SessionRepositoryRow`）

- [ ] **Step 1: 分页列表带上 parentSessionId/deriveKind**

`project-session-grouping.ts`：`SessionBatchRow` 加 `parent_session_id?: string | null; derive_kind?: string | null;`；`mapRowToSummary` 返回对象加：

```typescript
    parentSessionId: row.parent_session_id ?? null,
    deriveKind: (row.derive_kind as 'a2a' | 'kanban' | 'manual' | null) ?? null,
```

`projects-with-sessions-fetch.service.ts`：两处 `SessionSummary`/`SessionRepositoryRow` 类型同样加字段（该文件 `SessionSummary` L13 与 grouping 文件的同名类型并存，都加）。

- [ ] **Step 2: typecheck**

Run: `npm run typecheck 2>&1 | tail -3`
Expected: 0 error

- [ ] **Step 3: 全量测试回归**

Run: `npm run test 2>&1 | tail -6`
Expected: 全部 PASS

- [ ] **Step 4: 端到端冒烟（API 层）**

dev server（3001）此时是旧代码——**重启它**（杀 PID 后用 detached 方式重启，见项目记忆）再：

```bash
TOKEN=$(curl -s -X POST http://localhost:3001/api/auth/login -H 'Content-Type: application/json' -d '{"username":"planrla","password":"planrla"}' | python -c "import sys,json;print(json.load(sys.stdin)['token'])")
curl -s -H "Authorization: Bearer $TOKEN" "http://localhost:3001/api/providers/sessions/tree?project=$PWD" | head -c 400
```
Expected: sessions 数组，每行带 `parentSessionId`/`deriveKind`（当前全 null）

- [ ] **Step 5: 提交**

```bash
git add server/modules/projects/services/project-session-grouping.ts server/modules/projects/services/projects-with-sessions-fetch.service.ts
git commit -m "feat(req061): REST 分页列表带 parentSessionId/deriveKind(前端组树数据源)"
```

---

### Task 8: deriveSession 冒烟验证 + 文档收尾

- [ ] **Step 1: API 冒烟 deriveSession（验证 Task 2/3 全链路）**

```bash
PARENT=$(curl -s -H "Authorization: Bearer $TOKEN" "http://localhost:3001/api/providers/sessions/tree?project=$PWD" | python -c "import sys,json;print(json.load(sys.stdin)['data']['sessions'][0]['id'])")
curl -s -X POST http://localhost:3001/api/providers/sessions/derive -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "{\"provider\":\"claude\",\"projectPath\":\"$PWD\",\"parentSessionId\":\"$PARENT\",\"deriveKind\":\"manual\"}"
```

**注意**：Task 3 只做了服务层与 tree 端点，derive 的 HTTP 端点在 Task 8 补——`provider.routes.ts` 树端点旁加：

```typescript
// REQ-061: 派生新会话(HTTP 入口)。REQ-062 主 Agent 与未来的 UI 派生按钮走这里。
router.post(
  '/sessions/derive',
  asyncHandler(async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const provider = parseProvider(body.provider);
    const projectPath = typeof body.projectPath === 'string' ? body.projectPath : '';
    const parentSessionId = typeof body.parentSessionId === 'string' ? body.parentSessionId : '';
    const deriveKind = body.deriveKind === 'a2a' || body.deriveKind === 'kanban' || body.deriveKind === 'manual'
      ? body.deriveKind
      : '';
    if (!parentSessionId || !deriveKind) {
      throw new AppError('parentSessionId and deriveKind (a2a|kanban|manual) are required.', {
        code: 'DERIVE_PARAMS_REQUIRED',
        statusCode: 400,
      });
    }
    const result = sessionsService.deriveSession({ provider, projectPath, parentSessionId, deriveKind });
    res.status(201).json(createApiSuccessResponse(result));
  }),
);
```

再跑上面的 curl（先重启 dev server 加载新代码），Expected: 201 返回新 sessionId；随后 tree 查询该子会话 `parentSessionId == $PARENT`；**浏览器侧边栏**展开项目能看到子会话缩进挂在父下、父节点出现折叠按钮和子数徽标。

- [ ] **Step 2: 删父断链冒烟**

```bash
curl -s -X DELETE -H "Authorization: Bearer $TOKEN" "http://localhost:3001/api/providers/sessions/<子会话的父id>?force=true"
```
随后 tree 查询：Expected: 原子会话 `parentSessionId == null`（浏览器侧回到顶层）。

- [ ] **Step 3: typecheck + 全量测试终验**

Run: `npm run typecheck 2>&1 | tail -2 && npm run test 2>&1 | tail -4`
Expected: 0 error + 全 PASS

- [ ] **Step 4: BACKLOG 置 review + 提交**

`docs/process/BACKLOG.md` REQ-061 行：状态 `spec` → `review`，版本列补实现摘要（提交区间、冒烟结果）。

```bash
git add server/modules/providers/provider.routes.ts docs/process/BACKLOG.md
git commit -m "feat(req061): POST /sessions/derive HTTP 入口 + BACKLOG 置 review"
```

---

## Self-Review 结论

- **Spec 覆盖**：数据模型（T1）、派生入口（T2/T3/T8）、树 API（T3）、watcher 事件（T4）、组树纯函数（T5）、树渲染+聚合+折叠（T6）、REST 数据源（T7）。验收标准 1/2（A2A/kanban 挂父）按设计修正改为「derive_kind 标记正确」——由 T8 的 derive 冒烟覆盖 manual，a2a/kanban 的标记点 REQ-062 接（spec 已注明）。3/4/5/6/7 全覆盖。
- **占位符扫描**：无 TBD/TODO；所有代码块完整可落地。
- **类型一致性**：`deriveSession`（repo：返回 string sessionId；service：返回 CreateAppSessionResult；HTTP：201 envelope）三层签名已在各自 Task 写明；`TreeSessionInput`/`SessionTreeNode`/`aggregateStatus` 在 T5 定义、T6 引用一致。

## 执行注意

- 分支：`.claude/worktrees/req061-session-tree`（基于 main）。
- dev server 冒烟步骤（T3 Step4、T7 Step4、T8）需要重启 dev server 才能加载新代码——重启用 detached+unref 方式（`tmp/server-run.log`），**不要**用 Start-Process。
- 每个 Task 完成即 commit；全链路完成合 main 前跑三道门预检（`npm run typecheck && npm run build && git diff --check`）。
- 中文 subject 提交保持 ≤50 字符（commitlint 敏感）。
