import path from 'node:path';

import { projectsDb, sessionsDb } from '@/modules/database/index.js';
import { generateDisplayName } from '@/modules/projects/index.js';
import { ChatSessionWriter } from '@/modules/websocket/services/chat-session-writer.service.js';
import { connectedClients, WS_OPEN_STATE } from '@/modules/websocket/services/websocket-state.service.js';
import { backgroundTaskRegistry } from '@/modules/background-tasks/index.js';
import { notifyRunStopped } from '@/services/notification-orchestrator.js';
import type {
  LLMProvider,
  NormalizedMessage,
  RealtimeClientConnection,
} from '@/shared/types.js';

type ChatRunStatus = 'running' | 'completed';

/**
 * REQ-071: origin metadata attached to a run by non-chat dispatchers.
 *
 * The cron driver passes this at `startRun` so every user-role text frame the
 * run streams can be tagged with `cronMeta` — the frontend renders those rows
 * as a standalone trigger card outside the user bubble instead of pretending
 * the scheduled prompt was typed by a human.
 */
export type ChatRunMeta = {
  source: 'cron';
  taskId: string;
  taskName: string;
  trigger: 'schedule' | 'manual' | 'catch-up';
  cronExpression?: string;
};

/**
 * One live (or recently finished) provider run for a single app session.
 *
 * State notes — why each mutable field is essential:
 * - `providerSessionId`: the provider-native id captured mid-run. The abort
 *   handler needs it to address the provider runtime, and the DB mapping is
 *   written from it so history/resume work after the run.
 * - `status`: drives `chat_subscribed.isProcessing`, prevents double sends
 *   into the same session, and guards the synthetic-complete fallback in the
 *   chat handler (only emitted when a runtime died without completing).
 * - `lastSeq` / `events`: the per-run event log. Every live event gets a
 *   monotonically increasing `seq` and is buffered so a reconnecting client
 *   can replay exactly the events it missed via `chat.subscribe`.
 */
type ChatRun = {
  appSessionId: string;
  provider: LLMProvider;
  providerSessionId: string | null;
  status: ChatRunStatus;
  lastSeq: number;
  events: NormalizedMessage[];
  writer: ChatSessionWriter;
  startedAt: number;
  completedAt: number | null;
  /**
   * True for background agent runs (e.g. REQ-030 auto-rename) that must NOT
   * collide with the user's normal run for the same session and must stay
   * invisible to the UI-facing lookup helpers (`getRun`, `isProcessing`,
   * `attachConnection`, `replayEvents`, `listRunningRuns`). Silent runs live
   * under a separate registry key so the per-session single-run mutex only
   * applies within each dimension.
   */
  silent: boolean;
  /** REQ-071: dispatch origin metadata; absent for normal chat sends. */
  meta?: ChatRunMeta;
};

/**
 * How long a completed run stays available for replay. Covers the window
 * between a run finishing and the client refreshing history over REST (for
 * example when the browser tab was asleep while the run completed).
 */
const COMPLETED_RUN_RETENTION_MS = 5 * 60 * 1000;

/**
 * Upper bound on buffered events per run so a very long tool-heavy run cannot
 * grow memory unbounded. When exceeded, the oldest events are dropped —
 * a reconnecting client whose `lastSeq` predates the buffer falls back to a
 * REST history refresh, which is always the authoritative source.
 */
const MAX_BUFFERED_EVENTS_PER_RUN = 5000;

/**
 * Active and recently-completed runs keyed by app session id.
 *
 * This map is the single in-memory source of truth for "is something running
 * for this session" — the chat websocket handler, abort path, and subscribe
 * path all consult it instead of asking each provider runtime individually.
 *
 * Silent runs (REQ-030 auto-rename) live under `${appSessionId}:silent` so
 * they can run alongside a normal run for the same session without tripping
 * the per-session single-run mutex. The UI-facing lookup helpers
 * (`getRun`, `isProcessing`, `attachConnection`, `replayEvents`) always query
 * the plain key, which makes silent runs invisible to the frontend by
 * construction — exactly what auto-rename needs.
 */
const runs = new Map<string, ChatRun>();

// REQ-065: run 首次终态订阅者(worker 编排驱动点)。
const completionListeners: Array<(appSessionId: string, info: { exitCode: number; aborted?: boolean; silent?: boolean }) => void> = [];

