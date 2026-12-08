# REQ-100 第三期 a:Needs-you 持久化 — 设计附录

> 本文是 `2026-12-07-req100-orca-bot-model-design.md` 第三期的详细设计附录(spec 原文:「本期详细设计在二期交付后再补 spec 附录」)。
> 2026-12-09 brainstorming 裁决:三期拆 3a/3b 两个 plan;3a = needs-you 持久化(本文);3b = 事件自动化(3a 验收后另行 brainstorm)。

## 1. 数据模型

新表 `needs_you_requests`(schema.ts 惯例:`CREATE TABLE IF NOT EXISTS` + 索引):

```sql
CREATE TABLE IF NOT EXISTS needs_you_requests (
    id TEXT PRIMARY KEY,              -- = entry.requestId(canUseTool 的 permission request id)
    worker_session_id TEXT NOT NULL,  -- worker 的 app session id(徽标查询键)
    root_session_id TEXT NOT NULL,
    worker_name TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    input_preview TEXT NOT NULL,      -- 200 字截断、filterOutbound 脱敏(照现 registry)
    status TEXT NOT NULL DEFAULT 'pending',  -- pending|answered|timeout|cancelled
    cancel_reason TEXT,               -- cancelled 终态的原因:cancelled / session-finished
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    answered_at DATETIME              -- 终态时间(answered/timeout/cancelled 都填)
);
CREATE INDEX IF NOT EXISTS idx_needs_you_session ON needs_you_requests(worker_session_id, status);
```

### 对 spec 骨架的两处修订(spec 修订记录)

1. **状态机扩 `cancelled` 终态**:spec 骨架 `pending|answered|timeout` 无法承载现有 registry 的四种移除原因。映射:`resolved→answered`、`timeout→timeout`、`cancelled|session-finished→cancelled`(cancel_reason 列记原值)。
2. **不建 board_card_id 列**:现有 `NeedsYouEntry` 无卡片关联信息,deliver 链路拿不到 cardId,硬加是永远 NULL 的死列。后续卡片级 needs-you 立项时再加。

### 定位

- 与 `bot_memory_audit` 同类:审计表,行只增不改终态(状态迁移是终态 UPDATE,不删行);pending 行数 = 活跃挂起数。
- `id` 直接用 requestId:天然幂等(重复 add 同 requestId → INSERT OR IGNORE)。
- 不加 kind 列:现状只有 permission 类挂起,question 类需要时再迁移。

## 2. 写入链(写穿式双写)

**收口点在 registry 内部**。`createNeedsYouRegistry` 加可选依赖 `persistence`,在 `add/remove/clearSession` 内同步双写。`orchestrator` / `deliver` / `index.js` 消费方一行不改,查询接口(徽标计数/列表/summary)继续走内存——内存 registry 保持运行时真相源,表是持久化+审计层。

```ts
type NeedsYouPersistence = {
  insert(entry: NeedsYouEntry): void;   // add 时;INSERT OR IGNORE(幂等)
  resolve(id: string, status: 'answered' | 'timeout' | 'cancelled', reason?: string): void;
  listPending(): NeedsYouEntry[];
};
```

行为:

- **add** → `persistence.insert(entry)`;DB 失败仅 `console.warn` 不阻断挂起链(fail-safe,同 SOUL 注入惯例)。
- **remove(requestId, reason)** → 先内存移除(现逻辑不动)再 `resolve()`;reason 映射见 §1。
- **clearSession(appSessionId)** → 改为内部对每条调用 `remove(requestId, 'session-finished')`(原实现直接删内存不带 reason);`orchestrator.ts:195,350` 两个消费点签名不变。
- **repository**:`needsYouRequestsDb`,放 `server/modules/database/repositories/`(bots 一期同款模式),实现 `NeedsYouPersistence`。
- **装配**:index.js/team 模块装配处构造 persistence,经现有注入点 `deps.needsYouRegistry`(orchestrator.ts:44)传入。不传 persistence 时 registry 行为与现状完全一致(旧测试零改动)。

## 3. 重启恢复

**入口**:orchestrator `recover()` 内,`worker_tasks` running 自愈**之后**执行(先恢复 worker 会话状态,才能正确判断 worker session 是否存活)。

新增 `needs-you-recovery.ts`(纯函数便于测试):

```
recoverNeedsYou(registry, persistence, isSessionAlive):
  for entry in persistence.listPending():
    if isSessionAlive(entry.worker_session_id):
      registry.add(entry)                       // 重建内存条目(徽标复活、应答链照旧)
      notifyRootOfNeedsYou(..., timeout:false)  // root 重转达(onNeedsYou 同款)
    else:
      persistence.resolve(entry.id, 'cancelled', 'session-finished')
```

- **isSessionAlive**:复用 recover 现有代码的 worker 存在性判定,不新造。
- **root 重转达**:走现有 `notifyRootOfNeedsYou`;重启后 `needsYouQueuedWorkers` 去重集合同为新建内存态,无冲突。
- **幂等**:recover 可重入——活 session 的 add 有 requestId 幂等;死 session 的行已终态化,无二次处理。

## 4. 验收标准

1. worker 挂起 → `needs_you_requests` 出现 pending 行;应答 → 行置 `answered` + `answered_at`;徽标行为与现状完全一致(消费方零改动)。
2. 超时/取消/worker 会话结束 → 行分别置 `timeout` / `cancelled(cancelled)` / `cancelled(session-finished)` 留审计。
3. **重启恢复实机**:制造挂起中 needs-you → 重启 server → 徽标恢复计数、root 收到重转达、应答链路照常。
4. 重启时 worker session 已不存在 → pending 行置 `cancelled(session-finished)`,不重建内存条目。
5. DB 故障注入 → needs-you 挂起/应答功能不受影响,仅 console.warn。
6. 无挂起时重启 → 恢复扫描零动作、零告警。
7. `npm run typecheck` + 全量测试绿(基线 669+)。

## 5. 测试策略

- 单元:registry 双写(add/remove/clearSession 落库 + DB 抛异常 fail-safe)、recovery 纯函数(活/死分支 + 幂等重入)、repository CRUD。
- 集成:orchestrator 装配 persistence 后全链(挂起→应答落库;挂起→timeout 落库)。
- 回归:needs-you-registry.test / orchestrator.test / deliver.test 全数不变地过;不传 persistence 时行为同现状。

## 6. 边界

| 场景 | 行为 |
|---|---|
| DB 写失败(insert/resolve) | console.warn,内存 registry 行为不变(fail-safe) |
| 恢复时 worker 死亡 | pending 行置 cancelled(session-finished),不通知 root |
| 恢复时 root session 死亡 | 仍重建内存条目(徽标亮),root 通知 best-effort |
| requestId 重复 insert | INSERT OR IGNORE 幂等 |
| 重复 recover | 活 session 幂等重建;死 session 行已终态化 |

## 7. 明确不做

- needs-you 历史审计查询 UI(落库先行,查询页按需立项)
- board_card_id 关联(见 §1 修订 2)
- question 类 needs-you(现状仅 permission 类)
- 事件自动化(→ 3b,另行 brainstorm)
