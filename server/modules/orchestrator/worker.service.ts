// REQ-062 主 Agent worker 运行时：后台 spawn + 内存状态机。
// spawnFn 的执行不 await；主 Agent 立即拿到 workerId 并继续工作。
import fs from 'node:fs';

import { sessionsDb } from '@/modules/database/index.js';
import { sessionsService, spawnFns } from '@/modules/providers/index.js';
import { chatRunRegistry } from '@/modules/websocket/index.js';
import type { LLMProvider, RealtimeClientConnection } from '@/shared/types.js';

export type WorkerRecord = {
  workerId: string;
  parentSessionId: string;
  projectPath: string;
  provider: LLMProvider;
  title: string;
  state: 'running' | 'completed' | 'failed';
  text: string;
  error?: string;
  providerSessionId?: string;
  startedAt: number;
  finishedAt?: number;
};

export type WorkerStore = {
  register(record: WorkerRecord): void;
  appendText(workerId: string, chunk: string): void;
  setProviderSessionId(workerId: string, providerSessionId: string): void;
  markCompleted(workerId: string, text: string): void;
  markFailed(workerId: string, error: string): void;
  status(workerId: string): { state: WorkerRecord['state']; elapsedMs: number } | undefined;
  collect(workerId: string): { state: WorkerRecord['state']; text?: string; partialText?: string; error?: string } | undefined;
  stop(workerId: string): boolean;
  get(workerId: string): WorkerRecord | undefined;
};

/** 可单测的状态机，不依赖数据库/WebSocket。终态只能写入一次。 */
export function createWorkerStore(): WorkerStore {
  const workers = new Map<string, WorkerRecord>();
  const isRunning = (record: WorkerRecord | undefined): record is WorkerRecord => record?.state === 'running';

  return {
    register: (record) => { workers.set(record.workerId, record); },
    appendText(workerId, chunk) {
      const record = workers.get(workerId);
      if (isRunning(record)) record.text += chunk;
    },
    setProviderSessionId(workerId, providerSessionId) {
      const record = workers.get(workerId);
      if (record) record.providerSessionId = providerSessionId;
    },
    markCompleted(workerId, text) {
      const record = workers.get(workerId);
      if (!isRunning(record)) return;
      record.state = 'completed';
      record.text = text;
      record.finishedAt = Date.now();
    },
    markFailed(workerId, error) {
      const record = workers.get(workerId);
      if (!isRunning(record)) return;
      record.state = 'failed';
      record.error = error;
      record.finishedAt = Date.now();
    },
    status(workerId) {
      const record = workers.get(workerId);
      if (!record) return undefined;
      return { state: record.state, elapsedMs: (record.finishedAt ?? Date.now()) - record.startedAt };
    },
    collect(workerId) {
      const record = workers.get(workerId);
      if (!record) return undefined;
      if (record.state === 'completed') return { state: record.state, text: record.text };
      if (record.state === 'failed') return { state: record.state, error: record.error };
      return { state: record.state, partialText: record.text };
    },
    stop(workerId) {
      const record = workers.get(workerId);
      if (!isRunning(record)) return false;
      record.state = 'failed';
      record.error = 'stopped by user';
      record.finishedAt = Date.now();
      return true;
    },
    get: (workerId) => workers.get(workerId),
  };
}

export const workerStore = createWorkerStore();

export type RunWorkerDeps = {
  onWorkerUpdate?: (record: WorkerRecord) => void;
  onWorkerTerminal?: (record: WorkerRecord) => void;
};

const lifecycleDeps = new Map<string, RunWorkerDeps>();

export type RunWorkerResult =
  | { ok: true; workerId: string }
  | { ok: false; error: string };

const STUB_CONNECTION: RealtimeClientConnection = {
  readyState: 3,
  send() { /* background worker has no WebSocket client */ },
};

const notify = (callback: ((record: WorkerRecord) => void) | undefined, workerId: string) => {
  const record = workerStore.get(workerId);
  if (!record) return;
  try { callback?.(record); } catch (error) {
    console.warn('[orchestrator] worker callback failed:', error);
  }
};

class WorkerWriter {
  readonly isWebSocketWriter = true;
  readonly userId: string | number = 0;

  constructor(
    private readonly workerId: string,
    private readonly deps: RunWorkerDeps,
  ) {}

  send(data: unknown): void {
    let message: Record<string, unknown>;
    try {
      message = typeof data === 'string' ? JSON.parse(data) as Record<string, unknown> : data as Record<string, unknown>;
    } catch {
      return;
    }
    if (!message || typeof message !== 'object') return;

    const kind = message.kind;
    if ((kind === 'stream_delta' || kind === 'text') && typeof message.content === 'string' && message.role !== 'user') {
      workerStore.appendText(this.workerId, message.content);
      notify(this.deps.onWorkerUpdate, this.workerId);
      return;
    }
    if (kind === 'error') {
      workerStore.markFailed(this.workerId, String(message.content ?? message.error ?? 'provider error'));
      chatRunRegistry.completeRun(this.workerId, { exitCode: 1, silent: true });
      notify(this.deps.onWorkerTerminal, this.workerId);
      lifecycleDeps.delete(this.workerId);
      return;
    }
    if (kind === 'complete') {
      const record = workerStore.get(this.workerId);
      if (!record || record.state !== 'running') return;
      const exitCode = typeof message.exitCode === 'number' ? message.exitCode : 0;
      if (message.aborted === true || message.success === false || exitCode !== 0) {
        workerStore.markFailed(this.workerId, message.aborted === true ? 'aborted' : `worker exited with code ${exitCode}`);
      } else {
        workerStore.markCompleted(this.workerId, record.text.trim());
      }
      chatRunRegistry.completeRun(this.workerId, { exitCode, aborted: message.aborted === true, silent: true });
      notify(this.deps.onWorkerTerminal, this.workerId);
      lifecycleDeps.delete(this.workerId);
    }
  }

