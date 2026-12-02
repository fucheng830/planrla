# REQ-063 员工代理（SDK 版）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 项目级「员工代理」——持久角色卡 + resume 链的 SDK subagent。主 Agent 轮注入 `agents` 名册 + team MCP 两工具（roster/dispatch_agent），同步派工、零常驻进程；REQ-062 orchestrator 三工具退役。

**Architecture:** `project_agents` 名册表 + CRUD API → `team` 模块（名册编译为 SDK `agents` + dispatch 运行时 + MCP 路由）→ chat 注入点改名换路由 → orchestrator 退役 → 项目设置最小 UI。

**Tech Stack:** better-sqlite3、`@anthropic-ai/claude-agent-sdk` `query()`（已装，`agents`/`resume`/`maxTurns` 已核实）、Express MCP-over-HTTP（kanban 工厂范式）、React（项目设置卡）、node:test。

**Spec:** `docs/superpowers/specs/2026-12-02-req063-agent-workers-sdk-design.md`

---

## 背景知识（实施者必读）

- **SDK 能力（已核实 sdk.d.ts）**：`options.agents: Record<string, AgentDefinition>`（description/prompt/tools/disallowedTools/model/mcpServers/maxTurns）；`options.resume: sessionId`（"Resumable via query({options:{resume}})"）；`options.maxTurns`。planrla wrapper（`server/claude-sdk.js`）已在 L285 接 `sdkOptions.resume`——**`options.agents` 会透传吗？需在 Task 5 核实 `mapCliOptionsToSDK` 不剥未知键**；若被剥，在 mapCliOptionsToSDK 加一行透传。
- **SDK 消息循环**（claude-sdk.js L809-860）：`for await (const message of queryInstance)` → `message.session_id` 首条捕获 → `transformMessage` → `normalizeMessage('claude', ...)`。**dispatch 需要自己收集文本**：新模块直接调 `query()`（不经过 queryClaudeSDK——它绑 writer/ws），自己 for-await 收 `assistant` 文本块 + `result` 文本，完事关循环。参考 A2AInboundWriter 的文本累积判据（`stream_delta`/`text` 且 `role!=='user'`）。
- **resume 锚是 provider-native id**：SDK `resume` 要 provider 会话 id（transcript 文件名那个），不是 app session id。员工首次派工：`deriveSession` 建 app 行 → 拿到新 provider id 后 `assignProviderSessionId(appId, providerId)` → **provider id 存 `project_agents.provider_session_id`**（下轮 resume 用）。取回方式：dispatch 自己的 for-await 里捕获 `message.session_id`（同 claude-sdk.js L812）。
- **MCP 路由工厂**：照 `server/modules/kanban/mcp.route.ts`（PROTOCOL_VERSION `'2024-11-05'`、TOOL_DEFS、jsonRpc 三件套、loopback 守卫可抄 `orchestrator.routes.ts` 的 `isLoopback`）。
- **身份校验**：`server/modules/orchestrator/identity.ts` 的 `validateMainAgent` 保留复用；**orchestrator.routes.ts/worker.service.ts 删除**，`server/index.js` 相应挂载与 `stopOrchestrator` deps 移除。
- **chat 注入点**：`server/modules/websocket/services/chat-websocket.service.ts` L96-119（REQ-062 注入）——MCP 名 `planrla-orchestrator`→`planrla-team`、URL path 改 `/api/mcp/team`；**同处新增 `agents` 注入**（名册编译）。
- **名册编译**：`agents` 注入格式 `{[name]: {description, prompt, tools?, model?, maxTurns:200}}`——`model` 为 null 时**省略键**（SDK 'inherit' 语义）；`tools` 同理。名册查询需 join `provider_session_id` 供 dispatch，但编译 `agents` 时不带 resume（subagent 定义不含会话 id）。
- **background-tasks**：REQ-062 加的 `upsertOrchestrator`/`OrchestratorStopDispatcher`/`stopOrchestrator` deps 与 `server/index.js` 的 `stopWorker` 接线**全部移除**（type `orchestrator` 留在 union 里兼容旧面板数据，`parseBackgroundTaskId` 白名单不动）；dispatch 期间照 upsertOrchestrator 的 shape 调 `upsert`（改名为 `upsertAgentRun`？——**不改名**，减少面板 churn：保留 `upsertOrchestrator` 函数名，仅调用方换到 team 模块）。**修正：保留 registry 全部现状，team 模块直接调 `backgroundTaskRegistry.upsertOrchestrator`**（名字丑但兼容成本最低，注释注明）。
- **测试**：`npm run test`（server/**/*.test.ts）；隔离库 `withIsolatedDatabase` 范例在 `server/modules/database/tests/projects-main-agent.test.ts`。
- **行尾/提交纪律**：Edit 工具改文件；`python -X utf8` 重写混合行尾文件时必须先 `git show HEAD:file` 检查 CRLF 比例（REQ-062 期间 SidebarSessionItem 踩过）；提交标题 ≤50 字符、首词不大写（commitlint）。
- **worktree**：`.claude/worktrees/req063-agent-workers`，分支 `feat/req063-agent-workers`。
- **文件卫生**：每文件 ≤500 行。`team/` 模块预计拆：`roster.repo.ts`（DB）、`roster.compile.ts`（SDK agents 编译，纯函数）、`dispatch.service.ts`（query 循环）、`team.routes.ts`（MCP）、`identity.ts`（从 orchestrator 迁入或继续跨模块 import——**迁移进 team/ 并删 orchestrator/**）。

---

## File Structure（改动地图）

| 文件 | 动作 | 职责 |
|---|---|---|
| `server/modules/database/schema.ts` | 修改 | `PROJECT_AGENTS_TABLE_SCHEMA_SQL` |
| `server/modules/database/migrations.ts` | 修改 | `db.exec(PROJECT_AGENTS_TABLE_SCHEMA_SQL)` |
| `server/modules/database/repositories/project-agents.db.ts` | 新建 | 名册 CRUD + resume 锚更新 |
| `server/modules/database/index.ts` | 修改 | barrel 导出 projectAgentsDb |
| `server/modules/database/tests/project-agents.test.ts` | 新建 | repo 单测 |
| `server/modules/team/roster.compile.ts` | 新建 | 名册→SDK agents 编译（纯函数）+ 单测 |
| `server/modules/team/dispatch.service.ts` | 新建 | dispatch_agent 运行时（query 循环/并发锁/resume 锚推进）+ 单测（锁与锚逻辑注入 mock query） |
| `server/modules/team/team.routes.ts` | 新建 | MCP 路由（roster/dispatch_agent，loopback+sid） |
| `server/modules/team/identity.ts` | 新建 | validateMainAgent（自 orchestrator 迁入） |
| `server/modules/team/index.ts` | 新建 | barrel |
| `server/modules/team/tests/*.test.ts` | 新建 | 编译/锁/MCP 单测 |
| `server/modules/orchestrator/` | 删除 | routes/worker.service/index.ts（identity 迁走后整目录删） |
| `server/index.js` | 修改 | 挂载 `/api/mcp/team`；移除 orchestrator 挂载与 stopOrchestrator/stopWorker 接线 |
| `server/modules/projects/projects.routes.ts` | 修改 | 名册 CRUD 四端点 |
| `server/modules/database/migrations.ts` 等 | （含在上线） | orchestrator 残留检查（无表迁移，纯代码删除） |
| `server/modules/websocket/services/chat-websocket.service.ts` | 修改 | MCP 名/路径换 team + `agents` 注入 |
| `src/components/settings/`（项目设置区，实施时定位具体文件） | 修改 | 员工名册卡（列表+新建/编辑/删除） |
| `src/types/app.ts`、`src/utils/api.js` | 修改 | ProjectAgent 类型 + api 封装 |

---

### Task 1: 名册表 + repo + CRUD API

**Files:**
- Modify: `server/modules/database/schema.ts`、`server/modules/database/migrations.ts`、`server/modules/database/index.ts`
- Create: `server/modules/database/repositories/project-agents.db.ts`、`server/modules/database/tests/project-agents.test.ts`
- Modify: `server/modules/projects/projects.routes.ts`

- [x] **Step 1: 写失败测试**（隔离库模式）

```typescript
// server/modules/database/tests/project-agents.test.ts
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, getConnection } from '@/modules/database/connection.js';
import { initializeDatabase } from '@/modules/database/init-db.js';
import { projectAgentsDb } from '@/modules/database/repositories/project-agents.db.js';
import { projectsDb } from '@/modules/database/repositories/projects.db.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'project-agents-'));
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

const seedProject = (): string => projectsDb.createProjectPath('C:\\workspace\\req063-demo').project!.project_id;

test('名册 CRUD:创建/列出/更新/删除', async () => {
  await withIsolatedDatabase(() => {
    const projectId = seedProject();
    const id = projectAgentsDb.create({
      projectId, name: '1号员工', description: '干杂活',
      prompt: '你是1号员工', tools: ['Read', 'Grep'], model: null,
    });
    assert.ok(id);
    let roster = projectAgentsDb.listByProject(projectId);
    assert.equal(roster.length, 1);
    assert.equal(roster[0].name, '1号员工');
    assert.deepEqual(roster[0].tools, ['Read', 'Grep']);
    assert.equal(roster[0].model, null);
    assert.equal(roster[0].providerSessionId, null);

    projectAgentsDb.update(id, { description: '干重活', tools: null, model: 'haiku' });
    roster = projectAgentsDb.listByProject(projectId);
    assert.equal(roster[0].description, '干重活');
    assert.equal(roster[0].tools, null);
    assert.equal(roster[0].model, 'haiku');

    projectAgentsDb.remove(id);
    assert.equal(projectAgentsDb.listByProject(projectId).length, 0);
  });
});

test('同项目重名拒绝', async () => {
  await withIsolatedDatabase(() => {
    const projectId = seedProject();
    projectAgentsDb.create({ projectId, name: 'A', description: 'd', prompt: 'p', tools: null, model: null });
    assert.throws(
      () => projectAgentsDb.create({ projectId, name: 'A', description: 'd2', prompt: 'p2', tools: null, model: null }),
      /AGENT_NAME_TAKEN/,
    );
    // 不同项目同名允许
    const other = projectsDb.createProjectPath('C:\\workspace\\req063-other').project!.project_id;
    assert.ok(projectAgentsDb.create({ projectId: other, name: 'A', description: 'd', prompt: 'p', tools: null, model: null }));
  });
});

test('resume 锚推进与清空', async () => {
  await withIsolatedDatabase(() => {
    const projectId = seedProject();
    const id = projectAgentsDb.create({ projectId, name: 'B', description: 'd', prompt: 'p', tools: null, model: null });
    projectAgentsDb.setProviderSessionId(id, 'prov-123');
    assert.equal(projectAgentsDb.listByProject(projectId)[0].providerSessionId, 'prov-123');
    projectAgentsDb.setProviderSessionId(id, null);
    assert.equal(projectAgentsDb.listByProject(projectId)[0].providerSessionId, null);
  });
});

test('getByName 命中与未命中', async () => {
  await withIsolatedDatabase(() => {
    const projectId = seedProject();
    projectAgentsDb.create({ projectId, name: 'C', description: 'd', prompt: 'p', tools: null, model: null });
    assert.ok(projectAgentsDb.getByName(projectId, 'C'));
    assert.equal(projectAgentsDb.getByName(projectId, 'ghost'), null);
  });
});
```

- [x] **Step 2: 跑测试确认失败**

Run: `npm run test 2>&1 | grep -E "project-agents is not|Cannot find module.*project-agents" | head -2`
Expected: FAIL

- [x] **Step 3: 实现**

① `schema.ts`（cron_prompt_runs 之后追加常量并在 migrations 引用一致——照 `TEAM_MESSAGES_TABLE_SCHEMA_SQL` 模式）：

```sql
CREATE TABLE IF NOT EXISTS project_agents (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    prompt TEXT NOT NULL,
    tools_json TEXT,
    model TEXT,
    provider_session_id TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (project_id, name)
);
CREATE INDEX IF NOT EXISTS idx_project_agents_project ON project_agents(project_id);
```

② `migrations.ts`：在 REQ-062 迁移块后 `db.exec(PROJECT_AGENTS_TABLE_SCHEMA_SQL);`（import 常量，照 CRON_PROMPTS 的用法）。

③ `project-agents.db.ts`（照 sessions.db.ts 风格）：

```typescript
// REQ-063: 项目员工代理名册。每行=一名员工(角色卡+resume锚)。
import { randomUUID } from 'node:crypto';

import { getConnection } from '@/modules/database/connection.js';

export type ProjectAgentRow = {
  id: string;
  project_id: string;
  name: string;
  description: string;
  prompt: string;
  tools: string[] | null;
  model: string | null;
  provider_session_id: string | null;
  created_at: string;
  updated_at: string;
};

type AgentDbRow = {
  id: string; project_id: string; name: string; description: string; prompt: string;
  tools_json: string | null; model: string | null; provider_session_id: string | null;
  created_at: string; updated_at: string;
};

function rowToAgent(row: AgentDbRow): ProjectAgentRow {
  let tools: string[] | null = null;
  if (row.tools_json) {
    try { const parsed = JSON.parse(row.tools_json); tools = Array.isArray(parsed) ? parsed.map(String) : null; } catch { tools = null; }
  }
  return { ...row, tools, tools_json: undefined } as unknown as ProjectAgentRow;
}

export const projectAgentsDb = {
  create(input: { projectId: string; name: string; description: string; prompt: string; tools: string[] | null; model: string | null }): string {
    const db = getConnection();
    const dup = db.prepare('SELECT id FROM project_agents WHERE project_id = ? AND name = ?').get(input.projectId, input.name);
    if (dup) throw new Error(`AGENT_NAME_TAKEN: ${input.name}`);
    const id = randomUUID();
    db.prepare(
      `INSERT INTO project_agents (id, project_id, name, description, prompt, tools_json, model)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, input.projectId, input.name, input.description, input.prompt,
          input.tools ? JSON.stringify(input.tools) : null, input.model);
    return id;
  },

  listByProject(projectId: string): ProjectAgentRow[] {
    return (getConnection().prepare(
      'SELECT * FROM project_agents WHERE project_id = ? ORDER BY created_at ASC, id ASC'
    ).all(projectId) as AgentDbRow[]).map(rowToAgent);
  },

  getByName(projectId: string, name: string): ProjectAgentRow | null {
    const row = getConnection().prepare(
      'SELECT * FROM project_agents WHERE project_id = ? AND name = ? LIMIT 1'
    ).get(projectId, name) as AgentDbRow | undefined;
    return row ? rowToAgent(row) : null;
  },

  update(id: string, patch: { description?: string; prompt?: string; tools?: string[] | null; model?: string | null }): void {
    const db = getConnection();
    const sets: string[] = []; const params: unknown[] = [];
    if (patch.description !== undefined) { sets.push('description = ?'); params.push(patch.description); }
    if (patch.prompt !== undefined) { sets.push('prompt = ?'); params.push(patch.prompt); }
    if (patch.tools !== undefined) { sets.push('tools_json = ?'); params.push(patch.tools ? JSON.stringify(patch.tools) : null); }
    if (patch.model !== undefined) { sets.push('model = ?'); params.push(patch.model); }
    if (sets.length === 0) return;
    sets.push('updated_at = CURRENT_TIMESTAMP');
    params.push(id);
    db.prepare(`UPDATE project_agents SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  },

  remove(id: string): void {
    getConnection().prepare('DELETE FROM project_agents WHERE id = ?').run(id);
  },

  setProviderSessionId(id: string, providerSessionId: string | null): void {
    getConnection().prepare(
      'UPDATE project_agents SET provider_session_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(providerSessionId, id);
  },
};
```

（`rowToAgent` 的 spread+undefined 处理若 typecheck 皱眉，改成显式字段映射——实施时以 typecheck 干净为准。）

④ `database/index.ts` 导出 `projectAgentsDb`。

⑤ CRUD 路由（`projects.routes.ts`，main-agent 路由旁）：

```typescript
// REQ-063: 员工代理名册 CRUD。
const parseAgentPayload = (body: Record<string, unknown>) => {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  const prompt = typeof body.prompt === 'string' ? body.prompt : '';
  const tools = Array.isArray(body.tools) ? body.tools.map(String) : null;
  const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : null;
  return { name, description, prompt, tools, model };
};

router.get('/:projectId/agents', asyncHandler(async (req, res) => {
  const projectId = String(req.params.projectId ?? '');
  res.json(createApiSuccessResponse({ agents: projectAgentsDb.listByProject(projectId) }));
}));

router.post('/:projectId/agents', asyncHandler(async (req, res) => {
  const projectId = String(req.params.projectId ?? '');
  const payload = parseAgentPayload(req.body as Record<string, unknown>);
  if (!payload.name || !payload.prompt) {
    throw new AppError('name and prompt are required.', { code: 'AGENT_FIELDS_REQUIRED', statusCode: 400 });
  }
  try {
    const id = projectAgentsDb.create({ projectId, ...payload });
    res.status(201).json(createApiSuccessResponse({ id }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith('AGENT_NAME_TAKEN')) {
      res.status(409).json({ message }); return;
    }
    throw error;
  }
}));

router.put('/:projectId/agents/:agentId', asyncHandler(async (req, res) => {
  const { agentId } = req.params;
  const payload = parseAgentPayload(req.body as Record<string, unknown>);
  projectAgentsDb.update(String(agentId), payload);
  res.json(createApiSuccessResponse({ id: agentId }));
}));

router.delete('/:projectId/agents/:agentId', asyncHandler(async (req, res) => {
  projectAgentsDb.remove(String(req.params.agentId));
  res.json(createApiSuccessResponse({ removed: true }));
}));
```

import `projectAgentsDb`（走 database barrel）。

- [x] **Step 4: 跑测试确认通过**

Run: `npm run test 2>&1 | grep -E "# (tests|pass|fail)" && npm run typecheck 2>&1 | tail -1`
Expected: 全 PASS + 0 error

- [x] **Step 5: 提交**

```bash
git add server/modules/database server/modules/projects/projects.routes.ts
git commit -m "feat(req063): 员工名册表与crud api"
```

---

### Task 2: roster.compile（纯函数）+ identity 迁移 + orchestrator 退役

**Files:**
- Create: `server/modules/team/roster.compile.ts`、`team/identity.ts`、`team/index.ts`、`server/modules/team/tests/roster-compile.test.ts`
- Delete: `server/modules/orchestrator/orchestrator.routes.ts`、`server/modules/orchestrator/worker.service.ts`、`server/modules/orchestrator/tests/`（identity.test 迁到 team/tests）
- Modify: `server/index.js`、`server/modules/websocket/services/chat-websocket.service.ts`、`server/modules/background-tasks/registry.service.ts`（upsertOrchestrator 保留，stopOrchestrator deps 移除）、`src/components/background-tasks/view/BackgroundTasksPanel.tsx`（无需动——先确认）

- [x] **Step 1: 写失败测试（roster.compile）**

```typescript
// server/modules/team/tests/roster-compile.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { compileAgents, type RosterEntry } from '../roster.compile.js';

test('名册编译为 SDK agents 映射(maxTurns 恒 200)', () => {
  const roster: RosterEntry[] = [
    { name: '1号员工', description: '干杂活', prompt: '你是1号', tools: ['Read'], model: null },
    { name: '2号员工', description: '写文档', prompt: '你是2号', tools: null, model: 'haiku' },
  ];
  const compiled = compileAgents(roster);
  assert.deepEqual(Object.keys(compiled), ['1号员工', '2号员工']);
  assert.equal(compiled['1号员工'].maxTurns, 200);
  assert.deepEqual(compiled['1号员工'].tools, ['Read']);
  assert.equal(compiled['2号员工'].model, 'haiku');
  assert.equal('model' in compiled['1号员工'], false, 'null model must omit key');
  assert.equal('tools' in compiled['2号员工'], false, 'null tools must omit key');
});

test('空名册编译为 undefined(注入层跳过)', () => {
  assert.equal(compileAgents([]), undefined);
});
```

- [x] **Step 2: 跑测试确认失败**，然后实现：

`roster.compile.ts`：

```typescript
// REQ-063: 项目员工名册 → SDK agents 映射。纯函数可单测。
export type RosterEntry = {
  name: string;
  description: string;
  prompt: string;
  tools: string[] | null;
  model: string | null;
};

export type CompiledAgent = {
  description: string;
  prompt: string;
  tools?: string[];
  model?: string;
  maxTurns: number;
};

const DISPATCH_MAX_TURNS = 200;

export function compileAgents(roster: RosterEntry[]): Record<string, CompiledAgent> | undefined {
  if (roster.length === 0) return undefined;
  const compiled: Record<string, CompiledAgent> = {};
  for (const entry of roster) {
    const agent: CompiledAgent = {
      description: entry.description,
      prompt: entry.prompt,
      maxTurns: DISPATCH_MAX_TURNS,
    };
    if (entry.tools && entry.tools.length > 0) agent.tools = entry.tools;
    if (entry.model) agent.model = entry.model;
    compiled[entry.name] = agent;
  }
  return compiled;
}
```

`team/identity.ts`：从 `orchestrator/identity.ts` **原样迁移**（`validateMainAgent` + 类型）。`team/index.ts`：barrel（roster.compile + identity + 后续 dispatch/team.routes）。

- [x] **Step 3: orchestrator 退役**

① 删 `orchestrator/orchestrator.routes.ts`、`orchestrator/worker.service.ts`、`orchestrator/index.ts`、`orchestrator/tests/worker-state.test.ts`；`identity.ts` 与 `tests/identity.test.ts` **迁入 team/**（identity.test 改 import 路径）。
② `server/index.js`：删 orchestrator import/挂载块、`stopOrchestrator` deps（backgroundTaskRegistry.setDeps 恢复为 broadcast+killBash 两项）、`stopWorker`/`createOrchestratorMcpRouter` import。
③ `background-tasks/registry.service.ts`：`stopTask` 的 orchestrator 分支与 `OrchestratorStopDispatcher`/`stopOrchestrator` deps **移除**（orchestrator 任务不再可停——同步跑完即停，无 stop 语义）；`upsertOrchestrator` **保留**（team 模块继续用）。
④ `chat-websocket.service.ts`：注入块改名——`planrla-orchestrator`→`planrla-team`、URL `/api/mcp/orchestrator`→`/api/mcp/team`（REQ-062 注释同步更新）。
⑤ `a2a/index.ts` 的 `filterOutbound` 导出保留（team dispatch 要用）。

- [x] **Step 4: 验证**

Run: `npm run typecheck 2>&1 | tail -2 && npm run test 2>&1 | grep -E "# (tests|pass|fail)"`
Expected: 0 error（若有 orchestrator 残留引用此处即爆）+ 全 PASS（identity 迁移后原测试仍绿）

- [x] **Step 5: 提交**

```bash
git add -A server src
git commit -m "feat(req063): 名册编译纯函数+orchestrator退役"
```

---

### Task 3: dispatch.service（query 循环 + 并发锁 + resume 锚）

**Files:**
- Create: `server/modules/team/dispatch.service.ts`、`server/modules/team/tests/dispatch.test.ts`

- [x] **Step 1: 写失败测试（锁与锚逻辑，query 注入 mock）**

```typescript
// server/modules/team/tests/dispatch.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createDispatchCore } from '../dispatch.service.js';

type FakeTurn = {
  replyText: string;
  newSessionId: string;
};

function makeQuery(turns: Record<string, FakeTurn>, failResume = false) {
  const calls: Array<{ prompt: string; options: Record<string, unknown> }> = [];
  const query = async (prompt: string, options: Record<string, unknown>) => {
    calls.push({ prompt, options });
    if (options.resume && failResume) throw new Error('session not found');
    const key = String(options.resume ?? 'new');
    const turn = turns[key];
    return { reply: turn?.replyText ?? 'ok', sessionId: turn?.newSessionId ?? 'fresh-id' };
  };
  return { query, calls };
}

test('首次派工:无 resume,完成后锚推进为新 provider id', async () => {
  const { query, calls } = makeQuery({ new: { replyText: 'X 做完了', newSessionId: 'prov-1' } });
  const core = createDispatchCore({ query });
  const result = await core.run({
    projectId: 'p1', name: '1号员工', prompt: '做X',
    agentRow: { id: 'row1', providerSessionId: null },
  });
  assert.equal(result.reply, 'X 做完了');
  assert.equal(result.providerSessionId, 'prov-1');
  assert.equal(calls[0].options.resume, undefined);
});

test('二次派工:resume 上次锚,完成后锚更新', async () => {
  const { query, calls } = makeQuery({ 'prov-1': { replyText: '记得X,现在Y', newSessionId: 'prov-1' } });
  const core = createDispatchCore({ query });
  const result = await core.run({
    projectId: 'p1', name: '1号员工', prompt: '做Y',
    agentRow: { id: 'row1', providerSessionId: 'prov-1' },
  });
  assert.match(result.reply, /记得X/);
  assert.equal(calls[0].options.resume, 'prov-1');
});

test('并发锁:同 (project,name) 第二次 AGENT_BUSY,完成后释放', async () => {
  const { query } = makeQuery({ new: { replyText: 'slow', newSessionId: 'p' } });
  const core = createDispatchCore({ query });
  // 用 release 手动挂起第一单模拟在跑
  const release = core.hold('p1', '1号员工');
  const busy = await core.run({
    projectId: 'p1', name: '1号员工', prompt: 'again',
    agentRow: { id: 'row1', providerSessionId: null },
  }).catch((e: Error) => e);
  assert.match((busy as Error).message, /AGENT_BUSY/);
  release();
});

test('resume 失败自动降级新会话', async () => {
  const { query, calls } = makeQuery({}, true);
  const core = createDispatchCore({ query });
  const result = await core.run({
    projectId: 'p1', name: '1号员工', prompt: '做Z',
    agentRow: { id: 'row1', providerSessionId: 'dead-id' },
  });
  assert.equal(result.reply, 'ok');
  assert.equal(result.providerSessionId, 'fresh-id');
  assert.equal(calls[0].options.resume, 'dead-id');
  assert.equal(calls[1].options.resume, undefined);
});
```

- [x] **Step 2: 确认失败后实现 dispatch.service.ts**

```typescript
// REQ-063: dispatch_agent 运行时。同步跑一轮 SDK query,收集文本,推进 resume 锚。
// 不经过 claude-sdk.js 的 queryClaudeSDK(它绑定 writer/ws);直接调注入的 query 执行器。
import { randomUUID } from 'node:crypto';

import { sessionsDb } from '@/modules/database/index.js';
import { sessionsService } from '@/modules/providers/index.js';
import { filterOutbound } from '@/modules/a2a/index.js';

export type QueryExecutor = (
  prompt: string,
  options: Record<string, unknown>,
) => Promise<{ reply: string; sessionId: string }>;

export type DispatchCore = {
  run(input: {
    projectId: string;
    name: string;
    prompt: string;
    agentRow: { id: string; providerSessionId: string | null };
    cwd: string;
  }): Promise<{ reply: string; providerSessionId: string; appSessionId: string }>;
  /** 测试挂起用:占住锁不跑。返回释放函数。 */
  hold(projectId: string, name: string): () => void;
};

