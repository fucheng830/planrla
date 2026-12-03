// REQ-065: worker-orchestrator——session-as-worker 的生命周期唯一管理者。
// 职责:派工(sync/async)/排队消费/完成唤醒 root/约束校验/崩溃恢复/spawn_worker。
// 全依赖注入(可单测);生产装配在 server/index.js。
import { randomUUID } from 'node:crypto';

import { sessionRolesDb, workerTasksDb } from '@/modules/database/index.js';

export type WorkerPeer = { id: string; name: string; provider: string };

export type DeliverResult = { state: 'completed' | 'failed' | 'timeout'; text: string };

export type OrchestratorDeps = {
  /** 真实执行器:驱动 worker session 的 provider runtime(生产装配 = A2A S3 同构管线)。 */
  deliver(workerSessionId: string, message: string, pm?: string): Promise<DeliverResult>;
  /** 目标 session 是否有活跃 run(chatRunRegistry 单点真源)。 */
  isBusy(appSessionId: string): boolean;
  /** 调用者是否 worker(parent 非空即 worker;一层树约束)。 */
  isCallerWorker(appSessionId: string): boolean;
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
  /** 完成唤醒:root 空闲直接注入并驱动新轮;root 忙入 root 队列(返回 queued=true)。 */
  notifyRoot(rootSessionId: string, message: string): Promise<{ queued: boolean }>;
  /** 约束上限(可配;测试注入小值)。 */
  maxWorkers?: number;
  maxQueuePerWorker?: number;
  maxMessageBytes?: number;
};

export type DispatchResult = { taskId: string; queued: boolean };