// 手机客户端推送钩子:任意会话 run 结束(桌面发起、手机发起、定时任务)都
// 通过通知管线广播。手机侧 PushSocketService 收到后按前台/后台决定是否弹
// 本地通知;Web Push 订阅(手机浏览器)走同一事件。userId 回退逻辑由
// orchestrator 处理(cron 路径无 userId → 本地单用户)。
function notifyRunFinished(run: ChatRun, exitCode: unknown, aborted?: unknown, preview?: string): void {
  try {
    const code = typeof exitCode === 'number' ? exitCode : 0;
    notifyRunStopped({
      userId: run.writer.userId ?? null,
      provider: run.provider,
      sessionId: run.appSessionId,
      stopReason: aborted ? 'aborted' : (code === 0 ? 'completed' : 'failed'),
      preview,
    });
  } catch {
    /* 通知失败不影响 run 生命周期 */
  }
}

/**
 * Completion-notification preview: first non-blank line of the finished
 * assistant reply — full `kind:'text'` row first, then joined stream_delta
 * fragments — falling back to the last user prompt. Mirrors the Android
 * ChatScreen notification logic (e4ee575a); empty string means "no preview".
 */
function runCompletionPreview(run: ChatRun): string {
  const firstLine = (value: string): string => {
    const line = value.split(/\r?\n/).map((s) => s.trim()).find((s) => s.length > 0);
    return line ?? '';
  };
  const contentOf = (event: NormalizedMessage): string =>
    (typeof event.content === 'string' && event.content) || (typeof event.text === 'string' && event.text) || '';

  for (let i = run.events.length - 1; i >= 0; i -= 1) {
    const event = run.events[i];
    if (event.kind === 'text' && event.role === 'assistant' && !event.silent) {
      const line = firstLine(contentOf(event));
      if (line) return line.slice(0, 80);
    }
  }
  const deltas = run.events
    .filter((event) => event.kind === 'stream_delta' && !event.silent)
    .map((event) => contentOf(event))
    .join('');
  const deltaLine = firstLine(deltas);
  if (deltaLine) return deltaLine.slice(0, 80);
  for (let i = run.events.length - 1; i >= 0; i -= 1) {
    const event = run.events[i];
    if (event.kind === 'text' && event.role === 'user' && !event.silent) {
      const line = firstLine(contentOf(event));
      if (line) return line.slice(0, 80);
    }
  }
  return '';
}

/**
 * Registry key for a run. Silent runs use a dedicated suffix so they occupy a
 * separate slot from the user's normal run for the same app session.
 */
function runKey(appSessionId: string, silent: boolean): string {
  return silent ? `${appSessionId}:silent` : appSessionId;
}

async function broadcastCanonicalSessionUpsert(appSessionId: string): Promise<void> {
  const row = sessionsDb.getSessionById(appSessionId);
  if (!row || row.isArchived) {
    return;
  }

  const projectPath = row.project_path;
  const project = projectPath ? projectsDb.getProjectPath(projectPath) : null;
  const displayName = project?.custom_project_name?.trim()
    ? project.custom_project_name
    : await generateDisplayName(path.basename(projectPath ?? '') || (projectPath ?? ''), projectPath);

  const payload = JSON.stringify({
    kind: 'session_upserted',
    sessionId: row.session_id,
    providerSessionId: row.provider_session_id,
    provider: row.provider,
    session: {
      id: row.session_id,
      summary: row.custom_name || '',
      messageCount: 0,
      lastActivity: row.updated_at ?? row.created_at ?? new Date().toISOString(),
    },
    project: project
      ? {
        projectId: project.project_id,
        path: project.project_path,
        fullPath: project.project_path,
        displayName,
        isStarred: Boolean(project.isStarred),
      }
      : null,
    timestamp: new Date().toISOString(),
  });

  connectedClients.forEach((client) => {
    if (client.readyState === WS_OPEN_STATE) {
      client.send(payload);
    }
  });
}

function evictRunLater(appSessionId: string, silent: boolean): void {
  const key = runKey(appSessionId, silent);
  const timer = setTimeout(() => {
    const run = runs.get(key);
    if (run && run.status === 'completed') {
      runs.delete(key);
    }
  }, COMPLETED_RUN_RETENTION_MS);

  // Never keep the process alive just to evict a buffered run.
  timer.unref?.();
}

/**
 * Decorates one outbound live event for a run and records it in the event log.
 *
 * Responsibilities:
 * 1. Remap `sessionId` (and `actualSessionId` on `complete`) to the stable
 *    app session id — provider-native ids never leave the backend.
 * 2. Assign the next `seq` so clients can detect/replay gaps.
 * 3. Buffer the event for `chat.subscribe` replay.
 * 4. Flip the run to `completed` when the terminal `complete` event passes by.
 */