const busy = new Set<string>();

export function createDispatchCore(deps: { query: QueryExecutor }): DispatchCore {
  const key = (projectId: string, name: string) => `${projectId}:${name}`;

  return {
    hold(projectId, name) {
      const k = key(projectId, name);
      busy.add(k);
      return () => busy.delete(k);
    },

    async run(input) {
      const k = key(input.projectId, input.name);
      if (busy.has(k)) throw new Error(`AGENT_BUSY: ${input.name} 正在执行上一条派工`);
      busy.add(k);
      try {
        let resume = input.agentRow.providerSessionId ?? undefined;
        // 外层循环:resume 失效降级一次
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            // 首次派工:先建 app 会话行(树上可见),provider id 跑完回填
            let appSessionId: string | null = null;
            if (!resume) {
              const parent = /* 主 Agent 会话 id 由调用方经 input 传入——见 team.routes */;
              void parent;
            }
            const outcome = await deps.query(input.prompt, {
              ...(resume ? { resume } : {}),
              cwd: input.cwd,
              permissionMode: 'bypassPermissions',
              maxTurns: 200,
            });
            return {
              reply: filterOutbound(outcome.reply),
              providerSessionId: outcome.sessionId,
              appSessionId: appSessionId ?? '',
            };
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (resume && attempt === 0) {
              console.warn(`[team] resume chain lost for ${input.name}, degrading to fresh session:`, message);
              resume = undefined;
              continue;
            }
            throw error;
          }
        }
        throw new Error('unreachable');
      } finally {
        busy.delete(k);
      }
    },
  };
}
```

**注意**：上面骨架里「首次派工建 app 会话行」的时序有依赖问题——`deriveSession` 需要 parent(主 Agent app id)，而 provider id 要跑完才有。**实施时定案顺序**（写进代码注释）：
1. dispatch 入口（team.routes）已有 sid（主 Agent app id）+ 名册行；
2. `deriveSession({provider:'claude', projectPath, parentSessionId: sid, deriveKind:'manual'})` **先建** app 行（即使本轮 resume 也有必要吗？——**否**：resume 的员工已有 app 行，首轮才有）；
3. 判据：`agentRow.providerSessionId === null` → 首轮 → deriveSession；否则查 `sessionsDb.getAppSessionIdByProviderSessionId('claude', resume)` 复用既有 app 行；
4. query 完成：`sessionsDb.assignProviderSessionId(appSessionId, outcome.sessionId)` + `projectAgentsDb.setProviderSessionId(agentRow.id, outcome.sessionId)`。
把这段时序注释原样带进实现，测试里 `run()` 返回 `appSessionId` 断言补上（首轮非空、二轮等于既有行 id）。

真实 `QueryExecutor` 装配（`createClaudeQueryExecutor`，放 dispatch.service 同文件，不导出也可）：

```typescript
function createClaudeQueryExecutor(): QueryExecutor {
  return async (prompt, options) => {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    let reply = '';
    let sessionId = '';
    const q = query({ prompt, options: { ...options, permissionMode: 'bypassPermissions', maxTurns: 200 } });
    for await (const message of q) {
      if (message.session_id && !sessionId) sessionId = message.session_id;
      // assistant 文本收集(判据同 A2AInboundWriter):SDK 消息 shape 为
      // {type:'assistant', message:{role:'assistant', content:[{type:'text',text}]}} 或
      // {type:'result', result: string}
      if (message.type === 'assistant') {
        const content = (message as { message?: { content?: Array<{ type: string; text?: string }> } }).message?.content;
        if (Array.isArray(content)) {
          for (const block of content) {
            if (block.type === 'text' && typeof block.text === 'string') reply += block.text;
          }
        }
      }
      if (message.type === 'result') {
        const resultText = (message as { result?: string }).result;
        if (typeof resultText === 'string' && resultText.trim()) reply = resultText.trim();
      }
    }
    return { reply: reply.trim(), sessionId };
  };
}
```

（SDK message 确切 shape 以 node_modules 类型/一次真实 probe 为准——Task 6 冒烟时会暴露，实施时允许微调收集分支，但 **不经过 queryClaudeSDK** 的决策不变。）

- [x] **Step 3: 跑测试 + typecheck**

Run: `node --import tsx --test server/modules/team/tests/dispatch.test.ts 2>&1 | grep -E "# (pass|fail)" && npm run typecheck 2>&1 | tail -1`
Expected: 4 PASS + 0 error

- [x] **Step 4: 提交**

```bash
git add server/modules/team
git commit -m "feat(req063): dispatch 运行时与并发锁"
```

---

### Task 4: team MCP 路由 + chat 注入

**Files:**
- Create: `server/modules/team/team.routes.ts`（照 orchestrator.routes.ts 骨架：loopback 守卫/jsonRpc 三件套/TOOL_DEFS）
- Modify: `server/modules/team/index.ts`、`server/index.js`、`chat-websocket.service.ts`

- [x] **Step 1: team.routes.ts**

工具定义：

```typescript
const TOOL_DEFS = [
  {
    name: 'roster',
    description: 'List the worker agents available in this project (name, description, busy state). Use this to see who you can dispatch work to.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'dispatch_agent',
    description: 'Dispatch a task to a named worker agent. The worker keeps its own persistent memory across dispatches (it remembers previous tasks you gave it). BLOCKS until the worker finishes and returns its final report. Only for claude projects.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Worker name from roster.' },
        prompt: { type: 'string', description: 'Complete task instructions. The worker has no access to this conversation — include everything it needs, and tell it what to report back.' },
      },
      required: ['name', 'prompt'],
    },
  },
];
```

`tools/call` 处理（deps: `OrchestratorIdentityDeps` + `SERVER_PORT` 不再需要——注入方已带全 URL）：

1. `validateMainAgent(deps, sid)` 不通过 → `not a main agent session`（照 orchestrator.routes 原文）。
2. `roster`：`projectAgentsDb.listByProject(identity.project.project_id)` → 映射 `[{name, description, model, busy}]`（busy 查 dispatch 的锁——dispatch.service 导出 `isBusy(projectId, name)`）。
3. `dispatch_agent`：
   - 校验项目 provider：`projectsDb.getProjectPath` 或直接看主 Agent 会话 `sessionsDb.getSessionById(sid).provider !== 'claude'` → 报 `claude-only`；
   - 名册 `getByName` → 无 → `WORKER_NOT_FOUND: <name> (available: 1号员工, 2号员工)`；
   - 主 Agent 会话 `project_path` 拿 cwd；
   - 首轮判定 + `deriveSession`（parent=sid）；
   - `dispatchCore.run(...)` → 成功后 `assignProviderSessionId` + `setProviderSessionId`；
   - 全程 `backgroundTaskRegistry.upsertOrchestrator({workerId: appSessionId, parentSessionId: sid, provider:'claude', title: prompt.slice(0,120), state})` running→completed/failed；
   - 返回 `textResponse(result.reply)`。
4. 挂载（server/index.js）：`app.use('/api/mcp/team', createTeamMcpRouter({ getProjectByMainAgentSessionId }))`——放在原 orchestrator 挂载位置。

- [x] **Step 2: chat-websocket 注入更新**（Task 2 已改名字；本 Task 确认最终态）+ MCP 单测

`server/modules/team/tests/team-routes.test.ts`：照 `kanban/tests/mcp-route.test.ts` 的 supertest/直接 router 调用模式（读该文件照抄 harness）——覆盖：假 sid 拒绝、roster 空/非空、dispatch 名册无人、（dispatch 全链路靠 Task 6 真实冒烟，单测不打真 query——deps.query 可注入 team.routes 工厂）。

注意：`createTeamMcpRouter` deps 设计成 `{ identity: OrchestratorIdentityDeps; dispatch: DispatchCore }` 便于单测注入假 dispatch。

- [x] **Step 3: 验证**

Run: `npm run typecheck 2>&1 | tail -1 && npm run test 2>&1 | grep -E "# (tests|pass|fail)"`
Expected: 0 error + 全 PASS

- [x] **Step 4: 提交**

```bash
git add server/modules/team server/index.js server/modules/websocket
git commit -m "feat(req063): team mcp 两工具与主agent注入"
```

---

### Task 5: 前端名册管理卡

**Files:**
- Modify: `src/types/app.ts`、`src/utils/api.js`、`src/components/settings/`（实施时 grep `main-agent`/`MainAgent` 定位项目设置挂载点；若无现成项目设置区，放 `src/components/settings/` 的 provider 设置同级 tab 或项目右键菜单「员工代理」弹层——**以最小侵入为准，实施时定案并记录在 commit message**）

- [x] **Step 1: 类型与 API**

```typescript
// src/types/app.ts
export interface ProjectAgent {
  id: string;
  projectId?: string;
  name: string;
  description: string;
  prompt: string;
  tools: string[] | null;
  model: string | null;
  providerSessionId?: string | null;
}
```

```javascript
// src/utils/api.js — api 对象内追加
listProjectAgents: (projectId) =>
  authenticatedFetch(`/api/projects/${encodeURIComponent(projectId)}/agents`),
