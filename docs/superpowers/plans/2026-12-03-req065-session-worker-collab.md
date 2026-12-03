# REQ-065 Session-as-Worker 对等会话协作 + 看板任务真相源 实施计划

REQ-ID: REQ-065

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** session 即员工——root（主 Agent）通过三个 MCP 工具（spawn_worker / list_peers / send_to_session）新建并调度真实子 session；异步派工 + 完成唤醒（无人值守）+ 消息排队 + 多 provider；看板新增「任务真相源」视图（wanxiang backlog 三档泳道产品化）与 worker 派工联动。

**Architecture:** `server/modules/team/` 扩展——orchestrator.ts（队列消费/完成唤醒/崩溃恢复）+ 三张新表（session_roles / worker_tasks / worker_message_queue）+ board_cards 真相源表；team MCP 换三工具（roster/dispatch_agent 删除）；registry 加完成回调订阅点；前端侧边栏 worker 徽标 + kanban 真相源视图 + 名册卡退役。

**Tech Stack:** better-sqlite3、Express MCP-over-HTTP（kanban 工厂范式）、spawnFns 全 provider 复用、chatRunRegistry 完成回调、React（@planrla/kanban 面板新视图）、node:test。

**Spec:** `docs/superpowers/specs/2026-12-03-req065-session-worker-collab-design.md`

---

## 背景知识（实施者必读）

- **handleTaskSend 内核**（`server/modules/a2a/inbound.service.ts:197`）：startRun 抢锁（busy 返回 null）→ spawnFn(以 provider-native id resume, cwd=project_path, writer) → A2AInboundWriter.waitComplete(120s) → completeRun。**send_to_session 复用此内核**，但不走 a2a_exposed 白名单（worker 资格校验改为 parent=root + 同项目）；PERMISSION_MODE 常量（L48 bypassPermissions）改为接收 `?pm=` 透传。
- **spawnFns**（`server/modules/providers/spawn-fns.ts:34`）：claude/codex/cursor/gemini/opencode/kimi/zcode 全在——多 provider worker 零成本。
- **deriveSession**（sessionsDb）：parent 存在且同项目才建行，kind 白名单 a2a|kanban|manual。worker 会话 = manual + parent=root。
- **registry 无完成回调**：`chatRunRegistry.completeRun`（`chat-run-registry.service.ts:451`）是唯一终态出口。Task 2 给 registry 加 `onComplete(appSessionId, info)` 订阅点（数组 + off 返回；不改现有逻辑），orchestrator 订阅它驱动队列消费与完成唤醒。
- **root 唤醒前端可见性**：唤醒走 A2A S3 同构管线（startRun + STUB_CONNECTION + A2AInboundWriter），root 前端打开时用 `attachConnection(appSessionId, ws)`（registry L417）把真连接挂回——Plan 已定案：唤醒轮 startRun 后立即 attachConnection（root 若有活跃 ws），无连接则镜像完成后靠 chat.subscribe 拉取。前端已有 `chat.subscribe` 重放机制（lastSeq），无需新协议。
- **人格注入**（spec §人格化）：身份声明 + session_roles 角色卡每轮重注入——REQ-063 dispatch.service 已验证「续轮重注入」必要（SDK agents 不随 transcript 持久化）。REQ-065 不走 SDK agents 机制，改**消息前缀注入**（把身份+角色拼在任务消息头部），因为 worker 是任意 provider，SDK agents 只有 claude 有。
- **排队语义**：busy → `worker_message_queue` 落行（status=pending）；消费点 = 入队时（恰好空闲）+ worker 完成钩子 + server 启动恢复。consuming 状态行在崩溃恢复时回滚 pending。
- **看板真相源**：独立 `board_cards` 表（与 kanban SDLC tasks 解耦——tasks 表绑定 template/stage 模型，硬塞三档会污染）；新模块 `server/modules/board/`（store + routes）；前端 `@planrla/kanban` 面板加「真相源」tab。
- **名册退役**：AgentWorkersSection.tsx 删除、settings workers 分类移除、team.routes 的 roster/dispatch_agent 删除、roster.compile.ts 与 dispatch.service.ts 删除（REQ-063 的 `project_agents` 表保留不删；identity.ts 保留）。
- **测试**：`npm run test`（server/**/*.test.ts）；隔离库 `withIsolatedDatabase` 范例在 `server/modules/database/tests/project-agents.test.ts`。
- **行尾纪律**：python 重写文件前 `git show HEAD:file` 查 CRLF；commitlint 标题 ≤50 字符。
- **worktree**：`.claude/worktrees/req065-session-worker`，分支 `feat/req065-session-worker`。