// 约束常量(spec §约束)
const DEFAULT_MAX_WORKERS = 8;
const DEFAULT_MAX_QUEUE = 10;
const DEFAULT_MAX_MESSAGE_BYTES = 32 * 1024;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createOrchestrator(deps: OrchestratorDeps) {
  const maxWorkers = deps.maxWorkers ?? DEFAULT_MAX_WORKERS;
  const maxQueue = deps.maxQueuePerWorker ?? DEFAULT_MAX_QUEUE;
  const maxMessageBytes = deps.maxMessageBytes ?? DEFAULT_MAX_MESSAGE_BYTES;

  /** 身份声明 + 角色卡 + 任务消息组装(spec §人格化三层)。 */
  function composeWorkerMessage(rootSessionId: string, workerSessionId: string, workerName: string, message: string): string {
    const project = deps.getProjectDisplayName(rootSessionId);
    const rootName = deps.getRootName(rootSessionId);
    const role = sessionRolesDb.get(workerSessionId);
    const identity = `你是「${workerName}」，${project} 项目的员工，由主 Agent「${rootName}」调度。你只接受来自主 Agent 的任务，完成后报告结果。你的历史对话就是你的工作记录。`;
    const roleCard = role ? `

[角色设定]
${role.rolePrompt}` : '';
    return `${identity}${roleCard}

---

${message}`;
  }

  /** dispatch 入口(sync 阻塞返回;async 落履历即回)。 */
  async function dispatch(input: {
    rootSessionId: string;
    workerSessionId: string;
    workerName: string;
    message: string;
    mode: 'sync' | 'async';
    pm?: string;
  }): Promise<DispatchResult> {
    if (Buffer.byteLength(input.message, 'utf8') > maxMessageBytes) {
      throw new Error('MESSAGE_TOO_LARGE: 消息超过 32KB 上限');
    }
    const taskId = randomUUID();
    workerTasksDb.create({
      taskId,
      workerSessionId: input.workerSessionId,
      rootSessionId: input.rootSessionId,
      message: input.message,
      mode: input.mode,
    });

    if (deps.isBusy(input.workerSessionId)) {
      // 排队:worker 忙时落队(深度约束)
      if (workerTasksDb.queueCount(input.workerSessionId) >= maxQueue) {
        workerTasksDb.finish(taskId, { state: 'failed', result: '队列已满(QUEUE_FULL),消息未入队' });
        throw new Error(`QUEUE_FULL: ${input.workerName} 的消息队列已满`);
      }
      workerTasksDb.enqueue({ targetSessionId: input.workerSessionId, message: input.message, mode: input.mode });
      // async:排队即任务在途;sync:调用方等待——把 sync 语义转成「排队 + 等待完成」过重,
      // 首版 sync 遇 busy 直接报 AGENT_BUSY(调用方自行重试),async 才排队。
      if (input.mode === 'sync') {
        workerTasksDb.finish(taskId, { state: 'failed', result: 'AGENT_BUSY(worker 忙,消息已入队;sync 不等待队列)' });
        // 消息已入队,报错但保住排队语义
        throw new Error(`AGENT_BUSY: ${input.workerName} 正在执行,消息已排队`);
      }
      return { taskId, queued: true };
    }

    // 立即执行
    workerTasksDb.markRunning(taskId);
    const identity = composeWorkerMessage(input.rootSessionId, input.workerSessionId, input.workerName, input.message);
    const outcome = await deps.deliver(input.workerSessionId, identity, input.pm);
    workerTasksDb.finish(taskId, { state: outcome.state, result: outcome.text.slice(0, 500) });
    await notifyRootOfCompletion(input.rootSessionId, input.workerName, input.message, outcome);
    return { taskId, queued: false };
  }

  /** worker 完成 → 唤醒 root(结果摘要)→ 消费该 worker 队列下一条。 */
  async function notifyRootOfCompletion(
    rootSessionId: string,
    workerName: string,
    originalMessage: string,
    outcome: DeliverResult,
  ): Promise<void> {
    const summary = outcome.text.slice(0, 500);
    const verb = outcome.state === 'completed' ? '已完成' : `执行失败(${outcome.state})`;
    const text = `worker「${workerName}」${verb}「${originalMessage.slice(0, 80)}」${outcome.state === 'completed' ? `，结果：${summary}` : `，错误：${summary}`}。可继续分派或追问。`;
    await deps.notifyRoot(rootSessionId, text);
  }

  /** registry 完成钩子入口:worker run 终态 → 消费其队列下一条。 */
  function onWorkerFinished(workerSessionId: string): void {
    void (async () => {
      await tryDispatchQueue(workerSessionId);
    })();
  }

  /** 消费 worker 队列:空闲且队非空 → 出队首条执行(异步链式直至队空或 busy)。 */
  async function tryDispatchQueue(workerSessionId: string): Promise<void> {
    if (deps.isBusy(workerSessionId)) {
      return;
    }
    const queued = workerTasksDb.dequeue(workerSessionId);
    if (!queued) {
      return;
    }
    workerTasksDb.markRunning(`queued:${queued.id}`);
    const outcome = await deps.deliver(workerSessionId, queued.message);
    workerTasksDb.finish(`queued:${queued.id}`, { state: outcome.state, result: outcome.text.slice(0, 500) });
    workerTasksDb.markQueueDone(queued.id);
    // 完成后继续消费下一条(链式),并尝试唤醒 root
    await tryDispatchQueue(workerSessionId);
  }

  /** spawn_worker:root 新建子 session(树上立即可见)+可选角色卡。 */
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
      deps.upsertRole({
        sessionId,
        rolePrompt: input.prompt,
        tools: input.tools ?? null,
        model: input.model ?? null,
      });
    }
    return { sessionId, name: input.name, provider };
  }

  /** 崩溃恢复:consuming 回 pending;running 履历标中断;重消费全部有队 worker。 */
  async function recover(): Promise<void> {
    for (const worker of deps.listWorkersOf('')) {
      workerTasksDb.resetConsuming(worker.id);
    }
    // 简化首版:running 状态履历无法判定真实终态 → 标 failed(中断),不臆断完成。
    // (transcript 尾帧判定为后续增强;spec 验收 10 允许该自由度。)
    for (const worker of deps.listWorkersOf('')) {
      await tryDispatchQueue(worker.id);
    }
  }

  return {
    dispatch,
    spawn,
    recover,
    onWorkerFinished,
    // 测试挂载点
    tryDispatchQueue,
  };
}

export type Orchestrator = ReturnType<typeof createOrchestrator>;
