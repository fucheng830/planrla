// REQ-065: worker-orchestrator——session-as-worker 的生命周期唯一管理者。
// 职责:派工(sync/async)/排队消费/完成唤醒 root/约束校验/崩溃恢复/spawn_worker。
// 全依赖注入(可单测);生产装配在 server/index.js。
import { randomUUID } from 'node:crypto';

import { sessionRolesDb, workerTasksDb } from '@/modules/database/index.js';

import { createNeedsYouRegistry, type NeedsYouEntry, type NeedsYouRegistry } from './needs-you-registry.js';

export type WorkerPeer = { id: string; name: string; provider: string };
export type DeliverResult = { state: 'completed' | 'failed' | 'timeout'; text: string };

export type OrchestratorDeps = {
  /** 真实执行器:驱动 worker/root session 的 provider runtime(workerCwd 为 REQ-100 二期 worktree 隔离 cwd,可空)。 */
  deliver(workerSessionId: string, message: string, pm?: string, workerCwd?: string): Promise<DeliverResult>;
  /** 目标 session 是否有活跃 run(chatRunRegistry 单点真源)。 */
  isBusy(appSessionId: string): boolean;
  /** 调用者是否 worker(parent 非空即 worker;一层树约束)。 */
  isCallerWorker(appSessionId: string): boolean;
  /** 判断一个 session 是否是项目 root(完成唤醒 root 时避免自唤醒递归)。 */
  isRootSession(appSessionId: string): boolean;
  /** root 下活跃(未归档)worker 数。 */
  countActiveWorkers(rootSessionId: string): number;
  /** deriveSession 生产实现。 */
  deriveSession(input: { provider: string; projectPath: string; parentSessionId: string; deriveKind: 'manual' }): string;
  /** worker 会话命名。 */
  setCustomName(sessionId: string, name: string): void;
  /** worker custom_name 唯一性检查(同项目)。 */
  hasCustomNameConflict(projectPath: string, name: string): boolean;
  /** 角色卡落库(spawn_worker 传 prompt 时)。 */
  upsertRole(input: { sessionId: string; rolePrompt: string; tools: string[] | null; model: string | null }): void;
  getProjectPath(rootSessionId: string): string | undefined;
  getProjectDisplayName(rootSessionId: string): string;
  getRootName(rootSessionId: string): string;
  listWorkersOf(rootSessionId: string): WorkerPeer[];
  isRootSession(appSessionId: string): boolean;
  /** 完成唤醒(root 当前空闲时直接驱动一轮)。 */
  notifyRoot(rootSessionId: string, message: string, pm?: string): Promise<DeliverResult>;
  /** 约束上限(可配;测试注入小值)。 */
  maxWorkers?: number;
  maxQueuePerWorker?: number;
  maxMessageBytes?: number;
  /** REQ-066: needs-you registry 实例(测试注入隔离实例;生产由 createOrchestrator 内建)。 */
  needsYouRegistry?: NeedsYouRegistry;
  /** REQ-100 二期: 任务终态回调(挂卡任务→board 置 review/open)。缺省 no-op。 */
  onTaskFinished?: (input: { taskId: string; state: 'completed' | 'failed' | 'timeout'; result: string }) => void;
};

export type DispatchResult = { taskId: string; queued: boolean };

const DEFAULT_MAX_WORKERS = 8;
const DEFAULT_MAX_QUEUE = 10;
const DEFAULT_MAX_MESSAGE_BYTES = 32 * 1024;

