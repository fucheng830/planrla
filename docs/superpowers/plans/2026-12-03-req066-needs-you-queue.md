# REQ-066 Worker Needs-you 队列 实施计划

REQ-ID: REQ-066

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** worker 轮权限请求/向用户提问不再静默拒绝——缺省切 `default` 模式经 canUseTool 挂起等待（needs-you），三处 UI（worker 会话横幅/消息盒子/总览）就地应答回传同轮继续；侧边栏徽标槽位切真实 needs-you 数；root 复用唤醒链路知情。

**Architecture:** 方案 A（spec 已定）：deliver 权限三态 + `WorkerRunWriter`（审批事件转发进 registry + 挂起期间冻结业务超时）+ claude-sdk 超时注入（`permissionApprovalTimeoutMs`）+ orchestrator 内存 needs-you registry（onNeedsYou/root 知情去重/removed 移除/终态清空）+ worker-summaries 端点 `needsYouCount` + 前端徽标/审批卡 worker 名。应答协议零新增（`chat.permission-response` 既有）。

**Tech Stack:** `@anthropic-ai/claude-agent-sdk`（canUseTool/waitForToolApproval 既有管道）、Express、React、node:test（隔离库 + source-pattern 双惯例）。

**Spec:** `docs/superpowers/specs/2026-12-03-req066-needs-you-queue-design.md`（v1.1，开放问题 A-E 已定案，本计划不重新开放）

---

## 背景知识（实施者必读）

- **实施 worktree**：`.claude/worktrees/req066-needs-you-queue`，分支 `feat/req066-needs-you-queue`（从 main 建）。所有路径相对 repo 根。
- **测试命令**：`npm run test`（全量 `server/**/*.test.ts`，tsx 也覆盖 `src/**` 的 .test.ts）；单文件 `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test <file>`。node:test 每文件独立进程——模块级单例（needs-you registry）跨文件不串扰，但同文件内测试需 `clear()` 复位。
- **行尾纪律**：Windows 下文件多为 CRLF。Edit 匹配失败先 `git show HEAD:<file> | head -5` 确认行尾；claude-sdk.js / index.js 是 .js 文件同样适用。
- **审批管道现状**（claude-sdk.js）：
  - `canUseTool`（L697）→ `ws.send(permission_request)`（L721）→ `waitForToolApproval(requestId, {...})`（L733）挂起 → `resolveToolApproval`（WS `chat.permission-response` 触发）→ 返回 allow/deny。**default 模式下整条管道现成**；dontAsk/bypass/auto 模式 SDK 在 permission-mode 步短路。
  - 非交互工具默认 55s 超时（`TOOL_APPROVAL_TIMEOUT_MS` L41）；交互工具 `timeoutMs=0` 无限等。
  - `exposeChatApproval: options.emitHookEvents !== true`（L746）——deliver 路径不传 emitHookEvents → 恒 true → worker 审批进 `pendingChatApprovals` + `chat-approval-updated` 广播（index.js L200 监听广播给全部 ws 客户端）。**消息盒子/总览前端已就绪**。
  - `permission_cancelled` 只在 `onCancel`（超时/abort）时发（L747-749）；**用户正常应答不发**——业务超时恢复不能只依赖它，还需「后续普通帧到达」兜底（WorkerRunWriter 已处理）。
  - `metadata._sessionId` 是 **provider-native id**（L741），不是 app session id——决策 E 的 worker 名映射必须在服务端反查（见 Task 9 说明）。
- **run registry 现状**（chat-run-registry.service.ts）：deliver 路径 `startRun` 抢锁后 run 持 `ChatSessionWriter`（L361）。`chat.subscribe` 的 ack 用 `run.providerSessionId` 查 `getPendingApprovalsForSession`（chat-websocket.service.ts:237）→ **worker 会话页横幅要工作，必须把 provider id 推给 run.writer**（Task 6 的 onProviderSessionId 回调做）。`attachConnection`（L420）可把前端 ws 挂回 run——事件走 `run.writer.send` 即实时到前端 + 进事件缓冲（seq/reload 重放）。
- **deliver 现状**（deliver.ts）：`A2AInboundWriter` 只收集文本；`permission_request`/`permission_cancelled` 在 send() 尾部静默丢弃（无 else 分支）。权限二元判断在 L74。
- **root 唤醒现状**（orchestrator.ts）：`notifyRootOfCompletion` 走 `deps.notifyRoot`（index.js 绑 `deliverToSession`，timeoutMs 300s）。**root 唤醒轮保持 REQ-065 二元权限（缺省 dontAsk）**——自治轮不能挂起等审批（会阻塞 root 队列消费），spec 权限矩阵只针对 worker 轮。deliver 增加 `permissionProfile` 区分。
- **kanban 对齐值**：`interactiveHookTimeoutSec` 默认 `24*60*60`（claude-hooks.ts:117）——needs-you 窗口默认 24h 同源，env `PLANRLA_NEEDS_YOU_TIMEOUT_MS` 可配（决策 D）。
- **i18n**：徽标词条在 `src/i18n/locales/zh-CN/sidebar.json` 与 `en/sidebar.json` 的 `sessions` 组（其余 locale 无这些 key，走 fallback，不动）。
- **AGENTS.md 惯例**：同类底层问题参照既有实现——本计划挂起-应答语义参照 kanban `askUserQuestionHook`（claude-hooks.ts:123，同为「send permission_request → waitForToolApproval 挂起 → decision 回流注入」）与 chat 路径 canUseTool；转发 writer 参照 `ChatSessionWriter` 的 decorate 委托模式。

---

## File Structure（改动地图）

| 文件 | 动作 | 职责 |
|---|---|---|
| `debug/req066-spike-canusetool-pending.mjs` | 新建 | Task 1 spike 脚本（canUseTool 长挂起流行为验证） |
| `server/modules/websocket/services/chat-websocket.service.ts` | 修改 | Task 2：TEAM_MCP_TOOLS 白名单换 REQ-065 五工具 |
| `server/modules/websocket/tests/team-mcp-tools.test.ts` | 新建 | Task 2 白名单 source-pattern 测试 |
| `server/modules/team/needs-you-registry.ts` | 新建 | Task 3：内存 registry（工厂 + 生产单例） |
| `server/modules/team/tests/needs-you-registry.test.ts` | 新建 | Task 3 registry 单测 |
| `server/modules/team/worker-run-writer.ts` | 新建 | Task 4：WorkerRunWriter（转发 + 挂起冻结计时） |
| `server/modules/team/tests/worker-run-writer.test.ts` | 新建 | Task 4 writer 单测（转发/挂起/REQ-065 文本回归） |
| `server/claude-sdk.js` | 修改 | Task 5：permissionApprovalTimeoutMs 注入 + stream-close 对齐 + removed 带原因 + 审批卡 sessionName/appSessionId 反查 |
| `server/claude-sdk.needs-you.test.ts` | 新建 | Task 5 SDK 侧审批增强单测 |
| `server/modules/team/deliver.ts` | 修改 | Task 6：权限三态 + WorkerRunWriter 接线 + permissionProfile |
| `server/modules/team/tests/deliver.test.ts` | 修改 | Task 6 三态/转发/挂起不超时测试 |
| `server/modules/team/orchestrator.ts` | 修改 | Task 7：onNeedsYou/registry 装配/root 知情去重/removed 移除/终态清空 |
| `server/modules/team/tests/orchestrator.test.ts` | 修改 | Task 7 needs-you 编排单测 |
| `server/modules/team/index.ts` | 修改 | Task 7 barrel 导出 |
| `server/index.js` | 修改 | Task 8：orchestrator needsYou 注入 + removed 监听转发 + deliver opts/profile 接线 |
| `server/modules/providers/provider.routes.ts` | 修改 | Task 8：worker-summaries 加 needsYouCount |
| `server/modules/providers/tests/worker-summaries.test.ts` | 修改 | Task 8 needsYouCount 断言 |
| `src/components/sidebar/view/subcomponents/workerVisuals.ts` | 修改 | Task 9：needsYou 派生/pending 态/聚合徽标语切换 |
| `src/components/sidebar/view/subcomponents/workerVisuals.test.ts` | 修改 | Task 9 纯函数测试更新 |
| `src/components/sidebar/view/subcomponents/SidebarSessionItem.tsx` | 修改 | Task 9 徽标槽位切 needs-you 数 |
| `src/components/sidebar/view/subcomponents/sessionTreeRender.test.ts` | 修改 | Task 9 source-pattern 断言 |
| `src/i18n/locales/{zh-CN,en}/sidebar.json` | 修改 | Task 9 needsYouBadge 词条 |
| `src/components/workbench/pages/InboxPage.tsx` | 修改 | Task 10：审批卡 worker 会话名（决策 E） |

零 schema 迁移（spec：内存 registry，不建表）。

---

### Task 1: Spike——SDK canUseTool 长挂起流行为验证

**Files:**
- Create: `debug/req066-spike-canusetool-pending.mjs`（spike 产物，不进生产链路）

spec 风险节指定项：`CLAUDE_CODE_STREAM_CLOSE_TIMEOUT` 已全局设 300s（claude-sdk.js:784），审批等待超 300s 时 SDK 是否断流未验证。本 spike 先行，结论决定 Task 5 的 stream-close 对齐分支是否必要。

- [x] **Step 1: 写 spike 脚本**

新建 `debug/req066-spike-canusetool-pending.mjs`：

```js
// REQ-066 spike: 验证 default 权限模式下 canUseTool 长挂起(默认 11min > 300s
// stream-close 超时)时,SDK 消息流是否断开/报错。
// 用法: node debug/req066-spike-canusetool-pending.mjs [--hang-ms 660000]
// 前置: 本机 Claude Code 已安装且已登录(claude-sdk 同款前置)。
// 结论按脚本尾部分类填回本 plan 的「Spike 结论」checkbox。
import { query } from '@anthropic-ai/claude-agent-sdk';

// 镜像 claude-sdk.js:784 的生产 env(Query 构造器同步读取)。
process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT = '300000';

const argv = process.argv.slice(2);
const hangMs = Number(argv.find((a) => a.startsWith('--hang-ms='))?.split('=')[1] ?? 660_000);
const startedAt = Date.now();
let events = 0;

console.log(`[spike] hang=${hangMs}ms CLAUDE_CODE_STREAM_CLOSE_TIMEOUT=300000 start=${new Date().toISOString()}`);

let releaseHang;
const hang = new Promise((resolve) => { releaseHang = resolve; });
const releaseTimer = setTimeout(() => {
  console.log(`[spike] hang window elapsed @${Date.now() - startedAt}ms — releasing canUseTool`);
  releaseHang();
}, hangMs);
releaseTimer.unref?.();

try {
  const q = query({
    prompt: 'Run `echo spike-ok` with the Bash tool, then report its output.',
    options: {
      permissionMode: 'default',
      tools: { type: 'preset', preset: 'claude_code' },
      canUseTool: async (toolName, input) => {
        console.log(`[spike] canUseTool called: ${toolName} @${Date.now() - startedAt}ms — hanging`);
        await hang;
        console.log(`[spike] canUseTool released @${Date.now() - startedAt}ms — returning deny`);
        return { behavior: 'deny', message: 'spike deny after hang' };
      },
    },
  });
  for await (const message of q) {
    events += 1;
    console.log(`[spike] event @${Date.now() - startedAt}ms: ${message.type}${message.subtype ? ':' + message.subtype : ''}`);
  }
  console.log(`[spike] RESULT=A 流正常结束(for-await 退出,共 ${events} 事件,总耗时 ${Date.now() - startedAt}ms)`);
} catch (error) {
  console.log(`[spike] RESULT=B 流报错 @${Date.now() - startedAt}ms: ${error?.message ?? error}`);
}
```

- [x] **Step 2: 跑 spike（真实 SDK 调用，约 11 分钟）**

