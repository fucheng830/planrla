// REQ-063: team MCP over HTTP(loopback-only)。身份:sid 在注入的 URL query 里,
// 每个工具入口实时校验(解绑/换绑/归档立即失权)。取代 REQ-062 orchestrator 三工具。
import { Router } from 'express';
import type { Request, Response } from 'express';

import { backgroundTaskRegistry } from '@/modules/background-tasks/index.js';
import { projectAgentsDb, sessionsDb } from '@/modules/database/index.js';

import { dispatchCore } from './dispatch.service.js';
import { validateMainAgent } from './identity.js';
import type { OrchestratorIdentityDeps } from './identity.js';

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = { name: 'planrla-team', version: '0.1.0' } as const;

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
    name: 'roster',
    description:
      'List the worker agents available in this project (name, description, busy state). Use this to see who you can dispatch work to.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'dispatch_agent',
    description:
      'Dispatch a task to a named worker agent. The worker keeps persistent memory across dispatches (it remembers previous tasks you gave it). BLOCKS until the worker finishes and returns its final report. Claude projects only.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Worker name from roster.' },
        prompt: {
          type: 'string',
          description:
            'Complete task instructions. The worker has no access to this conversation — include everything it needs, and tell it what to report back.',
        },
      },
      required: ['name', 'prompt'],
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

// 员工权限模式:chat 注入点把主 Agent 本轮生效的权限模式编码进 MCP URL(spec
// 「沿用主 Agent 会话默认」)。白名单校验,缺失/非法 → undefined(执行器兜底 dontAsk)。
const WORKER_PERMISSION_MODES = new Set(['default', 'acceptEdits', 'bypassPermissions', 'plan', 'dontAsk', 'auto']);

function readWorkerPermissionMode(req: Request): string | undefined {
  const pm = req.query.pm;
  return typeof pm === 'string' && WORKER_PERMISSION_MODES.has(pm) ? pm : undefined;
}

export type TeamMcpDeps = {
  identity: OrchestratorIdentityDeps;
  /** 可注入假执行器做单测;生产用 dispatchCore(自带真实 query 执行器)。 */
  dispatch?: typeof dispatchCore;
};

export function createTeamMcpRouter(deps: TeamMcpDeps): Router {
  const dispatch = deps.dispatch ?? dispatchCore;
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

    const name = typeof params.name === 'string' ? params.name : '';
    const args = params.arguments && typeof params.arguments === 'object' ? (params.arguments as Record<string, unknown>) : {};

    if (name === 'roster') {
      const roster = projectAgentsDb.listByProject(identity.project.project_id).map((agent) => ({
        name: agent.name,
        description: agent.description,
        model: agent.model,
        trained: Boolean(agent.provider_session_id),
        busy: dispatch.isBusy(identity.project.project_id, agent.name),
      }));
      return res.json(jsonRpc(id, textResponse(JSON.stringify(roster, null, 2))));
    }

    if (name === 'dispatch_agent') {
      const workerName = typeof args.name === 'string' ? args.name.trim() : '';
      const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
      if (!workerName || !prompt) {
        return res.json(jsonRpcError(id, -32602, 'name and prompt required'));
      }
      const mainAgentSession = sessionsDb.getSessionById(sid!);
      if (!mainAgentSession) {
        return res.json(jsonRpcError(id, -32000, 'main agent session not found'));
      }
      if (mainAgentSession.provider !== 'claude') {
        return res.json(
          jsonRpcError(id, -32000, `dispatch_agent is claude-only (main agent provider: ${mainAgentSession.provider})`),
        );
      }
      const projectPath = mainAgentSession.project_path ?? identity.project.project_path;
      const agent = projectAgentsDb.getByName(identity.project.project_id, workerName);
      if (!agent) {
        const available = projectAgentsDb
          .listByProject(identity.project.project_id)
          .map((a) => a.name)
          .join(', ');
        return res.json(jsonRpcError(id, -32000, `WORKER_NOT_FOUND: ${workerName} (available: ${available || 'none'})`));
      }

      const report = (state: 'running' | 'completed' | 'failed', error?: string) => {
        backgroundTaskRegistry.upsertOrchestrator({
          workerId: agent.id,
          parentSessionId: sid!,
          provider: 'claude',
          title: prompt.slice(0, 120),
          state,
          error,
        });
      };
      report('running');
      try {
        const result = await dispatch.run({
          projectId: identity.project.project_id,
          mainAgentSessionId: sid!,
          name: workerName,
          prompt,
          agentRow: {
            id: agent.id,
            providerSessionId: agent.provider_session_id,
            prompt: agent.prompt,
            description: agent.description,
            tools: agent.tools,
            model: agent.model,
          },
          // 员工权限沿用主 Agent 会话设置(URL query pm);缺失时执行器兜底 dontAsk。
          permissionMode: readWorkerPermissionMode(req),
          cwd: projectPath ?? process.cwd(),
        });
        projectAgentsDb.setProviderSessionId(agent.id, result.providerSessionId);
        report('completed');
        return res.json(jsonRpc(id, textResponse(result.reply || '(worker finished with no output)')));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        report('failed', message);
        return res.json(jsonRpcError(id, -32000, message));
      }
    }

    return res.json(jsonRpcError(id, -32602, `unknown tool: ${name}`));
  });

  return router;
}