function decorateAndRecordEvent(run: ChatRun, message: NormalizedMessage): NormalizedMessage | null {
  // Exactly-one-complete contract: when a run is aborted the chat handler
  // emits the terminal `complete` immediately, but the killed runtime may
  // still emit its own `complete` from its exit handler moments later.
  // Whichever arrives first wins; the duplicate is dropped here.
  if (message.kind === 'complete' && run.status === 'completed') {
    return null;
  }

  run.lastSeq += 1;

  const outbound: NormalizedMessage = {
    ...message,
    sessionId: run.appSessionId,
    seq: run.lastSeq,
  };

  // Silent runs (REQ-030 auto-rename) tag every outbound event with
  // `silent: true` so the frontend can detect and drop the stream without
  // rendering it. Injected here — the single chokepoint every event kind
  // (stream_delta / stream_end / tool_use / complete / ...) flows through
  // before the writer forwards it to the websocket — so one tag covers the
  // entire silent run lifecycle. Normal runs never set the flag.
  if (run.silent) {
    outbound.silent = true;
  }

  // REQ-071: cron-dispatched runs tag the user-role prompt row with the run's
  // origin metadata. The frontend renders tagged rows as a standalone trigger
  // card outside the user bubble (the scheduled prompt was never typed by a
  // human). Only the user prompt row is tagged — assistant replies and stream
  // deltas stay untagged so the reply renders as a normal assistant turn.
  if (run.meta && message.kind === 'text' && message.role === 'user') {
    outbound.cronMeta = { ...run.meta };
  }

  if (message.kind === 'complete') {
    // The provider may report its own id here; the frontend only ever knows
    // the app id, so the "actual" id is by definition the app id as well.
    outbound.actualSessionId = run.appSessionId;
    run.status = 'completed';
    run.completedAt = Date.now();
    // 手机推送:run 真正终点的单一事件源(三种 provider 统一)。preview 只算一次,
    // 通知管线与 registry 帧(手机 WS + REST 补跑)共用。
    const preview = runCompletionPreview(run);
    notifyRunFinished(run, message.exitCode ?? 0, message.aborted, preview);
    evictRunLater(run.appSessionId, run.silent);
    // REQ-046 §13 ② — chat run 完成 → registry 转 idle(面板显示"无活动/已完成")。
    // 非 silent 才进面板。TTL sweeper 会最终清掉。
    if (!run.silent) {
      try {
        backgroundTaskRegistry.upsertChat({
          appSessionId: run.appSessionId,
          provider: run.provider,
          running: false,
          preview,
        });
      } catch {
        /* registry 容错 */
      }
    }
  }

  run.events.push(outbound);
  if (run.events.length > MAX_BUFFERED_EVENTS_PER_RUN) {
    run.events.splice(0, run.events.length - MAX_BUFFERED_EVENTS_PER_RUN);
  }

  return outbound;
}

/**
 * Records the provider-native session id for a run and persists the
 * app-id-to-provider-id mapping so history fetches and future resumes can
 * address the provider transcript.
 *
 * Called from the gateway writer when the runtime either calls
 * `setSessionId(...)` or emits its `session_created` event — whichever
 * happens first wins; later calls with the same id are no-ops.
 */
function recordProviderSessionId(run: ChatRun, providerSessionId: string): void {
  if (!providerSessionId || run.providerSessionId === providerSessionId) {
    return;
  }

  run.providerSessionId = providerSessionId;

  try {
    sessionsDb.assignProviderSessionId(run.appSessionId, providerSessionId);
    void broadcastCanonicalSessionUpsert(run.appSessionId).catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[ChatRunRegistry] Failed to broadcast canonical session mapping', {
        appSessionId: run.appSessionId,
        providerSessionId,
        error: message,
      });
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[ChatRunRegistry] Failed to persist provider session id mapping', {
      appSessionId: run.appSessionId,
      providerSessionId,
      error: message,
    });
  }
}

/**
 * Registry of live provider runs keyed by the stable app session id.
 *
 * The registry is what makes the websocket protocol provider-independent:
 * every run gets a `ChatSessionWriter` that remaps provider-native session
 * ids to the app id, assigns `seq` numbers, and buffers events for replay —
 * regardless of which provider runtime produced them.
 */
