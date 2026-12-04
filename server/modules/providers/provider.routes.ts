import { existsSync, statSync } from 'node:fs';
import { join, resolve as pathResolve } from 'node:path';
import { homedir } from 'node:os';

import express, { type Request, type Response } from 'express';

import { providerAuthService } from '@/modules/providers/services/provider-auth.service.js';
import { providerCapabilitiesService } from '@/modules/providers/services/provider-capabilities.service.js';
import { providerMcpService } from '@/modules/providers/services/mcp.service.js';
import { providerModelsService } from '@/modules/providers/services/provider-models.service.js';
import { providerSkillsService } from '@/modules/providers/services/skills.service.js';
import { projectsDb, sessionsDb, workerTasksDb } from '@/modules/database/index.js';
import { sessionsService } from '@/modules/providers/services/sessions.service.js';
import type {
  LLMProvider,
  McpScope,
  McpTransport,
  ProviderChangeActiveModelInput,
  ProviderSkillCreateFile,
  ProviderSkillCreateInput,
  UpsertProviderMcpServerInput,
} from '@/shared/types.js';
import { AppError, asyncHandler, createApiSuccessResponse } from '@/shared/utils.js';

const router = express.Router();

// REQ-066: needs-you 计数源(内存 registry,orchestrator 装配后注入)。
// 路由导出的是 Router 实例而非工厂,用模块级惰性 setter(同 chatApprovalListener 范式);
// 装配前缺省恒 0,server/index.js 调 setWorkerNeedsYouSource 后生效。
let needsYouCountSource: (sessionId: string) => number = () => 0;
export function setWorkerNeedsYouSource(fn: (sessionId: string) => number): void {
  needsYouCountSource = fn;
}

const readPathParam = (value: unknown, name: string): string => {
  if (typeof value === 'string') {
    return value;
  }

  if (Array.isArray(value) && typeof value[0] === 'string') {
    return value[0];
  }

  throw new AppError(`${name} path parameter is invalid.`, {
    code: 'INVALID_PATH_PARAMETER',
    statusCode: 400,
  });
};

const normalizeProviderParam = (value: unknown): string =>
  readPathParam(value, 'provider').trim().toLowerCase();

const SESSION_ID_PATTERN = /^[a-zA-Z0-9._-]{1,120}$/;

const parseSessionId = (value: unknown): string => {
  const sessionId = readPathParam(value, 'sessionId').trim();
  if (!SESSION_ID_PATTERN.test(sessionId)) {
    throw new AppError('Invalid sessionId.', {
      code: 'INVALID_SESSION_ID',
      statusCode: 400,
    });
  }

  return sessionId;
};

const readOptionalQueryString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }

  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
};

const parseOptionalBooleanQuery = (value: unknown, name: string): boolean | undefined => {
  if (value === undefined) {
    return undefined;
  }

  const normalized = readOptionalQueryString(value);
  if (!normalized) {
    return undefined;
  }

  if (normalized === 'true') {
    return true;
  }
  if (normalized === 'false') {
    return false;
  }

  throw new AppError(`${name} must be "true" or "false".`, {
    code: 'INVALID_QUERY_PARAMETER',
    statusCode: 400,
  });
};

const parseMcpScope = (value: unknown): McpScope | undefined => {
  if (value === undefined) {
    return undefined;
  }

  const normalized = readOptionalQueryString(value);
  if (!normalized) {
    return undefined;
  }

  if (normalized === 'user' || normalized === 'local' || normalized === 'project') {
    return normalized;
  }

  throw new AppError(`Unsupported MCP scope "${normalized}".`, {
    code: 'INVALID_MCP_SCOPE',
    statusCode: 400,
  });
};

const parseMcpTransport = (value: unknown): McpTransport => {
  const normalized = readOptionalQueryString(value);
  if (!normalized) {
    throw new AppError('transport is required.', {
      code: 'MCP_TRANSPORT_REQUIRED',
      statusCode: 400,
    });
  }

  if (normalized === 'stdio' || normalized === 'http' || normalized === 'sse') {
    return normalized;
  }

  throw new AppError(`Unsupported MCP transport "${normalized}".`, {
    code: 'INVALID_MCP_TRANSPORT',
    statusCode: 400,
  });
};