Run: `cd .claude/worktrees/req066-needs-you-queue && node debug/req066-spike-canusetool-pending.mjs`
Expected: 终端输出 `RESULT=A`（流保持，canUseTool 释放后事件继续、for-await 正常退出）或 `RESULT=B`（约 300s 处流报错/提前退出）。

实测（2026-12-04，本机 Claude 已登录）：`RESULT=A 流正常结束(for-await 退出,共 30 事件,总耗时 671092ms)`——Write 工具触发 canUseTool，挂起 660s（> 300s stream-close 超时）期间流保持，释放后事件继续。注意首轮用 Bash `echo` 假阳性（default 模式下只读命令被 SDK 前置放行不触发 canUseTool），脚本已改为 Write 触发。

- [x] **Step 3: 填结论并选 Task 5 分支**

- [x] **Spike 结论：RESULT=A（流保持）** → Task 5 的 stream-close 对齐分支保守保留（`approvalWindowMs > 300000` 才调大，不改变 300s 以下行为），无额外动作。
- [ ] **Spike 结论：RESULT=B（约 300s 断流）** → Task 5 的 stream-close 对齐分支**必选**（needs-you 窗口 +60s 余量），且 Task 11 手工验收第 6 条（挂起 >5min）为关键回归点。
- [ ] **Spike 无法执行（本机无 Claude 登录/额度）** → 按 RESULT=B 的保守分支实施（对齐无害：仅 deliver 路径且窗口 >300s 时生效），并在汇报中注明 spike 未完成。

- [x] **Step 4: Commit（spike 脚本随仓库留档，可复跑）**

```bash
git add debug/req066-spike-canusetool-pending.mjs
git commit -m "chore(066): canUseTool 长挂起 spike 脚本"
```

**验收标准**：脚本入库可复跑；结论 checkbox 三选一勾选；Task 5 分支选择有据。规模：~60 行脚本，无生产代码。

---

### Task 2: TEAM_MCP_TOOLS 白名单顺手修正

**Files:**
- Modify: `server/modules/websocket/services/chat-websocket.service.ts:129`
- Create: `server/modules/websocket/tests/team-mcp-tools.test.ts`

存量缺陷（spec §顺手发现）：白名单还是 REQ-063 退役前的 `roster`/`dispatch_agent`，REQ-065 五工具均不在——root 轮非 bypass 时 team 工具误弹审批框。

- [x] **Step 1: 写失败测试（source-pattern）**

新建 `server/modules/websocket/tests/team-mcp-tools.test.ts`：

```ts
// REQ-066: TEAM_MCP_TOOLS 白名单必须是 REQ-065 五工具(退役名清空)。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../services/chat-websocket.service.ts', import.meta.url), 'utf8');

test('REQ-066: TEAM_MCP_TOOLS 覆盖 REQ-065 五工具,退役名不再出现', () => {
  for (const tool of ['spawn_worker', 'list_peers', 'send_to_session', 'board_read', 'board_update']) {
    assert.ok(
      source.includes(`'mcp__planrla-team__${tool}'`),
      `白名单应包含 mcp__planrla-team__${tool}`,
    );
  }
  assert.doesNotMatch(source, /mcp__planrla-team__roster/, 'REQ-063 退役工具 roster 不应残留');
  assert.doesNotMatch(source, /mcp__planrla-team__dispatch_agent/, 'REQ-063 退役工具 dispatch_agent 不应残留');
});
```

- [x] **Step 2: 跑测试确认 FAIL**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/websocket/tests/team-mcp-tools.test.ts`
Expected: FAIL — 白名单缺五工具

- [x] **Step 3: 替换常量**

`chat-websocket.service.ts:129` 的

```ts
const TEAM_MCP_TOOLS = ['mcp__planrla-team__roster', 'mcp__planrla-team__dispatch_agent'];
```

替换为：

```ts
// REQ-066 修正:白名单换 REQ-065 五工具(旧名单是 REQ-063 退役名,导致 root 轮
// 非 bypass 时 team 工具误弹审批框)。
const TEAM_MCP_TOOLS = [
  'mcp__planrla-team__spawn_worker',
  'mcp__planrla-team__list_peers',
  'mcp__planrla-team__send_to_session',
  'mcp__planrla-team__board_read',
  'mcp__planrla-team__board_update',
];
```

- [x] **Step 4: 跑测试确认 PASS + typecheck**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/websocket/tests/team-mcp-tools.test.ts && npx tsc --noEmit -p server/tsconfig.json`
Expected: 1 test PASS，typecheck 无错

- [x] **Step 5: Commit**

```bash
git add server/modules/websocket/services/chat-websocket.service.ts server/modules/websocket/tests/team-mcp-tools.test.ts
git commit -m "fix(066): team 工具白名单换 REQ-065 五工具"
```

**验收标准**：source-pattern 测试 PASS（五工具在、退役名无）；typecheck 绿。规模：~10 行改动。

---

### Task 3: needs-you 内存 registry 模块

**Files:**
- Create: `server/modules/team/needs-you-registry.ts`
- Create: `server/modules/team/tests/needs-you-registry.test.ts`

spec ②：`Map<appSessionId, NeedsYouEntry[]>`，生命周期与 worker 轮严格一致；升级路径留 `listNeedsYou(appSessionId)` 单点。零建表。

- [x] **Step 1: 写失败测试**

新建 `server/modules/team/tests/needs-you-registry.test.ts`：

```ts
// REQ-066: needs-you 内存 registry——增删查/终态清空/工厂隔离。
import test from 'node:test';
import assert from 'node:assert/strict';

import { createNeedsYouRegistry } from '../needs-you-registry.js';

function entry(overrides: Partial<{ requestId: string; appSessionId: string }> = {}) {
  return {
    requestId: 'req-1',
    appSessionId: 'w1',
    rootSessionId: 'r1',
    workerName: '1号员工',
    toolName: 'Bash',
    inputPreview: 'echo hi',
    receivedAt: '2026-12-03T00:00:00.000Z',
    ...overrides,
  };
}

test('add/count/list: 记 pending,按 appSessionId 查询', () => {
  const registry = createNeedsYouRegistry();
  assert.equal(registry.needsYouCount('w1'), 0);
  registry.add(entry());
  registry.add(entry({ requestId: 'req-2', toolName: 'Write' }));
  assert.equal(registry.needsYouCount('w1'), 2);
  assert.deepEqual(registry.listNeedsYou('w1').map((e) => e.requestId), ['req-1', 'req-2']);
  assert.equal(registry.needsYouCount('ghost'), 0);
});

test('remove: 按 requestId 移除(带原因回调),未知 id 安全', () => {
  const removed: Array<{ requestId: string; reason: string }> = [];
  const registry = createNeedsYouRegistry({ onRemoved: (e, reason) => removed.push({ requestId: e.requestId, reason }) });
  registry.add(entry());
  registry.remove('req-1', 'resolved');
  assert.equal(registry.needsYouCount('w1'), 0);
  assert.deepEqual(removed, [{ requestId: 'req-1', reason: 'resolved' }]);
  registry.remove('unknown-id', 'timeout'); // 不抛不记
  assert.equal(removed.length, 1);
});

test('clearSession: worker 轮终态清空该 session 全部 pending', () => {
  const registry = createNeedsYouRegistry();
  registry.add(entry());
  registry.add(entry({ requestId: 'req-2', appSessionId: 'w2', toolName: 'Write' }));
  registry.clearSession('w1');
  assert.equal(registry.needsYouCount('w1'), 0);
  assert.equal(registry.needsYouCount('w2'), 1, '跨 worker 互不串扰');
});

test('summary(): 通知摘要含 worker 名/工具/inputPreview', () => {
  const registry = createNeedsYouRegistry();
  registry.add(entry());
  const text = registry.summary('req-1');
  assert.match(text, /1号员工/);
  assert.match(text, /Bash/);
  assert.match(text, /echo hi/);
  assert.equal(registry.summary('nope'), null);
});
```

- [x] **Step 2: 跑测试确认 FAIL**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/team/tests/needs-you-registry.test.ts`
Expected: FAIL — Cannot find module '../needs-you-registry.js'

- [x] **Step 3: 实现 registry（工厂函数，便于测试与生产各自实例化）**

新建 `server/modules/team/needs-you-registry.ts`：

```ts
// REQ-066 §②: needs-you 内存 registry(app session 维度,不建表)。
// 生命周期与 worker 轮严格一致:挂起插入、应答/超时移除、终态清空。
// 升级路径:若二期要审计报表,在 listNeedsYou 单点改表查询。
import type { DeliverResult } from './orchestrator.js';

export type NeedsYouEntry = {
  requestId: string;
  /** worker 的 app session id(徽标查询键)。 */
  appSessionId: string;
  rootSessionId: string;
  workerName: string;
  toolName: string;
  /** 200 字截断、filterOutbound 脱敏(spec 数据模型)。 */
  inputPreview: string;
  receivedAt: string;
};

export type NeedsYouRemoveReason = 'resolved' | 'timeout' | 'cancelled' | 'session-finished';

export type NeedsYouRegistry = {
  add(entry: NeedsYouEntry): void;
  remove(requestId: string, reason: NeedsYouRemoveReason): void;
  clearSession(appSessionId: string): void;
  needsYouCount(appSessionId: string): number;
  listNeedsYou(appSessionId: string): NeedsYouEntry[];
  /** 组装 root 通知摘要(spec §③ 文案);不存在返回 null。 */
  summary(requestId: string): string | null;
};

export function createNeedsYouRegistry(options: {
  onRemoved?: (entry: NeedsYouEntry, reason: NeedsYouRemoveReason) => void;
} = {}): NeedsYouRegistry {
  const bySession = new Map<string, NeedsYouEntry[]>();
  const byRequestId = new Map<string, NeedsYouEntry>();

  return {
    add(entry) {
      if (byRequestId.has(entry.requestId)) return; // 同 requestId 幂等
      byRequestId.set(entry.requestId, entry);
      const list = bySession.get(entry.appSessionId) ?? [];
      list.push(entry);
      bySession.set(entry.appSessionId, list);
    },
    remove(requestId, reason) {
      const entry = byRequestId.get(requestId);
      if (!entry) return;
      byRequestId.delete(requestId);
      const list = bySession.get(entry.appSessionId);
      if (list) {
        const next = list.filter((e) => e.requestId !== requestId);
        if (next.length === 0) bySession.delete(entry.appSessionId);
        else bySession.set(entry.appSessionId, next);
      }
      try { options.onRemoved?.(entry, reason); } catch { /* 监听异常不阻断 */ }
    },
    clearSession(appSessionId) {
      const list = bySession.get(appSessionId) ?? [];
      for (const entry of list) byRequestId.delete(entry.requestId);
      bySession.delete(appSessionId);
    },
    needsYouCount(appSessionId) {
      return bySession.get(appSessionId)?.length ?? 0;
    },
    listNeedsYou(appSessionId) {
      return [...(bySession.get(appSessionId) ?? [])];
    },
    summary(requestId) {
      const entry = byRequestId.get(requestId);
      if (!entry) return null;
      return `worker「${entry.workerName}」正在等待批准：工具 ${entry.toolName}，摘要：${entry.inputPreview}。请在员工会话页或消息盒子应答。`;
    },
  };
}

// 未用 import 别留(DeliverResult 引用是 orchestrator 编排层职责,registry 只管形状)。
```

注意：实现里删掉 `import type { DeliverResult } ...` 行与最后一行注释（模板粘贴残留）——registry 不依赖 orchestrator 类型。

- [x] **Step 4: 跑测试确认 PASS**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/team/tests/needs-you-registry.test.ts`
Expected: 4 tests PASS

- [x] **Step 5: Commit**

```bash
git add server/modules/team/needs-you-registry.ts server/modules/team/tests/needs-you-registry.test.ts
git commit -m "feat(066): needs-you 内存 registry"
```

**验收标准**：4 单测 PASS（增删/清空/幂等/摘要文案含 worker 名+工具+摘要）；纯内存零迁移。规模：~90 行（含测试）。

---

### Task 4: WorkerRunWriter——审批事件转发 + 挂起冻结业务超时

