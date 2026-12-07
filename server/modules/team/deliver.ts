// REQ-065: worker/root 消息投递执行器——A2A S3 分支同构管线,但白名单语义不同:
// worker 由 parent=root + 同项目判定(send 侧已校验),不走 a2a_exposed。
// REQ-066: 权限三态(决策 A)——bypass 透传 / 显式 dontAsk 直拒(逃生舱) /
// 其余(含缺省、acceptEdits、plan、auto)归一 default → canUseTool 挂起 = needs-you。
// root 唤醒轮(自治)保持 REQ-065 二元:缺省 dontAsk,不产生 needs-you。
import fs from 'node:fs';

import { chatRunRegistry } from '@/modules/websocket/index.js';
import { spawnFns } from '@/modules/providers/index.js';
import { A2AInboundWriter, filterOutbound } from '@/modules/a2a/index.js';
import { sessionsDb } from '@/modules/database/index.js';
import { buildBotContextAppend } from '@/modules/bots/index.js';
import type { LLMProvider, RealtimeClientConnection } from '@/shared/types.js';

import { WorkerRunWriter } from './worker-run-writer.js';

const DELIVER_TIMEOUT_MS = 120_000;
// Root wakeup turns are heavy (summarize + decide + possibly re-dispatch):
// give them a wider window than worker turns so a legitimate long turn is not
// misreported as timeout (REQ-065 smoke observed 120s cut off a healthy root).
export const ROOT_DELIVER_TIMEOUT_MS = 300_000;

/** REQ-066: needs-you 窗口(决策 D;与 WorkerRunWriter 的 approvalWindowMs 同源 env)。 */
const NEEDS_YOU_WINDOW_MS = Number(process.env.PLANRLA_NEEDS_YOU_TIMEOUT_MS) || 24 * 60 * 60 * 1000;


const STUB_CONNECTION: RealtimeClientConnection = {
  readyState: 3,
  send() {
    /* no-op: worker/root 编排投递无实时 ws 对端 */
  },
};

export type DeliverOutcome = { state: 'completed' | 'failed' | 'timeout'; text: string };

/** REQ-066: worker 轮 needs-you 事件(经 deliver 传给 orchestrator)。 */
export type NeedsYouEvent =
  | { kind: 'needs-you'; requestId: string; toolName: string; input: unknown; providerSessionId: string | null }
  | { kind: 'approval-timeout'; requestId: string };

/**
 * 向一个 session 投递消息并驱动其 provider runtime(resume 原生会话链),
 * 收集回复文本。调用方(orchestrator)已完成资格/约束校验与履历登记。
 */