const parseMcpUpsertPayload = (payload: unknown): UpsertProviderMcpServerInput => {
  if (!payload || typeof payload !== 'object') {
    throw new AppError('Request body must be an object.', {
      code: 'INVALID_REQUEST_BODY',
      statusCode: 400,
    });
  }

  const body = payload as Record<string, unknown>;
  const name = readOptionalQueryString(body.name);
  if (!name) {
    throw new AppError('name is required.', {
      code: 'MCP_NAME_REQUIRED',
      statusCode: 400,
    });
  }

  const transport = parseMcpTransport(body.transport);
  const scope = parseMcpScope(body.scope);
  const workspacePath = readOptionalQueryString(body.workspacePath);

  return {
    name,
    transport,
    scope,
    workspacePath,
    command: readOptionalQueryString(body.command),
    args: Array.isArray(body.args) ? body.args.filter((entry): entry is string => typeof entry === 'string') : undefined,
    env: typeof body.env === 'object' && body.env !== null
      ? Object.fromEntries(
        Object.entries(body.env as Record<string, unknown>).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      )
      : undefined,
    cwd: readOptionalQueryString(body.cwd),
    url: readOptionalQueryString(body.url),
    headers: typeof body.headers === 'object' && body.headers !== null
      ? Object.fromEntries(
        Object.entries(body.headers as Record<string, unknown>).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      )
      : undefined,
    envVars: Array.isArray(body.envVars)
      ? body.envVars.filter((entry): entry is string => typeof entry === 'string')
      : undefined,
    bearerTokenEnvVar: readOptionalQueryString(body.bearerTokenEnvVar),
    envHttpHeaders: typeof body.envHttpHeaders === 'object' && body.envHttpHeaders !== null
      ? Object.fromEntries(
        Object.entries(body.envHttpHeaders as Record<string, unknown>).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      )
      : undefined,
  };
};

const parseProviderSkillCreatePayload = (payload: unknown): ProviderSkillCreateInput => {
  if (!payload || typeof payload !== 'object') {
    throw new AppError('Request body must be an object.', {
      code: 'INVALID_REQUEST_BODY',
      statusCode: 400,
    });
  }

  const body = payload as Record<string, unknown>;
  const rawEntries = Array.isArray(body.entries)
    ? body.entries
    : typeof body.content === 'string'
      ? [{
          content: body.content,
          directoryName: body.directoryName,
          fileName: body.fileName,
          files: body.files,
        }]
      : null;

  if (!rawEntries || rawEntries.length === 0) {
    throw new AppError('At least one skill entry is required.', {
      code: 'PROVIDER_SKILLS_REQUIRED',
      statusCode: 400,
    });
  }

  const entries = rawEntries.map((entry, index) => {
    if (!entry || typeof entry !== 'object') {
      throw new AppError(`Skill entry ${index + 1} must be an object.`, {
        code: 'INVALID_REQUEST_BODY',
        statusCode: 400,
      });
    }

    const record = entry as Record<string, unknown>;
    const content = typeof record.content === 'string' ? record.content : '';
    const directoryName = readOptionalQueryString(record.directoryName);
    const fileName = readOptionalQueryString(record.fileName);
    const rawFiles = record.files;

    if (!content.trim()) {
      throw new AppError(`Skill entry ${index + 1} must include markdown content.`, {
        code: 'PROVIDER_SKILL_CONTENT_REQUIRED',
        statusCode: 400,
      });
    }

    if (rawFiles !== undefined && !Array.isArray(rawFiles)) {
      throw new AppError(`Skill entry ${index + 1} files must be an array.`, {
        code: 'INVALID_REQUEST_BODY',
        statusCode: 400,
      });
    }

    const files: ProviderSkillCreateFile[] | undefined = rawFiles?.map((file, fileIndex) => {
      if (!file || typeof file !== 'object') {
        throw new AppError(`Skill entry ${index + 1} file ${fileIndex + 1} must be an object.`, {
          code: 'INVALID_REQUEST_BODY',
          statusCode: 400,
        });
      }

      const fileRecord = file as Record<string, unknown>;
      const relativePath = readOptionalQueryString(fileRecord.relativePath);
      const fileContent = typeof fileRecord.content === 'string' ? fileRecord.content : null;
      const encoding = fileRecord.encoding === 'utf8' || fileRecord.encoding === 'base64'
        ? fileRecord.encoding
        : null;

      if (!relativePath || fileContent === null || !encoding) {
        throw new AppError(
          `Skill entry ${index + 1} file ${fileIndex + 1} requires relativePath, content, and encoding.`,
          {
            code: 'INVALID_REQUEST_BODY',
            statusCode: 400,
          },
        );
      }

      return {
        relativePath,
        content: fileContent,
        encoding,
      };
    });

    return {
      content,
      directoryName,
      fileName,
      files,
    };
  });

  return { entries };
};