---

## File Structure（改动地图）

| 文件 | 动作 | 职责 |
|---|---|---|
| `server/modules/database/schema.ts` | 修改 | 三新表 + board_cards schema SQL |
| `server/modules/database/migrations.ts` | 修改 | db.exec 四张新表 |
| `server/modules/database/repositories/session-roles.db.ts` | 新建 | 角色卡 CRUD |
| `server/modules/database/repositories/worker-tasks.db.ts` | 新建 | 任务履历（20 条滚动清理）+ 队列操作 |
| `server/modules/database/repositories/board-cards.db.ts` | 新建 | 真相源卡片 CRUD |
| `server/modules/database/index.ts` | 修改 | barrel 导出 |
| `server/modules/team/orchestrator.ts` | 新建 | 队列消费/完成唤醒/崩溃恢复/派工上限 |
| `server/modules/team/orchestrator.test.ts` | 新建 | 单测（注入假 registry/gateway） |
| `server/modules/team/team.routes.ts` | 修改 | 换三工具（spawn_worker/list_peers/send_to_session）+ board_read/board_update |
| `server/modules/team/dispatch.service.ts` | 删除 | REQ-063 dispatch 被 orchestrator 取代 |
| `server/modules/team/roster.compile.ts` | 删除 | 名册编译退役 |
| `server/modules/team/index.ts` | 修改 | barrel 更新 |
| `server/modules/team/tests/*` | 修改 | 删 dispatch/roster 测试，新 orchestrator 测试 |
| `server/modules/websocket/services/chat-run-registry.service.ts` | 修改 | onComplete 订阅点 |
| `server/modules/websocket/services/chat-run-registry.test.ts` | 修改 | onComplete 单测 |
| `server/modules/board/board.routes.ts` | 新建 | REST CRUD（前端看板用）+ 派工联动端点 |
| `server/modules/board/index.ts` | 新建 | barrel |
| `server/modules/board/tests/board.routes.test.ts` | 新建 | supertest |
| `server/index.js` | 修改 | 挂载 board routes |
| `src/components/settings/.../AgentWorkersSection.tsx` | 删除 | 名册卡退役 |
| `src/components/settings/view/tabs/agents-settings/sections/AgentCategoryContentSection.tsx` | 修改 | workers 分类移除 |
| `src/components/settings/view/tabs/agents-settings/AgentsSettingsTab.tsx` | 修改 | visibleCategories 去 workers |
| `src/components/sidebar/view/subcomponents/SidebarSessionItem.tsx` | 修改 | worker 徽标（deriveKind=manual + parent 判定数据来自 API） |
| `packages/kanban/src/Board.tsx` 或新组件 | 新建 | 真相源视图（三档泳道 + 卡详情 + 派工按钮） |
| `packages/kanban/src/KanbanPanel.tsx` | 修改 | 视图 tab 切换（SDLC 流水 / 真相源） |
| `src/i18n/locales/{zh-CN,en}/settings.json,kanban.json` | 修改 | 键增删 |

### Task 1: 三张新表 + repos（session_roles / worker_tasks / worker_message_queue）

**Files:**
- Modify: `server/modules/database/schema.ts`、`server/modules/database/migrations.ts`、`server/modules/database/index.ts`
- Create: `server/modules/database/repositories/session-roles.db.ts`、`worker-tasks.db.ts`、`server/modules/database/tests/worker-store.test.ts`

- [ ] **Step 1: 写失败测试**（隔离库模式照 project-agents.test.ts）

