import fs from 'node:fs';

import express from 'express';

import { createProject, updateProjectDisplayName } from '@/modules/projects/services/project-management.service.js';
import { startCloneProject } from '@/modules/projects/services/project-clone.service.js';
import { AppError, asyncHandler, createApiSuccessResponse } from '@/shared/utils.js';
import { getArchivedProjectsWithSessions, getProjectSessionsPage, getProjectsWithSessions } from '@/modules/projects/services/projects-with-sessions-fetch.service.js';
import { deleteOrArchiveProject, restoreArchivedProject } from '@/modules/projects/services/project-delete.service.js';
import { applyLegacyStarredProjectIds, toggleProjectStar } from '@/modules/projects/services/project-star.service.js';
import { reorderProjects } from '@/modules/projects/services/project-reorder.service.js';
import { sessionsDb, getConnection, projectsDb, projectAgentsDb } from '@/modules/database/index.js';

const router = express.Router();

type AuthenticatedUser = {
  id?: number | string;
};

function readQueryStringValue(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }

  if (Array.isArray(value) && typeof value[0] === 'string') {
    return value[0];
  }

  return '';
}

function readOptionalNumericQueryValue(value: unknown): number | null {
  const rawValue = readQueryStringValue(value).trim();
  if (!rawValue) {
    return null;
  }

  const parsedValue = Number.parseInt(rawValue, 10);
  return Number.isNaN(parsedValue) ? null : parsedValue;
}

function parseNonNegativeIntQuery(value: unknown, name: string, fallback: number): number {
  const rawValue = readQueryStringValue(value).trim();
  if (!rawValue) {
    return fallback;
  }

  const parsedValue = Number.parseInt(rawValue, 10);
  if (Number.isNaN(parsedValue) || parsedValue < 0) {
    throw new AppError(`${name} must be a non-negative integer`, {
      code: 'INVALID_QUERY_PARAMETER',
      statusCode: 400,
    });
  }

  return parsedValue;
}

function resolveRouteErrorMessage(error: unknown): string {
  if (error instanceof AppError) {
    return error.message;
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  return 'Failed to clone repository';
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    // 默认 read path 不 inline sync（service 默认 skip）。?sync=1（或旧 ?skipSynchronization=0）显式强制同步。
    // 注：旧的 ?skipSync=1 / ?skipSynchronization=1 别名已退役 —— 默认就是 skip，无需再传。
    const forceSync =
      readQueryStringValue(req.query.sync).trim() === '1' ||
      readQueryStringValue(req.query.skipSynchronization).trim() === '0';
    const sessionsLimit = readOptionalNumericQueryValue(req.query.sessionsLimit) ?? undefined;
    const sessionsOffset = readOptionalNumericQueryValue(req.query.sessionsOffset) ?? undefined;
    const projects = await getProjectsWithSessions({
      skipSynchronization: !forceSync,
      sessionsLimit,
      sessionsOffset,
    });
    // Filter out projects whose on-disk path no longer exists. These are stale entries
    // left in ~/.claude/projects after a repo was moved/deleted; the provider runtime
    // cannot spawn claude in a non-existent cwd ("native binary ... failed to launch"),
    // so hiding them avoids dead-end selections on every client (web + mobile).
    const existing = projects.filter((p: Record<string, unknown>) => {
      const pp = (p.path ?? p.fullPath ?? p.projectPath ?? p.project_path) as string | undefined;
      return typeof pp === 'string' && pp.trim() !== '' && fs.existsSync(pp);
    });
    res.json(existing);
  }),
);

router.get(
  '/archived',
  asyncHandler(async (_req, res) => {
    const projects = await getArchivedProjectsWithSessions();
    res.json(createApiSuccessResponse({ projects }));
  }),
);

router.get(
  '/:projectId/sessions',
  asyncHandler(async (req, res) => {
    const projectId = typeof req.params.projectId === 'string' ? req.params.projectId : '';
    const limit = parseNonNegativeIntQuery(req.query.limit, 'limit', 20);
    const offset = parseNonNegativeIntQuery(req.query.offset, 'offset', 0);
    const sessionsPage = await getProjectSessionsPage(projectId, { limit, offset });
    res.json(sessionsPage);
  }),
);