const parseProvider = (value: unknown): LLMProvider => {
  const normalized = normalizeProviderParam(value);
  if (
    normalized === 'claude'
    || normalized === 'codex'
    || normalized === 'cursor'
    || normalized === 'gemini'
    || normalized === 'opencode'
    || normalized === 'kimi'
    || normalized === 'zcode'
  ) {
    return normalized;
  }

  throw new AppError(`Unsupported provider "${normalized}".`, {
    code: 'UNSUPPORTED_PROVIDER',
    statusCode: 400,
  });
};

const parseSessionRenameSummary = (payload: unknown): string => {
  if (!payload || typeof payload !== 'object') {
    throw new AppError('Request body must be an object.', {
      code: 'INVALID_REQUEST_BODY',
      statusCode: 400,
    });
  }

  const body = payload as Record<string, unknown>;
  const summary = typeof body.summary === 'string' ? body.summary.trim() : '';
  if (!summary) {
    throw new AppError('Summary is required.', {
      code: 'INVALID_SESSION_SUMMARY',
      statusCode: 400,
    });
  }

  if (summary.length > 500) {
    throw new AppError('Summary must not exceed 500 characters.', {
      code: 'INVALID_SESSION_SUMMARY',
      statusCode: 400,
    });
  }

  return summary;
};

const parseChangeActiveModelPayload = (payload: unknown): ProviderChangeActiveModelInput => {
  if (!payload || typeof payload !== 'object') {
    throw new AppError('Request body must be an object.', {
      code: 'INVALID_REQUEST_BODY',
      statusCode: 400,
    });
  }

  const body = payload as Record<string, unknown>;
  const model = readOptionalQueryString(body.model);
  if (!model) {
    throw new AppError('model is required.', {
      code: 'MODEL_REQUIRED',
      statusCode: 400,
    });
  }

  return {
    sessionId: '',
    model,
  };
};

router.get(
  '/:provider/auth/status',
  asyncHandler(async (req: Request, res: Response) => {
    const provider = parseProvider(req.params.provider);
    const status = await providerAuthService.getProviderAuthStatus(provider);
    res.json(createApiSuccessResponse(status));
  }),
);

router.get(
  '/:provider/models',
  asyncHandler(async (req: Request, res: Response) => {
    const provider = parseProvider(req.params.provider);
    const bypassCache = parseOptionalBooleanQuery(req.query.bypassCache, 'bypassCache') ?? false;
    const result = await providerModelsService.getProviderModels(provider, { bypassCache });
    res.json(createApiSuccessResponse({ provider, models: result.models, cache: result.cache }));
  }),
);

router.post(
  '/:provider/sessions/:sessionId/active-model',
  asyncHandler(async (req: Request, res: Response) => {
    const provider = parseProvider(req.params.provider);
    const sessionId = parseSessionId(req.params.sessionId);
    const payload = parseChangeActiveModelPayload(req.body);
    const result = await providerModelsService.changeActiveModel(provider, {
      ...payload,
      sessionId,
    });
    res.json(createApiSuccessResponse(result));
  }),
);