createProjectAgent: (projectId, payload) =>
  authenticatedFetch(`/api/projects/${encodeURIComponent(projectId)}/agents`, {
    method: 'POST',
    body: JSON.stringify(payload),
  }),
updateProjectAgent: (projectId, agentId, payload) =>
  authenticatedFetch(`/api/projects/${encodeURIComponent(projectId)}/agents/${encodeURIComponent(agentId)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  }),
deleteProjectAgent: (projectId, agentId) =>
  authenticatedFetch(`/api/projects/${encodeURIComponent(projectId)}/agents/${encodeURIComponent(agentId)}`, {
    method: 'DELETE',
  }),
```

- [x] **Step 2: 名册卡组件**

最小形态（照项目设置现有卡片风格——实施时先读同目录一张卡抄结构）：
- 列表：名字/描述/模型/最近活动（providerSessionId 有无→「已训练/未训练」不敏感展示可省）
- 新建/编辑表单：name、description、prompt（textarea）、model（空=继承）、tools（逗号分隔输入→数组）
- 删除：confirm 后调 delete
- i18n：zh-CN + en 两份 JSON（照 REQ-062 的 sidebar.json 模式，放 settings 命名空间）

- [x] **Step 3: 验证**

Run: `npm run typecheck 2>&1 | tail -1 && npx eslint <改动文件> 2>&1 | tail -2`
Expected: 0 error

- [x] **Step 4: 提交**

```bash
git add src
git commit -m "feat(req063): 项目设置员工名册管理卡"
```

---

### Task 6: E2E 冒烟 + 文档收尾

- [x] **Step 1: 三道门**

```bash
npm run typecheck && npm run build && git diff --check
```

- [x] **Step 2: API 冒烟（临时库 + 3005 独立 server，照 REQ-062 冒烟模式）**

1. 登录 → 建 2 名员工名册 → 主 Agent 会话绑定
2. MCP 直调 `roster` → 返回两人
3. `dispatch_agent` 用 mock 不做（单测已盖）——**真实链路留 Archie 授权**
4. 假 sid 拒绝、无此人派工报错、名册 CRUD 全走一遍
5. 清理：解绑 + 删测试会话 + 停 server 清临时库

- [x] **Step 3: BACKLOG 置 review + retro 落档**（retro: `docs/retros/2026-12-02-req063-agent-workers-sdk.md`）

```bash
git add docs/process/BACKLOG.md docs/retros docs/superpowers/plans
git commit -m "docs(req063): backlog 置 review"
```

- [x] **Step 4: 真实链路验收（Archie 已授权 2026-12-02）：roster/派工/二轮记忆全过（commit 9589db4d 证据）**

绑定主 Agent → 对主 Agent 说「用 roster 看看手下有谁，然后派 1 号员工写一句诗」→ 验证同步返回 + 树上会话 → 「再派 1 号：把你刚才那句诗的最后一个字告诉我」→ **二轮记忆验证**。

---

## Self-Review 结论

- **Spec 覆盖**：名册表/CRUD（T1）、编译+退役（T2）、dispatch 运行时（T3）、MCP+注入（T4）、UI（T5）、冒烟+验收（T6）。验收标准 1-7 对应：1→T4/T6、2→T3/T4/T6、3→T6 Step4、4→T4 注入跳过+T6、5→T3 锁+T1 唯一键、6→T6、7→各 Task 门。
- **占位符扫描**：T3 骨架里「app 会话行时序」标注为实施定案并给出完整决策序列（非 TBD）；T5 设置挂载点标注「实施时定位」——这是事实（项目设置区结构未勘察），已给出最小侵入原则与记录要求。
- **类型一致性**：`RosterEntry`/`CompiledAgent`（T2 定义，T4 使用）；`DispatchCore`（T3 定义，T4 工厂注入）；`QueryExecutor`（T3 内部）；`upsertOrchestrator` 签名保持不变（T2 决策）。

## 执行注意

- worktree `.claude/worktrees/req063-agent-workers`；分支 `feat/req063-agent-workers`。
- 退役 orchestrator 时 `a2a/index.ts` 的 `filterOutbound` 导出**保留**（dispatch 用）。
- MCP harness 照 `server/modules/kanban/tests/mcp-route.test.ts` 现成模式。
- 真实 provider 消耗只在 Task 6 Step 4（Archie 授权后）。