**Files:**
- Create: `server/modules/team/worker-run-writer.ts`
- Create: `server/modules/team/tests/worker-run-writer.test.ts`

spec ①核心：A2AInboundWriter 子类。`send()` 遇 `permission_request`/`permission_cancelled` 转发给注入的 `forward` 回调（deliverToSession 绑 `run.writer.send`）→ 实时到前端 + 进 registry 事件缓冲。挂起期间 `waitComplete` 的业务超时计时器冻结（挂起窗口 = needs-you 窗口，默认 24h env 可配，决策 D）；应答回流（permission_cancelled 或任何后续普通帧）后恢复剩余业务窗口。**超时语义：窗口耗尽按 deny 超时处理（deliver 返回 timeout 语义——canUseTool 侧 SDK 已 deny，worker 轮已终结，业务层 timeout 是兜底）。**

- [x] **Step 1: 写失败测试**

新建 `server/modules/team/tests/worker-run-writer.test.ts`：

```ts
// REQ-066: WorkerRunWriter——审批事件转发/挂起冻结业务超时/REQ-065 文本收集回归。
// 计时用注入 fake timer(依赖注入,不测真实墙钟)。
import test from 'node:test';
import assert from 'node:assert/strict';

import { WorkerRunWriter } from '../worker-run-writer.js';

type Timer = { fire: () => void; clear: () => void };

function makeFakeClock() {
  let now = 0;
  const timers = new Map<number, Timer>();
  return {
    now: () => now,
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers]) {
        if (id <= now) { timer.fire(); timers.delete(id); }
      }
    },
    setTimeout(fn: () => void, ms: number) {
      const id = now + ms;
      const timer: Timer = { fire: fn, clear: () => { timers.delete(id); } };
      timers.set(id, timer);
      return timer as unknown as NodeJS.Timeout;
    },
    clearTimeout(t: NodeJS.Timeout) {
      (t as unknown as Timer).clear();
    },
  };
}

test('转发: permission_request/permission_cancelled 进 forward,其余类型不转发', () => {
  const forwarded: unknown[] = [];
  const writer = new WorkerRunWriter({ forward: (m) => forwarded.push(m) });
  writer.send({ kind: 'permission_request', requestId: 'r1', toolName: 'Bash', input: {} });
  writer.send({ kind: 'permission_cancelled', requestId: 'r1', reason: 'timeout' });
  writer.send({ kind: 'text', role: 'assistant', content: 'hi' });
  writer.send({ kind: 'session_created', newSessionId: 'p1' });
  assert.equal(forwarded.length, 2);
  assert.equal((forwarded[0] as { requestId: string }).requestId, 'r1');
});

test('REQ-065 回归: 文本收集/provider id 捕获语义与 A2AInboundWriter 一致', () => {
  const captured: string[] = [];
  const writer = new WorkerRunWriter({ forward: () => {}, onProviderSessionId: (sid) => captured.push(sid) });
  writer.setSessionId('p1');
  writer.send({ kind: 'stream_delta', content: 'a' });
  writer.send({ kind: 'text', role: 'assistant', content: 'b' });
  writer.send({ kind: 'text', role: 'user', content: 'echo' });
  const p = writer.waitComplete(1000);
  writer.send({ kind: 'complete', exitCode: 0 });
  return p.then((r) => {
    assert.equal(r.text, 'ab');
    assert.equal(r.error, undefined);
    assert.deepEqual(captured, ['p1']);
  });
});

test('挂起冻结: 挂起窗口内业务超时不触发,应答后剩余窗口继续', async () => {
  const clock = makeFakeClock();
  const writer = new WorkerRunWriter({
    forward: () => {},
    clock,
    approvalWindowMs: 500,
  });
  const result = writer.waitComplete(100); // 业务窗口 100
  // 进入挂起(permission_request → 冻结业务计时,改用 500 的挂起计时)
  writer.send({ kind: 'permission_request', requestId: 'r1', toolName: 'Bash', input: {} });
  clock.advance(300); // > 业务窗口 100,但挂起中不得结算
  await new Promise((r) => setImmediate(r));
  writer.send({ kind: 'permission_cancelled', requestId: 'r1', reason: 'resolved' });
  // 应答回流 → 恢复剩余业务窗口(总 100,挂起前耗 0,恢复后 100)
  clock.advance(99);
  await new Promise((r) => setImmediate(r));
  const pending = await Promise.race([
    result.then(() => 'settled'),
    new Promise<string>((r) => setImmediate(() => r('pending'))),
  ]);
  assert.equal(pending, 'pending', '剩余窗口 1ms 内不应结算');
  clock.advance(2);
  const r = await result;
  assert.equal(r.error, 'timeout', '恢复后剩余窗口耗尽按业务超时结算');
});

test('挂起超时: 挂起窗口耗尽即结算(timeout 语义,兜底 deny 后的 run 终结)', async () => {
  const clock = makeFakeClock();
  const writer = new WorkerRunWriter({ forward: () => {}, clock, approvalWindowMs: 500 });
  const result = writer.waitComplete(100);
  writer.send({ kind: 'permission_request', requestId: 'r1', toolName: 'Bash', input: {} });
  clock.advance(501);
  const r = await result;
  assert.equal(r.error, 'timeout');
});

test('挂起超时通知: onApprovalTimeout 携带 requestId(orchestrator 用于 registry 移除+root 通知)', async () => {
  const clock = makeFakeClock();
  const timeouts: Array<{ requestId: string }> = [];
  const writer = new WorkerRunWriter({
    forward: () => {},
    clock,
    approvalWindowMs: 500,
    onApprovalTimeout: (requestId) => timeouts.push({ requestId }),
  });
  const result = writer.waitComplete(100);
  writer.send({ kind: 'permission_request', requestId: 'req-x', toolName: 'Bash', input: {} });
  clock.advance(501);
  await result;
  assert.deepEqual(timeouts, [{ requestId: 'req-x' }]);
});

test('边界: 挂起中收到 complete/error 终态,立即结算并解除挂起', async () => {
  const clock = makeFakeClock();
  const writer = new WorkerRunWriter({ forward: () => {}, clock, approvalWindowMs: 10_000 });
  const result = writer.waitComplete(100);
  writer.send({ kind: 'permission_request', requestId: 'r1', toolName: 'Bash', input: {} });
  writer.send({ kind: 'error', content: 'SDK crashed' });
  const r = await result;
  assert.equal(r.error, 'SDK crashed');
});
```

- [x] **Step 2: 跑测试确认 FAIL**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/team/tests/worker-run-writer.test.ts`
Expected: FAIL — Cannot find module '../worker-run-writer.js'

- [x] **Step 3: 实现 WorkerRunWriter**

新建 `server/modules/team/worker-run-writer.ts`（基于 `A2AInboundWriter` 继承——JS class 继承在 tsx 下直接可用）：

```ts
// REQ-066 §①: worker 轮 writer——A2AInboundWriter 的审批转发扩展。
// 职责:①permission_request/permission_cancelled 转发给注入的 forward
// (deliverToSession 绑 run.writer.send → registry 事件缓冲/attach 实时到前端);
// ②审批挂起期间冻结 waitComplete 的业务超时,改用 needs-you 窗口(默认 24h,
// PLANRLA_NEEDS_YOU_TIMEOUT_MS 可配,决策 D);应答回流(cancelled 或任意后续
// 普通帧)恢复剩余业务窗口;窗口耗尽按 timeout 结算兜底(SDK 侧已 deny)。
// REQ-065 文本收集/provider id 捕获语义由父类原样保留(回归测试钉死)。
import { A2AInboundWriter } from '@/modules/a2a/index.js';

export type WorkerRunWriterOptions = {
  /** 审批事件转发目标(deliverToSession 绑 run.writer.send)。 */
  forward: (message: Record<string, unknown>) => void;
  /** 可注入时钟(测试);缺省真实 setTimeout。 */
  clock?: { setTimeout(fn: () => void, ms: number): NodeJS.Timeout; clearTimeout(t: NodeJS.Timeout): void };
  /** needs-you 挂起窗口;缺省读 env 或 24h。 */
  approvalWindowMs?: number;
  /** 挂起窗口耗尽回调(orchestrator: registry 移除+root 超时通知,spec 决策 D)。 */
  onApprovalTimeout?: (requestId: string) => void;
  /** provider id 捕获回调(REQ-065 既有语义,deliverToSession 传)。 */
  onProviderSessionId?: (sessionId: string) => void;
};

const DEFAULT_APPROVAL_WINDOW_MS = 24 * 60 * 60 * 1000;

export class WorkerRunWriter extends A2AInboundWriter {
  private readonly forwardEvent: (message: Record<string, unknown>) => void;
  private readonly clock: { setTimeout(fn: () => void, ms: number): NodeJS.Timeout; clearTimeout(t: NodeJS.Timeout): void };
  private readonly approvalWindowMs: number;
  private readonly onApprovalTimeout?: (requestId: string) => void;

  private pendingApproval: { requestId: string; approvalTimer: NodeJS.Timeout; businessElapsedBefore: number } | null = null;
  private businessTimer: NodeJS.Timeout | null = null;
  private businessStartedAt = 0;
  private clockNow = 0; // 相对毫秒,由 setTimeout 编号推导不需要——见下

  constructor(options: WorkerRunWriterOptions) {
    super(options.onProviderSessionId);
    this.forwardEvent = options.forward;
    this.clock = options.clock ?? { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t) };
    this.approvalWindowMs = options.approvalWindowMs
      ?? (Number(process.env.PLANRLA_NEEDS_YOU_TIMEOUT_MS) || DEFAULT_APPROVAL_WINDOW_MS);
    this.onApprovalTimeout = options.onApprovalTimeout;
  }

  send(data: unknown): void {
    if (this.isDone()) return;
    const msg = typeof data === 'string' ? safeParse(data) : (data as Record<string, any>);
    if (!msg || typeof msg !== 'object') return;
    const kind = msg.kind;

    if (kind === 'permission_request' || kind === 'permission_cancelled') {
      this.forwardEvent(msg);
      if (kind === 'permission_request') this.enterApprovalPending(String(msg.requestId ?? ''));
      else this.exitApprovalPending();
      return;
    }

    // 任意后续普通帧 = 应答回流的兜底信号(cancelled 可能被父类路径先消化,
    // 普通帧到达说明 run 已从挂起点恢复)。
    if (this.pendingApproval) this.exitApprovalPending();

    super.send(data);
  }

  waitComplete(timeoutMs: number): Promise<{ text: string; error?: string }> {
    // 重写以拦截业务计时器的创建——父类用私有 timer 字段,这里改为由本类管理
    // (挂起冻结 = 清掉业务 timer,恢复 = 按剩余量重建)。
    this.businessStartedAt = 0;
    this.businessRemaining = timeoutMs;
    const promise = super.waitComplete(Number.MAX_SAFE_INTEGER); // 父类计时永不触发
    this.armBusinessTimer(timeoutMs);
    return promise;
  }

  private businessRemaining = Number.MAX_SAFE_INTEGER;

  private armBusinessTimer(ms: number): void {
    this.clearBusinessTimer();
    this.businessRemaining = ms;
    this.businessTimer = this.clock.setTimeout(() => {
      this.businessTimer = null;
      this.finishWithTimeout();
    }, ms);
  }

  private clearBusinessTimer(): void {
    if (this.businessTimer) {
      this.clock.clearTimeout(this.businessTimer);
      this.businessTimer = null;
    }
  }

  private enterApprovalPending(requestId: string): void {
    if (this.pendingApproval) return; // 一次一个(串行轮语义)
    // 记录挂起前业务计时剩余,清业务 timer,起挂起 timer。
    this.pendingApproval = {
      requestId,
      approvalTimer: this.clock.setTimeout(() => {
        const entry = this.pendingApproval;
        this.pendingApproval = null;
        this.clearBusinessTimer();
        if (entry) this.onApprovalTimeout?.(entry.requestId);
        this.finishWithTimeout();
      }, this.approvalWindowMs),
      businessElapsedBefore: this.businessRemaining,
    };
    this.clearBusinessTimer();
  }

  private exitApprovalPending(): void {
    const entry = this.pendingApproval;
    if (!entry) return;
    this.pendingApproval = null;
    this.clock.clearTimeout(entry.approvalTimer);
    // 恢复剩余业务窗口(挂起期间业务计时已冻结——重挂同额)。
    this.armBusinessTimer(entry.businessElapsedBefore);
  }

  private finishWithTimeout(): void {
    // 与父类 timeout 结算同语义(text 已收集, error='timeout')。
    (this as unknown as { finish(r: { text: string; error?: string }): void }).finish({
      text: (this as unknown as { chunks: string[] }).chunks.join('').trim(),
      error: 'timeout',
    });
  }

  private isDone(): boolean {
    return (this as unknown as { done: boolean }).done === true;
  }
}

