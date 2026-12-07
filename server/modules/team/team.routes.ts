// REQ-065: team MCP over HTTP(loopback-only)。身份:sid 在注入的 URL query 里,
// 每个工具入口实时校验(root 资格;worker 无调度权)。五工具:
// spawn_worker / list_peers / send_to_session / board_read / board_update。
// REQ-063 的 roster/dispatch_agent 已退役(名册模型 → session-as-worker)。
import { Router } from 'express';
import type { Request, Response } from 'express';

import { botMemoryAuditDb, projectsDb, sessionsDb, workerTasksDb } from '@/modules/database/index.js';

import { validateMainAgent } from './identity.js';
import type { OrchestratorIdentityDeps } from './identity.js';
import type { Orchestrator } from './orchestrator.js';

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = { name: 'planrla-team', version: '0.2.0' } as const;

type JsonRpcId = string | number | null;

function textResponse(text: string) {
  return { content: [{ type: 'text' as const, text }] };
}

function jsonRpc(id: JsonRpcId, result: unknown) {
  return { jsonrpc: '2.0' as const, id, result };
}

function jsonRpcError(id: JsonRpcId, code: number, message: string) {
  return { jsonrpc: '2.0' as const, id, error: { code, message } };
}

const TOOL_DEFS = [
  {
    name: 'spawn_worker',
    description:
      "Create a new worker session under you (the project root). The worker appears in the sidebar immediately and can receive tasks via send_to_session. Optional role prompt becomes the worker's persistent persona (reinjected every turn).",
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Worker name (unique in project), e.g. "1号员工".' },
        prompt: { type: 'string', description: 'Optional role persona (system-level, reinjected every dispatch).' },
        provider: { type: 'string', description: 'Optional provider (claude/codex/kimi/gemini/...). Default: inherit root.' },
        model: { type: 'string', description: 'Optional model override.' },
        firstMessage: { type: 'string', description: 'Optional first task to dispatch right after spawn (async).' },
      },
      required: ['name'],
    },
  },
  {
    name: 'list_peers',
    description:
      'List all sessions in this project (yourself + workers) with role, busy state, current/last task and queue depth. Use this to see who you can dispatch to and what everyone is doing.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'send_to_session',
    description:
      "Send a task message to a worker session. mode=sync blocks until the worker finishes and returns its report; mode=async returns a taskId immediately and the worker's completion is automatically reported back to you. The worker keeps its own conversation history (open it in the sidebar anytime).",
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Target worker session id (from list_peers).' },
        message: { type: 'string', description: 'Complete task instructions.' },
        mode: { type: 'string', enum: ['sync', 'async'], description: 'Default async.' },
      },
      required: ['sessionId', 'message'],
    },
  },
  {
    name: 'board_read',
    description: 'Read the project task board (truth-source cards: three lanes + done archive).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'board_update',
    description:
      'Create/update a truth-source card. Actions: create(title, lane?), set_lane(cardId, lane, blockedReason?), record_verdict(cardId, verdict), complete(cardId, resultSummary).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'set_lane', 'record_verdict', 'complete'] },
        cardId: { type: 'string' },
        title: { type: 'string' },
        lane: { type: 'string', enum: ['ready', 'blocked', 'release_train'] },
        blockedReason: { type: 'string' },
        verdict: { type: 'string' },
        resultSummary: { type: 'string' },
      },
      required: ['action'],
    },
  },
  {
    name: 'memory_propose',
    description:
      "Propose a new long-term memory line for your bound bot identity. The proposal waits for the owner's approval before it is written to MEMORY.md — you cannot write memory directly. Use for durable facts worth remembering across projects (owner preferences, decisions, lessons).",
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'One-line memory fact (will be prefixed with the approval date).' },
        rationale: { type: 'string', description: 'Why this is worth remembering.' },
      },
      required: ['content'],
    },
  },
];

function isLoopback(remoteAddress: string): boolean {
  return (
    remoteAddress === '127.0.0.1' ||
    remoteAddress === '::1' ||
    remoteAddress === '::ffff:127.0.0.1'
  );
}

