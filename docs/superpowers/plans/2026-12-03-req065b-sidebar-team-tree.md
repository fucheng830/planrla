# REQ-065b 侧边栏团队树 v4 实施计划

REQ-ID: REQ-065b

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 侧边栏团队树 v4——worker 两行制节点（岗位色块头像 + 状态点 + 内联任务摘要）、root 聚合徽标「N在跑·M待」、worker 待办徽标槽位（queued 数）、批量摘要端点（消除 N+1 轮询）、旧 worker 会话名一次性迁移、移除「最近」区。

**Architecture:** server 加一个批量 worker-summary 端点（复用 workerTasksDb 三个既有查询）+ 迁移函数（名册锚→custom_name，幂等）；前端 WorkerTaskBadge 改造为「可见即拉」的批量 hook（每个项目树一次请求，15s 轮询）+ 色块/徽标纯函数模块；SidebarSessionItem 渲染两行制；SidebarContent 删最近区。

**Tech Stack:** better-sqlite3（workerTasksDb 既有查询）、Express、React、node:test（source-pattern 断言 + 临时库集成测试）、localStorage 持久化不变。

**Spec:** `docs/superpowers/specs/2026-12-03-req065b-sidebar-team-tree-design.md`（v4）

---

## 背景知识（实施者必读）

- **worktree**：`.claude/worktrees/req065b-sidebar-team-tree`，分支 `feat/req065b-sidebar-team-tree`（已建）。所有路径相对 repo 根。
- **测试命令**：`npm run test`（跑全部 `server/**/*.test.ts`）；单文件 `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/<path>/<file>.test.ts`。前端 source-pattern 测试放组件同目录，同样被 `npm run test` 的 glob 覆盖（`server/**` glob 是历史遗留，实际 tsx --test 也会跑 src 下的 .test.ts——REQ-065b 的 sessionTreeRender.test.ts 就在 src 下且被跑。**注意：本计划的测试一律放 server/modules/ 下**（数据层）或跟随现有 src 下 source-pattern 测试惯例（渲染层）。
- **行尾纪律**：Windows 下仓库文件多为 CRLF。Edit 工具对 CRLF 敏感——如果 old_string 匹配失败，先用 `git show HEAD:<file> | head -5` 确认行尾，或用 Read 输出原样复制。
- **worker 判定**（与 REQ-065 一致）：`session.deriveKind === 'manual' && session.parentSessionId === project.mainAgentSessionId`。前端已有 `isWorker` 判定在 `SidebarSessionItem.tsx:126-127`（isMainAgent 取反写法，本计划不改它，只换渲染）。
- **workerTasksDb 三个既有查询**（`server/modules/database/repositories/worker-tasks.db.ts`）：`runningTask(workerSessionId)` / `lastFinishedTask(workerSessionId)` / `queueCount(targetSessionId)`。批量端点就是循环调它们——数据量小（每 worker ≤20 条履历），无需新 SQL。
- **单条端点已存在**：`GET /api/providers/sessions/:sessionId/worker-summary`（provider.routes.ts:572）。批量端点新增为 `GET /providers/sessions/worker-summaries?ids=a,b,c`（注意路由注册顺序——Express 精确路径 `/sessions/worker-summaries` 必须注册在参数路径 `/sessions/:sessionId/worker-summary` **之前**，否则 `worker-summaries` 会被当成 sessionId 吃掉。实测 provider.routes.ts 里 `/sessions/derive`（549 行）已注册在 `:sessionId` 路由之前，沿用同位置插入）。
- **名册锚**：`project_agents.provider_session_id` 存 provider-native id；sessions 表的 `provider_session_id` 列同义。迁移 = 对每个 `custom_name IS NULL AND derive_kind='manual' AND parent_session_id IS NOT NULL` 的 session，用其 provider_session_id 匹配 project_agents.provider_session_id，命中则 `custom_name = agents.name`。幂等：有名字的跳过。
- **前端 summary 数据现状**：`useWorkerSummary`（WorkerTaskBadge.tsx）单条+15s 轮询，但 `enabled = isWorker && isSelected`（只有选中才拉）。v4 改为项目级批量 hook。
- **最近区**：`SidebarContent.tsx:968-1018`（渲染块）+ `useSidebarController.ts:219-232`（fetch）。回收站入口（Archive 图标）在最近区标题行——删除最近区时**必须把归档入口移到项目列表标题区**，否则归档会话无处可达。现归档入口跳 `onSearchModeChange('archived')`。
- **i18n**：zh-CN/en 两个 locale 文件必须同步加 key（`src/i18n/locales/zh-CN/sidebar.json` + `en/sidebar.json`）。
- **色板**：6 色 hash（名字 → hue），确定性（跨刷新稳定）。纯函数放新文件 `workerVisuals.ts`，便于单测。

---

## File Structure（改动地图）

