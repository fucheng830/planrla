// REQ-063: dispatch_agent 运行时。同步跑一轮 SDK query,收集文本,推进 resume 锚。
// 不经过 claude-sdk.js 的 queryClaudeSDK(它绑定 writer/ws);直接调注入的 query 执行器。
import { sessionsDb } from '@/modules/database/index.js';
import { sessionsService } from '@/modules/providers/index.js';
import { filterOutbound } from '@/modules/a2a/index.js';
import type { LLMProvider } from '@/shared/types.js';

export type QueryExecutor = (
  prompt: string,
  options: Record<string, unknown>,
) => Promise<{ reply: string; sessionId: string }>;

export type DispatchInput = {
  projectId: string;
  /** 主 Agent app 会话 id(树上父节点) */
  mainAgentSessionId: string;
  name: string;
  prompt: string;
  agentRow: { id: string; providerSessionId: string | null };
  cwd: string;
};

export type DispatchResult = {
  reply: string;
  providerSessionId: string;
  appSessionId: string;
};

export type DispatchSessionGateway = {
  /** provider-native id → app session id(查不到=null)。 */
  getAppSessionIdByProviderSessionId(provider: string, providerSessionId: string): string | null;
  /** 建员工 app 会话行(parent=主 Agent),返回新 app id。 */
  deriveSession(input: { provider: string; projectPath: string; parentSessionId: string; deriveKind: 'manual' }): string;
  /** app 行挂 provider-native id(历史映射)。 */
  assignProviderSessionId(appSessionId: string, providerSessionId: string): void;
};

export type DispatchCore = {
  run(input: DispatchInput): Promise<DispatchResult>;
  /** 测试挂起用:占住锁不跑。返回释放函数。 */
  hold(projectId: string, name: string): () => void;
  isBusy(projectId: string, name: string): boolean;
};

const busy = new Set<string>();
const lockKey = (projectId: string, name: string) => `${projectId}:${name}`;

export function createDispatchCore(deps: {
  query: QueryExecutor;
  sessions?: DispatchSessionGateway;
}): DispatchCore {
  const sessions: DispatchSessionGateway = deps.sessions ?? {
    getAppSessionIdByProviderSessionId: (provider, providerSessionId) =>
      sessionsDb.getAppSessionIdByProviderSessionId(provider, providerSessionId),
    deriveSession: (input) =>
      sessionsService.deriveSession({
        // gateway 合同里 provider 是 string;生产路径恒 'claude'(spec 边界),双断言收窄
        provider: input.provider as unknown as LLMProvider,
        projectPath: input.projectPath,
        parentSessionId: input.parentSessionId,
        deriveKind: input.deriveKind,
      }).sessionId,
    assignProviderSessionId: (appSessionId, providerSessionId) =>
      sessionsDb.assignProviderSessionId(appSessionId, providerSessionId),
  };
  return {
    isBusy(projectId, name) {
      return busy.has(lockKey(projectId, name));
    },

    hold(projectId, name) {
      const k = lockKey(projectId, name);
      busy.add(k);
      return () => busy.delete(k);
    },

    async run(input: DispatchInput): Promise<DispatchResult> {
      const k = lockKey(input.projectId, input.name);
      if (busy.has(k)) throw new Error(`AGENT_BUSY: ${input.name} 正在执行上一条派工`);
      busy.add(k);
      try {
        let resume = input.agentRow.providerSessionId ?? undefined;
        // app 会话行:首轮 deriveSession 建(树上可见);续轮复用既有行(resume 查回)
        let appSessionId = resume
          ? sessions.getAppSessionIdByProviderSessionId('claude', resume) ?? ''
          : '';
        // 外层循环:resume 失效(CLI 清理了 transcript)降级一次
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            if (!resume && !appSessionId) {
              // 首轮:建 app 会话行(parent=主 Agent,树上挂靠)
              appSessionId = sessions.deriveSession({
                provider: 'claude',
                projectPath: input.cwd,
                parentSessionId: input.mainAgentSessionId,
                deriveKind: 'manual',
              });
            }
            const outcome = await deps.query(input.prompt, {
              ...(resume ? { resume } : {}),
              cwd: input.cwd,
            });
            // resume 链推进:锚存名册行;app 行挂 provider id(历史映射)
            sessions.assignProviderSessionId(appSessionId, outcome.sessionId);
            return {
              reply: filterOutbound(outcome.reply),
              providerSessionId: outcome.sessionId,
              appSessionId,
            };
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (resume && attempt === 0) {
              console.warn(`[team] resume chain lost for ${input.name}, degrading to fresh session:`, message);
              resume = undefined;
              appSessionId = '';
              continue;
            }
            throw error;
          }
        }
        throw new Error('dispatch: unreachable retry state');
      } finally {
        busy.delete(k);
      }
    },
  };
}

export const dispatchCore = createDispatchCore({ query: createClaudeQueryExecutor() });

export function isBusy(projectId: string, name: string): boolean {
  return busy.has(lockKey(projectId, name));
}

/**
 * 真实执行器:直连 SDK query(不经 queryClaudeSDK——它绑定 writer/ws)。
 * 收集 assistant 文本块 + result 终帧;捕获 provider-native session id 作 resume 锚。
 */
function createClaudeQueryExecutor(): QueryExecutor {
  return async (prompt, options) => {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    let reply = '';
    let sessionId = '';
    const q = query({
      prompt,
      options: { ...options, permissionMode: 'bypassPermissions', maxTurns: 200 },
    });
    for await (const message of q) {
      const typed = message as {
        session_id?: string;
        type?: string;
        // SDK assistant 帧:{type:'assistant', message:{role, content:[{type:'text',text}]}}
        message?: { role?: string; content?: Array<{ type?: string; text?: string }> };
        // SDK result 帧:{type:'result', result:string}
        result?: string;
      };
      if (typed.session_id && !sessionId) sessionId = typed.session_id;
      if (typed.type === 'assistant' && Array.isArray(typed.message?.content)) {
        for (const block of typed.message.content) {
          if (block?.type === 'text' && typeof block.text === 'string') reply += block.text;
        }
      }
      if (typed.type === 'result' && typeof typed.result === 'string' && typed.result.trim()) {
        reply = typed.result.trim();
      }
    }
    return { reply: reply.trim(), sessionId };
  };
}