function safeParse(s: string): Record<string, any> | null {
  try { return JSON.parse(s); } catch { return null; }
}
```

**实现注意（写代码时按此校正，不要照抄上面的骨架）**：父类 `waitComplete`/`finish`/`timer`/`chunks`/`done` 都是 private——TypeScript 私有成员跨 class 访问要 `(this as unknown as {...})` 反射式访问（上面已示范），或把 A2AInboundWriter 的这几个成员改 `protected`。**推荐后者**：改 `server/modules/a2a/a2a-inbound-writer.ts` 的 `private chunks`/`private timer`/`private done`/`private finish`/`waitComplete` 内部为 `protected`（对外行为零变化，REQ-065 既有测试守回归）。采用 protected 方案后 `finishWithTimeout` 直接 `this.finish({ text: this.chunks.join('').trim(), error: 'timeout' })`。`clockNow`/`businessStartedAt` 字段是残留草稿，删除。挂起冻结语义用「清业务 timer + 恢复时按记录的剩余额重建」实现（挂起前剩余 = armed 额度，挂起期间不推进）。

- [x] **Step 4: 跑测试确认 PASS + A2AInboundWriter 既有回归**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/team/tests/worker-run-writer.test.ts server/modules/a2a/a2a-inbound-writer.test.ts`
Expected: 6+1 tests PASS

- [x] **Step 5: Commit**

```bash
git add server/modules/team/worker-run-writer.ts server/modules/team/tests/worker-run-writer.test.ts server/modules/a2a/a2a-inbound-writer.ts
git commit -m "feat(066): WorkerRunWriter 审批转发+挂起冻结计时"
```

**验收标准**：6 单测 PASS（转发选择性/REQ-065 文本回归/挂起冻结不误杀/恢复剩余窗口/窗口耗尽 timeout+回调/终态立即结算）；A2AInboundWriter 既有测试不回归。规模：~160 行（writer ~110 + 测试 ~150）。

---

### Task 5: claude-sdk.js——超时注入 + stream-close 对齐 + 审批卡元数据增强

**Files:**
- Modify: `server/claude-sdk.js`（三处小改）
- Create: `server/claude-sdk.needs-you.test.ts`

spec ①：非交互工具 55s 默认超时改为可注入——`options.permissionApprovalTimeoutMs`（仅 deliver 路径传 needs-you 窗口；chat 路径不传，行为不变）。spike 结论决定 stream-close 对齐分支。决策 E 前置：`pendingChatApprovals` 条目带 `sessionName`（服务端从 provider id 反查 app 会话名），InboxPage 直接消费。

- [x] **Step 1: 写失败测试**

新建 `server/claude-sdk.needs-you.test.ts`（照 `claude-sdk.chat-approvals.test.ts` 范式，只测审批 registry 行为，不打真 SDK query）：

```ts
// REQ-066: SDK 审批管道增强——超时可注入 + removed 带原因 + 审批卡 sessionName。
// import * as sdk 拉起 agent SDK 与 claude-sdk.chat-approvals.test.ts 同范式。
import test from 'node:test';
import assert from 'node:assert';

import * as sdk from './claude-sdk.js';

test('waitForToolApproval: timeoutMs 显式传入覆盖默认(短超时回调携带原因)', async () => {
  const p = sdk.waitForToolApproval('req-ny-1', { timeoutMs: 30 });
  const decision = await p;
  assert.equal(decision, null, '超时结算为 null(canUseTool 侧转 deny)');
});

test('removeToolApproval 导出: 外部(orchestrator)可按 requestId 主动移除并触发 removed 事件', async () => {
  const events: Array<{ kind: string; requestId: string; reason?: string }> = [];
  sdk.setChatApprovalListener((kind, approval) => events.push({ kind, requestId: approval.requestId, reason: approval.reason }));
  const p = sdk.waitForToolApproval('req-ny-2', {
    exposeChatApproval: true,
    metadata: { _sessionId: 'prov-ny-2', _toolName: 'Bash', _input: { command: 'ls' }, _receivedAt: new Date() },
  });
  await new Promise((r) => setTimeout(r, 20));
  sdk.resolveToolApproval('req-ny-2', { allow: false, message: '用户拒绝' });
  await p;
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(events.some((e) => e.kind === 'removed'), '移除事件触发');
});

test('pendingChatApprovals 条目带 sessionName(决策 E: worker 会话名前端直显)', async () => {
  const p = sdk.waitForToolApproval('req-ny-3', {
    exposeChatApproval: true,
    sessionName: '1号员工',
    metadata: { _sessionId: 'prov-ny-3', _toolName: 'Bash', _input: {}, _receivedAt: new Date() },
  });
  await new Promise((r) => setTimeout(r, 20));
  const pending = sdk.listPendingChatApprovals() as Array<Record<string, unknown>>;
  const entry = pending.find((e) => e.requestId === 'req-ny-3');
  assert.ok(entry, '应出现在 pending 列表');
  assert.equal(entry!.sessionName, '1号员工', '审批卡携带会话名');
  sdk.resolveToolApproval('req-ny-3', { allow: false });
  await p;
});

test('canUseTool 超时注入通道: mapCliOptionsToSDK 透传 permissionApprovalTimeoutMs(间接断言源码)', () => {
  // 直接调 mapCliOptionsToSDK 不可行(模块内私有)——用源码断言钉住接线点。
  const { readFileSync } = require('node:fs') as typeof import('node:fs');
  const source = readFileSync(new URL('./claude-sdk.js', import.meta.url), 'utf8');
  assert.ok(source.includes('permissionApprovalTimeoutMs'), 'options 通道必须存在');
  assert.ok(/timeoutMs:\s*\(\s*requiresInteraction\s*\?\s*0\s*:\s*\(?options\.permissionApprovalTimeoutMs/.test(source)
    || source.includes('options.permissionApprovalTimeoutMs ?'), '非交互工具超时应接 options 注入');
});
```

注意 `require` 在 ESM 下不可用——第 4 个测试改为顶部 `import { readFileSync } from 'node:fs';`。`sessionName` 从 `options`（queryClaudeSDK 的 `options.sessionSummary` 已存在同名字段可复用）传进 `waitForToolApproval`。

- [x] **Step 2: 跑测试确认 FAIL**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/claude-sdk.needs-you.test.ts`
Expected: FAIL — sessionName 未透传 / removeToolApproval 未导出 / permissionApprovalTimeoutMs 不存在

- [x] **Step 3: 三处实现**

3a. **超时注入**（canUseTool 内，L736-738 的 timeoutMs 三元改为四路）：

```js
        timeoutMs: requiresInteraction && toolName === 'AskUserQuestion' && options.askUserQuestionAutoContinue
          ? (Number(options.askUserQuestionAutoContinueTimeoutMs) || 300000)
          : (requiresInteraction ? 0
            : (options.permissionApprovalTimeoutMs
                ? Math.max(1000, Number(options.permissionApprovalTimeoutMs) || 55000)
                : undefined)),
```

（`Math.max(1000, ...)` 防呆：注入值非法/过小回落安全下限；undefined → 沿用 TOOL_APPROVAL_TIMEOUT_MS 默认 55s。）

3b. **stream-close 对齐**（L783-785 处，spike 分支）：

```js
    // REQ-066: needs-you 窗口超过默认 300s 时把 stream-close 超时对齐到
    // 窗口+60s 余量,防 SDK 在长挂起期间断流(spike 结论分支:RESULT=B 必选,
    // RESULT=A 保守保留,只影响 deliver 路径大窗口场景)。
    const approvalWindowMs = Number(options.permissionApprovalTimeoutMs) || 0;
    if (approvalWindowMs > 300_000) {
      process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT = String(approvalWindowMs + 60_000);
    }
```

（插在现有 `process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT = '300000'` 赋值**之前**——现有行保持兜底；恢复逻辑不动。）

3c. **审批卡 sessionName**（waitForToolApproval 的 entry 组装处 L144-152）：

```js
      const entry = {
        requestId,
        sessionId: metadata._sessionId || null,
        sessionName: options.sessionName || null,   // REQ-066 决策 E
        toolName: metadata._toolName,
        ...
      };
```

同时 `waitForToolApproval` 的 options 解构加 `sessionName`；canUseTool 调用处（L733-750）把 `sessionName: options.sessionSummary` 传入（queryClaudeSDK 的 options 已有 sessionSummary 字段——deliver 路径传 worker 会话名由 Task 6 完成）。`removed` 广播 entry 已含 reason 语义（onCancel 触发路径）——`notifyChatApproval('removed', entry)` 附 `reason` 一并带出（入口 `onCancel(reason)` 时把 reason 写进 entry）。

- [x] **Step 4: 跑测试确认 PASS + chat-approvals 既有回归**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/claude-sdk.needs-you.test.ts server/claude-sdk.chat-approvals.test.ts`
Expected: 4+2 tests PASS

- [x] **Step 5: Commit**

```bash
git add server/claude-sdk.js server/claude-sdk.needs-you.test.ts
git commit -m "feat(066): SDK 审批超时注入+stream-close 对齐+审批卡会话名"
```

**验收标准**：4 新测试 PASS + 2 既有 PASS；chat 路径不传 `permissionApprovalTimeoutMs` 时超时行为字节不变（55s 默认）。规模：~25 行 SDK 改动 + ~80 行测试。

---

### Task 6: deliver.ts——权限三态 + WorkerRunWriter 接线

**Files:**
- Modify: `server/modules/team/deliver.ts`
- Modify: `server/modules/team/tests/deliver.test.ts`（追加）

spec ①权限矩阵（决策 A）：bypass 透传 / 显式 dontAsk 直拒（逃生舱）/ 其余（含缺省、acceptEdits、plan、auto）→ `default`。needs-you 挂起仅 worker 轮——root 唤醒轮保持缺省 dontAsk（自治轮不挂起）。`permissionProfile` 区分两条路径。

- [x] **Step 1: 追加失败测试**

在 `server/modules/team/tests/deliver.test.ts` 追加（沿用既有 withIsolatedDatabase + 假 spawnFn 范式）：