// Codex 侧栏「最近」分组:跨项目最近会话(未归档),带项目显示名。
router.get(
  '/recent-sessions',
  asyncHandler(async (req, res) => {
    const limit = parseNonNegativeIntQuery(req.query.limit, 'limit', 8);
    const sessions = sessionsDb.getAllSessions();
    const recent = sessions
      .slice()
      .sort((a, b) => {
        const at = a.updated_at || a.created_at || '';
        const bt = b.updated_at || b.created_at || '';
        return bt.localeCompare(at);
      })
      .slice(0, limit);
    const projectRows = getConnection().prepare('SELECT project_path, custom_project_name FROM projects WHERE isArchived = 0').all() as Array<{ project_path: string; custom_project_name: string | null }>;
    const pathToName = new Map(projectRows.map((p) => [p.project_path, p.custom_project_name || p.project_path.split(/[\\/]/).pop() || p.project_path]));
    res.json(createApiSuccessResponse({
      sessions: recent.map((s) => ({
        sessionId: s.session_id,
        provider: s.provider,
        projectPath: s.project_path,
        projectName: s.project_path ? pathToName.get(s.project_path) ?? null : null,
        title: s.custom_name,
        updatedAt: s.updated_at || s.created_at,
      })),
    }));
  }),
);

router.put(
  '/reorder',
  (req, res) => {
    const { projectIds } = req.body as { projectIds?: unknown };
    const { updated } = reorderProjects(projectIds);
    res.json({ success: true, updated });
  },
);

router.post(
  '/create-project',
  asyncHandler(async (req, res) => {
    const requestBody = req.body as Record<string, unknown>;
    const projectPath = typeof requestBody.path === 'string' ? requestBody.path : '';
    const customName = typeof requestBody.customName === 'string' ? requestBody.customName : null;

    if (requestBody.workspaceType !== undefined) {
      throw new AppError('workspaceType is no longer supported. Use the single create-project flow.', {
        code: 'LEGACY_WORKSPACE_TYPE_UNSUPPORTED',
        statusCode: 400,
      });
    }

    if (requestBody.githubUrl || requestBody.githubTokenId || requestBody.newGithubToken) {
      throw new AppError('Repository cloning is not supported on create-project', {
        code: 'CLONE_NOT_SUPPORTED_ON_CREATE_PROJECT',
        statusCode: 400,
        details: 'Use /api/projects/clone-progress for cloning workflows',
      });
    }

    const projectCreationResult = await createProject({
      projectPath,
      customName,
    });

    res.json({
      success: true,
      project: projectCreationResult.project,
      message:
        projectCreationResult.outcome === 'reactivated_archived'
          ? 'Archived project path reused successfully'
          : 'Project created successfully',
    });
  }),
);

/**
 * One-time (or idempotent) migration: apply legacy `localStorage` starred projectIds to the DB, then clear client storage.
 */
router.post(
  '/migrate-legacy-stars',
  asyncHandler(async (req, res) => {
    const projectIds = Array.isArray((req.body as { projectIds?: unknown })?.projectIds)
      ? ((req.body as { projectIds: unknown[] }).projectIds as unknown[]).map((x) => String(x))
      : [];
    const { updated } = applyLegacyStarredProjectIds(projectIds);
    res.json({ success: true, updated });
  }),
);

router.get('/clone-progress', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const sendEvent = (type: string, data: Record<string, unknown>) => {
    if (res.writableEnded) {
      return;
    }

    res.write(`data: ${JSON.stringify({ type, ...data })}\n\n`);
  };

  let cloneOperation: Awaited<ReturnType<typeof startCloneProject>> | null = null;
  const closeListener = () => {
    cloneOperation?.cancel();
  };
  req.on('close', closeListener);

  try {
    const queryParams = req.query as Record<string, unknown>;
    const workspacePath = readQueryStringValue(queryParams.path);
    const githubUrl = readQueryStringValue(queryParams.githubUrl);
    const githubTokenId = readOptionalNumericQueryValue(queryParams.githubTokenId);
    const newGithubToken = readQueryStringValue(queryParams.newGithubToken) || null;

    const authenticatedUser = (req as typeof req & { user?: AuthenticatedUser }).user;
    const userId = authenticatedUser?.id;
    if (userId === undefined || userId === null) {
      throw new AppError('Authenticated user is required', {
        code: 'AUTHENTICATION_REQUIRED',
        statusCode: 401,
      });
    }

    cloneOperation = await startCloneProject(
      {
        workspacePath,
        githubUrl,
        githubTokenId,
        newGithubToken,
        userId,
      },
      {
        onProgress: (message) => {
          sendEvent('progress', { message });
        },
        onComplete: ({ project, message }) => {
          sendEvent('complete', { project, message });
        },
      },
    );

    await cloneOperation.waitForCompletion;
  } catch (error) {
    sendEvent('error', { message: resolveRouteErrorMessage(error) });
  } finally {
    req.off('close', closeListener);
    if (!res.writableEnded) {
      res.end();
    }
  }
});

router.put('/:projectId/rename', (req, res) => {
  try {
    const projectId = typeof req.params.projectId === 'string' ? req.params.projectId : '';
    const { displayName } = req.body as { displayName?: unknown };
    updateProjectDisplayName(projectId, displayName);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to rename project' });
  }
});

