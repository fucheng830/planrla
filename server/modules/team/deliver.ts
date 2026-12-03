// REQ-065: worker/root 消息投递执行器——A2A S3 分支同构管线,但白名单语义不同:
// worker 由 parent=root + 同项目判定(send 侧已校验),不走 a2a_exposed。
// 权限:?pm= 透传(root bypass → bypass;缺省 dontAsk,绝不静默放权)。
import fs from 'node:fs';

import { chatRunRegistry } from '@/modules/websocket/index.js';
import { spawnFns } from '@/modules/providers/index.js';
import { A2AInboundWriter, filterOutbound } from '@/modules/a2a/index.js';
import { sessionsDb } from '@/modules/database/index.js';
import type { LLMProvider, RealtimeClientConnection } from '@/shared/types.js';

const DELIVER_TIMEOUT_MS = 120_000;
// Root wakeup turns are heavy (summarize + decide + possibly re-dispatch):
// give them a wider window than worker turns so a legitimate long turn is not
// misreported as timeout (REQ-065 smoke observed 120s cut off a healthy root).
export const ROOT_DELIVER_TIMEOUT_MS = 300_000;


const STUB_CONNECTION: RealtimeClientConnection = {
  readyState: 3,
  send() {
    /* no-op: worker/root 编排投递无实时 ws 对端 */
  },
};

export type DeliverOutcome = { state: 'completed' | 'failed' | 'timeout'; text: string };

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
}): Promise<DeliverOutcome> {
  const session = sessionsDb.getSessionById(input.appSessionId);
  if (!session) {
    return { state: 'failed', text: 'session not found' };
  }
  if (session.project_path && !fs.existsSync(session.project_path)) {
    return { state: 'failed', text: `session project path no longer exists: ${session.project_path}` };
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
  const writer = new A2AInboundWriter((providerSessionId) => {
    if (!session.provider_session_id) {
      sessionsDb.assignProviderSessionId(input.appSessionId, providerSessionId);
    }
  });
  try {
    // 权限:pm 缺省 dontAsk(员工轮无 UI 接权限请求);bypass 仅显式透传时生效
    const permissionMode = input.pm === 'bypassPermissions' ? 'bypassPermissions' : 'dontAsk';
    spawnFn(
      input.message,
      {
        sessionId: session.provider_session_id ?? undefined,
        cwd: session.project_path ?? undefined,
        projectPath: session.project_path ?? undefined,
        permissionMode,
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