```ts
// REQ-066: 权限三态 + WorkerRunWriter 接线。
function captureSpawn(pmSeen: { value: string | undefined }) {
  return async (_prompt: string, options: Record<string, unknown>, writer: unknown) => {
    pmSeen.value = options.permissionMode as string;
    void writer;
  };
}

test('REQ-066 权限三态: 缺省/default → default;acceptEdits/plan/auto 归一 default;显式 dontAsk 直拒;bypass 透传', async () => {
  await withIsolatedDatabase(async (projectPath) => {
    const cases: Array<{ pm?: string; expected: string }> = [
      { pm: undefined, expected: 'default' },
      { pm: 'default', expected: 'default' },
      { pm: 'acceptEdits', expected: 'default' },
      { pm: 'plan', expected: 'default' },
      { pm: 'auto', expected: 'default' },
      { pm: 'dontAsk', expected: 'dontAsk' },
      { pm: 'bypassPermissions', expected: 'bypassPermissions' },
    ];
    for (const c of cases) {
      sessionsDb.createAppSession(`app-pm-${c.expected}-${c.pm ?? 'none'}`, 'claude', projectPath);
      const seen: { value: string | undefined } = { value: 'unset' };
      const original = spawnFns.claude;
      spawnFns.claude = captureSpawn(seen);
      try {
        await deliverToSession({
          appSessionId: `app-pm-${c.expected}-${c.pm ?? 'none'}`,
          message: 'x',
          pm: c.pm,
          permissionProfile: 'worker',
        });
        assert.equal(seen.value, c.expected, `pm=${c.pm} 应归一为 ${c.expected}`);
      } finally {
        spawnFns.claude = original;
      }
    }
  });
});

test('REQ-066 root profile: 唤醒轮缺省保持 dontAsk(自治轮不挂起)', async () => {
  await withIsolatedDatabase(async (projectPath) => {
    sessionsDb.createAppSession('app-root-1', 'claude', projectPath);
    const seen: { value: string | undefined } = { value: 'unset' };
    const original = spawnFns.claude;
    spawnFns.claude = captureSpawn(seen);
    try {
      await deliverToSession({ appSessionId: 'app-root-1', message: 'wake', permissionProfile: 'root' });
      assert.equal(seen.value, 'dontAsk', 'root 唤醒轮缺省维持 REQ-065 行为');
    } finally {
      spawnFns.claude = original;
    }
  });
});

test('REQ-066 worker profile: spawn options 注入 permissionApprovalTimeoutMs 与 sessionSummary(worker 名)', async () => {
  await withIsolatedDatabase(async (projectPath) => {
    sessionsDb.createAppSession('app-ny-1', 'claude', projectPath);
    sessionsDb.updateSessionCustomName('app-ny-1', '1号员工');
    const seen: Record<string, unknown> = {};
    const original = spawnFns.claude;
    spawnFns.claude = async (_p: string, options: Record<string, unknown>, writer: unknown) => {
      Object.assign(seen, { permissionApprovalTimeoutMs: options.permissionApprovalTimeoutMs, sessionSummary: options.sessionSummary });
      (writer as { send: (m: unknown) => void }).send({ kind: 'complete', exitCode: 0 });
    };
    try {
      await deliverToSession({ appSessionId: 'app-ny-1', message: 'x', permissionProfile: 'worker' });
      assert.equal(seen.permissionApprovalTimeoutMs, 86_400_000, '默认 24h 窗口注入');
      assert.equal(seen.sessionSummary, '1号员工', 'worker 名透传(审批卡决策 E 数据源)');
    } finally {
      spawnFns.claude = original;
    }
  });
});

test('REQ-066 审批事件经 writer 转发进 run registry 事件缓冲(实时到前端)', async () => {
  await withIsolatedDatabase(async (projectPath) => {
    sessionsDb.createAppSession('app-fwd-1', 'claude', projectPath);
    const original = spawnFns.claude;
    let capturedWriter: unknown;
    spawnFns.claude = async (_p: string, _o: Record<string, unknown>, writer: unknown) => {
      capturedWriter = writer;
      await new Promise((r) => setImmediate(r));
      (writer as { send: (m: unknown) => void }).send({ kind: 'permission_request', requestId: 'r-fwd', toolName: 'Bash', input: { command: 'ls' } });
      (writer as { send: (m: unknown) => void }).send({ kind: 'text', role: 'assistant', content: 'done after approval' });
      (writer as { send: (m: unknown) => void }).send({ kind: 'complete', exitCode: 0 });
    };
    try {
      const result = await deliverToSession({ appSessionId: 'app-fwd-1', message: 'x', permissionProfile: 'worker' });
      assert.equal(result.state, 'completed');
      // registry 事件缓冲应含转发的 permission_request(带 seq)
      const run = chatRunRegistry.getRun('app-fwd-1');
      assert.ok(run, 'run 仍在 registry(retention 窗口内)');
      const permissionEvent = run!.events.find((e) => e.kind === 'permission_request');
      assert.ok(permissionEvent, 'permission_request 应进事件缓冲(前端 chat.subscribe 可见)');
      assert.ok(typeof permissionEvent!.seq === 'number', '转发事件应有 seq');
      assert.equal(permissionEvent!.sessionId, 'app-fwd-1', 'sessionId 已被 registry 归一为 app id');
    } finally {
      spawnFns.claude = original;
    }
  });
});
```

注意：第 4 个测试断言 `run.writer` 收到的转发事件——`chatRunRegistry.getRun` 在 complete 后 retention 5min 内仍可用（COMPLETED_RUN_RETENTION_MS），但 `run.writer` 的 forward 闭包绑 `run.writer.send`（ChatSessionWriter.send → decorateAndRecordEvent → 缓冲）。

- [x] **Step 2: 跑测试确认 FAIL**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/team/tests/deliver.test.ts`
Expected: 新 4 测试 FAIL（permissionProfile 不存在/权限仍二元/无转发）+ 既有 1 PASS

- [x] **Step 3: 改写 deliverToSession**

`deliver.ts` 全文关键改动（保留既有结构，替换 writer 构造与权限段）：

3a. import 区加：

```ts
import { WorkerRunWriter } from './worker-run-writer.js';
import { filterOutbound } from '@/modules/a2a/index.js'; // 已有,确认
```

3b. `deliverToSession` 的 input 类型加：

```ts
  /** 权限画像:worker=needs-you 挂起(default);root=自治(缺省 dontAsk)。缺省 worker。 */
  permissionProfile?: 'worker' | 'root';
```

3c. writer 构造段（原 `const writer = new A2AInboundWriter(...)` L67-71）替换为：

```ts
  const isWorkerProfile = input.permissionProfile !== 'root';
  const workerName = session.custom_name ?? input.appSessionId.slice(0, 8);
  const onApprovalTimeout = isWorkerProfile
    ? (requestId: string) => { needsYouSink?.({ kind: 'approval-timeout', requestId }); }
    : undefined;
  const writer = isWorkerProfile
    ? new WorkerRunWriter({
        forward: (message) => run.writer.send(message),
        onProviderSessionId: (providerSessionId) => {
          if (!session.provider_session_id) {
            sessionsDb.assignProviderSessionId(input.appSessionId, providerSessionId);
          }
        },
        onApprovalTimeout,
      })
    : new A2AInboundWriter((providerSessionId) => {
        if (!session.provider_session_id) {
          sessionsDb.assignProviderSessionId(input.appSessionId, providerSessionId);
        }
      });
  // REQ-066: needs-you 事件出口(canUseTool 挂起点通知 orchestrator)。
  let needsYouSink: ((event: NeedsYouEvent) => void) | undefined;
```

其中 `NeedsYouEvent` 类型（deliver.ts 顶部定义并导出）：

```ts
/** REQ-066: worker 轮 needs-you 事件(经 deliver 传给 orchestrator)。 */
export type NeedsYouEvent =
  | { kind: 'needs-you'; requestId: string; toolName: string; input: unknown; providerSessionId: string | null }
  | { kind: 'approval-timeout'; requestId: string };
```

`run` 变量在 startRun 后已存在——`forward` 闭包引用它（startRun 在 writer 构造前，顺序无需调整）。

**needs-you 事件的捕获点**：canUseTool 发的 `permission_request` 帧**同时**流经两处——①writer.send（WorkerRunWriter 转发进 registry，Task 6 已接）②needsYouSink（orchestrator 记 registry + root 知情）。捕获方式：WorkerRunWriter 的 `forward` 回调里**双发**——转发之外同步调 `needsYouSink?.({ kind: 'needs-you', requestId: msg.requestId, toolName: msg.toolName, input: msg.input, providerSessionId: writer.getSessionId() })`。即 deliver.ts 的 forward 实现为：

```ts
        forward: (message) => {
          run.writer.send(message);
          if (message.kind === 'permission_request' && typeof message.requestId === 'string') {
            needsYouSink?.({
              kind: 'needs-you',
              requestId: message.requestId,
              toolName: String(message.toolName ?? ''),
              input: message.input,
              providerSessionId: (writer as WorkerRunWriter).getSessionId(),
            });
          }
        },
```

deliverToSession 的 input 增加 `onNeedsYou?: (event: NeedsYouEvent) => void`（orchestrator 注入）；构造 writer 后赋值 `needsYouSink = input.onNeedsYou`（声明提前用 `let needsYouSink`）。

3d. 权限段（原 L73-74）替换为三态：

```ts
    // REQ-066 权限矩阵(决策 A): bypass 透传 / 显式 dontAsk 直拒(逃生舱) /
    // 其余(含缺省)归一 default → canUseTool 挂起 = needs-you。
    // root 唤醒轮(自治)缺省保持 dontAsk,不产生 needs-you。
    const permissionMode = input.pm === 'bypassPermissions' ? 'bypassPermissions'
      : input.pm === 'dontAsk' ? 'dontAsk'
      : (isWorkerProfile ? 'default' : (input.pm ? 'default' : 'dontAsk'));
```

（root profile：显式 pm 走归一 default？否——**root profile 一律沿 REQ-065 二元**：`bypass→bypass，其余(含缺省)→dontAsk`，即 root 分支维持原判断。上面三态只对 worker profile 生效；实现时写成两个分支三元，别把 root 混进 default 归一。）

```ts
    const permissionMode = isWorkerProfile
      ? (input.pm === 'bypassPermissions' ? 'bypassPermissions'
        : input.pm === 'dontAsk' ? 'dontAsk'
        : 'default')
      : (input.pm === 'bypassPermissions' ? 'bypassPermissions' : 'dontAsk');
```

3e. spawnFn 调用（原 L75-86）的 options 增补（worker profile 时）：

```ts
    spawnFn(
      input.message,
      {
        sessionId: session.provider_session_id ?? undefined,
        cwd: session.project_path ?? undefined,
        projectPath: session.project_path ?? undefined,
        permissionMode,
        ...(isWorkerProfile ? {
          // REQ-066: needs-you 窗口(决策 D)+worker 名(审批卡决策 E 数据源)。
          permissionApprovalTimeoutMs: Number(process.env.PLANRLA_NEEDS_YOU_TIMEOUT_MS) || 24 * 60 * 60 * 1000,
          sessionSummary: workerName,
        } : {}),
      },
      writer,
    ).catch((e: unknown) => {
      writer.send({ kind: 'error', content: e instanceof Error ? e.message : String(e) });
    });
```

（窗口值与 WorkerRunWriter 的 approvalWindowMs 同源 env——两处读同一 env 保证 SDK 侧 waitForToolApproval 超时与 writer 挂起窗口一致。）

- [x] **Step 4: 跑测试确认 PASS（全部 5 个）**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/team/tests/deliver.test.ts`
Expected: 5 tests PASS

- [x] **Step 5: Commit**

```bash
git add server/modules/team/deliver.ts server/modules/team/tests/deliver.test.ts
git commit -m "feat(066): deliver 权限三态+WorkerRunWriter 接线"
```

**验收标准**：权限矩阵 7 断言钉死（含 dontAsk 逃生舱与 bypass 透传）；审批事件进 registry 缓冲（带 seq + app id 归一）；`permissionApprovalTimeoutMs`/`sessionSummary` 注入；REQ-065 既有 deliver 测试回归。规模：~80 行改动。

---

### Task 7: orchestrator——onNeedsYou / root 知情 / registry 生命周期

**Files:**
- Modify: `server/modules/team/orchestrator.ts`
- Modify: `server/modules/team/tests/orchestrator.test.ts`（追加）
- Modify: `server/modules/team/index.ts`（barrel 导出 NeedsYouEntry 类型）

spec ③：needs-you 事件 → registry 记 pending → root 空闲 `notifyRoot` 直接驱动 / root 忙入 `worker_message_queue` target=root（既有持久化，重启恢复——验收 5「排队不丢」）；**去重**：root 队列已有同 worker 未消费 needs-you 通知不重复入队（决策 B：每 needs-you 一条，同 worker 去重）。移除点：`approval-timeout` 事件（超时移除+root 超时通知，决策 D）+ worker 轮终态（executeTask/tryDispatchQueue 的 finish 处清空）。