| 文件 | 动作 | 职责 |
|---|---|---|
| `server/modules/providers/provider.routes.ts` | 修改 | 批量 worker-summaries 端点（插在 /sessions/derive 之后、:sessionId 路由之前） |
| `server/modules/database/migrations.ts` | 修改 | migrateWorkerRosterNames（幂等迁移）+ 调用 |
| `server/modules/database/tests/req065b-migrations.test.ts` | 新建 | 迁移集成测试（临时库） |
| `server/modules/providers/tests/worker-summaries.test.ts` | 新建 | 批量端点数据形状测试（直调 store 组合） |
| `src/components/sidebar/view/subcomponents/workerVisuals.ts` | 新建 | 色块 hash / 状态点语义 / 聚合徽标计算（纯函数） |
| `src/components/sidebar/view/subcomponents/workerVisuals.test.ts` | 新建 | 纯函数单测 |
| `src/components/sidebar/view/subcomponents/WorkerTaskBadge.tsx` | 重构 | useWorkerSummariesBatch（项目级批量 hook）+ 保留 workerSummaryLine |
| `src/components/sidebar/view/subcomponents/SidebarSessionItem.tsx` | 修改 | worker 两行制渲染 + 色块头像 + 徽标槽位 + root 聚合徽标 |
| `src/components/sidebar/view/subcomponents/SidebarProjectSessions.tsx` | 修改 | 树级批量 summary 拉取 + 传 props |
| `src/components/sidebar/view/subcomponents/SidebarContent.tsx` | 修改 | 移除最近区 + 归档入口移到项目区标题 |
| `src/components/sidebar/hooks/useSidebarController.ts` | 修改 | 删 recentSessions fetch/状态 |
| `src/components/sidebar/view/Sidebar.tsx` | 修改 | 删 recentSessions prop 传递 |
| `src/components/sidebar/view/subcomponents/sidebarModeChips.test.tsx` | 修改 | 最近区 source-pattern 断言反转（改为断言不存在） |
| `src/i18n/locales/zh-CN/sidebar.json` + `en/sidebar.json` | 修改 | workerSummary/needsYou 徽标 tooltip key |

---

### Task 1: 批量 worker-summaries 端点（server）

**Files:**
- Modify: `server/modules/providers/provider.routes.ts`（在 `/sessions/derive` 路由块之后、`/sessions/:sessionId/worker-summary` 之前插入）
- Test: `server/modules/providers/tests/worker-summaries.test.ts`

- [ ] **Step 1: 写失败测试（数据形状，直调 store 组合——与 worker-summary.test.ts 同范式）**

新建 `server/modules/providers/tests/worker-summaries.test.ts`：

```ts
// REQ-065b: 批量 worker-summaries(可见即拉,消除 N+1 轮询)。
// 端点 handler 是 5 行循环,这里直调 store 组合验证数据形状(同 worker-summary.test.ts 范式)。
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, workerTasksDb } from '@/modules/database/index.js';

test('批量 summary 组合:多 worker 各自独立 + 互不串扰', async () => {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'worker-summaries-'));
  process.env.DATABASE_PATH = path.join(tempDirectory, 'auth.db');
  closeConnection();
  await initializeDatabase();
  try {
    workerTasksDb.create({ taskId: 't1', workerSessionId: 'w1', rootSessionId: 'r', message: '运行中任务', mode: 'async' });
    workerTasksDb.markRunning('t1');
    workerTasksDb.create({ taskId: 't2', workerSessionId: 'w2', rootSessionId: 'r', message: '已完成任务', mode: 'async' });
    workerTasksDb.finish('t2', { state: 'completed', result: '结果文本' });
    workerTasksDb.enqueue({ targetSessionId: 'w2', message: '排队消息', mode: 'async' });

    // 与端点 handler 相同的组合逻辑(抽取前先在本测试锚定行为)
    const ids = ['w1', 'w2', 'ghost'];
    const summaries = Object.fromEntries(ids.map((id) => {
      const running = workerTasksDb.runningTask(id);
      const last = workerTasksDb.lastFinishedTask(id);
      return [id, {
        currentTask: running ? { message: running.message.slice(0, 200), startedAt: running.started_at, taskId: running.task_id } : null,
        lastTask: last ? { message: last.message.slice(0, 200), result: last.result?.slice(0, 500), finishedAt: last.finished_at, state: last.state } : null,
        queuedMessages: workerTasksDb.queueCount(id),
      }];
    }));

    assert.equal(summaries.w1.currentTask?.message, '运行中任务');
    assert.equal(summaries.w1.lastTask, null);
    assert.equal(summaries.w1.queuedMessages, 0);
    assert.equal(summaries.w2.currentTask, null);
    assert.equal(summaries.w2.lastTask?.state, 'completed');
    assert.equal(summaries.w2.queuedMessages, 1);
    assert.deepEqual(summaries.ghost, { currentTask: null, lastTask: null, queuedMessages: 0 });
  } finally {
    closeConnection();
    if (previousDatabasePath === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previousDatabasePath;
    await rm(tempDirectory, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: 跑测试确认通过（这是行为锚定测试，先绿）**

Run: `cd .claude/worktrees/req065b-sidebar-team-tree && TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/providers/tests/worker-summaries.test.ts`
Expected: PASS（组合逻辑用的是既有 store，行为应直接正确；若 fail 说明对 store 语义理解有误——先修认知再继续）

- [ ] **Step 3: 加端点（handler 与测试锚定的组合完全一致）**

在 `provider.routes.ts` 的 `/sessions/derive` 路由块（`router.post('/sessions/derive', ...)` 整块）之后插入：

```ts
// REQ-065b: 批量 worker 摘要——侧边栏「可见即拉」一次请求拿全树,替代逐节点 N+1。
// 路由顺序:必须注册在 /sessions/:sessionId/worker-summary 之前(否则 "worker-summaries" 被当 sessionId)。
router.get(
  '/sessions/worker-summaries',
  asyncHandler(async (req: Request, res: Response) => {
    const idsRaw = typeof req.query.ids === 'string' ? req.query.ids : '';
    const ids = idsRaw.split(',').map((id) => id.trim()).filter(Boolean).slice(0, 64);
    const summaries = Object.fromEntries(ids.map((sessionId) => {
      const running = workerTasksDb.runningTask(sessionId);
      const last = workerTasksDb.lastFinishedTask(sessionId);
      return [sessionId, {
        currentTask: running
          ? { message: running.message.slice(0, 200), startedAt: running.started_at, taskId: running.task_id }
          : null,
        lastTask: last
          ? { message: last.message.slice(0, 200), result: last.result?.slice(0, 500), finishedAt: last.finished_at, state: last.state }
          : null,
        queuedMessages: workerTasksDb.queueCount(sessionId),
      }];
    }));
    res.json(createApiSuccessResponse({ summaries }));
  }),
);
```

- [ ] **Step 4: 加路由顺序守卫测试（source-pattern，防未来重排踩坑）**

追加到 `server/modules/providers/tests/worker-summaries.test.ts` 顶部（import 之后）：

```ts
import { readFileSync } from 'node:fs';