function readSid(req: Request): string | null {
  const sid = req.query.sid;
  return typeof sid === 'string' && sid.length > 0 ? sid : null;
}

const WORKER_PERMISSION_MODES = new Set(['default', 'acceptEdits', 'bypassPermissions', 'plan', 'dontAsk', 'auto']);

function readWorkerPermissionMode(req: Request): string | undefined {
  const pm = req.query.pm;
  return typeof pm === 'string' && WORKER_PERMISSION_MODES.has(pm) ? pm : undefined;
}

export type TeamMcpDeps = {
  identity: OrchestratorIdentityDeps;
  /** REQ-065 编排器(派工/spawn/约束)。注入假件可单测。 */
  orchestrator: Orchestrator;
  /** REQ-065 看板回调(Task 5 装配;缺省报未接)。 */
  boardRead?: () => string;
  boardUpdate?: (args: Record<string, unknown>) => string;
};

export function createTeamMcpRouter(deps: TeamMcpDeps): Router {
  const orchestrator = deps.orchestrator;
  const router = Router();

  router.use((req: Request, res: Response, next) => {
    if (!isLoopback(req.socket.remoteAddress ?? '')) {
      res.status(403).json({ error: 'loopback only' });
      return;
    }
    next();
  });

  router.post('/', async (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const id = typeof body.id === 'string' || typeof body.id === 'number' || body.id === null ? body.id : null;
    const method = typeof body.method === 'string' ? body.method : '';
    const params = body.params && typeof body.params === 'object' ? (body.params as Record<string, unknown>) : {};

    if (method === 'initialize') {
      return res.json(
        jsonRpc(id, { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: SERVER_INFO }),
      );
    }
    if (method === 'notifications/initialized') return res.json(jsonRpc(id, {}));
    if (method === 'tools/list') return res.json(jsonRpc(id, { tools: TOOL_DEFS }));
    if (method !== 'tools/call') return res.json(jsonRpcError(id, -32601, `unknown method: ${method}`));

    const sid = readSid(req);
    const identity = validateMainAgent(deps.identity, sid);
    if (!identity.ok) return res.json(jsonRpcError(id, -32000, identity.error));

    const tool = typeof params.name === 'string' ? params.name : '';
    const args = params.arguments && typeof params.arguments === 'object' ? (params.arguments as Record<string, unknown>) : {};
    const pm = readWorkerPermissionMode(req);
    const rootSessionId = sid!;

    try {
      if (tool === 'spawn_worker') {
        const name = typeof args.name === 'string' ? args.name.trim() : '';
        if (!name) return res.json(jsonRpcError(id, -32602, 'name required'));
        const provider = typeof args.provider === 'string' && args.provider.trim() ? args.provider.trim() : undefined;
        const prompt = typeof args.prompt === 'string' && args.prompt.trim() ? args.prompt.trim() : undefined;
        const model = typeof args.model === 'string' && args.model.trim() ? args.model.trim() : undefined;
        const firstMessage =
          typeof args.firstMessage === 'string' && args.firstMessage.trim() ? args.firstMessage.trim() : undefined;
        const out = await orchestrator.spawn({ rootSessionId, name, provider, prompt, model });
        if (firstMessage) {
          await orchestrator.dispatch({
            rootSessionId,
            workerSessionId: out.sessionId,
            workerName: name,
            message: firstMessage,
            mode: 'async',
            pm,
          });
        }
        return res.json(jsonRpc(id, textResponse(JSON.stringify(out))));
      }

      if (tool === 'list_peers') {
        const root = projectsDb.getProjectByMainAgentSessionId(rootSessionId);
        const projectPath = root?.project_path;
        const all = projectPath ? sessionsDb.getSessionsByProjectPath(projectPath) : [];
        const peers = all
          .filter((s) => !s.isArchived)
          .map((s) => {
            const isRoot = s.session_id === rootSessionId;
            const running = workerTasksDb.runningTask(s.session_id);
            const lastFinished = workerTasksDb.lastFinishedTask(s.session_id);
            return {
              sessionId: s.session_id,
              name: s.custom_name ?? s.session_id.slice(0, 8),
              provider: s.provider,
              role: isRoot ? 'root' : 'worker',
              busy: Boolean(running),
              currentTask: running
                ? {
                    message: running.message.slice(0, 200),
                    startedAt: running.started_at,
                    taskId: running.task_id,
                  }
                : undefined,
              lastTask: lastFinished
                ? {
                    message: lastFinished.message.slice(0, 200),
                    result: lastFinished.result?.slice(0, 500),
                    finishedAt: lastFinished.finished_at,
                    state: lastFinished.state,
                  }
                : undefined,
              queuedMessages: workerTasksDb.queueCount(s.session_id),
              lastActivity: s.updated_at ?? s.created_at,
            };
          });
        return res.json(jsonRpc(id, textResponse(JSON.stringify(peers, null, 2))));
      }

      if (tool === 'send_to_session') {
        const targetId = typeof args.sessionId === 'string' ? args.sessionId.trim() : '';
        const message = typeof args.message === 'string' ? args.message.trim() : '';
        const mode = args.mode === 'sync' ? 'sync' : 'async';
        if (!targetId || !message) {
          return res.json(jsonRpcError(id, -32602, 'sessionId and message required'));
        }
        const target = sessionsDb.getSessionById(targetId);
        if (!target) return res.json(jsonRpcError(id, -32000, 'target session not found'));
        // worker 资格:必须是本 root 的直接子 worker(一层树约束)
        if (target.parent_session_id !== rootSessionId || target.derive_kind !== 'manual') {
          return res.json(
            jsonRpcError(id, -32000, 'TARGET_NOT_WORKER: 目标必须是本项目主 Agent 直接派生的 worker session'),
          );
        }
        const workerName = target.custom_name ?? targetId.slice(0, 8);
        const out = await orchestrator.dispatch({
          rootSessionId,
          workerSessionId: targetId,
          workerName,
          message,
          mode,
          pm,
        });
        if (mode === 'sync' && !out.queued) {
          // sync:deliver 已在 dispatch 内完成并把结果写履历;从履历读回
          const task = workerTasksDb.get(out.taskId);
          return res.json(jsonRpc(id, textResponse(task?.result ?? task?.state ?? '(no output)')));
        }
        return res.json(jsonRpc(id, textResponse(JSON.stringify(out))));
      }

      if (tool === 'board_read') {
        if (!deps.boardRead) return res.json(jsonRpcError(id, -32000, 'board not wired yet (Task 5)'));
        return res.json(jsonRpc(id, textResponse(deps.boardRead())));
      }

      if (tool === 'board_update') {
        if (!deps.boardUpdate) return res.json(jsonRpcError(id, -32000, 'board not wired yet (Task 5)'));
        return res.json(jsonRpc(id, textResponse(deps.boardUpdate(args))));
      }

      if (tool === 'memory_propose') {
        const content = typeof args.content === 'string' ? args.content.trim() : '';
        const rationale = typeof args.rationale === 'string' && args.rationale.trim() ? args.rationale.trim() : null;
        if (!content) return res.json(jsonRpcError(id, -32000, 'content is required'));
        // 记忆提议挂「当前 root session 关联的 Bot」;未关联 Bot 的 root 优雅报错。
        const botId = sessionsDb.getBotIdForSession(rootSessionId);
        if (!botId) {
          return res.json(jsonRpc(id, textResponse(
            'No bot identity is bound to this session — memory proposals require a bound bot (settings → agents → bots).',
          )));
        }
        const originProjectId = projectsDb.getProjectByMainAgentSessionId(rootSessionId)?.project_id ?? null;
        botMemoryAuditDb.propose({ botId, content, rationale, originProjectId });
        return res.json(jsonRpc(id, textResponse(
          `memory_propose recorded: the owner will be asked to approve "${content.slice(0, 80)}" for your MEMORY.md.`,
        )));
      }

      return res.json(jsonRpcError(id, -32602, `unknown tool: ${tool}`));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return res.json(jsonRpcError(id, -32000, message));
    }
  });

  return router;
}