- [x] **Step 1: 追加失败测试**

在 `orchestrator.test.ts` 追加（沿用 makeDeps/fullDeps + withIsolatedDatabase 范式）：

```ts
// REQ-066: onNeedsYou 编排——registry 记 pending/root 知情/忙时入队去重/终态清空。
test('onNeedsYou: registry 记 pending + root 空闲直接投递通知(含 worker 名/工具)', async () => {
  await withIsolatedDatabase(async () => {
    const wakeups: string[] = [];
    const { deps } = makeDeps();
    const orch = createOrchestrator({
      ...deps,
      ...fullDeps({
        notifyRoot: async (_root: string, text: string) => { wakeups.push(text); return { state: 'completed' as const, text: 'ack' }; },
        listWorkersOf: () => [{ id: 'w1', name: '1号员工', provider: 'claude' }],
      }),
    });
    orch.onNeedsYou({
      appSessionId: 'w1', rootSessionId: 'r1', workerName: '1号员工',
      requestId: 'req-n1', toolName: 'Bash', inputPreview: 'rm -rf node_modules',
    });
    assert.equal(orch.needsYouCount('w1'), 1, 'registry 记 pending');
    assert.equal(wakeups.length, 1, 'root 空闲 → 直接通知');
    assert.match(wakeups[0], /1号员工/);
    assert.match(wakeups[0], /Bash/);
    assert.match(wakeups[0], /rm -rf node_modules/);
  });
});

test('onNeedsYou: root 忙时入 root 队列;同 worker 去重,跨 worker 各一条(决策 B)', async () => {
  await withIsolatedDatabase(async () => {
    let rootBusy = true;
    const { deps } = makeDeps({ isBusy: (id: string) => id === 'r1' ? rootBusy : false });
    const orch = createOrchestrator({
      ...deps,
      ...fullDeps({
        isBusy: (id: string) => (id === 'r1' ? rootBusy : false),
        listWorkersOf: () => [{ id: 'w1', name: '1号', provider: 'claude' }, { id: 'w2', name: '2号', provider: 'claude' }],
      }),
    });
    orch.onNeedsYou({ appSessionId: 'w1', rootSessionId: 'r1', workerName: '1号', requestId: 'q1', toolName: 'Bash', inputPreview: 'a' });
    orch.onNeedsYou({ appSessionId: 'w1', rootSessionId: 'r1', workerName: '1号', requestId: 'q2', toolName: 'Write', inputPreview: 'b' });
    orch.onNeedsYou({ appSessionId: 'w2', rootSessionId: 'r1', workerName: '2号', requestId: 'q3', toolName: 'Bash', inputPreview: 'c' });
    // root 队列:同 worker(w1) 未消费通知去重 → 1 条;w2 各自 1 条 → 共 2
    assert.equal(workerTasksDb.queueCount('r1'), 2, '同 worker 去重,跨 worker 各一条');
    rootBusy = false;
    await orch.tryDispatchQueue('r1');
    await orch.waitForIdle('r1');
    assert.equal(workerTasksDb.queueCount('r1'), 0, '空闲后消费完毕');
  });
});

test('needsYouResolved: 应答移除 registry + 徽标归零', async () => {
  await withIsolatedDatabase(async () => {
    const { deps } = makeDeps();
    const orch = createOrchestrator({ ...deps, ...fullDeps() });
    orch.onNeedsYou({ appSessionId: 'w1', rootSessionId: 'r1', workerName: '1号', requestId: 'q1', toolName: 'Bash', inputPreview: 'a' });
    orch.needsYouResolved('q1');
    assert.equal(orch.needsYouCount('w1'), 0);
  });
});

test('onNeedsYouTimeout: 超时移除 + root 收超时通知(决策 D)', async () => {
  await withIsolatedDatabase(async () => {
    const wakeups: string[] = [];
    const { deps } = makeDeps();
    const orch = createOrchestrator({
      ...deps,
      ...fullDeps({
        notifyRoot: async (_r: string, text: string) => { wakeups.push(text); return { state: 'completed' as const, text: 'ack' }; },
      }),
    });
    orch.onNeedsYou({ appSessionId: 'w1', rootSessionId: 'r1', workerName: '1号', requestId: 'q1', toolName: 'Bash', inputPreview: 'a' });
    orch.onNeedsYouTimeout('q1');
    assert.equal(orch.needsYouCount('w1'), 0, '超时移除');
    assert.equal(wakeups.length, 1);
    assert.match(wakeups[0], /超时/);
  });
});

test('worker 轮终态: completeRun/finish 清空该 session pending', async () => {
  await withIsolatedDatabase(async () => {
    const { deps } = makeDeps();
    const orch = createOrchestrator({ ...deps, ...fullDeps({ listWorkersOf: () => [{ id: 'w1', name: '1号', provider: 'claude' }] }) });
    orch.onNeedsYou({ appSessionId: 'w1', rootSessionId: 'r1', workerName: '1号', requestId: 'q1', toolName: 'Bash', inputPreview: 'a' });
    await orch.dispatch({ rootSessionId: 'r1', workerSessionId: 'w1', workerName: '1号', message: '会完成的单', mode: 'async' });
    // executeTask 走完(假 deliver 立即 completed)→ 终态清空
    await orch.waitForIdle('w1');
    assert.equal(orch.needsYouCount('w1'), 0, 'worker 轮终态清空 pending');
  });
});
```

- [x] **Step 2: 跑测试确认 FAIL**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/team/tests/orchestrator.test.ts`
Expected: 新 5 测试 FAIL（onNeedsYou 等不存在）+ 既有 9 PASS

- [x] **Step 3: 实现**

3a. orchestrator.ts import 区加：

```ts
import { createNeedsYouRegistry, type NeedsYouEntry, type NeedsYouRegistry } from './needs-you-registry.js';
```

3b. `OrchestratorDeps` 增加一个字段（notifyRoot 已有，复用）：

```ts
  /** REQ-066: needs-you registry 实例(测试注入隔离实例;生产由 createOrchestrator 内建)。 */
  needsYouRegistry?: NeedsYouRegistry;
```

3c. `createOrchestrator` 体内加：

```ts
  // REQ-066 §②/§③: 内存 needs-you registry + root 知情。
  const needsYou = deps.needsYouRegistry ?? createNeedsYouRegistry({
    onRemoved: (_entry, reason) => {
      // 移除原因透传:resolved 徽标归零(REST 轮询自带);timeout 的 root 通知
      // 走 onNeedsYouTimeout 显式入口,此处不重复投递。
      void reason;
    },
  });
  /** root 队列中已有同 worker 未消费 needs-you 通知(决策 B 去重键)。 */
  const needsYouQueuedWorkers = new Set<string>();

  function notifyRootOfNeedsYou(input: { rootSessionId: string; workerName: string; workerSessionId: string; summary: string; timeout: boolean }): void {
    const text = input.timeout
      ? `worker「${input.workerName}」的批准请求等待超时，已按拒绝处理继续执行。`
      : input.summary;
    const taskId = randomUUID();
    workerTasksDb.create({ taskId, workerSessionId: input.rootSessionId, rootSessionId: input.rootSessionId, message: text, mode: 'async' });
    if (deps.isBusy(input.rootSessionId) || activeDeliveries.has(input.rootSessionId)) {
      if (workerTasksDb.queueCount(input.rootSessionId) >= maxQueue) {
        workerTasksDb.finish(taskId, { state: 'failed', result: 'root 唤醒队列已满' });
        return;
      }
      // 决策 B 去重:同 worker 已有未消费 needs-you 通知则不再入队。
      if (!input.timeout && needsYouQueuedWorkers.has(input.workerSessionId)) {
        workerTasksDb.finish(taskId, { state: 'failed', result: 'deduped' }); // 占位行不入队
        return;
      }
      if (!input.timeout) needsYouQueuedWorkers.add(input.workerSessionId);
      workerTasksDb.enqueue({ taskId, targetSessionId: input.rootSessionId, message: text, mode: 'async' });
      return;
    }
    workerTasksDb.markRunning(taskId);
    activeDeliveries.add(input.rootSessionId);
    void (async () => {
      try {
        const rootResult = await deps.notifyRoot(input.rootSessionId, text);
        workerTasksDb.finish(taskId, { state: rootResult.state, result: rootResult.text.slice(0, 500) });
      } catch (error) {
        workerTasksDb.finish(taskId, { state: 'failed', result: error instanceof Error ? error.message : String(error) });
      } finally {
        activeDeliveries.delete(input.rootSessionId);
        needsYouQueuedWorkers.delete(input.workerSessionId);
        await tryDispatchQueue(input.rootSessionId);
      }
    })();
  }
```

（去重键在消费完成/投递完成的 finally 里释放——同 worker 下一次 needs-you 可再入队。dedup 丢弃行直接 finish 标记，不污染队列计数。）

3d. 返回对象扩展（原 return 行）：

```ts
  return {
    dispatch, spawn, recover, onWorkerFinished, tryDispatchQueue, waitForIdle,
    // REQ-066: needs-you 编排接口(index.js 把 deliver 的 NeedsYouEvent 接到这里)。
    onNeedsYou(entry: Omit<NeedsYouEntry, 'receivedAt'>): void {
      needsYou.add({ ...entry, receivedAt: new Date().toISOString() });
      notifyRootOfNeedsYou({
        rootSessionId: entry.rootSessionId,
        workerName: entry.workerName,
        workerSessionId: entry.appSessionId,
        summary: needsYou.summary(entry.requestId) ?? `worker「${entry.workerName}」正在等待批准。`,
        timeout: false,
      });
    },
    needsYouResolved(requestId: string): void {
      needsYou.remove(requestId, 'resolved');
    },
    onNeedsYouTimeout(requestId: string): void {
      const entry = needsYou.listNeedsYou('').length; // 不用——需要按 requestId 查
      needsYou.remove(requestId, 'timeout');
      // root 超时通知(决策 D):从 summary 重建文案。
      notifyRootOfNeedsYou({ rootSessionId: '', workerName: '', workerSessionId: '', summary: '', timeout: true });
    },
    needsYouCount(appSessionId: string): number {
      return needsYou.needsYouCount(appSessionId);
    },
  };
```

**上面 onNeedsYouTimeout 的草稿不对**（空串参数）——registry 需要一个 `getByRequestId(requestId)`（在 Task 3 的 registry 实现里补上，返回 entry 或 null），onNeedsYouTimeout 实现为：

```ts
    onNeedsYouTimeout(requestId: string): void {
      const entry = needsYou.getByRequestId(requestId);
      needsYou.remove(requestId, 'timeout');
      if (entry) {
        notifyRootOfNeedsYou({
          rootSessionId: entry.rootSessionId,
          workerName: entry.workerName,
          workerSessionId: entry.appSessionId,
          summary: '',
          timeout: true,
        });
      }
    },
```

（对应补 Task 3 测试：`getByRequestId` 返回 entry/未知名 null——追加一小段断言即可。）

3e. **终态清空**——`executeTask` 与 `tryDispatchQueue` 的 `workerTasksDb.finish(...)` 之后各加一行：

```ts
      needsYou.clearSession(input.workerSessionId);
```

（executeTask 处用 `input.workerSessionId`；tryDispatchQueue 处用 `sessionId`。needsYouQueuedWorkers 也顺手 `delete(sessionId)`。）

3f. `server/modules/team/index.ts` 加导出：

```ts
export { type NeedsYouEntry, type NeedsYouRegistry } from './needs-you-registry.js';
```

- [x] **Step 4: 跑全部 orchestrator 测试确认 PASS**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/team/tests/orchestrator.test.ts server/modules/team/tests/needs-you-registry.test.ts`
Expected: 14 + 5(含 getByRequestId) tests PASS

- [x] **Step 5: Commit**

```bash
git add server/modules/team/orchestrator.ts server/modules/team/tests/orchestrator.test.ts server/modules/team/needs-you-registry.ts server/modules/team/tests/needs-you-registry.test.ts server/modules/team/index.ts
git commit -m "feat(066): orchestrator needs-you 编排(知情/去重/终态清空)"
```