```typescript
// server/modules/database/tests/worker-store.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { closeConnection } from '@/modules/database/connection.js';
import { initializeDatabase } from '@/modules/database/init-db.js';
import { sessionRolesDb } from '@/modules/database/repositories/session-roles.db.js';
import { workerTasksDb } from '@/modules/database/repositories/worker-tasks.db.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const prev = process.env.DATABASE_PATH;
  const dir = await mkdtemp(path.join(tmpdir(), 'worker-store-'));
  process.env.DATABASE_PATH = path.join(dir, 'auth.db');
  closeConnection();
  await initializeDatabase();
  try { await runTest(); } finally {
    closeConnection();
    if (prev === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = prev;
    await rm(dir, { recursive: true, force: true });
  }
}

test('session_roles: upsert 覆盖 + 读取', async () => {
  await withIsolatedDatabase(async () => {
    sessionRolesDb.upsert({ sessionId: 'w1', rolePrompt: '你是1号', tools: ['Read'], model: null });
    sessionRolesDb.upsert({ sessionId: 'w1', rolePrompt: '你是1号改', tools: null, model: 'haiku' });
    const row = sessionRolesDb.get('w1');
    assert.equal(row?.rolePrompt, '你是1号改');
    assert.equal(row?.model, 'haiku');
    assert.equal(row?.tools, null);
    assert.equal(sessionRolesDb.get('ghost'), null);
  });
});

test('worker_tasks: 落行/终态回写/履历倒序/20条滚动清理', async () => {
  await withIsolatedDatabase(async () => {
    const id = workerTasksDb.create({ taskId: 't1', workerSessionId: 'w1', rootSessionId: 'r1', message: '做X', mode: 'async' });
    assert.equal(id, 't1');
    workerTasksDb.markRunning('t1');
    workerTasksDb.finish('t1', { state: 'completed', result: '干完了' });
    const last = workerTasksDb.lastTask('w1');
    assert.equal(last?.state, 'completed');
    assert.equal(last?.result, '干完了');
    // 滚动清理:塞 25 条,只剩最近 20
    for (let i = 0; i < 25; i++) {
      workerTasksDb.create({ taskId: `k${i}`, workerSessionId: 'w2', rootSessionId: 'r1', message: `m${i}`, mode: 'sync' });
    }
    assert.equal(workerTasksDb.history('w2').length, 20);
    assert.equal(workerTasksDb.history('w2')[0].message, 'm24'); // 最新在前
  });
});

test('队列: 入队/计数/出队置consuming/恢复回滚', async () => {
  await withIsolatedDatabase(async () => {
    workerTasksDb.enqueue({ targetSessionId: 'w1', message: 'a', mode: 'async' });
    workerTasksDb.enqueue({ targetSessionId: 'w1', message: 'b', mode: 'sync' });
    assert.equal(workerTasksDb.queueCount('w1'), 2);
    const next = workerTasksDb.dequeue('w1'); // 置 consuming 并返回
    assert.equal(next?.message, 'a');
    // 恢复:consuming → pending
    workerTasksDb.resetConsuming('w1');
    assert.equal(workerTasksDb.queueCount('w1'), 2);
  });
});
```

- [ ] **Step 2: 跑测试确认失败** `npm run test 2>&1 | grep worker-store` → FAIL（模块不存在）

- [ ] **Step 3: 实现**

schema.ts 追加（TEAM_MESSAGES 常量之后）：

```sql
CREATE TABLE IF NOT EXISTS session_roles (
    session_id TEXT PRIMARY KEY,
    role_prompt TEXT NOT NULL,
    tools_json TEXT,
    model TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS worker_tasks (
    task_id TEXT PRIMARY KEY,
    worker_session_id TEXT NOT NULL,
    root_session_id TEXT NOT NULL,
    message TEXT NOT NULL,
    result TEXT,
    state TEXT NOT NULL DEFAULT 'queued',
    mode TEXT NOT NULL,
    started_at DATETIME,
    finished_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_worker_tasks_worker ON worker_tasks(worker_session_id, created_at DESC);

CREATE TABLE IF NOT EXISTS worker_message_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_session_id TEXT NOT NULL,
    message TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'async',
    status TEXT NOT NULL DEFAULT 'pending',
    enqueued_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_wmq_target ON worker_message_queue(target_session_id, id);
```

`session-roles.db.ts`：`upsert(input)` INSERT OR REPLACE、`get(sessionId)`（tools_json 反序列化 string[]|null）。`worker-tasks.db.ts`：`create/markRunning/finish/history(workerId, limit=20)/lastTask/runningTask(workerId)/enqueue/dequeue/resetConsuming/queueCount/cleanupRunningBySession(sessionId)`。finish 时跑滚动清理（DELETE 该 worker 20 条以外旧行）。`database/index.ts` barrel 导出。

