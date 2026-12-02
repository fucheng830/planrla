// REQ-062: loopback-only MCP endpoint for the project main agent.
import { Router } from 'express';
import type { Request, Response } from 'express';

import { backgroundTaskRegistry } from '@/modules/background-tasks/index.js';
import { sessionsDb } from '@/modules/database/index.js';
import { filterOutbound } from '@/modules/a2a/index.js';

import { runWorker, workerStore } from './worker.service.js';
import { validateMainAgent } from './identity.js';
import type { OrchestratorIdentityDeps } from './identity.js';

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = { name: 'planrla-orchestrator', version: '0.1.0' } as const;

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
    name: 'derive_worker',
    description: 'Start a worker sub-session to execute a task asynchronously in this project. Returns workerId immediately; check progress with worker_status and collect the result with worker_collect. The worker appears under this main-agent session in the sidebar tree. Available to Claude main-agent sessions.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'A complete task prompt. The worker starts without this conversation context, so include the goal, constraints, and acceptance criteria.' },
        provider: { type: 'string', description: 'Optional provider; defaults to the main-agent session provider.' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'worker_status',
    description: 'Get the state and elapsed time of a worker owned by this main-agent session.',
    inputSchema: {
      type: 'object',
      properties: { workerId: { type: 'string' } },
      required: ['workerId'],
    },
  },
  {
    name: 'worker_collect',
    description: 'Get the final worker output, partial output while it runs, or its failure reason.',
    inputSchema: {
      type: 'object',
      properties: { workerId: { type: 'string' } },
      required: ['workerId'],
    },
  },
];

function isLoopback(remoteAddress: string): boolean {
  return remoteAddress === '127.0.0.1'
    || remoteAddress === '::1'
    || remoteAddress === '::ffff:127.0.0.1';
}

function readSid(req: Request): string | null {
  const sid = req.query.sid;
  return typeof sid === 'string' && sid.length > 0 ? sid : null;
}

export function createOrchestratorMcpRouter(deps: OrchestratorIdentityDeps): Router {
  const router = Router();

  router.use((req: Request, res: Response, next) => {
    if (!isLoopback(req.socket.remoteAddress ?? '')) {
      res.status(403).json({ error: 'loopback only' });
      return;
    }
    next();
  });

  router.post('/', async (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
    const id = (typeof body.id === 'string' || typeof body.id === 'number' || body.id === null) ? body.id : null;
    const method = typeof body.method === 'string' ? body.method : '';
    const params = body.params && typeof body.params === 'object' ? body.params as Record<string, unknown> : {};

    if (method === 'initialize') {
      return res.json(jsonRpc(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      }));
    }
    if (method === 'notifications/initialized') return res.json(jsonRpc(id, {}));
    if (method === 'tools/list') return res.json(jsonRpc(id, { tools: TOOL_DEFS }));
    if (method !== 'tools/call') return res.json(jsonRpcError(id, -32601, `unknown method: ${method}`));

    const sid = readSid(req);
    const identity = validateMainAgent(deps, sid);
    if (!identity.ok) return res.json(jsonRpcError(id, -32000, identity.error));

    const name = typeof params.name === 'string' ? params.name : '';
    const args = params.arguments && typeof params.arguments === 'object'
      ? params.arguments as Record<string, unknown>
      : {};

    if (name === 'derive_worker') {
      const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
      if (!prompt) return res.json(jsonRpcError(id, -32602, 'prompt required'));
      const parent = sessionsDb.getSessionById(sid!);
      if (!parent) return res.json(jsonRpcError(id, -32000, 'main agent session not found'));
      const provider = typeof args.provider === 'string' && args.provider.trim()
        ? args.provider.trim()
        : parent.provider;
      const updateBackgroundTask = (record: Parameters<typeof backgroundTaskRegistry.upsertOrchestrator>[0]) => {
        backgroundTaskRegistry.upsertOrchestrator(record);
      };
      const result = runWorker(
        { parentSessionId: sid!, prompt, provider: provider as Parameters<typeof runWorker>[0]['provider'] },
        {
          onWorkerUpdate: updateBackgroundTask,
          onWorkerTerminal: updateBackgroundTask,
        },
      );
      if (!result.ok) return res.json(jsonRpcError(id, -32000, result.error));
      return res.json(jsonRpc(id, textResponse(JSON.stringify({ workerId: result.workerId }))));
    }

    if (name === 'worker_status' || name === 'worker_collect') {
      const workerId = typeof args.workerId === 'string' ? args.workerId : '';
      const worker = workerStore.get(workerId);
      // Do not let one project's main agent inspect another project's worker ids.
      if (!worker || worker.parentSessionId !== sid) {
        return res.json(jsonRpcError(id, -32000, `WORKER_NOT_FOUND: ${workerId}`));
      }
      if (name === 'worker_status') {
        return res.json(jsonRpc(id, textResponse(JSON.stringify(workerStore.status(workerId)))));
      }
      const collected = workerStore.collect(workerId);
      if (!collected) return res.json(jsonRpcError(id, -32000, `WORKER_NOT_FOUND: ${workerId}`));
      if (collected.text) collected.text = filterOutbound(collected.text);
      if (collected.partialText) collected.partialText = filterOutbound(collected.partialText);
      if (collected.error) collected.error = filterOutbound(collected.error);
      return res.json(jsonRpc(id, textResponse(JSON.stringify(collected))));
    }

    return res.json(jsonRpcError(id, -32602, `unknown tool: ${name}`));
  });

  return router;
}