router.post(
  '/:projectId/toggle-star',
  asyncHandler(async (req, res) => {
    const projectId = typeof req.params.projectId === 'string' ? req.params.projectId : '';
    const { isStarred } = toggleProjectStar(projectId);
    res.json({ success: true, isStarred });
  }),
);

// REQ-062: 绑定/解绑项目主 Agent。body { sessionId: string | null }。
router.put(
  '/:projectId/main-agent',
  asyncHandler(async (req, res) => {
    const projectId = typeof req.params.projectId === 'string' ? req.params.projectId : '';
    const body = (req.body ?? {}) as Record<string, unknown>;
    const raw = body.sessionId;
    const sessionId = raw === null ? null : typeof raw === 'string' && raw.trim() ? raw.trim() : null;
    if (sessionId === null && raw !== null) {
      res.status(400).json({ message: 'sessionId must be a non-empty string or null' });
      return;
    }
    const projectPath = projectsDb.getProjectPathById(projectId);
    if (!projectPath) {
      res.status(404).json({ message: 'project not found' });
      return;
    }
    try {
      projectsDb.setProjectMainAgent(projectPath, sessionId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const status = message.startsWith('SESSION_NOT_FOUND') || message.startsWith('PROJECT_NOT_FOUND')
        ? 404
        : message.startsWith('PROJECT_AGENT_MISMATCH')
          ? 403
          : 500;
      res.status(status).json({ message });
      return;
    }
    res.json(createApiSuccessResponse({ projectId, mainAgentSessionId: sessionId }));
  }),
);

// REQ-063: 员工代理名册 CRUD。
const parseAgentPayload = (body: Record<string, unknown>) => {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  const prompt = typeof body.prompt === 'string' ? body.prompt : '';
  const tools = Array.isArray(body.tools) ? body.tools.map(String) : null;
  const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : null;
  return { name, description, prompt, tools, model };
};

router.get(
  '/:projectId/agents',
  asyncHandler(async (req, res) => {
    const projectId = typeof req.params.projectId === 'string' ? req.params.projectId : '';
    res.json(createApiSuccessResponse({ agents: projectAgentsDb.listByProject(projectId) }));
  }),
);

router.post(
  '/:projectId/agents',
  asyncHandler(async (req, res) => {
    const projectId = typeof req.params.projectId === 'string' ? req.params.projectId : '';
    const payload = parseAgentPayload((req.body ?? {}) as Record<string, unknown>);
    if (!payload.name || !payload.prompt) {
      throw new AppError('name and prompt are required.', {
        code: 'AGENT_FIELDS_REQUIRED',
        statusCode: 400,
      });
    }
    try {
      const id = projectAgentsDb.create({ projectId, ...payload });
      res.status(201).json(createApiSuccessResponse({ id }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.startsWith('AGENT_NAME_TAKEN')) {
        res.status(409).json({ message });
        return;
      }
      throw error;
    }
  }),
);

router.put(
  '/:projectId/agents/:agentId',
  asyncHandler(async (req, res) => {
    const agentId = typeof req.params.agentId === 'string' ? req.params.agentId : '';
    const payload = parseAgentPayload((req.body ?? {}) as Record<string, unknown>);
    if (!projectAgentsDb.getById(agentId)) {
      res.status(404).json({ message: 'agent not found' });
      return;
    }
    projectAgentsDb.update(agentId, payload);
    res.json(createApiSuccessResponse({ id: agentId }));
  }),
);

router.delete(
  '/:projectId/agents/:agentId',
  asyncHandler(async (req, res) => {
    const agentId = typeof req.params.agentId === 'string' ? req.params.agentId : '';
    projectAgentsDb.remove(agentId);
    res.json(createApiSuccessResponse({ removed: true }));
  }),
);

router.post(
  '/:projectId/restore',
  asyncHandler(async (req, res) => {
    const projectId = typeof req.params.projectId === 'string' ? req.params.projectId : '';
    restoreArchivedProject(projectId);
    res.json(createApiSuccessResponse({ projectId, isArchived: false }));
  }),
);

/**
 * - `force` not set / false: archive project in DB only (`isArchived` = 1; hidden from active list).
 * - `force=true`: remove DB row, delete session rows for that path, remove all `*.jsonl` under the Claude project dir.
 */
router.delete(
  '/:projectId',
  asyncHandler(async (req, res) => {
    const projectId = typeof req.params.projectId === 'string' ? req.params.projectId : '';
    const force = req.query.force === 'true';
    await deleteOrArchiveProject(projectId, force);
    res.json({ success: true });
  }),
);

export default router;