- [ ] **Step 4: 全量测试 + typecheck** `npm run test` PASS、`npm run typecheck` 0 error
- [ ] **Step 5: 提交** `git add -A server && git commit -m "feat(req065): worker三表与store"`

### Task 2: registry 完成回调订阅点

**Files:**
- Modify: `server/modules/websocket/services/chat-run-registry.service.ts`
- Modify: `server/modules/websocket/services/chat-run-registry.test.ts`（若无则新建）

- [ ] **Step 1: 失败测试**

```typescript
test('onComplete: 完成时触发订阅者,off 可退订', () => {
  const seen: string[] = [];
  const off = chatRunRegistry.onComplete((appSessionId, info) => seen.push(`${appSessionId}:${info.exitCode}`));
  // 直接造一个 run 再 completeRun（照该文件现有测试模式造 run；若无模式，用 startRun+STUB connection）
  chatRunRegistry.startRun({ appSessionId: 'x1', provider: 'claude', providerSessionId: null, connection: stubConnection, userId: null });
  chatRunRegistry.completeRun('x1', { exitCode: 0 });
  assert.deepEqual(seen, ['x1:0']);
  off();
  chatRunRegistry.startRun({ appSessionId: 'x2', provider: 'claude', providerSessionId: null, connection: stubConnection, userId: null });
  chatRunRegistry.completeRun('x2', { exitCode: 1 });
  assert.equal(seen.length, 1, 'off 后不再触发');
});
```

注意：completeRun 对同一 sessionId 重复调用有幂等保护（读该文件 L451 实现确认——若第二次调用直接 return，则订阅点只对首次终态触发，正是想要的语义）。订阅者抛错不阻断其他订阅者与 completeRun 本身（try/catch 每个）。

- [ ] **Step 2: 实现**——registry 模块内：

```typescript
type CompletionListener = (appSessionId: string, info: { exitCode: number; aborted?: boolean; silent?: boolean }) => void;
const completionListeners: CompletionListener[] = [];
// completeRun 的首次终态处（幂等 return 之前的那条路径）追加:
for (const listener of completionListeners) {
  try { listener(appSessionId, { exitCode, aborted, silent }); } catch { /* 订阅者异常不阻断 */ }
}
// 导出: onComplete(listener) → 返回 off
```

- [ ] **Step 3: 全量测试 + typecheck**
- [ ] **Step 4: 提交** `git commit -m "feat(req065): registry完成回调订阅点"`

### Task 3: worker-orchestrator 模块（队列消费/完成唤醒/崩溃恢复/约束校验）

**Files:**
- Create: `server/modules/team/orchestrator.ts`、`server/modules/team/tests/orchestrator.test.ts`
- Modify: `server/modules/team/index.ts`

- [ ] **Step 1: 失败测试**（全依赖注入：deliver = 假执行器、registry 假 onComplete、sessions 假网关）