export function createOrchestrator(deps: OrchestratorDeps) {
  const maxWorkers = deps.maxWorkers ?? DEFAULT_MAX_WORKERS;
  const maxQueue = deps.maxQueuePerWorker ?? DEFAULT_MAX_QUEUE;
  const maxMessageBytes = deps.maxMessageBytes ?? DEFAULT_MAX_MESSAGE_BYTES;
  // In-process guards complement the durable run lock: completion callbacks fire
  // before deliver() resolves, so they must not drain the same worker queue twice.
  const activeDeliveries = new Set<string>();
  const drainingQueues = new Set<string>();
  const backgroundWork = new Map<string, Set<Promise<unknown>>>();

  function trackBackground(sessionId: string, work: Promise<unknown>): void {
    const pending = backgroundWork.get(sessionId) ?? new Set<Promise<unknown>>();
    backgroundWork.set(sessionId, pending);
    pending.add(work);
    const cleanup = () => {
      pending.delete(work);
      if (pending.size === 0) backgroundWork.delete(sessionId);
    };
    void work.then(cleanup, cleanup);
  }

  async function waitForIdle(sessionId: string): Promise<void> {
    while (backgroundWork.has(sessionId)) {
      await Promise.all([...backgroundWork.get(sessionId)!]);
    }
  }

  // REQ-066 §②/§③: 内存 needs-you registry + root 知情。
  // resolved 移除的徽标归零由 REST 轮询自带;timeout 的 root 通知走
  // onNeedsYouTimeout 显式入口,registry 的 onRemoved 不重复投递。
  const needsYou = deps.needsYouRegistry ?? createNeedsYouRegistry();
  /** root 队列中已有同 worker 未消费 needs-you 通知(决策 B 去重键)。 */
  const needsYouQueuedWorkers = new Set<string>();
  /** needs-you root 通知的 fire-and-forget 块(waitForIdle/测试可等)。 */
  const needsYouWork = new Map<string, Set<Promise<unknown>>>();

  function trackNeedsYouWork(rootSessionId: string, work: Promise<unknown>): void {
    const pending = needsYouWork.get(rootSessionId) ?? new Set<Promise<unknown>>();
    needsYouWork.set(rootSessionId, pending);
    pending.add(work);
    const cleanup = () => {
      pending.delete(work);
      if (pending.size === 0) needsYouWork.delete(rootSessionId);
    };
    void work.then(cleanup, cleanup);
  }

  async function waitNeedsYouIdle(rootSessionId: string): Promise<void> {
    while (needsYouWork.has(rootSessionId)) {
      await Promise.all([...needsYouWork.get(rootSessionId)!]);
    }
  }

  function notifyRootOfNeedsYou(input: {
    rootSessionId: string;
    workerName: string;
    workerSessionId: string;
    summary: string;
    timeout: boolean;
  }): void {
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
    const work = (async () => {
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
    trackNeedsYouWork(input.rootSessionId, work);
  }

  function composeWorkerMessage(rootSessionId: string, workerSessionId: string, workerName: string, message: string): string {
    const project = deps.getProjectDisplayName(rootSessionId);
    const rootName = deps.getRootName(rootSessionId);
    const role = sessionRolesDb.get(workerSessionId);
    // 注入段包 <worker-dispatch> 标签:读取层(isInternalContent)按此前缀隐藏,
    // worker 聊天历史里不显示系统注入,只显示真实任务文本(REQ-065 UI 评审项)。
    const identity = `<worker-dispatch>
你是「${workerName}」，${project} 项目的员工，由主 Agent「${rootName}」调度。你只接受来自主 Agent 的任务，完成后报告结果。你的历史对话就是你的工作记录。`;
    const roleCard = role ? `\n\n[角色设定]\n${role.rolePrompt}` : '';
    return `${identity}${roleCard}
</worker-dispatch>

${message}`;
  }

  async function executeTask(input: {
    taskId: string;
    rootSessionId: string;
    workerSessionId: string;
    workerName: string;
    message: string;
    pm?: string;
    notifyRoot: boolean;
    /** REQ-100 二期: 代码任务 worker 的 cwd 指向隔离 worktree(透传 deliver)。 */
    workerCwd?: string | null;
  }): Promise<DeliverResult> {
    activeDeliveries.add(input.workerSessionId);
    let outcome: DeliverResult;
    try {
      outcome = await deps.deliver(
        input.workerSessionId,
        composeWorkerMessage(input.rootSessionId, input.workerSessionId, input.workerName, input.message),
        input.pm,
        input.workerCwd ?? undefined,
      );
    } catch (error) {
      outcome = { state: 'failed', text: error instanceof Error ? error.message : String(error) };
    }
    workerTasksDb.finish(input.taskId, { state: outcome.state, result: outcome.text.slice(0, 500) });
    // REQ-100 二期: 挂卡任务终态 → board Item 状态推进(回调注入,非挂卡零影响)。
    try { deps.onTaskFinished?.({ taskId: input.taskId, state: outcome.state, result: outcome.text.slice(0, 500) }); }
    catch (e) { console.warn('[team] onTaskFinished callback failed:', e instanceof Error ? e.message : String(e)); }
    // REQ-066: worker 轮终态 → 该 session 的 needs-you pending 全清(兜底,
    // 正常路径应答/超时已移除;此处防挂起中断/abort 残留)。
    needsYou.clearSession(input.workerSessionId);
    needsYouQueuedWorkers.delete(input.workerSessionId);
    try {
      if (input.notifyRoot) {
        await notifyRootOfCompletion(input.rootSessionId, input.workerName, input.message, outcome, input.pm);
      }
    } finally {
      activeDeliveries.delete(input.workerSessionId);
      // Worker is now idle: consume the next queued message in FIFO order.
      await tryDispatchQueue(input.workerSessionId);
    }
    return outcome;
  }

  /** dispatch 入口:async 立即返回;sync 等当前一轮完成。busy 两种 mode 都排队。 */
  async function dispatch(input: {
    rootSessionId: string;
    workerSessionId: string;
    workerName: string;
    message: string;
    mode: 'sync' | 'async';
    pm?: string;
    /** REQ-100 二期: 看板派工预生成的 taskId(履历与回调同 id);缺省内部生成。 */
    taskId?: string;
    /** REQ-100 二期: 代码任务 worker 的隔离 worktree cwd。 */
    workerCwd?: string | null;
  }): Promise<DispatchResult> {
    if (Buffer.byteLength(input.message, 'utf8') > maxMessageBytes) {
      throw new Error('MESSAGE_TOO_LARGE: 消息超过 32KB 上限');
    }
    const taskId = input.taskId ?? randomUUID();
    // REQ-100 二期: 看板派工的履历行由 card-lifecycle.prepareDispatch 预建(挂卡字段已落)。
    // 显式 taskId 已有行时不再重复 INSERT(主键冲突),只推进既有履历。
    const existing = input.taskId ? workerTasksDb.get(taskId) : null;
    if (!existing) {
      workerTasksDb.create({
        taskId,
        workerSessionId: input.workerSessionId,
        rootSessionId: input.rootSessionId,
        message: input.message,
        mode: input.mode,
      });
    }

    if (deps.isBusy(input.workerSessionId) || activeDeliveries.has(input.workerSessionId)) {
      if (workerTasksDb.queueCount(input.workerSessionId) >= maxQueue) {
        workerTasksDb.finish(taskId, { state: 'failed', result: '队列已满(QUEUE_FULL),消息未入队' });
        throw new Error(`QUEUE_FULL: ${input.workerName} 的消息队列已满`);
      }
      // task id 与队列行关联:消费时推进同一条履历的 state/result。
      workerTasksDb.enqueue({
        taskId,
        targetSessionId: input.workerSessionId,
        message: input.message,
        mode: input.mode,
        permissionMode: input.pm,
      });
      return { taskId, queued: true };
    }

    workerTasksDb.markRunning(taskId);
    const taskInput = { ...input, taskId, notifyRoot: true };
    if (input.mode === 'async') {
      // 不 await provider:send_to_session(async) 必须立即返回 taskId。
      const work = executeTask(taskInput);
      trackBackground(input.workerSessionId, work);
      void work.catch((error) => {
        console.error('[team] async worker task failed:', error);
      });
      return { taskId, queued: false };
    }
    await executeTask(taskInput);
    return { taskId, queued: false };
  }

  async function notifyRootOfCompletion(
    rootSessionId: string,
    workerName: string,
    originalMessage: string,
    outcome: DeliverResult,
    pm?: string,
  ): Promise<void> {
    const summary = outcome.text.slice(0, 500);
    const verb = outcome.state === 'completed' ? '已完成' : `执行失败(${outcome.state})`;
    const text = `worker「${workerName}」${verb}「${originalMessage.slice(0, 80)}」${outcome.state === 'completed' ? `，结果：${summary}` : `，错误：${summary}`}。可继续分派或追问。`;
    const taskId = randomUUID();
    workerTasksDb.create({ taskId, workerSessionId: rootSessionId, rootSessionId, message: text, mode: 'async' });
    if (deps.isBusy(rootSessionId) || activeDeliveries.has(rootSessionId)) {
      if (workerTasksDb.queueCount(rootSessionId) >= maxQueue) {
        workerTasksDb.finish(taskId, { state: 'failed', result: 'root 唤醒队列已满' });
        return;
      }
      workerTasksDb.enqueue({ taskId, targetSessionId: rootSessionId, message: text, mode: 'async' });
      return;
    }
    workerTasksDb.markRunning(taskId);
    activeDeliveries.add(rootSessionId);
    try {
      const rootResult = await deps.notifyRoot(rootSessionId, text, pm);
      workerTasksDb.finish(taskId, { state: rootResult.state, result: rootResult.text.slice(0, 500) });
    } catch (error) {
      const failure = error instanceof Error ? error.message : String(error);
      workerTasksDb.finish(taskId, { state: 'failed', result: failure.slice(0, 500) });
    } finally {
      activeDeliveries.delete(rootSessionId);
      await tryDispatchQueue(rootSessionId);
    }
  }

  /** Registry 完成钩子入口。当前编排投递未结束时由 executeTask 自己 drain,避免竞态。 */
  function onWorkerFinished(sessionId: string): void {
    if (activeDeliveries.has(sessionId)) return;
    void tryDispatchQueue(sessionId);
  }

  /** Durable FIFO queue drain,用于 worker 与 root wakeup 队列。 */
  async function tryDispatchQueue(sessionId: string): Promise<void> {
    if (deps.isBusy(sessionId) || activeDeliveries.has(sessionId) || drainingQueues.has(sessionId)) return;
    drainingQueues.add(sessionId);
    try {
      while (!deps.isBusy(sessionId) && !activeDeliveries.has(sessionId)) {
        const queued = workerTasksDb.dequeue(sessionId);
        if (!queued) break;
        const task = queued.task_id ? workerTasksDb.get(queued.task_id) : null;
        const taskId = queued.task_id ?? randomUUID();
        if (!task) {
          workerTasksDb.create({
            taskId,
            workerSessionId: sessionId,
            rootSessionId: sessionId,
            message: queued.message,
            mode: queued.mode,
          });
        }
        workerTasksDb.markRunning(taskId);
        activeDeliveries.add(sessionId);
        let outcome: DeliverResult;
        try {
          const isRootWakeup = deps.isRootSession(sessionId);
          const workerRoot = task?.root_session_id ?? sessionId;
          const worker = isRootWakeup ? null : deps.listWorkersOf(workerRoot).find((w) => w.id === sessionId);
          const message = isRootWakeup || !worker
            ? queued.message
            : composeWorkerMessage(workerRoot, sessionId, worker.name, queued.message);
          // REQ-100 二期: 队列消费同样透传 worktree(挂卡执行的隔离 cwd;非挂卡任务为 null 走主仓)。
          outcome = await deps.deliver(sessionId, message, queued.permission_mode ?? undefined, task?.worktree_path ?? undefined);
        } catch (error) {
          outcome = { state: 'failed', text: error instanceof Error ? error.message : String(error) };
        }
        workerTasksDb.finish(taskId, { state: outcome.state, result: outcome.text.slice(0, 500) });
        // REQ-100 二期: 队列消费路径同样推进挂卡 Item 状态(与 executeTask 同款回调)。
        try { deps.onTaskFinished?.({ taskId, state: outcome.state, result: outcome.text.slice(0, 500) }); }
        catch (e) { console.warn('[team] onTaskFinished callback failed:', e instanceof Error ? e.message : String(e)); }
        workerTasksDb.markQueueDone(queued.id);
        // REQ-066: 队列消费的轮终态同样清 needs-you pending(兜底)。
        needsYou.clearSession(sessionId);
        needsYouQueuedWorkers.delete(sessionId);
        activeDeliveries.delete(sessionId);
        // Root wakeup messages do not wake root again. Worker tasks do.
        const taskRoot = task?.root_session_id;
        if (taskRoot && taskRoot !== sessionId && !deps.isRootSession(sessionId)) {
          const worker = deps.listWorkersOf(taskRoot).find((w) => w.id === sessionId);
          if (worker) await notifyRootOfCompletion(taskRoot, worker.name, queued.message, outcome, queued.permission_mode ?? undefined);
        }
      }
    } finally {
      drainingQueues.delete(sessionId);
    }
  }

  async function spawn(input: {
    rootSessionId: string;
    name: string;
    provider?: string;
    prompt?: string;
    model?: string;
    tools?: string[] | null;
  }): Promise<{ sessionId: string; name: string; provider: string }> {
    if (deps.isCallerWorker(input.rootSessionId)) {
      throw new Error('WORKER_NO_DISPATCH_RIGHTS: worker 无派生权限(一层树约束)');
    }
    if (deps.countActiveWorkers(input.rootSessionId) >= maxWorkers) {
      throw new Error(`WORKER_LIMIT_REACHED: 活跃员工已达上限 ${maxWorkers}`);
    }
    const projectPath = deps.getProjectPath(input.rootSessionId) ?? process.cwd();
    if (deps.hasCustomNameConflict(projectPath, input.name)) {
      throw new Error(`WORKER_NAME_TAKEN: ${input.name}`);
    }
    const provider = input.provider ?? 'claude';
    const sessionId = deps.deriveSession({
      provider,
      projectPath,
      parentSessionId: input.rootSessionId,
      deriveKind: 'manual',
    });
    deps.setCustomName(sessionId, input.name);
    if (input.prompt) {
      deps.upsertRole({ sessionId, rolePrompt: input.prompt, tools: input.tools ?? null, model: input.model ?? null });
    }
    return { sessionId, name: input.name, provider };
  }

  async function recover(): Promise<void> {
    const targets = workerTasksDb.queuedTargets();
    // 已知 worker(root 的直接子会话)即使队列空也可能有 running 残留,统一 drain;
    // 队列里出现未知目标(崩溃前的 worker/root)也要消费。
    const known = deps.listWorkersOf('').map((worker) => worker.id);
    const all = new Set([...targets, ...known]);
    for (const target of all) {
      workerTasksDb.resetConsuming(target);
      await tryDispatchQueue(target);
    }
  }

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
    /** 用户应答 → registry 移除(徽标归零)。 */
    needsYouResolved(requestId: string): void {
      needsYou.remove(requestId, 'resolved');
    },
    /** 挂起窗口耗尽 → registry 移除 + root 超时通知(决策 D)。 */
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
    needsYouCount(appSessionId: string): number {
      return needsYou.needsYouCount(appSessionId);
    },
  };
}

export type Orchestrator = ReturnType<typeof createOrchestrator>;