test('路由顺序:worker-summaries 精确路径必须注册在 :sessionId 参数路径之前', () => {
  const source = readFileSync(new URL('../provider.routes.ts', import.meta.url), 'utf8');
  const exactPos = source.indexOf("'/sessions/worker-summaries'");
  const paramPos = source.indexOf("'/sessions/:sessionId/worker-summary'");
  assert.ok(exactPos >= 0, '批量端点应存在');
  assert.ok(paramPos >= 0, '单条端点应存在');
  assert.ok(exactPos < paramPos, '批量端点必须先注册,否则路径被 :sessionId 吞掉');
});
```

- [ ] **Step 5: 跑测试 + typecheck**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/providers/tests/worker-summaries.test.ts && npx tsc --noEmit -p server/tsconfig.json`
Expected: 2 tests PASS，typecheck 无错

- [ ] **Step 6: Commit**

```bash
git add server/modules/providers/provider.routes.ts server/modules/providers/tests/worker-summaries.test.ts
git commit -m "feat(065b): 批量 worker-summaries 端点"
```

---

### Task 2: 旧 worker 会话名一次性迁移（server）

**Files:**
- Modify: `server/modules/database/migrations.ts`
- Test: `server/modules/database/tests/req065b-migrations.test.ts`

- [ ] **Step 1: 写失败测试**

新建 `server/modules/database/tests/req065b-migrations.test.ts`：

```ts
// REQ-065b: 旧 worker 会话名一次性迁移——名册锚(provider_session_id)匹配 project_agents,
// 命中则 custom_name = agents.name。幂等:有名跳过,锚缺失跳过。
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb, projectAgentsDb, projectsDb, getConnection } from '@/modules/database/index.js';
import { migrateWorkerRosterNames } from '@/modules/database/migrations.js';

function seedWorkerSession(input: { providerSessionId: string; parentSessionId: string | null; deriveKind: string | null; customName: string | null }): string {
  const db = getConnection();
  const sessionId = `sess-${input.providerSessionId.slice(0, 6)}`;
  db.prepare(
    `INSERT INTO sessions (session_id, provider, provider_session_id, custom_name, project_path, jsonl_path, isArchived, parent_session_id, derive_kind, created_at, updated_at)
     VALUES (?, 'claude', ?, ?, 'C:/tmp/proj', NULL, 0, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
  ).run(sessionId, input.providerSessionId, input.customName, input.parentSessionId, input.deriveKind);
  return sessionId;
}