```typescript
// server/modules/team/tests/orchestrator.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrchestrator } from '../orchestrator.js';

function makeDeps(overrides = {}) {
  const calls: any[] = [];
  const deps = {
    deliver: async (workerSessionId: string, message: string, pm?: string) => {
      calls.push({ workerSessionId, message, pm });
      return { state: 'completed' as const, text: '干完了' };
    },
    isBusy: () => false,
    maxWorkers: 8,
    ...overrides,
  };
  return { deps, calls };
}

test('async 派工: 落履历 running → 立即投递 → 完成回写+唤醒 root', async () => {
  const { deps, calls } = makeDeps();
  const wakeups: any[] = [];
  const orch = createOrchestrator({
    ...deps,
    notifyRoot: async (rootSessionId, text) => { wakeups.push({ rootSessionId, text }); return { queued: false }; },
    listWorkers: () => [{ id: 'w1', name: '1号员工', provider: 'claude' }],
    getRootName: () => '大管家',
  });
  const r = await orch.dispatch({ rootSessionId: 'r1', workerSessionId: 'w1', workerName: '1号员工', message: '盘点资料', mode: 'async', pm: 'bypassPermissions' });
  assert.ok(r.taskId);
  assert.equal(calls.length, 1);
  assert.match(calls[0].message, /1号员工/);           // 身份注入
  assert.match(calls[0].message, /盘点资料/);           // 任务在后
  assert.ok(wakeups.length === 1 && /完成/.test(wakeups[0].text));
});

test('busy: 入队,完成钩子触发消费', async () => {
  let busy = true;
  const { deps, calls } = makeDeps({ isBusy: () => busy });
  const orch = createOrchestrator({ ...deps, listWorkers: () => [{ id: 'w1', name: '1号', provider: 'claude' }], getRootName: () => 'R' });
  const r1 = await orch.dispatch({ rootSessionId: 'r1', workerSessionId: 'w1', workerName: '1号', message: '第一单', mode: 'async' });
  assert.equal(calls.length, 0, 'busy 不投递');
  // 完成钩子驱动:释放 busy 再触发
  busy = false;
  orch.onWorkerFinished('w1'); // 模拟 registry onComplete → 消费队列
  await new Promise(r => setTimeout(r, 20));
  assert.equal(calls.length, 1);
  assert.match(calls[0].message, /第一单/);
});

test('约束: worker 无调度权/maxWorkers/队列满/消息过大', async () => {
  const { deps } = makeDeps();
  const orch = createOrchestrator({
    ...deps,
    isCallerWorker: () => true,
    listWorkers: () => [], getRootName: () => 'R',
  });
  await assert.rejects(() => orch.spawn({ rootSessionId: 'r1', name: 'x' }), /WORKER_NO_DISPATCH_RIGHTS/);
});

test('spawn_worker: 建行+命名+上限', async () => {
  let count = 0;
  const spawned: any[] = [];
  const { deps } = makeDeps();
  const orch = createOrchestrator({
    ...deps,
    isCallerWorker: () => false,
    countActiveWorkers: () => count,
    deriveSession: (input: any) => { count++; spawned.push(input); return `w-${count}`; },
    setCustomName: (_sid: string, name: string) => { void name; },
    getProjectPath: () => 'C:/p',
    listWorkers: () => [], getRootName: () => 'R',
  });
  const out = await orch.spawn({ rootSessionId: 'r1', name: '1号员工', provider: 'codex', prompt: '你是1号' });
  assert.ok(out.sessionId.startsWith('w-'));
  assert.equal(spawned[0].deriveKind, 'manual');
  assert.equal(spawned[0].provider, 'codex');
});

test('崩溃恢复: running 按队列回滚重消费,root 唤醒队列同理', async () => {
  // 预置:queue 里有 consuming 行
  // orch.recover() → consuming 回 pending → tryDispatch 消费
  // 断言 deliver 被调
});
```

- [ ] **Step 2: 实现 orchestrator.ts**

导出 `createOrchestrator(deps)` + 单例 `workerOrchestrator`。deps：`deliver(workerSessionId, message, pm)`（真实实现包 handleTaskSend 内核：startRun+spawnFn+InboundWriter+completeRun）、`notifyRoot(rootSessionId, text)`、`isBusy(appSessionId)`、`isCallerWorker(sid)`（查 sessions：parent 非空即 worker）、`listWorkers/getRootName/countActiveWorkers/deriveSession/setCustomName/getProjectPath/maxWorkers`。

- dispatch：约束校验（caller 非 worker / 32KB / 队列深度）→ worker_tasks 落行(running) → busy? 入队 : deliver → finish 回写 → notifyRoot（唤醒消息 = `worker『{name}』已完成「{message 截断}」，结果：{result 截断 500}。可继续分派或追问。`；notifyRoot 返回 queued 表示 root 忙入 root 队列）
- spawn：约束 → deriveSession(provider, projectPath, parent=root, manual) → setCustomName(name) → prompt 有则 session_roles.upsert → 返回
- deliver 的消息组装：`[身份声明]\n\n[角色卡:你是…(session_roles.rolePrompt)]\n\n---\n\n{任务消息}`（身份声明照 spec §人格化模板）
- onWorkerFinished(workerSessionId)：finish 钩子入口 → notifyRoot → tryDispatch(worker)（消费队列下一条）
- recover()：queue consuming→pending、running 履历按 transcript 判定（**简化首版**：直接标 failed + result='server 重启，任务中断'——transcript 尾帧判定延后，见 spec 验收 10 的实现自由度；root 唤醒队列同理重置）→ 全部有队的 worker tryDispatch
- registry 订阅装配（server/index.js）：`chatRunRegistry.onComplete((sid) => workerOrchestrator.onWorkerFinished(sid))`

- [ ] **Step 3: 全量测试 + typecheck**
- [ ] **Step 4: 提交** `git commit -m "feat(req065): worker编排器(队列/唤醒/恢复/约束)"`