  setSessionId(providerSessionId: string): void {
    workerStore.setProviderSessionId(this.workerId, providerSessionId);
    try {
      sessionsDb.assignProviderSessionId(this.workerId, providerSessionId);
    } catch (error) {
      console.error('[orchestrator] failed to persist worker provider session id:', error);
    }
    notify(this.deps.onWorkerUpdate, this.workerId);
  }

  updateWebSocket(): void { /* no WebSocket to replace */ }
}

/** 派生会话并后台运行。项目路径、provider 均从已绑定的父会话读取。 */
export function runWorker(
  input: { parentSessionId: string; prompt: string; provider?: LLMProvider },
  deps: RunWorkerDeps = {},
): RunWorkerResult {
  const prompt = input.prompt.trim();
  if (!prompt) return { ok: false, error: 'prompt required' };

  const parent = sessionsDb.getSessionById(input.parentSessionId);
  if (!parent) return { ok: false, error: 'main agent session not found' };
  const projectPath = parent.project_path;
  if (!projectPath || !fs.existsSync(projectPath)) {
    return { ok: false, error: `project path does not exist: ${projectPath ?? '(empty)'}` };
  }
  const provider = input.provider ?? parent.provider as LLMProvider;
  const spawnFn = spawnFns[provider];
  if (!spawnFn) return { ok: false, error: `provider "${provider}" not supported` };

  let workerId: string;
  try {
    workerId = sessionsService.deriveSession({
      provider,
      projectPath,
      parentSessionId: input.parentSessionId,
      deriveKind: 'manual',
    }).sessionId;
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }

  const record: WorkerRecord = {
    workerId,
    parentSessionId: input.parentSessionId,
    projectPath,
    provider,
    title: prompt.slice(0, 120),
    state: 'running',
    text: '',
    startedAt: Date.now(),
  };
  workerStore.register(record);
  lifecycleDeps.set(workerId, deps);
  notify(deps.onWorkerUpdate, workerId);

  // silent=true 只使用 run registry 的互斥锁，不额外生成重复 chat 后台任务卡片。
  const run = chatRunRegistry.startRun({
    appSessionId: workerId,
    provider,
    providerSessionId: null,
    connection: STUB_CONNECTION,
    userId: null,
    silent: true,
  });
  if (!run) {
    workerStore.markFailed(workerId, 'failed to acquire worker run lock');
    notify(deps.onWorkerTerminal, workerId);
    lifecycleDeps.delete(workerId);
    return { ok: false, error: 'failed to acquire worker run lock' };
  }

  const writer = new WorkerWriter(workerId, deps);
  try {
    void Promise.resolve(spawnFn(prompt, {
      sessionId: undefined,
      cwd: projectPath,
      projectPath,
      permissionMode: 'bypassPermissions',
    }, writer)).then(() => {
      const current = workerStore.get(workerId);
      if (current?.state !== 'running') return;
      // Provider resolved without a terminal frame: backstop the task rather than leaving it stuck.
      workerStore.markCompleted(workerId, current.text.trim());
      chatRunRegistry.completeRun(workerId, { exitCode: 0, silent: true });
      notify(deps.onWorkerTerminal, workerId);
      lifecycleDeps.delete(workerId);
    }).catch((error: unknown) => {
      workerStore.markFailed(workerId, error instanceof Error ? error.message : String(error));
      chatRunRegistry.completeRun(workerId, { exitCode: 1, silent: true });
      notify(deps.onWorkerTerminal, workerId);
      lifecycleDeps.delete(workerId);
    });
  } catch (error) {
    workerStore.markFailed(workerId, error instanceof Error ? error.message : String(error));
    chatRunRegistry.completeRun(workerId, { exitCode: 1, silent: true });
    notify(deps.onWorkerTerminal, workerId);
    lifecycleDeps.delete(workerId);
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }

  return { ok: true, workerId };
}

export type WorkerAbortDispatcher = (provider: LLMProvider, providerSessionId: string) => boolean | Promise<boolean>;

/** Stop an active worker through its provider abort function; never fake a stop. */
export async function stopWorker(
  workerId: string,
  abortSession: WorkerAbortDispatcher,
): Promise<{ stopped: boolean; error?: string }> {
  const record = workerStore.get(workerId);
  if (!record || record.state !== 'running') return { stopped: false, error: 'worker is not running' };
  if (!record.providerSessionId) return { stopped: false, error: 'provider session is not ready yet' };

  let aborted = false;
  try {
    aborted = await abortSession(record.provider, record.providerSessionId);
  } catch (error) {
    return { stopped: false, error: error instanceof Error ? error.message : String(error) };
  }
  if (!aborted) return { stopped: false, error: 'provider did not confirm worker abort' };

  if (!workerStore.stop(workerId)) return { stopped: false, error: 'worker already completed' };
  chatRunRegistry.completeRun(workerId, { exitCode: 1, aborted: true, silent: true });
  const deps = lifecycleDeps.get(workerId);
  notify(deps?.onWorkerTerminal, workerId);
  lifecycleDeps.delete(workerId);
  return { stopped: true };
}