**验收标准**：5 新测试 PASS（空闲通知/忙时去重入队/应答移除/超时移除+通知/终态清空）；既有 9 回归；root 唤醒文本含 worker 名+工具+摘要（验收 1）。规模：~90 行。

---

### Task 8: 装配 + worker-summaries needsYouCount

**Files:**
- Modify: `server/index.js`
- Modify: `server/modules/providers/provider.routes.ts:573`
- Modify: `server/modules/providers/tests/worker-summaries.test.ts`（追加）

生产装配：deliver 的 onNeedsYou → orchestrator.onNeedsYou（Task 6 的 needsYouSink 注入点）；deliverToSession 增加的 `permissionProfile`/`onNeedsYou` 由 index.js 的 orchestrator deps 传入。**provider → app id 反查**：`NeedsYouEvent.providerSessionId` 是 provider-native id，onNeedsYou 入口用 `sessionsDb.getSessionByProviderSessionId` 换 app id（metadata._sessionId 是 provider id，见背景知识）。

- [x] **Step 1: 追加失败测试（needsYouCount 端点组合）**

`worker-summaries.test.ts` 追加（与既有组合逻辑测试同范式，registry 注入）：

```ts
// REQ-066: worker-summaries 每条增 needsYouCount(内存 registry 查询)。
import { createNeedsYouRegistry } from '@/modules/team/index.js';

test('needsYouCount: registry 查询进 summary 组合,空 worker 归零', () => {
  const registry = createNeedsYouRegistry();
  registry.add({
    requestId: 'r1', appSessionId: 'w1', rootSessionId: 'r', workerName: '1号',
    toolName: 'Bash', inputPreview: 'ls', receivedAt: new Date().toISOString(),
  });
  // 与端点 handler 相同组合(行为锚定)
  const needsYouCount = (id: string) => registry.needsYouCount(id);
  assert.equal(needsYouCount('w1'), 1);
  assert.equal(needsYouCount('w2'), 0);
});

test('路由源码: worker-summaries 端点必须读 needsYouCount', () => {
  const source = readFileSync(new URL('../provider.routes.ts', import.meta.url), 'utf8');
  assert.ok(source.includes('needsYouCount'), '批量端点应输出 needsYouCount');
});
```

- [x] **Step 2: 跑测试确认 FAIL**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/providers/tests/worker-summaries.test.ts`
Expected: 新 2 FAIL + 既有 2 PASS

- [x] **Step 3: 端点改动**

provider.routes.ts 的 worker-summaries handler（L577-589 的 map 内）加一项：

```ts
        queuedMessages: workerTasksDb.queueCount(sessionId),
        needsYouCount: teamNeedsYou.needsYouCount(sessionId),
```

文件顶部 import：

```ts
import { getWorkerNeedsYouCount } from '@/modules/team/index.js';
```

**装配单例问题**：orchestrator 内建 registry 与 routes 查询必须同一实例——orchestrator 返回对象上已有 `needsYouCount`，routes 从 `server/index.js` 注入闭包。做法：provider.routes.ts 该路由改为可注入——router 工厂已存在（`providerRoutes` 是直接 Router？核实：provider.routes.ts 导出的是 Router 实例）。**若导出的是 Router 实例而非工厂**（现状如此），用模块级惰性 setter：

```ts
// provider.routes.ts 顶部:
let needsYouCountSource: (sessionId: string) => number = () => 0;
export function setWorkerNeedsYouSource(fn: (sessionId: string) => number): void {
  needsYouCountSource = fn;
}
```

handler 内用 `needsYouCountSource(sessionId)`。index.js 装配后调 `setWorkerNeedsYouSource(workerOrchestrator.needsYouCount)`。（同 chatApprovalListener 的 setter 范式——claude-sdk.js L72。）

- [x] **Step 4: index.js 装配**

4a. import 区（team 导出后）无需新 import（workerOrchestrator 已有）。

4b. `createOrchestrator({...})` 的 `deliver` 闭包改为（L311）：

```js
  deliver: (workerSessionId, message, pm) => deliverToSession({
    appSessionId: workerSessionId,
    message,
    pm,
    permissionProfile: 'worker',
    onNeedsYou: (event) => {
      if (event.kind === 'needs-you') {
        // provider-native id → app id(canUseTool metadata 带 provider id)
        const row = event.providerSessionId
          ? sessionsDb.getSessionByProviderSessionId(event.providerSessionId)
          : null;
        const appSessionId = row?.session_id ?? workerSessionId;
        workerOrchestrator.onNeedsYou({
          appSessionId,
          rootSessionId: rootSessionIdForWorker(appSessionId),
          workerName: row?.custom_name ?? workerSessionId.slice(0, 8),
          requestId: event.requestId,
          toolName: event.toolName,
          inputPreview: filterOutbound(JSON.stringify(event.input ?? {})).slice(0, 200),
        });
      } else if (event.kind === 'approval-timeout') {
        workerOrchestrator.onNeedsYouTimeout(event.requestId);
      }
    },
  }),
```

其中 `rootSessionIdForWorker` 小助手（index.js 装配区内定义）：

```js
  const rootSessionIdForWorker = (appSessionId) => {
    const row = sessionsDb.getSessionById(appSessionId);
    return row?.parent_session_id ?? appSessionId;
  };
```

（`filterOutbound` 已在 a2a 导出——index.js 现状未导入则补 `import { filterOutbound } from './modules/a2a/index.js';`。）

4c. `notifyRoot` 闭包（L312-315）加 profile（两行重复的 notifyRoot 是历史残留——**顺手只保留带 300s 的那行**，删重复行）：

```js
  notifyRoot: (rootSessionId, message, pm) =>
    deliverToSession({ appSessionId: rootSessionId, message, pm, timeoutMs: 300_000, permissionProfile: 'root' }),
```

4d. registry 单例接线（orchestrator 装配之后）：

```js
setWorkerNeedsYouSource(workerOrchestrator.needsYouCount);
```

（import 区加 `import { setWorkerNeedsYouSource } from './modules/providers/provider.routes.js';`。）

**resolve 移除链**：用户应答时（resolveToolApproval）registry 移除需要钩子——在 index.js 的 `chat.permission-response` 依赖（dependencies.resolveToolApproval L167）外包一层：

```js
        resolveToolApproval: (requestId, decision) => {
            const result = resolveToolApproval(requestId, decision);
            // REQ-066: 应答回流 → needs-you registry 移除(徽标归零)。
            try { workerOrchestrator.needsYouResolved(requestId); } catch { /* best-effort */ }
            return result;
        },
```

（createWebSocketServer 调用在 L143 早于 workerOrchestrator 定义 L310——闭包引用：JS 函数体内引用后定义的 const 没问题，只要调用发生在初始化后（WS handler 运行时早已装配完）。**核实顺序风险**：handleChatConnection 的 dependencies 对象在 L143-169 字面量构造，`workerOrchestrator` 是 L310 的 const——字面量里直接引用会 TDZ 报错。解法：改成惰性 getter——dependencies.chat.resolveToolApproval 字段在每次消息到达时才调用，但对象字面量构造时就要求值。**把 chat 依赖块挪到 workerOrchestrator 之后装配**，或用函数引用转发：在 L167 处先定义 `let orchestratorRef = null;`，resolveToolApproval 包装为 `(requestId, decision) => { orchestratorRef?.needsYouResolved(requestId); return resolveToolApproval(requestId, decision); }`，L310 后赋值 `orchestratorRef = workerOrchestrator;`。**采用 orchestratorRef 转发**——不动既有装配顺序。）

- [x] **Step 5: 跑测试 + typecheck**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test server/modules/providers/tests/worker-summaries.test.ts && npx tsc --noEmit -p server/tsconfig.json`
Expected: 4 tests PASS，typecheck 无错

- [x] **Step 6: Commit**

```bash
git add server/index.js server/modules/providers/provider.routes.ts server/modules/providers/tests/worker-summaries.test.ts
git commit -m "feat(066): needs-you 装配与 needsYouCount 端点"
```

**验收标准**：端点返回 needsYouCount（REST 可见）；装配链（deliver→onNeedsYou→registry→notifyRoot、resolveToolApproval→needsYouResolved、provider id 反查 app id）完整；notifyRoot 重复定义顺手清理。规模：~60 行。

---

### Task 9: 前端——徽标槽位切 needs-you 数（workerVisuals/SidebarSessionItem/i18n）

**Files:**
- Modify: `src/components/sidebar/view/subcomponents/workerVisuals.ts`
- Modify: `src/components/sidebar/view/subcomponents/workerVisuals.test.ts`
- Modify: `src/components/sidebar/view/subcomponents/SidebarSessionItem.tsx:477-485`
- Modify: `src/components/sidebar/view/subcomponents/sessionTreeRender.test.ts`（追加断言）
- Modify: `src/i18n/locales/zh-CN/sidebar.json`、`src/i18n/locales/en/sidebar.json`

spec UI 收口：徽标数据源 queued → needs-you（琥珀徽标语义不变，tooltip 换文案）；worker 状态点 pending 态 `queued>0 → needsYouCount>0`；root 聚合徽标「M待」= Σ needs-you>0 的 worker 数。REQ-065b 已留槽位注释（`REQ-066 后切 needs-you 数`）。

- [x] **Step 1: 改 workerVisuals.test.ts（先红）**

类型与派生改动：

```ts
import { workerColorIndex, workerDotKind, rootAggregateBadge, summaryToLite, WORKER_COLOR_CLASSES, type WorkerSummaryLite } from './workerVisuals.js';

// WorkerSummaryLite 需求字段更新(queued → needsYou):
// 老用例 running/queued 字面量同步换 needsYou。

test('状态点语义:running>needsYou>idle 三态映射', () => {
  const running: WorkerSummaryLite = { state: 'running', needsYou: 0 };
  const needsYouOnly: WorkerSummaryLite = { state: 'idle', needsYou: 3 };
  const idle: WorkerSummaryLite = { state: 'idle', needsYou: 0 };
  assert.equal(workerDotKind(running), 'running');
  assert.equal(workerDotKind(needsYouOnly), 'pending');
  assert.equal(workerDotKind(idle), 'idle');
});

test('root 聚合徽标: pending 按 needsYou>0 的 worker 数计', () => {
  const running: WorkerSummaryLite = { state: 'running', needsYou: 0 };
  const done: WorkerSummaryLite = { state: 'idle', needsYou: 0 };
  const waiting: WorkerSummaryLite = { state: 'idle', needsYou: 1 };
  assert.deepEqual(rootAggregateBadge([]), null);
  assert.deepEqual(rootAggregateBadge([done, done]), null);
  assert.deepEqual(rootAggregateBadge([running, done, waiting]), { runningCount: 1, pendingCount: 1 });
  assert.deepEqual(rootAggregateBadge([waiting, waiting]), { runningCount: 0, pendingCount: 2 });
});

test('summaryToLite: needsYouCount 派生(缺字段兼容旧数据归零)', () => {
  assert.deepEqual(
    summaryToLite({ currentTask: null, lastTask: null, queuedMessages: 0, needsYouCount: 0 }),
    { state: 'idle', needsYou: 0 },
  );
  assert.deepEqual(
    summaryToLite({ currentTask: { message: 'x', startedAt: null, taskId: 't' }, lastTask: null, queuedMessages: 2, needsYouCount: 1 }),
    { state: 'running', needsYou: 1 },
  );
  assert.deepEqual(
    summaryToLite({ currentTask: null, lastTask: null, queuedMessages: 0 } as never),
    { state: 'idle', needsYou: 0 },
  );
});
```

（色块 hash 测试原样保留——不动。）

- [x] **Step 2: 跑测试确认 FAIL**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test src/components/sidebar/view/subcomponents/workerVisuals.test.ts`
Expected: FAIL — needsYou 字段不存在

- [x] **Step 3: 改 workerVisuals.ts**

```ts
export type WorkerSummaryLite = {
  /** 由 summary 派生:currentTask 存在 → running;否则 idle */
  state: 'running' | 'idle';
  /** REQ-066: needs-you 挂起数(pending 态数据源,取代 queued)。 */
  needsYou: number;
};