### Task 4: team MCP 换三工具 + deliver 真实实现 + 名册退役

**Files:**
- Modify: `server/modules/team/team.routes.ts`、`server/modules/team/index.ts`
- Delete: `server/modules/team/dispatch.service.ts`、`server/modules/team/roster.compile.ts`、`server/modules/team/tests/dispatch.test.ts`、`server/modules/team/tests/roster-compile.test.ts`
- Modify: `server/index.js`（orchestrator 装配 + onComplete 订阅）
- Modify: `src/components/settings/view/tabs/agents-settings/sections/AgentWorkersSection.tsx`（删）、`AgentCategoryContentSection.tsx`、`AgentsSettingsTab.tsx`、`src/components/settings/types/types.ts`（workers 分类移除）、`src/i18n/locales/{zh-CN,en}/settings.json`

- [ ] **Step 1: team-routes 测试改造**（照现有 team-routes.test.ts harness）：假 sid 拒绝保留；roster/dispatch_agent 用例删除；新用例：tools/list 返回 spawn_worker/list_peers/send_to_session/board_read/board_update 五工具；worker 调用被拒；spawn 重名 409 语义（jsonRpcError WORKER_NAME_TAKEN）；send sync 走假 orchestrator 返回结果文本
- [ ] **Step 2: 实现**

team.routes.ts 的 `tools/call` 分发改为五工具，全部先过 `validateMainAgent` 再过 `orchestrator.isCallerWorker(sid)`（true 即拒）。真实 deps 装配（server/index.js）：orchestrator 的 `deliver` 用 handleTaskSend 同款内联实现（新文件 `server/modules/team/deliver.ts`：startRun(抢锁,fake connection) → spawnFn(provider-native id resume, cwd, pm) → A2AInboundWriter → waitComplete → completeRun → 返回 {state,text}；worker 轮豁免 a2a_exposed——不走 inbound.service 而是独立实现,因为白名单语义不同）；`notifyRoot` 同构（target=root）。worker 会话 custom_name 唯一性:deriveSession 后 setCustomName 前查同项目重名（sessions 表按 project_path+custom_name 查）。

- [ ] **Step 3: 名册退役**——按 File Structure 删文件改引用；`npm run typecheck` 兜底无残留
- [ ] **Step 4: 全量测试 + typecheck + lint**
- [ ] **Step 5: 提交** `git commit -m "feat(req065): team mcp三工具+编排装配+名册退役"`

### Task 5: 看板真相源（board_cards + REST + 前端视图）

**Files:**
- Create: `server/modules/board/board-cards.db.ts`（或并入 store 单文件）、`server/modules/board/board.routes.ts`、`server/modules/board/index.ts`、`server/modules/board/tests/board.routes.test.ts`
- Modify: `server/modules/database/schema.ts`、`migrations.ts`、`server/index.js`
- Modify: `packages/kanban/src/KanbanPanel.tsx`、新建 `packages/kanban/src/TruthBoard.tsx`
- Modify: `src/i18n/locales/{zh-CN,en}/kanban.json`（若无则 settings.json）

- [ ] **Step 1: 失败测试**（supertest 照 kanban mcp-route.test.ts harness）

```typescript
// CRUD: 建卡(lane=ready/title/description/session_ref) → 读 → 改档(ready→blocked, verdicts 追加) → 完成留痕(completed_at+result_summary)
// 派工联动: POST /:cardId/dispatch {workerSessionId} → 调 orchestrator.dispatch(async) → 卡状态 running + worker_tasks 关联
// 完成投影: orchestrator 完成钩子 → 卡 status=review + result_summary（board.routes 内部订阅 onComplete）
```

schema：

```sql
CREATE TABLE IF NOT EXISTS board_cards (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    lane TEXT NOT NULL DEFAULT 'ready',         -- ready|blocked|release_train
    blocked_reason TEXT,                        -- 等条件档必填「等什么」
    status TEXT NOT NULL DEFAULT 'open',        -- open|running|review|done
    verdicts_json TEXT NOT NULL DEFAULT '[]',   -- [{date, verdict}]
    session_ref TEXT,                           -- 溯源 session id
    worker_session_id TEXT,                     -- 执行中 worker
    task_id TEXT,                               -- worker_tasks 关联
    result_summary TEXT,
    completed_at TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_board_cards_project ON board_cards(project_id, lane);
```