// ----------------- Skills routes -----------------
router.get(
  '/:provider/skills',
  asyncHandler(async (req: Request, res: Response) => {
    const provider = parseProvider(req.params.provider);
    const workspacePath = readOptionalQueryString(req.query.workspacePath);
    const skills = await providerSkillsService.listProviderSkills(provider, { workspacePath });
    res.json(createApiSuccessResponse({ provider, skills }));
  }),
);

router.post(
  '/:provider/skills',
  asyncHandler(async (req: Request, res: Response) => {
    const provider = parseProvider(req.params.provider);
    const input = parseProviderSkillCreatePayload(req.body);
    const skills = await providerSkillsService.addProviderSkills(provider, input);
    res.json(createApiSuccessResponse({ provider, skills }));
  }),
);

// ----------------- MCP routes -----------------
router.get(
  '/:provider/mcp/servers',
  asyncHandler(async (req: Request, res: Response) => {
    const provider = parseProvider(req.params.provider);
    const workspacePath = readOptionalQueryString(req.query.workspacePath);
    const scope = parseMcpScope(req.query.scope);

    if (scope) {
      const servers = await providerMcpService.listProviderMcpServersForScope(provider, scope, { workspacePath });
      res.json(createApiSuccessResponse({ provider, scope, servers }));
      return;
    }

    const groupedServers = await providerMcpService.listProviderMcpServers(provider, { workspacePath });
    res.json(createApiSuccessResponse({ provider, scopes: groupedServers }));
  }),
);

router.post(
  '/:provider/mcp/servers',
  asyncHandler(async (req: Request, res: Response) => {
    const provider = parseProvider(req.params.provider);
    const payload = parseMcpUpsertPayload(req.body);
    const server = await providerMcpService.upsertProviderMcpServer(provider, payload);
    res.status(201).json(createApiSuccessResponse({ server }));
  }),
);

router.delete(
  '/:provider/mcp/servers/:name',
  asyncHandler(async (req: Request, res: Response) => {
    const provider = parseProvider(req.params.provider);
    const scope = parseMcpScope(req.query.scope);
    const workspacePath = readOptionalQueryString(req.query.workspacePath);
    const result = await providerMcpService.removeProviderMcpServer(provider, {
      name: readPathParam(req.params.name, 'name'),
      scope,
      workspacePath,
    });
    res.json(createApiSuccessResponse(result));
  }),
);

router.post(
  '/mcp/servers/global',
  asyncHandler(async (req: Request, res: Response) => {
    const payload = parseMcpUpsertPayload(req.body);
    if (payload.scope === 'local') {
      throw new AppError('Global MCP add supports only "user" or "project" scopes.', {
        code: 'INVALID_GLOBAL_MCP_SCOPE',
        statusCode: 400,
      });
    }

    const results = await providerMcpService.addMcpServerToAllProviders({
      ...payload,
      scope: payload.scope === 'user' ? 'user' : 'project',
    });
    res.status(201).json(createApiSuccessResponse({ results }));
  }),
);

router.get(
  '/capabilities',
  asyncHandler(async (_req: Request, res: Response) => {
    res.json(createApiSuccessResponse({
      providers: providerCapabilitiesService.listAllProviderCapabilities(),
    }));
  }),
);

router.get(
  '/:provider/capabilities',
  asyncHandler(async (req: Request, res: Response) => {
    const provider = parseProvider(req.params.provider);
    res.json(createApiSuccessResponse(
      providerCapabilitiesService.getProviderCapabilities(provider),
    ));
  }),
);

// ----------------- Session routes -----------------
/**
 * Session gateway entry point: allocates the stable app-facing session id for
 * a brand-new chat. The frontend must call this before the first `chat.send`
 * so the session id in the URL, the store, and the websocket all agree from
 * the very first message — there is no client-visible session-id handoff.
 */