export async function deliverToSession(input: {
  appSessionId: string;
  message: string;
  pm?: string;
  /** 覆盖默认 120s(root 唤醒轮 300s)。 */
  timeoutMs?: number;
  /** 权限画像:worker=needs-you 挂起(default);root=自治(缺省 dontAsk)。缺省 worker。 */
  permissionProfile?: 'worker' | 'root';
  /** REQ-066: needs-you 事件出口(canUseTool 挂起点通知 orchestrator)。 */
  onNeedsYou?: (event: NeedsYouEvent) => void;
  /** REQ-100 二期: 代码任务 worker 的隔离 worktree cwd(覆盖 session.project_path)。 */
  workerCwd?: string;
}): Promise<DeliverOutcome> {
  const session = sessionsDb.getSessionById(input.appSessionId);
  if (!session) {
    return { state: 'failed', text: 'session not found' };
  }
  // REQ-100 二期: workerCwd(隔离 worktree)优先于 session.project_path;存在性校验跟随实际 cwd。
  const effectiveCwd = input.workerCwd ?? session.project_path ?? null;
  if (effectiveCwd && !fs.existsSync(effectiveCwd)) {
    return { state: 'failed', text: `session project path no longer exists: ${effectiveCwd}` };
  }
  const provider = session.provider as LLMProvider;
  const spawnFn = spawnFns[provider];
  if (!spawnFn) {
    return { state: 'failed', text: `provider "${provider}" not supported` };
  }

  // 抢共享 chat-run 锁(与 chat/A2A 同一把;busy 返回 null)
  const run = chatRunRegistry.startRun({
    appSessionId: input.appSessionId,
    provider,
    providerSessionId: session.provider_session_id,
    connection: STUB_CONNECTION,
    userId: null,
  });
  if (!run) {
    return { state: 'failed', text: 'AGENT_BUSY: session has an active run' };
  }

  // Fresh app session has no provider-native id yet. Persist the id as soon as
  // the runtime announces it so the next message resumes the real transcript,
  // not the app-facing UUID (REQ-065 first-dispatch smoke caught this).
  const isWorkerProfile = input.permissionProfile !== 'root';
  const workerName = session.custom_name ?? input.appSessionId.slice(0, 8);
  const needsYouSink = input.onNeedsYou;
  let workerWriter: WorkerRunWriter | null = null;
  const writer = isWorkerProfile
    ? (workerWriter = new WorkerRunWriter({
        // 转发进 run registry 事件缓冲(前端 chat.subscribe 可见 + attach 实时流),
        // 同时同步通知 orchestrator(挂起点 = needs-you)。
        forward: (message) => {
          run.writer.send(message);
          if (message.kind === 'permission_request' && typeof message.requestId === 'string') {
            needsYouSink?.({
              kind: 'needs-you',
              requestId: message.requestId,
              toolName: String(message.toolName ?? ''),
              input: message.input,
              providerSessionId: workerWriter?.getSessionId() ?? null,
            });
          }
        },
        onProviderSessionId: (providerSessionId) => {
          if (!session.provider_session_id) {
            sessionsDb.assignProviderSessionId(input.appSessionId, providerSessionId);
          }
        },
        onApprovalTimeout: (requestId) => {
          needsYouSink?.({ kind: 'approval-timeout', requestId });
        },
      }))
    : new A2AInboundWriter((providerSessionId) => {
        if (!session.provider_session_id) {
          sessionsDb.assignProviderSessionId(input.appSessionId, providerSessionId);
        }
      });
  try {
    // REQ-066 权限矩阵(决策 A): bypass 透传 / 显式 dontAsk 直拒(逃生舱) /
    // 其余(含缺省)归一 default → canUseTool 挂起 = needs-you。
    // root 唤醒轮(自治)缺省保持 dontAsk,不产生 needs-you。
    const permissionMode = isWorkerProfile
      ? (input.pm === 'bypassPermissions' ? 'bypassPermissions'
        : input.pm === 'dontAsk' ? 'dontAsk'
        : 'default')
      : (input.pm === 'bypassPermissions' ? 'bypassPermissions' : 'dontAsk');
    // REQ-100: root 唤醒轮同样注入 Bot 身份(关联时);worker 轮不注入(无 Bot 身份)。
    let botContextAppend: string | null = null;
    if (!isWorkerProfile && provider === 'claude') {
      try {
        botContextAppend = await buildBotContextAppend(sessionsDb.getBotIdForSession(input.appSessionId));
      } catch {
        botContextAppend = null; // fail-safe
      }
    }
    spawnFn(
      input.message,
      {
        sessionId: session.provider_session_id ?? undefined,
        // REQ-100 二期: cwd 指向隔离 worktree(代码任务),非代码任务保持项目主仓。
        cwd: input.workerCwd ?? session.project_path ?? undefined,
        projectPath: session.project_path ?? undefined,
        permissionMode,
        ...(botContextAppend ? { botContextAppend } : {}),
        ...(isWorkerProfile ? {
          // REQ-066: needs-you 窗口(决策 D)+worker 名(审批卡决策 E 数据源)。
          permissionApprovalTimeoutMs: NEEDS_YOU_WINDOW_MS,
          sessionSummary: workerName,
        } : {}),
      },
      writer,
    ).catch((e: unknown) => {
      writer.send({ kind: 'error', content: e instanceof Error ? e.message : String(e) });
    });

    const result = await writer.waitComplete(input.timeoutMs ?? DELIVER_TIMEOUT_MS);
    let state: DeliverOutcome['state'];
    if (result.error === 'timeout') {
      state = 'timeout';
    } else if (result.error) {
      state = 'failed';
    } else {
      state = 'completed';
    }
    return { state, text: filterOutbound(result.text) };
  } catch (e: unknown) {
    return { state: 'failed', text: e instanceof Error ? e.message : String(e) };
  } finally {
    chatRunRegistry.completeRun(input.appSessionId, { exitCode: 0 });
  }
}