export type WorkerSummaryShape = {
  currentTask: { message: string; startedAt: string | null; taskId: string } | null;
  lastTask: { message: string; result: string | null; finishedAt: string | null; state: string } | null;
  queuedMessages: number;
  /** REQ-066: 内存 registry 计数(旧服务端无此字段时 undefined → 0)。 */
  needsYouCount?: number;
};

/** 状态点三态:执行中 > 等待你处理 > 空闲。 */
export function workerDotKind(summary: WorkerSummaryLite): 'running' | 'pending' | 'idle' {
  if (summary.state === 'running') return 'running';
  if (summary.needsYou > 0) return 'pending';
  return 'idle';
}

/** root 聚合徽标:pending 按 needsYou>0 的 worker 数计(spec UI 收口)。 */
export function rootAggregateBadge(summaries: WorkerSummaryLite[]): { runningCount: number; pendingCount: number } | null {
  const runningCount = summaries.filter((s) => s.state === 'running').length;
  const pendingCount = summaries.filter((s) => s.state !== 'running' && s.needsYou > 0).length;
  if (runningCount === 0 && pendingCount === 0) return null;
  return { runningCount, pendingCount };
}

export function summaryToLite(summary: WorkerSummaryShape): WorkerSummaryLite {
  return {
    state: summary.currentTask ? 'running' : 'idle',
    needsYou: summary.needsYouCount ?? 0,
  };
}
```

（`workerColorIndex`/`WORKER_COLOR_CLASSES` 原样不动。）

- [x] **Step 4: SidebarSessionItem 徽标槽位切换**

L477-485 的 queued 徽标块替换：

```tsx
                    {/* REQ-066: 徽标槽位切 needs-you 数(琥珀语义不变) */}
                    {workerSummary && (workerSummary.needsYouCount ?? 0) > 0 && (
                      <span
                        className="flex h-4 min-w-4 flex-shrink-0 items-center justify-center rounded-full bg-amber-500/90 px-1 text-[10px] font-semibold text-white"
                        title={t('sessions.needsYouBadge', '{{count}} 项等待你处理', { count: workerSummary.needsYouCount })}
                      >
                        {workerSummary.needsYouCount}
                      </span>
                    )}
```

（状态点/聚合徽标渲染无需改——它们吃 `workerDotKind`/`rootBadge`，数据源已在纯函数层切换。）

- [x] **Step 5: i18n 词条**

`zh-CN/sidebar.json` 的 `sessions` 组（L44-46 处）加：

```json
    "needsYouBadge": "{{count}} 项等待你处理"
```

`en/sidebar.json` 同组加：

```json
    "needsYouBadge": "{{count}} items need your attention"
```

（`queuedBadge`/`workerNoTasks`/`rootAggregate` 保留——queued 徽标渲染已移除但词条无引用者可留，避免多 locale 联动；本 REQ 只动 zh-CN/en 两个主 locale。）

- [x] **Step 6: sessionTreeRender.test.ts 追加 source-pattern 断言**

```ts
test('REQ-066: 徽标槽位切 needs-you 数(queued 顶替退役)', () => {
  const itemSource = readFileSync(new URL('./SidebarSessionItem.tsx', import.meta.url), 'utf8');
  assert.match(itemSource, /needsYouCount/);
  assert.match(itemSource, /needsYouBadge/);
});
```

- [x] **Step 7: 跑测试 + typecheck + build**

Run: `TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test src/components/sidebar/view/subcomponents/workerVisuals.test.ts src/components/sidebar/view/subcomponents/sessionTreeRender.test.ts && npx tsc --noEmit && npm run build 2>&1 | tail -5`
Expected: 全 PASS；tsc 无错；build 成功

- [x] **Step 8: Commit**

```bash
git add src/components/sidebar/view/subcomponents/workerVisuals.ts src/components/sidebar/view/subcomponents/workerVisuals.test.ts src/components/sidebar/view/subcomponents/SidebarSessionItem.tsx src/components/sidebar/view/subcomponents/sessionTreeRender.test.ts src/i18n/locales/zh-CN/sidebar.json src/i18n/locales/en/sidebar.json
git commit -m "feat(066): 徽标槽位切 needs-you 数"
```

**验收标准**：纯函数测试 PASS（pending 态/聚合徽标/派生含旧数据兼容）；source-pattern PASS；typecheck+build 绿。规模：~40 行。

---

### Task 10: InboxPage 审批卡 worker 会话名（决策 E）

**Files:**
- Modify: `src/components/workbench/pages/InboxPage.tsx:375-393`
- Modify: `src/components/workbench/pages/InboxPage.tsx`（ChatApprovalInfo 类型 L40-47）

决策 E：审批卡 sender 从 app id 前 8 位改为 worker 会话名。数据源 = Task 5 已加的 `sessionName`（服务端 `pendingChatApprovals` 条目字段，deliver 路径传 worker custom_name）。

- [x] **Step 1: 类型与渲染改动**

1a. `ChatApprovalInfo` 加字段：

```ts
export interface ChatApprovalInfo {
  requestId: string;
  sessionId: string | null;
  /** REQ-066 决策 E: 服务端解析的会话名(worker 审批卡直显,如「1号员工」)。 */
  sessionName?: string | null;
  toolName: string;
  question: string;
  options?: string[];
  receivedAt: string;
}
```

1b. approvalSessions 映射（L375-393）sender/binding 换数据源：

```tsx
    const approvalSessions = chatApprovals.map((approval): MessageSession => ({
      id: `approval-${approval.requestId}`,
      // REQ-066 决策 E: 服务端已把 provider id 反查为会话名(worker custom_name);
      // 无名回落 id 前 8 位(普通聊天会话现状)。
      sender: approval.sessionName || `会话 ${approval.sessionId?.slice(0, 8) ?? '??'}`,
      source: 'AI 协作',
      category: '待处理',
      preview: approval.question,
      time: formatRelativeTime(approval.receivedAt),
      avatar: BotIcon,
      tone: 'yellow',
      unread: 1,
      approval: true,
      body: approval.toolName === 'AskUserQuestion'
        ? `AI 在直接对话中提问,等待你的选择:\n${approval.question}`
        : `AI 请求执行工具「${approval.toolName}」,等待你的批准。`,
      question: approval.question,
      options: approval.options,
      statusLabel: '等待确认',
      binding: { session: approval.sessionName || approval.sessionId?.slice(0, 8), status: '等待批准' },
    }));
```

（**注意**：`waitForToolApproval` 的 `metadata._sessionId` 是 provider-native id——审批卡 `sessionId` 字段当前就是 provider id 前 8 位。Task 5 的 sessionName 由 deliver 路径 options.sessionSummary 传入；**普通 chat 会话路径 sessionSummary 也已传**（queryClaudeSDK options 现状）——两侧同名通道，普通会话名与 worker 名都覆盖。）

- [x] **Step 2: typecheck + build**

Run: `npx tsc --noEmit && npm run build 2>&1 | tail -5`
Expected: 无错，build 成功

- [x] **Step 3: Commit**

```bash
git add src/components/workbench/pages/InboxPage.tsx
git commit -m "feat(066): 审批卡显示 worker 会话名"
```

**验收标准**：`npx tsc --noEmit` 绿 + build 绿；行为验证在 Task 11 手工验收第 4 条（审批卡显示「1号员工」而非 8 位 id）。规模：~15 行。

---

### Task 11: 全量回归 + 手工验收

**Files:** 无新改动（验证任务）

- [x] **Step 1: 全量测试**

Run: `npm run test 2>&1 | tail -8`
Expected: 全绿（既有 576+ 全过 + 本需求新增 ~20 个）

- [x] **Step 2: 验收预检三件套**

Run: `npm run typecheck && npm run build && git diff --check`
Expected: 全过

- [x] **Step 3: 手工冒烟（dev server + 真实 Claude worker，对照 spec 验收标准 1-9）**

> **2026-12-04 执行说明**：自动化部分（全量测试/三件套）已过;以下 10 步为
> 真实 UI/真实 Claude worker 冒烟,**留给 Archie 手工执行**（见交付报告的手工
> 验收清单）。spike RESULT=A → 第 6 条为非关键回归点。

1. `npm run server:dev` + `npm run dev`
2. 主 Agent 派工含需审批操作（如「让 1号员工 执行 `touch spike.txt`」）→ worker 轮挂起不失败：侧边栏 1号员工徽标出「1」、root 收 needs-you 通知消息（含 worker 名/工具/摘要）【验收 1】
3. worker 会话页打开 → PermissionRequestsBanner 横幅出现 → 点「允许」→ worker 同轮继续至完成 → root 收完成唤醒 → 徽标归零【验收 2】
4. 消息盒子/总览 → worker 审批卡出现，sender 显示「1号员工」→ 拒绝路径：worker 输出体现调整【验收 3、4】
5. AskUserQuestion：worker 提问 → 选项面板出现 → 选择回传 → worker 按答案继续【验收 4】
6. 挂起 > 5min（等待期间观察）：徽标保持、横幅保持、worker 轮不被砍断【验收 6，spike RESULT=B 时重点】
7. 显式 `pm=dontAsk` 派工 → 直拒回归；root bypass → worker bypass 不产生 needs-you【验收 7】
8. codex worker 派工 → 行为与现状一致（无 needs-you）【验收 8 范围声明】
9. REQ-065 回归：派工/排队/完成唤醒/list_peers/看板联动正常【验收 9】
10. root 忙时（root 轮进行中派工触发 needs-you）→ 通知入 root 队列；重启 dev server → 队列恢复消费【验收 5】

- [x] **Step 4: 收尾 commit（如有微调）**

```bash
git add -A && git commit -m "chore(066): 冒烟微调" || true
```

**验收标准**：全量测试绿 + 三件套过 + 冒烟 10 步对照 spec 验收 1-9 全过。规模：0 行（验证）。

---

## Self-Review 记录

- **Spec 覆盖**：①捕获（deliver 三态 T6 + WorkerRunWriter T4 + SDK 超时注入 T5）②registry（T3+T7）③root 知情去重（T7）④应答 API 零新增 + 三处 UI（横幅零改动靠 T6 转发进 registry；消息盒子/总览靠 T5 sessionName + T10 决策 E；徽标 T9）⑤回传继续（既有 resolveToolApproval 管道，T8 装配 resolve→needsYouResolved 移除）——全覆盖。spike（spec 风险节）= T1 首任务。TEAM_MCP_TOOLS = T2。测试 = 各任务 TDD 步 + T11 回归。
- **已定案五项落实**：A（权限矩阵三态，T6 单测钉死 7 断言）/ B（每 needs-you 一条+同 worker 去重，T7 去重测试）/ C（非 Claude 不接——deliver 三态仅 claude 路径行为变化；codex spawnFn 不读 permissionMode 语义，天然不回归，T11 冒烟 8 验证）/ D（24h env 可配+超时 deny+root 通知，T4 超时回调+T5 deny 语义+T7 超时测试）/ E（sessionName 通道，T5+T10）。
- **类型一致性**：`NeedsYouEntry`（T3 定义，T7/T8 消费同形）；`NeedsYouEvent`（T6 定义 deliver→orchestrator）；`WorkerSummaryLite.needsYou`（T9 全链）；`sessionName`（T5 SDK options → 审批卡条目 → T10 前端类型）。
- **实施注意**：T4 的 protected 改造（A2AInboundWriter）、T7 的 getByRequestId 补充、T8 的 orchestratorRef TDZ 转发——三处在计划内已标注正确做法，勿照抄中间草稿代码块。
- **风险**：canUseTool 长挂起的 stream-close 行为（T1 spike 先行，RESULT=B 分支已备）；挂起期间用户 abort（spec 边界：走既有 abort 路径 completeRun → T7 终态清空兜底）。