router.post(
  '/sessions',
  asyncHandler(async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const provider = parseProvider(body.provider);
    const projectPath = typeof body.projectPath === 'string' ? body.projectPath : '';
    const result = sessionsService.createAppSession(provider, projectPath);
    res.status(201).json(createApiSuccessResponse(result));
  }),
);

router.get(
  '/sessions/running',
  asyncHandler(async (_req: Request, res: Response) => {
    const sessions = sessionsService.listRunningSessions();
    res.json(createApiSuccessResponse({ sessions }));
  }),
);

// REQ-061 会话派生树:返回项目内全部会话(含归档,含分页未加载行)的平表,
// 树在前端组装(环检测/孤儿收敛放前端好单测)。parentSessionId/deriveKind
// 供前端组树;运行状态不在本端点(前端已有 activeSessions websocket 流)。
router.get(
  '/sessions/tree',
  asyncHandler(async (req: Request, res: Response) => {
    const projectPath = typeof req.query.project === 'string' ? req.query.project : '';
    if (!projectPath.trim()) {
      throw new AppError('project query parameter is required.', {
        code: 'PROJECT_PATH_REQUIRED',
        statusCode: 400,
      });
    }
    const rows = sessionsDb.getSessionsByProjectPathIncludingArchived(projectPath.trim());
    res.json(createApiSuccessResponse({
      sessions: rows.map((row) => ({
        id: row.session_id,
        provider: row.provider,
        parentSessionId: row.parent_session_id,
        deriveKind: row.derive_kind,
        isArchived: Boolean(row.isArchived),
        isPinned: Boolean(row.isPinned),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    }));
  }),
);

// REQ-061: 派生新会话(HTTP 入口)。REQ-062 主 Agent 与未来的 UI 派生按钮走这里;
// 父存在/同项目/deriveKind 白名单校验在 sessionsService.deriveSession → repo 层。
router.post(
  '/sessions/derive',
  asyncHandler(async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const provider = parseProvider(body.provider);
    const projectPath = typeof body.projectPath === 'string' ? body.projectPath : '';
    const parentSessionId = typeof body.parentSessionId === 'string' ? body.parentSessionId : '';
    const deriveKind = body.deriveKind === 'a2a' || body.deriveKind === 'kanban' || body.deriveKind === 'manual'
      ? body.deriveKind
      : '';
    if (!parentSessionId || !deriveKind) {
      throw new AppError('parentSessionId and deriveKind (a2a|kanban|manual) are required.', {
        code: 'DERIVE_PARAMS_REQUIRED',
        statusCode: 400,
      });
    }
    const result = sessionsService.deriveSession({ provider, projectPath, parentSessionId, deriveKind });
    res.status(201).json(createApiSuccessResponse(result));
  }),
);

// REQ-065b: 批量 worker 摘要——侧边栏「可见即拉」一次请求拿全树,替代逐节点 N+1。
// 路由顺序:必须注册在 /sessions/:sessionId/worker-summary 之前(否则 "worker-summaries" 被当 sessionId)。
router.get(
  '/sessions/worker-summaries',
  asyncHandler(async (req: Request, res: Response) => {
    const idsRaw = typeof req.query.ids === 'string' ? req.query.ids : '';
    const ids = idsRaw.split(',').map((id) => id.trim()).filter(Boolean).slice(0, 64);
    const summaries = Object.fromEntries(ids.map((sessionId) => {
      const running = workerTasksDb.runningTask(sessionId);
      const last = workerTasksDb.lastFinishedTask(sessionId);
      return [sessionId, {
        currentTask: running
          ? { message: running.message.slice(0, 200), startedAt: running.started_at, taskId: running.task_id }
          : null,
        lastTask: last
          ? { message: last.message.slice(0, 200), result: last.result?.slice(0, 500), finishedAt: last.finished_at, state: last.state }
          : null,
        queuedMessages: workerTasksDb.queueCount(sessionId),
        needsYouCount: needsYouCountSource(sessionId),
      }];
    }));
    res.json(createApiSuccessResponse({ summaries }));
  }),
);

// REQ-065: worker 任务摘要(currentTask/lastTask)——树上 worker 行点开显示。
router.get(
  '/sessions/:sessionId/worker-summary',
  asyncHandler(async (req: Request, res: Response) => {
    const sessionId = parseSessionId(req.params.sessionId);
    const running = workerTasksDb.runningTask(sessionId);
    const last = workerTasksDb.lastFinishedTask(sessionId);
    res.json(
      createApiSuccessResponse({
        currentTask: running
          ? {
              message: running.message.slice(0, 200),
              startedAt: running.started_at,
              taskId: running.task_id,
            }
          : null,
        lastTask: last
          ? {
              message: last.message.slice(0, 200),
              result: last.result?.slice(0, 500),
              finishedAt: last.finished_at,
              state: last.state,
            }
          : null,
        queuedMessages: workerTasksDb.queueCount(sessionId),
      }),
    );
  }),
);

router.get(
  '/sessions/archived',
  asyncHandler(async (_req: Request, res: Response) => {
    const sessions = sessionsService.listArchivedSessions();
    res.json(createApiSuccessResponse({ sessions }));
  }),
);

router.delete(
  '/sessions/:sessionId',
  asyncHandler(async (req: Request, res: Response) => {
    const sessionId = parseSessionId(req.params.sessionId);
    const force = parseOptionalBooleanQuery(req.query.force, 'force') ?? false;
    const deletedFromDisk = parseOptionalBooleanQuery(req.query.deletedFromDisk, 'deletedFromDisk') ?? force;
    const result = await sessionsService.deleteOrArchiveSessionById(sessionId, {
      force,
      deletedFromDisk,
    });
    res.json(createApiSuccessResponse(result));
  }),
);

router.post(
  '/sessions/:sessionId/restore',
  asyncHandler(async (req: Request, res: Response) => {
    const sessionId = parseSessionId(req.params.sessionId);
    const result = sessionsService.restoreSessionById(sessionId);
    res.json(createApiSuccessResponse(result));
  }),
);

router.put(
  '/sessions/:sessionId',
  asyncHandler(async (req: Request, res: Response) => {
    const sessionId = parseSessionId(req.params.sessionId);
    const summary = parseSessionRenameSummary(req.body);
    const result = sessionsService.renameSessionById(sessionId, summary);
    res.json(createApiSuccessResponse(result));
  }),
);

// REQ-049 fork: copies the source transcript into a brand-new app session.
// The new session keeps provider/project, starts with provider_session_id=NULL
// (first message after fork spawns a fresh provider-native session), and reads
// the copied snapshot back as read-only history.
router.post(
  '/sessions/:sessionId/fork',
  asyncHandler(async (req: Request, res: Response) => {
    const sessionId = parseSessionId(req.params.sessionId);
    // Optional message-level fork: when upToTimestamp is present, fork truncates
    // the transcript at the message whose timestamp matches (inclusive).
    const body = (req.body ?? {}) as Record<string, unknown>;
    const upToTimestampRaw = body.upToTimestamp;
    const upToTimestamp = upToTimestampRaw === undefined
      ? undefined
      : (typeof upToTimestampRaw === 'number' ? upToTimestampRaw : String(upToTimestampRaw));
    const result = await sessionsService.forkSession(sessionId, upToTimestamp);
    res.status(201).json(createApiSuccessResponse(result));
  }),
);

// REQ-051 session context menu: toggle the pin flag. Pinned sessions sort
// before unpinned ones in the sidebar.
router.post(
  '/sessions/:sessionId/toggle-pin',
  asyncHandler(async (req: Request, res: Response) => {
    const sessionId = parseSessionId(req.params.sessionId);
    const result = sessionsService.toggleSessionPin(sessionId);
    res.json(createApiSuccessResponse(result));
  }),
);

/**
 * GET /api/providers/local-image?path=... — 受控本地图片代理。
 * Codex/Claude 的 markdown 常用本地磁盘路径引用生成图(.codex/generated_images、
 * 项目 design 目录等);浏览器无法直接读。允许范围:已注册项目路径、~/.codex、~/.claude。
 */
router.get(
  '/local-image',
  asyncHandler(async (req: Request, res: Response) => {
    const raw = String(req.query.path ?? '');
    if (!raw) throw new AppError('path required', { statusCode: 400 });
    const normalized = pathResolve(raw.replace(/[\\/]+/g, '/'));
    const allowed = [
      ...projectsDb.listProjectPaths(),
      join(homedir(), ".codex"),
      join(homedir(), ".claude"),
    ];
    const isAllowed = allowed.some((root) => normalized.toLowerCase().startsWith(pathResolve(root).toLowerCase()));
    if (!isAllowed) throw new AppError("path not allowed", { statusCode: 403 });
    if (!existsSync(normalized) || !statSync(normalized).isFile()) {
      throw new AppError("image not found", { statusCode: 404 });
    }
    res.sendFile(normalized);
  }),
);
router.get(
  '/sessions/:sessionId/messages',
  asyncHandler(async (req: Request, res: Response) => {
    const sessionId = parseSessionId(req.params.sessionId);
    const limitRaw = readOptionalQueryString(req.query.limit);
    const offsetRaw = readOptionalQueryString(req.query.offset);
    const viewRaw = readOptionalQueryString(req.query.view);
    const epochRaw = readOptionalQueryString(req.query.epoch);

    let limit: number | null = null;
    if (limitRaw !== undefined) {
      const parsedLimit = Number.parseInt(limitRaw, 10);
      if (Number.isNaN(parsedLimit) || parsedLimit < 0) {
        throw new AppError('limit must be a non-negative integer.', {
          code: 'INVALID_QUERY_PARAMETER',
          statusCode: 400,
        });
      }
      limit = parsedLimit;
    }

    let offset = 0;
    if (offsetRaw !== undefined) {
      const parsedOffset = Number.parseInt(offsetRaw, 10);
      if (Number.isNaN(parsedOffset) || parsedOffset < 0) {
        throw new AppError('offset must be a non-negative integer.', {
          code: 'INVALID_QUERY_PARAMETER',
          statusCode: 400,
        });
      }
      offset = parsedOffset;
    }

    // REQ-052: compaction viewport. Omitted view keeps the legacy whole
    // transcript so existing consumers never change meaning implicitly.
    let view: 'active' | 'archived' | 'all' | undefined;
    if (viewRaw !== undefined) {
      if (viewRaw !== 'active' && viewRaw !== 'archived' && viewRaw !== 'all') {
        throw new AppError('view must be one of: active, archived, all.', {
          code: 'INVALID_QUERY_PARAMETER',
          statusCode: 400,
        });
      }
      view = viewRaw;
    }

    let epoch: number | undefined;
    if (epochRaw !== undefined) {
      const parsedEpoch = Number.parseInt(epochRaw, 10);
      if (Number.isNaN(parsedEpoch) || parsedEpoch < 1) {
        throw new AppError('epoch must be a positive integer.', {
          code: 'INVALID_QUERY_PARAMETER',
          statusCode: 400,
        });
      }
      epoch = parsedEpoch;
    }

    const result = await sessionsService.fetchHistory(sessionId, {
      limit,
      offset,
      view,
      epoch,
    });
    res.json(createApiSuccessResponse(result));
  }),
);

/**
 * REQ-052: compaction epochs of one session for the archive viewer. Providers
 * without compaction support answer `supported: false` so the frontend hides
 * the entry point instead of rendering a broken panel.
 */
router.get(
  '/sessions/:sessionId/compactions',
  asyncHandler(async (req: Request, res: Response) => {
    const sessionId = parseSessionId(req.params.sessionId);
    const result = await sessionsService.listCompactions(sessionId);
    res.json(createApiSuccessResponse(result));
  }),
);

export default router;