test('迁移:锚命中改名 / 有名跳过 / 锚缺失跳过 / 重复运行幂等', async () => {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'req065b-mig-'));
  process.env.DATABASE_PATH = path.join(tempDirectory, 'auth.db');
  closeConnection();
  await initializeDatabase();
  try {
    projectsDb.createProjectPath('C:/tmp/proj');
    projectAgentsDb.create({ projectId: projectsDb.getProjectPath('C:/tmp/proj')!.project_id, name: '1号员工', description: '', prompt: 'p', tools: null, model: null });
    // 锚:project_agents.provider_session_id 手工补( create 不含该字段)
    getConnection().prepare('UPDATE project_agents SET provider_session_id = ? WHERE name = ?').run('native-1', '1号员工');

    const renamed = seedWorkerSession({ providerSessionId: 'native-1', parentSessionId: 'root-x', deriveKind: 'manual', customName: null });
    const alreadyNamed = seedWorkerSession({ providerSessionId: 'native-1', parentSessionId: 'root-x', deriveKind: 'manual', customName: '手动命名' });
    const noAnchor = seedWorkerSession({ providerSessionId: 'native-404', parentSessionId: 'root-x', deriveKind: 'manual', customName: null });
    const notWorker = seedWorkerSession({ providerSessionId: 'native-2', parentSessionId: null, deriveKind: null, customName: null });

    migrateWorkerRosterNames();

    assert.equal(sessionsDb.getSessionById(renamed)?.custom_name, '1号员工', '锚命中的旧 worker 应改名');
    assert.equal(sessionsDb.getSessionById(alreadyNamed)?.custom_name, '手动命名', '已有名字不覆盖');
    assert.equal(sessionsDb.getSessionById(noAnchor)?.custom_name, null, '锚缺失保持 NULL');
    assert.equal(sessionsDb.getSessionById(notWorker)?.custom_name, null, '非 manual 派生不动');

    // 幂等:重跑不炸不变
    migrateWorkerRosterNames();
    assert.equal(sessionsDb.getSessionById(renamed)?.custom_name, '1号员工');
  } finally {
    closeConnection();
    if (previousDatabasePath === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previousDatabasePath;
    await rm(tempDirectory, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: 跑测试确认 FAIL（migrateWorkerRosterNames 不存在）**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/database/tests/req065b-migrations.test.ts`
Expected: FAIL — `SyntaxError: The requested module ... does not provide an export named 'migrateWorkerRosterNames'`

- [ ] **Step 3: 实现迁移函数**

在 `server/modules/database/migrations.ts` 中，`migrateSessionSearchToIncremental` 函数定义之前加：

```ts
// REQ-065b: 旧 worker 会话名一次性迁移。REQ-065 前 spawn 的 worker 会话没有
// custom_name(prompt 截断命名),用名册锚(provider_session_id)找回名册名。
// 幂等:有名字跳过;锚匹配不上的跳过(它们本来就是 prompt 截断名,不强改)。
const migrateWorkerRosterNames = (db: Database): void => {
  const candidates = db
    .prepare(
      `SELECT s.session_id, s.provider_session_id, s.project_path
       FROM sessions s
       JOIN project_agents a
         ON a.provider_session_id = s.provider_session_id
        AND a.project_id = (SELECT project_id FROM projects WHERE project_path = s.project_path LIMIT 1)
       WHERE s.custom_name IS NULL
         AND s.provider_session_id IS NOT NULL
         AND s.derive_kind = 'manual'
         AND s.parent_session_id IS NOT NULL`
    )
    .all() as Array<{ session_id: string; provider_session_id: string; project_path: string | null }>;
  for (const row of candidates) {
    const name = db
      .prepare('SELECT name FROM project_agents WHERE provider_session_id = ? LIMIT 1')
      .get(row.provider_session_id) as { name: string } | undefined;
    if (name?.name) {
      db.prepare('UPDATE sessions SET custom_name = ?, updated_at = updated_at WHERE session_id = ?').run(name.name, row.session_id);
    }
  }
};
```

在 `runMigrations` 末尾、`console.log('Database migrations completed successfully')` 之前加一行：

```ts
    migrateWorkerRosterNames(db);
```

并在文件顶部类型区确认 `Database` 类型已导入（文件头已有 `import type { Database } from 'better-sqlite3'` 同类导入——若没有则补）。

- [ ] **Step 4: 跑测试确认 PASS + 全量迁移回归**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/database/tests/req065b-migrations.test.ts server/modules/database/tests/session-provider-id-migration.test.ts`
Expected: 新测试 PASS，既有迁移测试 PASS（无回归）

- [ ] **Step 5: Commit**

```bash
git add server/modules/database/migrations.ts server/modules/database/tests/req065b-migrations.test.ts
git commit -m "feat(065b): 旧 worker 会话名册名迁移"
```

---

### Task 3: workerVisuals 纯函数（色块/状态点/聚合徽标）

**Files:**
- Create: `src/components/sidebar/view/subcomponents/workerVisuals.ts`
- Test: `src/components/sidebar/view/subcomponents/workerVisuals.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
// REQ-065b: worker 视觉纯函数——色块 hash/状态点语义/root 聚合徽标。
import assert from 'node:assert/strict';
import test from 'node:test';

import { workerColorIndex, rootAggregateBadge, type WorkerSummaryLite } from './workerVisuals.js';

test('色块索引:同名字恒定,异名分散(6 色板不塌缩)', () => {
  assert.equal(workerColorIndex('1号员工'), workerColorIndex('1号员工'));
  const distinct = new Set(['发', '媒', '巡', '1号员工', '2号员工', '3号员工', '4号员工', '5号员工'].map(workerColorIndex));
  assert.ok(distinct.size >= 3, `8 个名字至少落到 3 种颜色,实际 ${distinct.size}`);
  for (const name of ['a', 'b', '1号员工']) {
    const idx = workerColorIndex(name);
    assert.ok(idx >= 0 && idx < 6, '索引必须在 [0,6)');
  }
});

test('root 聚合徽标:running/queued 派生,全空返回 null', () => {
  const running: WorkerSummaryLite = { state: 'running', queued: 0 };
  const done: WorkerSummaryLite = { state: 'idle', queued: 0 };
  const queued: WorkerSummaryLite = { state: 'idle', queued: 2 };
  assert.deepEqual(rootAggregateBadge([]), null);
  assert.deepEqual(rootAggregateBadge([done, done]), null);
  assert.deepEqual(rootAggregateBadge([running, done, queued]), { runningCount: 1, pendingCount: 2 });
  assert.deepEqual(rootAggregateBadge([queued, queued]), { runningCount: 0, pendingCount: 2 });
});

test('状态点语义:running>queued>idle 三态映射', () => {
  // dotKind 在 workerVisuals 内:currentTask→running;queued>0→pending;否则 idle
  const { workerDotKind } = await import('./workerVisuals.js');
});
```

注意最后一个测试写成 async 不符合 node:test 顶层写法——直接改为同步导入：

```ts
import { workerColorIndex, workerDotKind, rootAggregateBadge, type WorkerSummaryLite } from './workerVisuals.js';

test('状态点语义:running>queued>idle 三态映射', () => {
  const running: WorkerSummaryLite = { state: 'running', queued: 0 };
  const queuedOnly: WorkerSummaryLite = { state: 'idle', queued: 3 };
  const idle: WorkerSummaryLite = { state: 'idle', queued: 0 };
  assert.equal(workerDotKind(running), 'running');
  assert.equal(workerDotKind(queuedOnly), 'pending');
  assert.equal(workerDotKind(idle), 'idle');
});
```

- [ ] **Step 2: 跑测试确认 FAIL（模块不存在）**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test src/components/sidebar/view/subcomponents/workerVisuals.test.ts`
Expected: FAIL — Cannot find module './workerVisuals.js'

- [ ] **Step 3: 实现纯函数模块**

新建 `src/components/sidebar/view/subcomponents/workerVisuals.ts`：

```ts
// REQ-065b: worker 树节点视觉语义(纯函数,便于单测)。
// 色块:名字 hash → 6 色板(借鉴星尘岗位彩色头像);状态点三态;root 聚合徽标。

export type WorkerSummaryLite = {
  /** 由 summary 派生:currentTask 存在 → running;否则 idle */
  state: 'running' | 'idle';
  queued: number;
};

/** 6 色板 tailwind 类(文本/背景分离由渲染层组合)——色值取自现有 workbench 语义色。 */
export const WORKER_COLOR_CLASSES = [
  'bg-orange-500',
  'bg-sky-500',
  'bg-emerald-500',
  'bg-violet-500',
  'bg-rose-500',
  'bg-amber-500',
] as const;

/** 确定性色块索引:名字 hash → [0,6)。跨刷新稳定。 */
export function workerColorIndex(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return hash % WORKER_COLOR_CLASSES.length;
}

/** 状态点三态:执行中 > 待处理 > 空闲。 */
export function workerDotKind(summary: WorkerSummaryLite): 'running' | 'pending' | 'idle' {
  if (summary.state === 'running') return 'running';
  if (summary.queued > 0) return 'pending';
  return 'idle';
}

/** root 聚合徽标:全部空闲返回 null(不渲染);否则 N 在跑 + M 待。 */
export function rootAggregateBadge(summaries: WorkerSummaryLite[]): { runningCount: number; pendingCount: number } | null {
  const runningCount = summaries.filter((s) => s.state === 'running').length;
  const pendingCount = summaries.reduce((acc, s) => acc + (s.queued > 0 ? 1 : 0), 0);
  if (runningCount === 0 && pendingCount === 0) return null;
  return { runningCount, pendingCount };
}
```

- [ ] **Step 4: 跑测试确认 PASS**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test src/components/sidebar/view/subcomponents/workerVisuals.test.ts`
Expected: 3 tests PASS

- [ ] **Step 5: Commit**

```bash
git add src/components/sidebar/view/subcomponents/workerVisuals.ts src/components/sidebar/view/subcomponents/workerVisuals.test.ts
git commit -m "feat(065b): worker 视觉纯函数(色块/状态点/聚合徽标)"
```

---

### Task 4: 批量 summary hook（WorkerTaskBadge 重构）

**Files:**
- Modify: `src/components/sidebar/view/subcomponents/WorkerTaskBadge.tsx`
- Test: `src/components/sidebar/view/subcomponents/workerVisuals.test.ts`（追加 hook 数据派生纯函数测试）

- [ ] **Step 1: 写失败测试（派生纯函数 summaryToLite）**

追加到 `workerVisuals.test.ts`：

```ts
import { summaryToLite } from './workerVisuals.js';

test('summaryToLite:单条 summary 派生 running/idle + queued', () => {
  assert.deepEqual(
    summaryToLite({ currentTask: null, lastTask: null, queuedMessages: 0 }),
    { state: 'idle', queued: 0 },
  );
  assert.deepEqual(
    summaryToLite({ currentTask: { message: 'x', startedAt: null, taskId: 't' }, lastTask: null, queuedMessages: 2 }),
    { state: 'running', queued: 2 },
  );
});
```

- [ ] **Step 2: 跑测试 FAIL**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test src/components/sidebar/view/subcomponents/workerVisuals.test.ts`
Expected: FAIL — summaryToLite 未导出

- [ ] **Step 3: workerVisuals.ts 补 summaryToLite + WorkerSummaryShape 类型**

```ts
/** 批量端点单条 summary 的最小形状(与 provider.routes.ts 返回一致)。 */
export type WorkerSummaryShape = {
  currentTask: { message: string; startedAt: string | null; taskId: string } | null;
  lastTask: { message: string; result: string | null; finishedAt: string | null; state: string } | null;
  queuedMessages: number;
};

/** 单条 summary → 视觉派生输入。 */
export function summaryToLite(summary: WorkerSummaryShape): WorkerSummaryLite {
  return {
    state: summary.currentTask ? 'running' : 'idle',
    queued: summary.queuedMessages,
  };
}
```

- [ ] **Step 4: 重构 WorkerTaskBadge.tsx——项目级批量 hook**

`WorkerTaskBadge.tsx` 全文替换为：

```tsx
// REQ-065b: 项目级批量 worker 摘要。「可见即拉」——每个项目树一次批量请求,
// 15s 轮询;替代 REQ-065 的逐节点单条拉取(N+1)。
import { useEffect, useState } from 'react';

import { authenticatedFetch } from '../../../../utils/api';
import type { WorkerSummaryShape } from './workerVisuals.js';

export type WorkerSummaryMap = Record<string, WorkerSummaryShape>;

const emptyMap: WorkerSummaryMap = {};

/**
 * 批量拉取 worker 摘要。workerIds 变化(增删 worker)即重拉;15s 轮询刷新状态。
 * workerIds 为空时直接返回空 map(不发请求)。
 */
export function useWorkerSummariesBatch(workerIds: string[], enabled: boolean): WorkerSummaryMap {
  const [summaries, setSummaries] = useState<WorkerSummaryMap>(emptyMap);
  const idsKey = workerIds.join(',');

  useEffect(() => {
    if (!enabled || !idsKey) {
      setSummaries(emptyMap);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const res = await authenticatedFetch(
          `/api/providers/sessions/worker-summaries?ids=${encodeURIComponent(idsKey)}`,
        );
        const body = (await res.json()) as { data?: { summaries: WorkerSummaryMap } };
        if (!cancelled && body.data?.summaries) setSummaries(body.data.summaries);
      } catch {
        // 网络失败保留上次数据(轮询会再试)
      }
    };
    void load();
    const timer = setInterval(load, 15_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [idsKey, enabled]);

  return summaries;
}

/** 一行式摘要文案:执行中 / 上次任务 / 无记录。(REQ-065 既有,签名不变) */
export function workerSummaryLine(summary: WorkerSummaryShape): string {
  if (summary.currentTask) {
    return `执行中:${summary.currentTask.message.slice(0, 40)}`;
  }
  if (summary.lastTask) {
    const verb =
      summary.lastTask.state === 'completed'
        ? '已完成'
        : summary.lastTask.state === 'failed'
          ? '失败'
          : '超时';
    return `上次${verb}:${summary.lastTask.message.slice(0, 30)}`;
  }
  return '暂无任务记录';
}
```

- [ ] **Step 5: 跑测试确认 PASS**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test src/components/sidebar/view/subcomponents/workerVisuals.test.ts`
Expected: 4 tests PASS

- [ ] **Step 6: Commit**

```bash
git add src/components/sidebar/view/subcomponents/WorkerTaskBadge.tsx src/components/sidebar/view/subcomponents/workerVisuals.ts src/components/sidebar/view/subcomponents/workerVisuals.test.ts
git commit -m "feat(065b): 项目级批量 worker 摘要 hook"
```

---

### Task 5: SidebarSessionItem 两行制渲染 + SidebarProjectSessions 接线

**Files:**
- Modify: `src/components/sidebar/view/subcomponents/SidebarProjectSessions.tsx`
- Modify: `src/components/sidebar/view/subcomponents/SidebarSessionItem.tsx`
- Modify: `src/i18n/locales/zh-CN/sidebar.json`、`src/i18n/locales/en/sidebar.json`
- Test: `src/components/sidebar/view/subcomponents/sessionTreeRender.test.ts`（追加断言）

- [ ] **Step 1: 写失败断言（source-pattern）**

追加到 `sessionTreeRender.test.ts`：

```ts
test('REQ-065b: 树级批量摘要 hook 必须在 SidebarProjectSessions 接线', () => {
  assert.match(source, /useWorkerSummariesBatch/);
});

test('REQ-065b: worker 两行制+色块头像+徽标槽位在 SidebarSessionItem 渲染', () => {
  const itemSource = readFileSync(new URL('./SidebarSessionItem.tsx', import.meta.url), 'utf8');
  assert.match(itemSource, /workerColorIndex/);
  assert.match(itemSource, /rootAggregateBadge/);
  assert.match(itemSource, /workerDotKind/);
});
```

- [ ] **Step 2: 跑测试确认 FAIL**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test src/components/sidebar/view/subcomponents/sessionTreeRender.test.ts`
Expected: FAIL — useWorkerSummariesBatch 未出现

- [ ] **Step 3: SidebarProjectSessions 接线批量 hook**

`SidebarProjectSessions.tsx`：

3a. import 区加：

```tsx
import { useWorkerSummariesBatch } from './WorkerTaskBadge';
import { summaryToLite, rootAggregateBadge } from './workerVisuals';
import type { WorkerSummaryShape } from './workerVisuals';
```

3b. `expandedSubtrees` state 之后加：

```tsx
  // REQ-065b: 可见 worker 的批量摘要(15s 轮询)。树 root 派生聚合徽标,
  // worker 行派生两行制摘要+状态点。
  const mainAgentSessionId = project.mainAgentSessionId ?? null;
  const workerIds = useMemo(
    () =>
      mainAgentSessionId
        ? sessions
            .filter((s) => !s.parentSessionId?.includes('dummy') && s.deriveKind === 'manual' && s.parentSessionId === mainAgentSessionId)
            .map((s) => s.id)
        : [],
    [sessions, mainAgentSessionId],
  );
  const summaries = useWorkerSummariesBatch(workerIds, isExpanded && workerIds.length > 0);
```

3c. `renderNode` 里给 `SidebarSessionItem` 传新 props（在 `t={t}` 之前）：

```tsx
          workerSummaries={summaries}
```

（单个 summary 的选取与渲染在 SidebarSessionItem 内做——map 整体下传，避免每行一个 props。）

- [ ] **Step 4: SidebarSessionItem 两行制渲染**

4a. import 区加：

```tsx
import { workerColorIndex, workerDotKind, rootAggregateBadge, summaryToLite, WORKER_COLOR_CLASSES } from './workerVisuals';
import type { WorkerSummaryShape } from './workerVisuals';
```

4b. props 类型加（`onForkSession?` 之后）：

```tsx
  // REQ-065b: 整树批量摘要 map(root 聚合徽标与 worker 行共用一次拉取)。
  workerSummaries?: Record<string, WorkerSummaryShape>;
```

4c. 组件参数解构加 `workerSummaries = {},`。

4d. **root 聚合徽标**——`isMainAgent` 定义之后加：

```tsx
  // REQ-065b: root 聚合徽标「N在跑·M待」——由整树 summary 派生。
  const rootBadge = useMemo(() => {
    if (!isMainAgent) return null;
    const childIds = new Set(
      // 同项目 manual 派生且 parent=自己 的 worker 集——从 project 树不可见时退化为空
      [],
    );
    void childIds;
    return null;
  }, [isMainAgent]);
```

**上面这个占位不对——聚合徽标需要 worker id 集，但 SessionItem 看不到整树。改从 props 传派生好的徽标**。回退 4d，改为：

4d'. `SidebarProjectSessions.tsx` 的 renderNode 传 props 改为：

```tsx
          workerSummaries={summaries}
          rootBadge={
            isRootNode
              ? rootAggregateBadge(workerIds.map((id) => summaries[id] ? summaryToLite(summaries[id]) : { state: 'idle' as const, queued: 0 }))
              : null
          }
```

其中 `isRootNode = mainAgentSessionId === session.id`（renderNode 作用域内可直接算）。`rootBadge` 类型在 SidebarSessionItem props：

```tsx
  rootBadge?: { runningCount: number; pendingCount: number } | null;
```

4e. **桌面渲染块**（`hidden md:block` 内，`<div className="flex min-w-0 flex-1 items-center gap-2">` 之前的外层 flex）整体替换为两行结构。找到桌面块里这一段：

```tsx
            <div className="flex w-full min-w-0 items-center gap-2">
              {/* Codex 会话行:单行标题 + 右侧状态(spinner/蓝点) */}
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <div className="min-w-0 flex-1 truncate text-sm text-foreground">{sessionView.sessionName}</div>
```

替换为：

```tsx
            <div className="flex w-full min-w-0 items-center gap-2">
              {/* REQ-065b: worker 岗位色块头像(普通会话保持 provider logo) */}
              {isWorker ? (
                <span
                  className={cn('flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white', WORKER_COLOR_CLASSES[workerColorIndex(sessionView.sessionName)])}
                  aria-hidden
                >
                  {sessionView.sessionName.slice(0, 1)}
                </span>
              ) : null}
              {/* 两行制容器(worker 两行;其余会话单行不变) */}
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-2">
                  <div className="min-w-0 flex-1 truncate text-sm text-foreground">{sessionView.sessionName}</div>
```

接着原 `isMainAgent && <Crown .../>` 行保留；原 `session.deriveKind === 'manual' && !isMainAgent` 的 Bot 徽标 span 整块替换为：

```tsx
                {isWorker && (
                  <>
                    {/* REQ-065b 状态点:running 蓝脉冲 / pending 琥珀 / idle 灰 */}
                    {(() => {
                      const summary = workerSummaries[session.id];
                      const kind = summary ? workerDotKind(summaryToLite(summary)) : 'idle';
                      return (
                        <span
                          className={cn(
                            'h-1.5 w-1.5 flex-shrink-0 rounded-full',
                            kind === 'running' && 'animate-pulse bg-workbench-info',
                            kind === 'pending' && 'bg-amber-500',
                            kind === 'idle' && 'bg-muted-foreground/40',
                          )}
                          aria-label={kind}
                        />
                      );
                    })()}
                  </>
                )}
```

然后原 `{isProcessing ? (spinner) : (<SessionTaskStatusBadge />)}` 与 compactSessionAge、Pin 部分保持不变——但仅在**非 worker**时渲染（worker 行的第二行空间被摘要占用，右侧徽标槽位代替）：

```tsx
                {!isWorker && (isProcessing ? (
                  <span className="flex-shrink0 ml-auto flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center">
                    <span className="h-3 w-3 animate-spin rounded-full border border-muted-foreground/30 border-t-muted-foreground" />
                  </span>
                ) : (
                  <SessionTaskStatusBadge status={taskStatus} />
                ))}
```

compactSessionAge span 同样包 `{!isWorker && ...}`（worker 行用摘要第二行代替年龄）。

在单行容器关闭后（`</div>` 关闭 flex min-w-0 items-center 那层）、两行容器 `</div>` 之前加 worker 第二行与徽标槽位：

```tsx
                {isWorker && (
                  <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
                    <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground/80" title={summary ? workerSummaryLine(summary) : undefined}>
                      {summary ? workerSummaryLine(summary) : t('sidebar.workerNoTasks', '暂无任务记录')}
                    </span>
                    {/* REQ-065b 徽标槽位:本期 queued 数顶替,REQ-066 后切 needs-you 数 */}
                    {summary && summary.queuedMessages > 0 && (
                      <span
                        className="flex h-4 min-w-4 flex-shrink-0 items-center justify-center rounded-full bg-amber-500/90 px-1 text-[10px] font-semibold text-white"
                        title={t('sidebar.queuedBadge', 'N 条消息排队中')}
                      >
                        {summary.queuedMessages}
                      </span>
                    )}
                  </div>
                )}
```

其中 `const summary = workerSummaries[session.id];` 提到组件体（isWorker 定义后）：

```tsx
  const workerSummary = workerSummaries[session.id];
```

（注意：原 `useWorkerSummary(...)` 调用整块删除——被批量 hook 替代。`useMemo` import 若缺失补上。）

4f. **root 聚合徽标渲染**——桌面块 Crown 行之后加：

```tsx
                {isMainAgent && rootBadge && (
                  <span
                    className="flex flex-shrink-0 items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary"
                    title={t('sidebar.rootAggregate', '员工执行状态聚合')}
                  >
                    {rootBadge.runningCount > 0 && <span>{rootBadge.runningCount}在跑</span>}
                    {rootBadge.pendingCount > 0 && <span>{rootBadge.pendingCount}待</span>}
                  </span>
                )}
```

4g. 移动端块（`md:hidden`）保持 REQ-065 现状不动（徽标/摘要为桌面增强；移动端窄行两行制会溢出）。

- [ ] **Step 5: i18n key**

`src/i18n/locales/zh-CN/sidebar.json` 的 `"tooltips"` 同级加新组（或并入既有对象，选 `"sidebar"` 键不存在则新增顶层 `"worker"` 组——**跟随文件既有结构**：该文件顶层键是 `app/sessions/tooltips/...`，加进 `"sessions"` 组最贴切）：

```json
    "workerNoTasks": "暂无任务记录",
    "queuedBadge": "N 条消息排队中",
    "rootAggregate": "员工执行状态聚合"
```

en 同步：

```json
    "workerNoTasks": "No task records yet",
    "queuedBadge": "N messages queued",
    "rootAggregate": "Worker execution aggregate"
```

注意组件里 `t('sidebar.workerNoTasks', ...)` 要与此对齐——统一改为 `t('sessions.workerNoTasks', ...)`（键路径 `sessions.workerNoTasks`）。

- [ ] **Step 6: 跑断言测试 + typecheck + 前端 build**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test src/components/sidebar/view/subcomponents/sessionTreeRender.test.ts && npx tsc --noEmit && npm run build 2>&1 | tail -5`
Expected: 断言 PASS；tsc 无错；build 成功

- [ ] **Step 7: Commit**

```bash
git add src/components/sidebar/view/subcomponents/SidebarProjectSessions.tsx src/components/sidebar/view/subcomponents/SidebarSessionItem.tsx src/components/sidebar/view/subcomponents/sessionTreeRender.test.ts src/i18n/locales/zh-CN/sidebar.json src/i18n/locales/en/sidebar.json
git commit -m "feat(065b): worker 两行制节点+root 聚合徽标+徽标槽位"
```

---

### Task 6: 移除「最近」区 + 归档入口迁移

**Files:**
- Modify: `src/components/sidebar/view/subcomponents/SidebarContent.tsx`
- Modify: `src/components/sidebar/hooks/useSidebarController.ts`
- Modify: `src/components/sidebar/view/Sidebar.tsx`
- Modify: `src/components/sidebar/view/subcomponents/sidebarModeChips.test.tsx`

- [ ] **Step 1: 断言反转（先红）**

`sidebarModeChips.test.tsx` 中「最近」分组沿用 FlatSessionRow 的测试（`「最近」分组沿用会话标签页的行交互...`）**整块删除**，替换为：

```tsx
test('REQ-065b 裁决:「最近」分组整体移除,树即唯一导航结构', () => {
  assert.doesNotMatch(contentSource, /projects\.recent/);
  assert.doesNotMatch(contentSource, /recentSessions\.length/);
});
```

（保留该文件里回收站相关断言——归档入口仍存在，只是换了位置。）

- [ ] **Step 2: 跑测试 FAIL（最近区还在）**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test src/components/sidebar/view/subcomponents/sidebarModeChips.test.tsx`
Expected: FAIL — 仍匹配 recentSessions

- [ ] **Step 3: 删除 SidebarContent 最近区块**

删除 `SidebarContent.tsx` 968-1018 行整块（`{/* Codex「最近」分组...` 注释到该条件块的闭合 `)}`）。同时：
3a. props 里 `recentSessions?: RecentSessionItem[]` 与解构默认值删除；`RecentSessionItem` 类型 import 若仅此用则删。
3b. `FlatSessionRow` 若仅最近区使用则连定义一起删（先全文搜索确认无其他引用）。
3c. **归档入口迁移**——最近区标题行的 Archive 按钮承担着「归档会话入口」。把它移到项目列表区：找到 `SidebarProjectList` 渲染处（`<SidebarProjectList {...projectListProps} />`），在其上方标题行（项目区头部，若 SidebarHeader 已有工具行则并入）加归档按钮：

```tsx
          <div className="flex items-center justify-between px-3 pb-1">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground/60">
              {t('projects.title', 'Projects')}
            </div>
            <button
              type="button"
              onClick={() => onSearchModeChange('archived')}
              aria-label={t('search.archiveOnlyTooltip', 'Archive only')}
              title={t('search.archiveOnlyTooltip', 'Archive only')}
              className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground/60 transition-colors hover:bg-accent/70 hover:text-foreground"
            >
              <Archive className="h-3.5 w-3.5" />
            </button>
          </div>
```

（若项目区已有标题行结构，就把 Archive 按钮并入现有行，不新造一行——实施时以 SidebarContent 实际结构为准，原则：`onSearchModeChange('archived')` 入口必须保留且可见。）

- [ ] **Step 4: 删 useSidebarController 的 recentSessions fetch**

删除 219-232 行的 `authenticatedFetch('/api/projects/recent-sessions...')` effect 整块、189 行 `const [recentSessions, setRecentSessions] = useState...`、1055 行返回对象里的 `recentSessions,`。`RecentSessionItem` 类型 import 一并清理。

- [ ] **Step 5: 删 Sidebar.tsx 的 recentSessions 传递**

删除 322 行 `recentSessions={recentSessions}` 与 73 行解构中的 `recentSessions,`。

- [ ] **Step 6: 验证 + typecheck + build**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test src/components/sidebar/view/subcomponents/sidebarModeChips.test.tsx src/components/sidebar/view/subcomponents/sessionTreeRender.test.ts && npx tsc --noEmit && npm run build 2>&1 | tail -5`
Expected: 测试 PASS；tsc 无错；build 成功

- [ ] **Step 7: Commit**

```bash
git add -A src/components/sidebar src/i18n
git commit -m "feat(065b): 移除最近区,归档入口迁至项目区标题"
```

---

### Task 7: 全量回归 + 手工验收清单

**Files:** 无新改动（验证任务）

- [ ] **Step 1: 全量测试**

Run: `npm run test 2>&1 | tail -8`
Expected: 全绿（既有 560+ 全过 + 本需求新增 ~8 个）

- [ ] **Step 2: typecheck + build + diff --check（验收预检三件套）**

Run: `npm run typecheck && npm run build && git diff --check`
Expected: 全过

- [ ] **Step 3: 手工冒烟（dev server + 真实树）**

1. `npm run server:dev`（非监听模式，3001）+ `npm run dev`（前端）
2. content 项目展开：你好(👑+聚合徽标) → 1号员工（色块头像+两行+状态点+摘要）
3. 通过大管家派一个真任务给 1号员工 → ≤15s 内节点第二行变「执行中:…」、状态点蓝脉冲、root 徽标出现「1在跑」
4. 任务完成 → 摘要切「上次已完成:…」、root 徽标消失（全空闲）
5. 给 busy worker 再发一条 → 徽标槽位出现「1」
6. 刷新页面 → 色块颜色不变（hash 稳定）
7. 普通会话行（产品迭代讨论）与改造前一致（provider logo 单行+状态徽标）
8. 侧边栏无「最近」区；归档入口在项目区标题行可点，归档面板可达

- [ ] **Step 4: Commit（如有微调）+ 汇报**

```bash
git add -A && git commit -m "chore(065b): 冒烟微调" || true
```

---

## Self-Review 记录

- **Spec 覆盖**：9 条验收 → T1(批量端点)+T2(迁移)+T3/T4(色块/派生/hook)+T5(两行制/聚合徽标/徽标槽位/状态点)+T6(最近区移除)全覆盖；验收 6（queued 徽标显隐）在 T5 渲染逻辑+T7 冒烟 5 覆盖。
- **类型一致性**：`WorkerSummaryShape`（workerVisuals.ts 定义，端点/共享）↔ `useWorkerSummariesBatch` 返回 `WorkerSummaryMap`；`rootBadge` props 类型与 `rootAggregateBadge` 返回一致。
- **已知实施注意**：T5 Step 4d 占位写法在计划里明确标注「回退改 props 下传」——实施者直接用 4d' 方案，不要照抄 4d 占位代码。