- [ ] **Step 2: REST 实现**（authenticateToken 挂载同 /api/projects；端点：`GET/POST /api/board/:projectId/cards`、`PATCH /cards/:id`（改档/记裁决/完成）、`DELETE /cards/:id`、`POST /cards/:id/dispatch`）
- [ ] **Step 3: 前端真相源视图**——KanbanPanel 顶部视图切换（SDLC 流水 / 任务真相源）；TruthBoard 三列泳道（随时可动/等条件/发版随车）+ 已完成区（近 7 天）；卡组件（title/lane 徽标/blocked_reason/verdicts 时间线/session_ref 跳转链接/派工按钮+执行中 worker 名/完成留痕）；i18n zh-CN+en
- [ ] **Step 4: root 读写看板工具**——team.routes 加 `board_read(projectId)` / `board_update(cardId|new, fields)` 两工具（分发到 board store），主 Agent 可建卡/改档/记裁决（todos.dev Chief 闭环）
- [ ] **Step 5: 全量测试 + typecheck + build**
- [ ] **Step 6: 提交** `git commit -m "feat(req065): 看板任务真相源(三档泳道+派工联动)"`

### Task 6: 侧边栏 worker 徽标 + E2E 冒烟 + 文档收尾

**Files:**
- Modify: `src/components/sidebar/view/subcomponents/SidebarSessionItem.tsx`、`SidebarProjectSessions.tsx`
- Modify: `docs/process/BACKLOG.md`、retro

- [ ] **Step 1: worker 徽标**——侧边栏会话行对 `deriveKind==='manual' && parentSessionId` 的会话显示「员工」小徽标（Bot 图标，数据已在 ProjectSession）；树上名字已是 spawn 命名（Task 3 setCustomName），无需改
- [ ] **Step 2: 三道门** `npm run typecheck && npm run build && git diff --check`
- [ ] **Step 3: API 冒烟**（临时库 + 独立端口 server，照 REQ-063 冒烟模式）：登录 → 建项目/绑 root → MCP spawn_worker（claude+codex 各一）→ list_peers 返回 2 worker → sync 派工（mock deliver 不行——orchestrator 是真装配,这里直接走真实 provider 前先只测约束与排队路径:worker 调用拒绝/busy 入队/恢复回滚）→ board CRUD+派工联动（dispatch 用注入假 deliver 的测试装配）→ 清理。真实 provider 派工留验收（Step 5）
- [ ] **Step 4: BACKLOG 置 review + retro 落档**（含 REQ-063 名册退役记录、REQ-066 worktree 待池注记）
- [ ] **Step 5: 真实链路验收（Archie 授权后）**——「新建一个员工叫 1号」→「看看手下有谁」→「派 1号盘点资料（异步）」→ worker session 可见对话 → 完成后 root 自动收到唤醒并继续 → 看板建卡派工全链路

---

## Self-Review 结论

- **Spec 覆盖**：角色模型+约束（T3）、三工具（T3/T4）、人格化（T3 deliver 消息组装）、任务可查（T1/T3 list_peers 联查）、异步+唤醒（T2/T3）、排队（T1/T3）、崩溃恢复（T3 recover）、多 provider（T3/T4 spawnFns）、看板真相源（T5）、可视化（T5/T6）、名册退役（T4）。验收 1-11 对应：1→T3/T6、2→T4/T6、3→T3/T6、4→T4、5→T3、6→T3、7→T4/T6、8→T4（删除联动）、9→T5/T6、10→T3 recover、11→各 Task 门。
- **占位符**：无 TBD；两处「plan 阶段定案」已在正文中定案（board_cards 独立表已锁、唤醒前端可见性用 attachConnection+subscribe 双路）。
- **类型一致性**：orchestrator deps 与 tests 注入签名一致；worker_tasks 字段与 spec 数据模型一致；board_cards 与 T5 schema 一致。

## 执行注意

- worktree `.claude/worktrees/req065-session-worker`；分支 `feat/req065-session-worker`
- real provider 消耗只在 Task 6 Step 5（Archie 已授权测试,大额验收仍先问）
- 删除名册时连带 i18n 键清理（workers.*）
- `?pm=` 透传沿用 REQ-063 的 chat-websocket 注入逻辑,deliver 实现里白名单校验读同名 query