export const chatRunRegistry = {
  /**
   * Starts tracking a run and returns it, or `null` when a run is already in
   * progress for the session+dimension (callers must reject the duplicate
   * send).
   *
   * `silent: true` runs live under a separate registry key (`${sessionId}:silent`)
   * so a background agent call (e.g. REQ-030 auto-rename) does NOT collide
   * with the user's normal run for the same session. The mutex is still
   * enforced within each dimension (a second silent run while one is in
   * flight is rejected).
   */
  startRun(input: {
    appSessionId: string;
    provider: LLMProvider;
    providerSessionId: string | null;
    connection: RealtimeClientConnection;
    userId: string | number | null;
    silent?: boolean;
    /** REQ-071: dispatch origin metadata (cron driver); absent for chat sends. */
    runMeta?: ChatRunMeta;
  }): ChatRun | null {
    const silent = Boolean(input.silent);
    const key = runKey(input.appSessionId, silent);
    const existing = runs.get(key);
    if (existing && existing.status === 'running') {
      return null;
    }

    const run: ChatRun = {
      appSessionId: input.appSessionId,
      provider: input.provider,
      providerSessionId: input.providerSessionId,
      status: 'running',
      lastSeq: 0,
      events: [],
      writer: null as unknown as ChatSessionWriter,
      startedAt: Date.now(),
      completedAt: null,
      silent,
      ...(input.runMeta ? { meta: input.runMeta } : {}),
    };

    run.writer = new ChatSessionWriter({
      connection: input.connection,
      userId: input.userId,
      provider: input.provider,
      providerSessionId: input.providerSessionId,
      onProviderSessionId: (providerSessionId) => {
        recordProviderSessionId(run, providerSessionId);
      },
      decorateOutboundEvent: (message) => decorateAndRecordEvent(run, message),
    });

    runs.set(key, run);
    // REQ-046 §13 ② — chat 类型 proxy(引用 run-registry,不重造 lock)。
    // 非 silent 的 run 才进面板(silent = REQ-030 auto-rename,面板不可见)。
    if (!run.silent) {
      try {
        backgroundTaskRegistry.upsertChat({
          appSessionId: run.appSessionId,
          provider: run.provider,
          running: true,
        });
      } catch {
        /* registry 容错 */
      }
    }
    return run;
  },

  getRun(appSessionId: string): ChatRun | undefined {
    return runs.get(appSessionId);
  },

  isProcessing(appSessionId: string): boolean {
    return runs.get(appSessionId)?.status === 'running';
  },

  listRunningRuns(): Array<{
    sessionId: string;
    provider: LLMProvider;
    startedAt: number;
    lastSeq: number;
  }> {
    return Array.from(runs.values())
      .filter((run) => run.status === 'running' && !run.silent)
      .map((run) => ({
        sessionId: run.appSessionId,
        provider: run.provider,
        startedAt: run.startedAt,
        lastSeq: run.lastSeq,
      }));
  },

  /**
   * Re-attaches a run's outbound stream to a (new) websocket connection.
   *
   * This is the generic replacement for the Claude-only writer reconnect:
   * after a page refresh the new socket subscribes and immediately starts
   * receiving the still-running stream, for every provider.
   */
  attachConnection(appSessionId: string, connection: RealtimeClientConnection): boolean {
    const run = runs.get(appSessionId);
    if (!run) {
      return false;
    }

    run.writer.updateWebSocket(connection);
    return true;
  },

  /**
   * Returns buffered events with `seq` greater than `afterSeq` for replay.
   *
   * An empty array with `run.lastSeq > afterSeq` not covered by the buffer
   * means the buffer was truncated; the client should refresh over REST.
   */
  replayEvents(appSessionId: string, afterSeq: number): NormalizedMessage[] {
    const run = runs.get(appSessionId);
    if (!run) {
      return [];
    }

    return run.events.filter((event) => typeof event.seq === 'number' && event.seq > afterSeq);
  },

  /**
   * Emits a synthetic terminal `complete` if (and only if) the run is still
   * marked running. Used when a provider runtime throws or resolves without
   * having produced its own terminal event, and by the abort path.
   *
   * `silent: true` targets the silent slot for the session — required by the
   * `handleChatSend` finally safety net so a crashed silent run is still
   * completed (and doesn't leak its slot until retention eviction).
   */
  completeRun(appSessionId: string, opts: { exitCode: number; aborted?: boolean; silent?: boolean }): void {
    const run = runs.get(runKey(appSessionId, Boolean(opts.silent)));
    if (!run || run.status !== 'running') {
      return;
    }

    run.writer.sendComplete(opts);

    // REQ-065: 首次终态回调(worker 编排的队列消费/完成唤醒驱动点)。
    // 订阅者异常互不阻断、也不影响 completeRun 本身。
    for (const listener of completionListeners) {
      try {
        listener(appSessionId, { exitCode: opts.exitCode, aborted: opts.aborted, silent: opts.silent });
      } catch {
        // ignore subscriber errors
      }
    }
  },

  /**
   * REQ-065: 订阅 run 首次终态(完成/失败/中止)。返回退订函数。
   * 幂等语义:同一 run 只触发一次(completeRun 的 running 守卫保证)。
   */
  onComplete(listener: (appSessionId: string, info: { exitCode: number; aborted?: boolean; silent?: boolean }) => void): () => void {
    completionListeners.push(listener);
    return () => {
      const index = completionListeners.indexOf(listener);
      if (index >= 0) {
        completionListeners.splice(index, 1);
      }
    };
  },

  /**
   * Test-only escape hatch: clears every tracked run.
   */
  clearAll(): void {
    runs.clear();
  },
};
