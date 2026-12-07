#!/usr/bin/env node
// Load environment variables before other imports execute
import './load-env.js';
import fs, { promises as fsPromises } from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';
import { spawn } from 'child_process';

import express from 'express';
import cors from 'cors';
import mime from 'mime-types';
import Database from 'better-sqlite3';
import bcrypt from 'bcrypt';

import { AppError, WORKSPACES_ROOT, getOpenCodeDatabasePath, validateWorkspacePath } from '@/shared/utils.js';
import { closeSessionsWatcher, initializeSessionsWatcher, sessionsService } from '@/modules/providers/index.js';
import { providerMcpService } from '@/modules/providers/services/mcp.service.js';
import { createWebSocketServer, chatRunRegistry } from '@/modules/websocket/index.js';

import { getConnectableHost } from '../shared/networkHosts.js';

import sessionQueryMcpRoute from './modules/mcp/session-query-mcp.route.js';
import { findAppRoot, getModuleDir } from './utils/runtime-paths.js';
import {
    queryClaudeSDK,
    abortClaudeSDKSession,
    resolveToolApproval,
    getPendingApprovalsForSession,
    listPendingChatApprovals,
    setChatApprovalListener,
} from './claude-sdk.js';
import {
    spawnCursor,
    abortCursorSession,
} from './cursor-cli.js';
import {
    queryCodex,
    abortCodexSession,
} from './openai-codex.js';
import {
    spawnGemini,
    abortGeminiSession,
} from './gemini-cli.js';
import {
    spawnOpenCode,
    abortOpenCodeSession,
} from './opencode-cli.js';
import {
    spawnKimi,
    abortKimiSession,
} from './kimi-cli.js';
import {
    spawnZcode,
    abortZcodeSession,
} from './zcode-cli.js';
import sessionManager from './sessionManager.js';
import {
    stripAnsiSequences,
    normalizeDetectedUrl,
    extractUrlsFromText,
    shouldAutoOpenUrlFromOutput,
} from './utils/url-detection.js';
import gitRoutes from './routes/git.js';
import authRoutes from './routes/auth.js';
import cursorRoutes from './routes/cursor.js';
import commandsRoutes from './routes/commands.js';
import settingsRoutes from './routes/settings.js';
import licenseRoutes from './routes/license.js';
import agentRoutes from './routes/agent.js';
import projectModuleRoutes from './modules/projects/projects.routes.js';
import userRoutes from './routes/user.js';
import geminiRoutes from './routes/gemini.js';
import pluginsRoutes from './routes/plugins.js';
import providerRoutes, { setWorkerNeedsYouSource } from './modules/providers/provider.routes.js';
import searchRoutes from './modules/search/search.routes.js';
import syncRoutes from './modules/sync/sync.routes.js';
import { createTeamMessageRouter, createGatewayIngestRouter, createTeamMessageStore } from './modules/team-messages/index.js';
import { startSyncScheduler, setMessageBroadcastListener } from './modules/sync/sync.client.js';
import { autostartRelay, relayRouter } from './modules/relay-client/index.js';
import { getKanban } from './modules/kanban/assembly.js';
import { createKanbanMcpRouter } from './modules/kanban/mcp.route.js';
import { broadcastTaskUpdated, broadcastTeamMessage } from './utils/kanban-websocket.js';
import { broadcastBackgroundTaskChanged } from './utils/background-task-websocket.js';
import {
  backgroundTaskRegistry,
  killBashTask,
  backgroundTaskRoutes,
} from './modules/background-tasks/index.js';
import { createA2aMcpRouter } from './modules/a2a/mcp.route.js';
import { createA2aInboundRouter } from './modules/a2a/inbound.route.js';
import { createA2aConfigRouter } from './modules/a2a/config.route.js';
import { filterOutbound } from './modules/a2a/index.js';
import { createTeamMcpRouter, createOrchestrator } from './modules/team/index.js';
import { deliverToSession } from './modules/team/deliver.js';
import { createBoardRouter } from './modules/board/index.js';
import { prepareDispatch, onCardTaskFinished, acceptCardDeliverable, rejectCardDeliverable } from './modules/board/card-lifecycle.js';
import { createWorktreeGit } from './modules/kanban/index.js';
import { createBotsRouter } from './modules/bots/index.js';
import { initializeDatabase, projectsDb, sessionsDb, userDb, boardCardsDb, workerTasksDb  } from './modules/database/index.js';
import { startA2aDiscovery } from './modules/a2a/discovery.service.js';
import { runSessionSearchBootstrap } from './modules/search/session-search-indexer.js';
import voiceRoutes from './voice-proxy.js';
import browserUseRoutes from './modules/browser-use/browser-use.routes.js';
import browserUseMcpRoutes from './modules/browser-use/browser-use-mcp.routes.js';
import { browserUseService } from './modules/browser-use/browser-use.service.js';
import { startEnabledPluginServers, stopAllPlugins, getPluginPort } from './utils/plugin-process-manager.js';
import { configureWebPush } from './services/vapid-keys.js';
import { validateApiKey, authenticateToken, authenticateWebSocket } from './middleware/auth.js';
import { enforceCommercialLicense } from './services/commercial-license.js';
import { IS_PLATFORM } from './constants/config.js';
import { c } from './utils/colors.js';

const __dirname = getModuleDir(import.meta.url);
// The server source runs from /server, while the compiled output runs from /dist-server/server.
// Resolving the app root once keeps every repo-level lookup below aligned across both layouts.
const APP_ROOT = findAppRoot(__dirname);
const installMode = fs.existsSync(path.join(APP_ROOT, '.git')) ? 'git' : 'npm';
// Version of the code that is actually running, captured once at process
// startup. This intentionally does NOT re-read package.json per request: after
// an update replaces the files on disk, package.json reflects the NEW version
// while this long-lived process still runs the OLD code. The frontend bundle is
// rebuilt on update, so a mismatch between this value and the frontend's
// build-time version means the server was updated but not restarted.
const RUNNING_VERSION = (() => {
    try {
        return JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8')).version || null;
    } catch {
        return null;
    }
})();
const MAX_FILE_UPLOAD_SIZE_MB = 200;
const MAX_FILE_UPLOAD_SIZE_BYTES = MAX_FILE_UPLOAD_SIZE_MB * 1024 * 1024;
const MAX_FILE_UPLOAD_COUNT = 20;

// REQ-066: workerOrchestrator 定义在 L~340(装配区),chat WS 的
// resolveToolApproval 包装(L~150)先于此构造——用 ref 转发避开 TDZ,
// 装配完成后赋值(orchestratorRef 模式,计划 T8 Step 4d)。
let workerOrchestratorRef = null;

console.log('SERVER_PORT from env:', process.env.SERVER_PORT);

function readUsageNumber(value) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

const app = express();
const server = http.createServer(app);

// Single WebSocket server that handles chat, shell, and plugin proxy paths.
const wss = createWebSocketServer(server, {
    verifyClient: {
        isPlatform: IS_PLATFORM,
        authenticateWebSocket,
    },
    chat: {
        spawnFns: {
            claude: queryClaudeSDK,
            cursor: spawnCursor,
            codex: queryCodex,
            gemini: spawnGemini,
            opencode: spawnOpenCode,
            kimi: spawnKimi,
            zcode: spawnZcode,
        },
        abortFns: {
            claude: abortClaudeSDKSession,
            cursor: abortCursorSession,
            codex: abortCodexSession,
            gemini: abortGeminiSession,
            opencode: abortOpenCodeSession,
            kimi: abortKimiSession,
            zcode: abortZcodeSession,
        },
        // REQ-066: 应答回流 → needs-you registry 移除(徽标归零)。
        // workerOrchestrator 在下方才定义,用 ref 转发避开 TDZ,装配后赋值。
        resolveToolApproval: (requestId, decision) => {
            try { workerOrchestratorRef?.needsYouResolved(requestId); } catch { /* best-effort */ }
            return resolveToolApproval(requestId, decision);
        },
        getPendingApprovalsForSession,
    },
    shell: {
        resolveProviderSessionId: (sessionId, provider) => {
            const dbSession = sessionsDb.getSessionById(sessionId);
            const legacyGeminiSession =
                provider === 'gemini' ? sessionManager.getSession(sessionId) : null;

            if (dbSession) {
                return dbSession.provider_session_id ?? legacyGeminiSession?.cliSessionId ?? null;
            }

            return legacyGeminiSession?.cliSessionId;
        },
        stripAnsiSequences,
        normalizeDetectedUrl,
        extractUrlsFromText,
        shouldAutoOpenUrlFromOutput,
    },
    getPluginPort,
});

// Make WebSocket server available to routes
app.locals.wss = wss;

// REQ-034: runner/scheduler-driven kanban task changes (status transitions,
// aux flags) broadcast over WS so the board updates in realtime.
getKanban().setTaskBroadcaster((rootId, task) => broadcastTaskUpdated(wss, rootId, task));
// 同步拉到的团队消息实时进消息盒子(kanban setTaskBroadcaster 同模式)。
setMessageBroadcastListener((rootId, message) => broadcastTeamMessage(wss, rootId, message));

// 直接聊天会话的工具审批:等待/解除时广播,消息盒子实时增删待处理线程。
setChatApprovalListener((kind, approval) => {
  const payload = { type: 'chat-approval-updated', kind, approval, timestamp: new Date().toISOString() };
  wss.clients.forEach((client) => {
    if (client.readyState === 1) {
      try {
        client.send(JSON.stringify(payload));
      } catch { /* best-effort */ }
    }
  });
});

// REQ-046: 后台任务管理面板 — registry 广播器 + TTL sweeper(挂载点见下方 router mount)。
// killBash 调度器:bash-kill.ts 的 killBashTask(它再调 claude-sdk.js 注入的 SDK stopTask)。
// REQ-063: orchestrator stop 已退役(员工派工同步跑完即停,无 stop 语义)。
backgroundTaskRegistry.setDeps({
  broadcast: (task, taskId) => broadcastBackgroundTaskChanged(wss, task, taskId),
  killBash: (appSessionId, bashTaskId) => killBashTask(appSessionId, bashTaskId),
});
backgroundTaskRegistry.startSweeper();

app.use(cors({ exposedHeaders: ['X-Refreshed-Token'] }));
app.use(express.json({
    limit: '50mb',
    type: (req) => {
        // Skip multipart/form-data requests (for file uploads like images)
        const contentType = req.headers['content-type'] || '';
        if (contentType.includes('multipart/form-data')) {
            return false;
        }
        return contentType.includes('json');
    }
}));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Public health check endpoint (no authentication required)
app.get('/health', (req, res) => {
    res.json({
        status: 'ok',
        timestamp: new Date().toISOString(),
        installMode,
        version: RUNNING_VERSION,
        isPackaged: process.env.PLANRLA_PACKAGED === '1'
    });
});

// 性能 baseline：API 请求 latency 日志（>50ms 才记，过滤噪音）
app.use('/api', (req, res, next) => {
    const t0 = performance.now();
    res.on('finish', () => {
        const ms = Math.round(performance.now() - t0);
        if (ms > 50) {
            console.log(`[api] ${req.method} ${req.path} took ${ms}ms`);
        }
    });
    next();
});

// Public commercial update metadata endpoint. Set NOMAD_UPDATE_CHECK_URL to a
// JSON endpoint returning { version, title, body, htmlUrl, publishedAt }.
app.get('/api/version/latest', async (req, res) => {
    if (!process.env.NOMAD_UPDATE_CHECK_URL) {
        return res.json({ updateSourceConfigured: false });
    }

    try {
        const response = await fetch(process.env.NOMAD_UPDATE_CHECK_URL, {
            headers: { Accept: 'application/json' },
        });

        if (!response.ok) {
            return res.status(502).json({ error: 'Update source returned an error' });
        }

        const data = await response.json();
        res.json({
            updateSourceConfigured: true,
            version: data.version || data.tag_name || null,
            title: data.title || data.name || data.version || data.tag_name || null,
            body: data.body || data.notes || '',
            htmlUrl: data.htmlUrl || data.html_url || process.env.NOMAD_UPDATE_URL || '',
            publishedAt: data.publishedAt || data.published_at || null,
        });
    } catch (error) {
        console.error('Version check failed:', error);
        res.status(502).json({ error: 'Failed to fetch update metadata' });
    }
});

// In-process HTTP MCP for cross-session context lookup (REQ-016 L2).
// Mounted BEFORE validateApiKey / authenticateToken so provider CLIs (Claude /
// Codex / Cursor / Gemini / OpenCode) can reach it without a user JWT. Local
// only, single user, read-only session data — see session-query-mcp.route.ts.
app.use('/api/mcp/internal', sessionQueryMcpRoute);

// Kanban MCP self-drive endpoint (W4-T4). Mounted BEFORE auth, same as
// /api/mcp/internal above — the kanban agent runs in a git worktree and calls
// task_next/task_prev/task_status over JSON-RPC with only a taskId arg. The
// global express.json() at line ~164 parses the JSON-RPC body.
app.use('/api/mcp/kanban', createKanbanMcpRouter({ getKanban: () => getKanban() }));

// A2A (Agent-to-Agent) MCP self-drive endpoint (REQ-020 S1, Task 5). Mounted
// BEFORE auth, same as /api/mcp/kanban above — the provider CLI agent has no
// JWT, so it reaches this loopback-only route directly. Tools expose the
// current user's registered A2A agents (a2a_list / a2a_discover / a2a_call).
// Single-user host: userId is resolved from the first active user row, the
// same pattern middleware/auth.js uses in platform mode.
app.use('/api/mcp/a2a', createA2aMcpRouter({ getUserId: () => userDb.getFirstUser()?.id ?? null }));

// REQ-065 session-as-worker orchestration wiring: deliver (A2A S3-isomorphic)
// + completion callback drives queue consumption and root wakeup.
// REQ-066: worker 轮走 needs-you 画像(deliver 内 WorkerRunWriter 挂起);
// needs-you 事件经 onNeedsYou 转入 orchestrator(provider id 反查 app id)。
const rootSessionIdForWorker = (appSessionId) => {
  const row = sessionsDb.getSessionById(appSessionId);
  return row?.parent_session_id ?? appSessionId;
};
const workerOrchestrator = createOrchestrator({
  deliver: (workerSessionId, message, pm) => deliverToSession({
    appSessionId: workerSessionId,
    message,
    pm,
    permissionProfile: 'worker',
    onNeedsYou: (event) => {
      if (event.kind === 'needs-you') {
        // provider-native id → app id(canUseTool metadata 带 provider id)
        const row = event.providerSessionId
          ? sessionsDb.getSessionByProviderSessionId(event.providerSessionId)
          : null;
        const appSessionId = row?.session_id ?? workerSessionId;
        workerOrchestrator.onNeedsYou({
          appSessionId,
          rootSessionId: rootSessionIdForWorker(appSessionId),
          workerName: row?.custom_name ?? workerSessionId.slice(0, 8),
          requestId: event.requestId,
          toolName: event.toolName,
          inputPreview: filterOutbound(JSON.stringify(event.input ?? {})).slice(0, 200),
        });
      } else if (event.kind === 'approval-timeout') {
        workerOrchestrator.onNeedsYouTimeout(event.requestId);
      }
    },
  }),
  // root 唤醒轮保持自治画像(REQ-065 二元权限,不产生 needs-you)。
  notifyRoot: (rootSessionId, message, pm) =>
    deliverToSession({ appSessionId: rootSessionId, message, pm, timeoutMs: 300_000, permissionProfile: 'root' }),
  // REQ-100 二期: worker 终态回调——完成/失败/超时转卡(review/open)+留痕。
  onTaskFinished: (input) => onCardTaskFinished({ boardCardsDb, workerTasksDb }, input),
  isBusy: (appSessionId) => chatRunRegistry.isProcessing(appSessionId),
  isRootSession: (appSessionId) => Boolean(projectsDb.getProjectByMainAgentSessionId(appSessionId)),
  isCallerWorker: (appSessionId) => {
    const row = sessionsDb.getSessionById(appSessionId);
    return Boolean(row && row.parent_session_id);
  },
  countActiveWorkers: (rootSessionId) => {
    const root = sessionsDb.getSessionById(rootSessionId);
    if (!root?.project_path) return 0;
    return sessionsDb.getSessionsByProjectPath(root.project_path)
      .filter((s) => s.parent_session_id === rootSessionId && !s.isArchived).length;
  },
  deriveSession: (input) => sessionsService.deriveSession({
    provider: input.provider,
    projectPath: input.projectPath,
    parentSessionId: input.parentSessionId,
    deriveKind: input.deriveKind,
  }).sessionId,
  setCustomName: (sessionId, name) => sessionsDb.updateSessionCustomName(sessionId, name),
  upsertRole: (input) => {
    sessionRolesDb.upsert(input);
  },
  hasCustomNameConflict: (projectPath, name) => sessionsDb
    .getSessionsByProjectPath(projectPath)
    .some((s) => s.custom_name === name && !s.isArchived),
  getProjectPath: (rootSessionId) => sessionsDb.getSessionById(rootSessionId)?.project_path ?? undefined,
  getProjectDisplayName: (rootSessionId) => {
    const root = sessionsDb.getSessionById(rootSessionId);
    const p = root?.project_path ? projectsDb.getProjectPath(root.project_path) : null;
    return p?.custom_project_name || p?.project_path?.split(/[\/]/).pop() || 'project';
  },
  getRootName: (rootSessionId) => sessionsDb.getSessionById(rootSessionId)?.custom_name ?? 'root',
  listWorkersOf: (rootSessionId) => {
    const root = sessionsDb.getSessionById(rootSessionId);
    if (!root?.project_path) return [];
    return sessionsDb.getSessionsByProjectPath(root.project_path)
      .filter((s) => s.parent_session_id === rootSessionId && !s.isArchived)
      .map((s) => ({ id: s.session_id, name: s.custom_name ?? s.session_id.slice(0, 8), provider: s.provider }));
  },
  maxWorkers: Number(process.env.PLANRLA_MAX_WORKERS || 8),
});

// REQ-066: 装配收口——chat 应答回流的 registry 移除 ref + REST needsYouCount 源。
workerOrchestratorRef = workerOrchestrator;
setWorkerNeedsYouSource((sessionId) => workerOrchestrator.needsYouCount(sessionId));

chatRunRegistry.onComplete((appSessionId) => {
  workerOrchestrator.onWorkerFinished(appSessionId);
});

app.use('/api/mcp/team', createTeamMcpRouter({
  identity: { getProjectByMainAgentSessionId: (sid) => projectsDb.getProjectByMainAgentSessionId(sid) },
  orchestrator: workerOrchestrator,
}));

// REQ-065/REQ-100: board truth-source REST + Item/Worker/Worktree 执行链
// (dispatch 服务端编排、accept/reject 验收/返工)。auth-gated like /api/projects.
app.use('/api/board', authenticateToken, createBoardRouter({
  prepareDispatch: (input) => prepareDispatch(
    {
      deriveSession: (d) => sessionsDb.deriveSession({
        provider: d.provider, projectPath: d.projectPath,
        parentSessionId: d.parentSessionId, deriveKind: d.deriveKind,
      }),
      setCustomName: (sid, name) => sessionsDb.updateSessionCustomName(sid, name),
      git: createWorktreeGit(),
      boardCardsDb, workerTasksDb,
    },
    input,
  ),
  dispatchCard: async ({ rootSessionId, workerSessionId, workerName, message, taskId, worktreePath }) => {
    // worker 的 cwd 指向隔离 worktree(代码任务);非代码任务 worktreePath 为 null 走主仓。
    return workerOrchestrator.dispatch({
      rootSessionId,
      workerSessionId,
      workerName,
      message,
      mode: 'async',
      pm: undefined,
      taskId,
      workerCwd: worktreePath,
    });
  },
  onTaskFinished: (input) => onCardTaskFinished({ boardCardsDb, workerTasksDb }, input),
  acceptCardDeliverable: (input) => acceptCardDeliverable(
    { boardCardsDb, workerTasksDb, git: createWorktreeGit() },
    input,
  ),
  rejectCardDeliverable: (input) => rejectCardDeliverable({ boardCardsDb }, input),
  resolveRootPath: (projectId) => projectsDb.getProjectPathById(projectId),
}));

// REQ-100: 全局 Bot 身份 REST(CRUD/绑定/记忆审批)。
app.use('/api/bots', authenticateToken, createBotsRouter());

// A2A inbound endpoint (REQ-020 S2, Task 5). Mounted BEFORE auth, alongside
// /api/mcp/a2a above — remote A2A clients call this loopback-exposed route
// without a user JWT. Serves the Agent Card (/.well-known/agent.json) and the
// JSON-RPC task send/stream endpoints for the single-user host. SERVER_PORT is
// read inline because the `const SERVER_PORT` (declared further down at
// line ~1789) is still in the temporal dead zone when this module-level
// app.use runs; the same `process.env.SERVER_PORT || 3001` fallback is used.
app.use('/api/a2a', createA2aInboundRouter(process.env.SERVER_PORT || 3001, () => userDb.getFirstUser()?.id ?? 0));

// A2A configuration API (Settings panel): local endpoint + token + remote
// agent management. Auth-protected (user JWT) — only the local user manages
// the config; remote callers go through /api/a2a above. Must stay mounted
// BEFORE the a2a inbound router's token scope: it shares no auth with it.
app.use('/api/a2a-cfg', authenticateToken, createA2aConfigRouter());

// Optional API key validation (if configured)
app.use('/api', validateApiKey);

// Authentication routes (public)
app.use('/api/auth', authRoutes);

// Commercial license routes (protected, but always reachable before license enforcement)
app.use('/api/license', authenticateToken, licenseRoutes);

// Optional commercial license enforcement
app.use('/api', enforceCommercialLicense);

// Projects API Routes (protected)
app.use('/api/projects', authenticateToken, projectModuleRoutes);

// Kanban API Routes (protected) — assembled module sharing the central auth.db
app.use('/api/tasks', authenticateToken, getKanban().router);

// 定时任务 (cron prompts, ZCode-Cron style) — protected CRUD + run-now.
import { createCronPromptsRouter } from './modules/cron-prompts/cron-prompts.routes.js';
import { createFileActionsRouter } from './modules/file-actions/file-actions.routes.js';
import { cronPromptsDriver } from './modules/cron-prompts/cron-prompts.driver.js';
app.use('/api/cron-prompts', authenticateToken, createCronPromptsRouter());
app.use('/api/file-actions', authenticateToken, createFileActionsRouter());

// 日历一次性事件 (calendar one-time events) — list + create + delete.
import { createCalendarEventsRouter } from './modules/calendar-events/calendar-events.routes.js';
app.use('/api/calendar-events', authenticateToken, createCalendarEventsRouter());

// REQ-046 Background Tasks API (protected) — list + stop/dismiss
app.use('/api/background-tasks', authenticateToken, backgroundTaskRoutes);

// Git API Routes (protected)
app.use('/api/git', authenticateToken, gitRoutes);

// Cursor API Routes (protected)
app.use('/api/cursor', authenticateToken, cursorRoutes);

// Commands API Routes (protected)
app.use('/api/commands', authenticateToken, commandsRoutes);

// Settings API Routes (protected)
app.use('/api/settings', authenticateToken, settingsRoutes);

// User API Routes (protected)
app.use('/api/user', authenticateToken, userRoutes);

// Gemini API Routes (protected)
app.use('/api/gemini', authenticateToken, geminiRoutes);

// Plugins API Routes (protected)
app.use('/api/plugins', authenticateToken, pluginsRoutes);

// Browser MCP bridge API (local token protected)
app.use('/api/browser-use-mcp', browserUseMcpRoutes);

// Browser API Routes (protected)
app.use('/api/browser-use', authenticateToken, browserUseRoutes);

// Unified provider MCP routes (protected)
app.use('/api/providers', authenticateToken, providerRoutes);

// Full-text session search (protected)
app.use('/api/search', authenticateToken, searchRoutes);
app.use('/api/sync', authenticateToken, syncRoutes);

// 团队消息 feed(message hub 团队消息 category)
app.use('/api/team-messages', authenticateToken, createTeamMessageRouter());

// 消息网关接入(模拟外部渠道 webhook):自身 token 校验,不走 JWT。
app.use('/api/gateway', createGatewayIngestRouter({ store: createTeamMessageStore() }));

// 直接聊天会话等待中的工具审批(message hub 待处理 category)
app.get('/api/providers/chat-approvals', authenticateToken, (_req, res) => {
  res.json({ approvals: listPendingChatApprovals() });
});

// Remote-access relay agent control (device token → outbound relay connection)
app.use('/api/relay', authenticateToken, relayRouter);

// Agent API Routes (uses API key authentication)
app.use('/api/agent', agentRoutes);

app.use('/api/voice', authenticateToken, voiceRoutes);

// Serve public files (like api-docs.html)
app.use(express.static(path.join(APP_ROOT, 'public')));

// Static files served after API routes
// Add cache control: HTML files should not be cached, but assets can be cached
app.use(express.static(path.join(APP_ROOT, 'dist'), {
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
            // Prevent HTML caching to avoid service worker issues after builds
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
        } else if (filePath.match(/\.(js|css|woff2?|ttf|eot|svg|png|jpg|jpeg|gif|ico)$/)) {
            // Cache static assets for 1 year (they have hashed names)
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
    }
}));

// API Routes (protected)
// /api/config endpoint removed - no longer needed
// Frontend now uses window.location for WebSocket URLs

// System update endpoint
app.post('/api/system/update', authenticateToken, async (req, res) => {
    try {
        // Get the project root directory (parent of server directory)
        const projectRoot = APP_ROOT;

        console.log('Starting system update from directory:', projectRoot);

        // Platform deployments use their own update workflow from the project root.
        const updateCommand = IS_PLATFORM
        // In platform, husky and dev dependencies are not needed
            ? 'npm run update:platform'
            : installMode === 'git'
                ? 'git checkout main && git pull && npm install'
                : 'npm install -g planrla@latest';

        const updateCwd = IS_PLATFORM || installMode === 'git'
            ? projectRoot
            : os.homedir();

        const child = spawn('sh', ['-c', updateCommand], {
            cwd: updateCwd,
            env: process.env
        });

        let output = '';
        let errorOutput = '';

        child.stdout.on('data', (data) => {
            const text = data.toString();
            output += text;
            console.log('Update output:', text);
        });

        child.stderr.on('data', (data) => {
            const text = data.toString();
            errorOutput += text;
            console.error('Update error:', text);
        });

        child.on('close', (code) => {
            if (code === 0) {
                res.json({
                    success: true,
                    output: output || 'Update completed successfully',
                    message: 'Update completed. Please restart the server to apply changes.'
                });
            } else {
                res.status(500).json({
                    success: false,
                    error: 'Update command failed',
                    output: output,
                    errorOutput: errorOutput
                });
            }
        });

        child.on('error', (error) => {
            console.error('Update process error:', error);
            res.status(500).json({
                success: false,
                error: error.message
            });
        });

    } catch (error) {
        console.error('System update error:', error);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

const expandWorkspacePath = (inputPath) => {
    if (!inputPath) return inputPath;
    if (inputPath === '~') {
        return WORKSPACES_ROOT;
    }
    if (inputPath.startsWith('~/') || inputPath.startsWith('~\\')) {
        return path.join(WORKSPACES_ROOT, inputPath.slice(2));
    }
    return inputPath;
};

// Browse filesystem endpoint for project suggestions - uses existing getFileTree
app.get('/api/browse-filesystem', authenticateToken, async (req, res) => {
    try {
        const { path: dirPath } = req.query;

        console.log('[API] Browse filesystem request for path:', dirPath);
        console.log('[API] WORKSPACES_ROOT is:', WORKSPACES_ROOT);
        // Default to home directory if no path provided
        const defaultRoot = WORKSPACES_ROOT;
        let targetPath = dirPath ? expandWorkspacePath(dirPath) : defaultRoot;

        // Resolve and normalize the path
        targetPath = path.resolve(targetPath);

        // Allow any browsable path except system-critical directories
        const validation = await validateWorkspacePath(targetPath);
        if (!validation.valid) {
            return res.status(403).json({ error: validation.error });
        }
        const resolvedPath = validation.resolvedPath || targetPath;

        // Security check - ensure path is accessible
        try {
            await fs.promises.access(resolvedPath);
            const stats = await fs.promises.stat(resolvedPath);

            if (!stats.isDirectory()) {
                return res.status(400).json({ error: 'Path is not a directory' });
            }
        } catch (err) {
            return res.status(404).json({ error: 'Directory not accessible' });
        }

        // Use existing getFileTree function with shallow depth (only direct children)
        const fileTree = await getFileTree(resolvedPath, 1, 0, false); // maxDepth=1, showHidden=false

        // Filter only directories and format for suggestions
        const directories = fileTree
            .filter(item => item.type === 'directory')
            .map(item => ({
                path: item.path,
                name: item.name,
                type: 'directory'
            }))
            .sort((a, b) => {
                const aHidden = a.name.startsWith('.');
                const bHidden = b.name.startsWith('.');
                if (aHidden && !bHidden) return 1;
                if (!aHidden && bHidden) return -1;
                return a.name.localeCompare(b.name);
            });

        // Add common directories if browsing home directory
        const suggestions = [];
        let resolvedWorkspaceRoot = defaultRoot;
        try {
            resolvedWorkspaceRoot = await fsPromises.realpath(defaultRoot);
        } catch (error) {
            // Use default root as-is if realpath fails
        }
        if (resolvedPath === resolvedWorkspaceRoot) {
            const commonDirs = ['Desktop', 'Documents', 'Projects', 'Development', 'Dev', 'Code', 'workspace'];
            const existingCommon = directories.filter(dir => commonDirs.includes(dir.name));
            const otherDirs = directories.filter(dir => !commonDirs.includes(dir.name));

            suggestions.push(...existingCommon, ...otherDirs);
        } else {
            suggestions.push(...directories);
        }

        res.json({
            path: resolvedPath,
            suggestions: suggestions
        });

    } catch (error) {
        console.error('Error browsing filesystem:', error);
        res.status(500).json({ error: 'Failed to browse filesystem' });
    }
});

app.post('/api/create-folder', authenticateToken, async (req, res) => {
    try {
        const { path: folderPath } = req.body;
        if (!folderPath) {
            return res.status(400).json({ error: 'Path is required' });
        }
        const expandedPath = expandWorkspacePath(folderPath);
        const resolvedInput = path.resolve(expandedPath);
        const validation = await validateWorkspacePath(resolvedInput);
        if (!validation.valid) {
            return res.status(403).json({ error: validation.error });
        }
        const targetPath = validation.resolvedPath || resolvedInput;
        const parentDir = path.dirname(targetPath);
        try {
            await fs.promises.access(parentDir);
        } catch (err) {
            return res.status(404).json({ error: 'Parent directory does not exist' });
        }
        try {
            await fs.promises.access(targetPath);
            return res.status(409).json({ error: 'Folder already exists' });
        } catch (err) {
            // Folder doesn't exist, which is what we want
        }
        try {
            await fs.promises.mkdir(targetPath, { recursive: false });
            res.json({ success: true, path: targetPath });
        } catch (mkdirError) {
            if (mkdirError.code === 'EEXIST') {
                return res.status(409).json({ error: 'Folder already exists' });
            }
            throw mkdirError;
        }
    } catch (error) {
        console.error('Error creating folder:', error);
        res.status(500).json({ error: 'Failed to create folder' });
    }
});

// Read file content endpoint
app.get('/api/projects/:projectId/file', authenticateToken, async (req, res) => {
    try {
        const { projectId } = req.params;
        const { filePath } = req.query;


        // Security: ensure the requested path is inside the project root
        if (!filePath) {
            return res.status(400).json({ error: 'Invalid file path' });
        }

        // Resolve the absolute project root via the DB-backed helper; the
        // caller passes the DB-assigned `projectId`, not a folder name.
        const projectRoot = await projectsDb.getProjectPathById(projectId);
        if (!projectRoot) {
            return res.status(404).json({ error: 'Project not found' });
        }

        // Handle both absolute and relative paths
        const resolved = path.isAbsolute(filePath)
            ? path.resolve(filePath)
            : path.resolve(projectRoot, filePath);
        const normalizedRoot = path.resolve(projectRoot) + path.sep;
        if (!resolved.startsWith(normalizedRoot)) {
            return res.status(403).json({ error: 'Path must be under project root' });
        }

        const content = await fsPromises.readFile(resolved, 'utf8');
        res.json({ content, path: resolved });
    } catch (error) {
        console.error('Error reading file:', error);
        if (error.code === 'ENOENT') {
            res.status(404).json({ error: 'File not found' });
        } else if (error.code === 'EACCES') {
            res.status(403).json({ error: 'Permission denied' });
        } else {
            res.status(500).json({ error: error.message });
        }
    }
});

// Serve raw file bytes for previews and downloads.
app.get('/api/projects/:projectId/files/content', authenticateToken, async (req, res) => {
    try {
        const { projectId } = req.params;
        const { path: filePath } = req.query;


        // Security: ensure the requested path is inside the project root
        if (!filePath) {
            return res.status(400).json({ error: 'Invalid file path' });
        }

        // Projects are now addressed by DB `projectId`, resolved to their path here.
        const projectRoot = await projectsDb.getProjectPathById(projectId);
        if (!projectRoot) {
            return res.status(404).json({ error: 'Project not found' });
        }

        // Match the text reader endpoint so callers can pass either project-relative
        // or absolute paths without changing how the bytes are served.
        const resolved = path.isAbsolute(filePath)
            ? path.resolve(filePath)
            : path.resolve(projectRoot, filePath);
        const normalizedRoot = path.resolve(projectRoot) + path.sep;
        if (!resolved.startsWith(normalizedRoot)) {
            return res.status(403).json({ error: 'Path must be under project root' });
        }

        // Check if file exists
        try {
            await fsPromises.access(resolved);
        } catch (error) {
            return res.status(404).json({ error: 'File not found' });
        }

        // Get file extension and set appropriate content type
        const mimeType = mime.lookup(resolved) || 'application/octet-stream';
        res.setHeader('Content-Type', mimeType);

        // Stream the file
        const fileStream = fs.createReadStream(resolved);
        fileStream.pipe(res);

        fileStream.on('error', (error) => {
            console.error('Error streaming file:', error);
            if (!res.headersSent) {
                res.status(500).json({ error: 'Error reading file' });
            }
        });

    } catch (error) {
        console.error('Error serving binary file:', error);
        if (!res.headersSent) {
            res.status(500).json({ error: error.message });
        }
    }
});

// Save file content endpoint
app.put('/api/projects/:projectId/file', authenticateToken, async (req, res) => {
    try {
        const { projectId } = req.params;
        const { filePath, content } = req.body;


        // Security: ensure the requested path is inside the project root
        if (!filePath) {
            return res.status(400).json({ error: 'Invalid file path' });
        }

        if (content === undefined) {
            return res.status(400).json({ error: 'Content is required' });
        }

        // Projects are now addressed by DB `projectId`, resolved to their path here.
        const projectRoot = await projectsDb.getProjectPathById(projectId);
        if (!projectRoot) {
            return res.status(404).json({ error: 'Project not found' });
        }

        // Handle both absolute and relative paths
        const resolved = path.isAbsolute(filePath)
            ? path.resolve(filePath)
            : path.resolve(projectRoot, filePath);
        const normalizedRoot = path.resolve(projectRoot) + path.sep;
        if (!resolved.startsWith(normalizedRoot)) {
            return res.status(403).json({ error: 'Path must be under project root' });
        }

        // Write the new content
        await fsPromises.writeFile(resolved, content, 'utf8');

        res.json({
            success: true,
            path: resolved,
            message: 'File saved successfully'
        });
    } catch (error) {
        console.error('Error saving file:', error);
        if (error.code === 'ENOENT') {
            res.status(404).json({ error: 'File or directory not found' });
        } else if (error.code === 'EACCES') {
            res.status(403).json({ error: 'Permission denied' });
        } else {
            res.status(500).json({ error: error.message });
        }
    }
});

app.get('/api/projects/:projectId/files', authenticateToken, async (req, res) => {
    try {

        // Using fsPromises from import

        // Resolve the project's absolute path through the DB (projectId is the
        // primary key of the `projects` table after the identifier migration).
        const actualPath = await projectsDb.getProjectPathById(req.params.projectId);
        if (!actualPath) {
            return res.status(404).json({ error: 'Project not found' });
        }

        // Check if path exists
        try {
            await fsPromises.access(actualPath);
        } catch (e) {
            return res.status(404).json({ error: `Project path not found: ${actualPath}` });
        }

        // dir query：省略 / '.' / '' = 项目根；否则相对项目根的子目录
        const dir = typeof req.query.dir === 'string' ? req.query.dir : '';
        const targetPath = dir === '' || dir === '.'
            ? actualPath
            : path.resolve(actualPath, dir);

        // 路径穿越校验：targetPath 必须在 actualPath 内（含本身）
        const relative = path.relative(actualPath, targetPath);
        if (relative.startsWith('..') || path.isAbsolute(relative)) {
            return res.status(400).json({ error: 'Invalid directory path' });
        }

        const t0 = performance.now();
        // 严格单层扫描（maxDepth=0）：currentDepth < maxDepth 即 0<0=false，不递归，目录项无 children
        const files = await getFileTree(targetPath, 0, 0, true);
        console.log(`[files] scan dir="${dir || '.'}" took ${Math.round(performance.now() - t0)}ms (${files.length} entries)`);
        res.json(files);
    } catch (error) {
        console.error('[ERROR] File tree error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// REQ-047 — Markdown 文件树(递归,白名单 .md/.markdown/.txt)。
// 给侧边栏 Markdown 编辑面板浏览用。与 /files(单层,全类型)互补。
app.get('/api/projects/:projectId/markdown-files', authenticateToken, async (req, res) => {
    try {
        const projectRoot = await projectsDb.getProjectPathById(req.params.projectId);
        if (!projectRoot) {
            return res.status(404).json({ error: 'Project not found' });
        }

        try {
            await fsPromises.access(projectRoot);
        } catch {
            return res.status(404).json({ error: `Project path not found: ${projectRoot}` });
        }

        // realpath 防符号链接越界:解析后必须仍在项目根 realpath 内。
        const realRoot = await fsPromises.realpath(projectRoot);
        const tree = await scanMarkdownTree(realRoot, realRoot, 0);
        res.json(tree);
    } catch (error) {
        console.error('[ERROR] markdown-files scan:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// REQ-047 递归扫描 .md/.markdown/.txt 文件树(实现见 server/utils/markdownTree.js)。
import { scanMarkdownTree } from './utils/markdownTree.js';

// ============================================================================
// FILE OPERATIONS API ENDPOINTS
// ============================================================================

/**
 * Validate that a path is within the project root
 * @param {string} projectRoot - The project root path
 * @param {string} targetPath - The path to validate
 * @returns {{ valid: boolean, resolved?: string, error?: string }}
 */
function validatePathInProject(projectRoot, targetPath) {
    const resolved = path.isAbsolute(targetPath)
        ? path.resolve(targetPath)
        : path.resolve(projectRoot, targetPath);
    const normalizedRoot = path.resolve(projectRoot) + path.sep;
    if (!resolved.startsWith(normalizedRoot)) {
        return { valid: false, error: 'Path must be under project root' };
    }
    return { valid: true, resolved };
}

/**
 * Validate filename - check for invalid characters
 * @param {string} name - The filename to validate
 * @returns {{ valid: boolean, error?: string }}
 */
function validateFilename(name) {
    if (!name || !name.trim()) {
        return { valid: false, error: 'Filename cannot be empty' };
    }
    // Check for invalid characters (Windows + Unix)
    const invalidChars = /[<>:"/\\|?*\x00-\x1f]/;
    if (invalidChars.test(name)) {
        return { valid: false, error: 'Filename contains invalid characters' };
    }
    // Check for reserved names (Windows)
    const reserved = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
    if (reserved.test(name)) {
        return { valid: false, error: 'Filename is a reserved name' };
    }
    // Check for dots only
    if (/^\.+$/.test(name)) {
        return { valid: false, error: 'Filename cannot be only dots' };
    }
    return { valid: true };
}

// POST /api/projects/:projectId/files/create - Create new file or directory
app.post('/api/projects/:projectId/files/create', authenticateToken, async (req, res) => {
    try {
        const { projectId } = req.params;
        const { path: parentPath, type, name } = req.body;

        // Validate input
        if (!name || !type) {
            return res.status(400).json({ error: 'Name and type are required' });
        }

        if (!['file', 'directory'].includes(type)) {
            return res.status(400).json({ error: 'Type must be "file" or "directory"' });
        }

        const nameValidation = validateFilename(name);
        if (!nameValidation.valid) {
            return res.status(400).json({ error: nameValidation.error });
        }

        // Resolve the project directory through the DB using the new projectId.
        const projectRoot = await projectsDb.getProjectPathById(projectId);
        if (!projectRoot) {
            return res.status(404).json({ error: 'Project not found' });
        }

        // Build and validate target path
        const targetDir = parentPath || '';
        const targetPath = targetDir ? path.join(targetDir, name) : name;
        const validation = validatePathInProject(projectRoot, targetPath);
        if (!validation.valid) {
            return res.status(403).json({ error: validation.error });
        }

        const resolvedPath = validation.resolved;

        // Check if already exists
        try {
            await fsPromises.access(resolvedPath);
            return res.status(409).json({ error: `${type === 'file' ? 'File' : 'Directory'} already exists` });
        } catch {
            // Doesn't exist, which is what we want
        }

        // Create file or directory
        if (type === 'directory') {
            await fsPromises.mkdir(resolvedPath, { recursive: false });
        } else {
            // Ensure parent directory exists
            const parentDir = path.dirname(resolvedPath);
            try {
                await fsPromises.access(parentDir);
            } catch {
                await fsPromises.mkdir(parentDir, { recursive: true });
            }
            await fsPromises.writeFile(resolvedPath, '', 'utf8');
        }

        res.json({
            success: true,
            path: resolvedPath,
            name,
            type,
            message: `${type === 'file' ? 'File' : 'Directory'} created successfully`
        });
    } catch (error) {
        console.error('Error creating file/directory:', error);
        if (error.code === 'EACCES') {
            res.status(403).json({ error: 'Permission denied' });
        } else if (error.code === 'ENOENT') {
            res.status(404).json({ error: 'Parent directory not found' });
        } else {
            res.status(500).json({ error: error.message });
        }
    }
});

// PUT /api/projects/:projectId/files/rename - Rename file or directory
app.put('/api/projects/:projectId/files/rename', authenticateToken, async (req, res) => {
    try {
        const { projectId } = req.params;
        const { oldPath, newName } = req.body;

        // Validate input
        if (!oldPath || !newName) {
            return res.status(400).json({ error: 'oldPath and newName are required' });
        }

        const nameValidation = validateFilename(newName);
        if (!nameValidation.valid) {
            return res.status(400).json({ error: nameValidation.error });
        }

        // Resolve the project directory through the DB using the new projectId.
        const projectRoot = await projectsDb.getProjectPathById(projectId);
        if (!projectRoot) {
            return res.status(404).json({ error: 'Project not found' });
        }

        // Validate old path
        const oldValidation = validatePathInProject(projectRoot, oldPath);
        if (!oldValidation.valid) {
            return res.status(403).json({ error: oldValidation.error });
        }

        const resolvedOldPath = oldValidation.resolved;

        // Check if old path exists
        try {
            await fsPromises.access(resolvedOldPath);
        } catch {
            return res.status(404).json({ error: 'File or directory not found' });
        }

        // Build and validate new path
        const parentDir = path.dirname(resolvedOldPath);
        const resolvedNewPath = path.join(parentDir, newName);
        const newValidation = validatePathInProject(projectRoot, resolvedNewPath);
        if (!newValidation.valid) {
            return res.status(403).json({ error: newValidation.error });
        }

        // Check if new path already exists
        try {
            await fsPromises.access(resolvedNewPath);
            return res.status(409).json({ error: 'A file or directory with this name already exists' });
        } catch {
            // Doesn't exist, which is what we want
        }

        // Rename
        await fsPromises.rename(resolvedOldPath, resolvedNewPath);

        res.json({
            success: true,
            oldPath: resolvedOldPath,
            newPath: resolvedNewPath,
            newName,
            message: 'Renamed successfully'
        });
    } catch (error) {
        console.error('Error renaming file/directory:', error);
        if (error.code === 'EACCES') {
            res.status(403).json({ error: 'Permission denied' });
        } else if (error.code === 'ENOENT') {
            res.status(404).json({ error: 'File or directory not found' });
        } else if (error.code === 'EXDEV') {
            res.status(400).json({ error: 'Cannot move across different filesystems' });
        } else {
            res.status(500).json({ error: error.message });
        }
    }
});

// DELETE /api/projects/:projectId/files - Delete file or directory
app.delete('/api/projects/:projectId/files', authenticateToken, async (req, res) => {
    try {
        const { projectId } = req.params;
        const { path: targetPath, type } = req.body;

        // Validate input
        if (!targetPath) {
            return res.status(400).json({ error: 'Path is required' });
        }

        // Resolve the project directory through the DB using the new projectId.
        const projectRoot = await projectsDb.getProjectPathById(projectId);
        if (!projectRoot) {
            return res.status(404).json({ error: 'Project not found' });
        }

        // Validate path
        const validation = validatePathInProject(projectRoot, targetPath);
        if (!validation.valid) {
            return res.status(403).json({ error: validation.error });
        }

        const resolvedPath = validation.resolved;

        // Check if path exists and get stats
        let stats;
        try {
            stats = await fsPromises.stat(resolvedPath);
        } catch {
            return res.status(404).json({ error: 'File or directory not found' });
        }

        // Prevent deleting the project root itself
        if (resolvedPath === path.resolve(projectRoot)) {
            return res.status(403).json({ error: 'Cannot delete project root directory' });
        }

        // Delete based on type
        if (stats.isDirectory()) {
            await fsPromises.rm(resolvedPath, { recursive: true, force: true });
        } else {
            await fsPromises.unlink(resolvedPath);
        }

        res.json({
            success: true,
            path: resolvedPath,
            type: stats.isDirectory() ? 'directory' : 'file',
            message: 'Deleted successfully'
        });
    } catch (error) {
        console.error('Error deleting file/directory:', error);
        if (error.code === 'EACCES') {
            res.status(403).json({ error: 'Permission denied' });
        } else if (error.code === 'ENOENT') {
            res.status(404).json({ error: 'File or directory not found' });
        } else if (error.code === 'ENOTEMPTY') {
            res.status(400).json({ error: 'Directory is not empty' });
        } else {
            res.status(500).json({ error: error.message });
        }
    }
});

// POST /api/projects/:projectId/files/upload - Upload files
// Dynamic import of multer for file uploads
const uploadFilesHandler = async (req, res) => {
    // Dynamic import of multer
    const multer = (await import('multer')).default;

    const uploadMiddleware = multer({
        storage: multer.diskStorage({
            destination: (req, file, cb) => {
                cb(null, os.tmpdir());
            },
            filename: (req, file, cb) => {
                // Use a unique temp name, but preserve original name in file.originalname
                // Note: file.originalname may contain path separators for folder uploads
                const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
                // For temp file, just use a safe unique name without the path
                cb(null, `upload-${uniqueSuffix}`);
            }
        }),
        limits: {
            fileSize: MAX_FILE_UPLOAD_SIZE_BYTES,
            files: MAX_FILE_UPLOAD_COUNT
        }
    });

    // Use multer middleware
    uploadMiddleware.array('files', MAX_FILE_UPLOAD_COUNT)(req, res, async (err) => {
        if (err) {
            console.error('Multer error:', err);
            if (err.code === 'LIMIT_FILE_SIZE') {
                return res.status(400).json({ error: `File too large. Maximum size is ${MAX_FILE_UPLOAD_SIZE_MB}MB.` });
            }
            if (err.code === 'LIMIT_FILE_COUNT') {
                return res.status(400).json({ error: `Too many files. Maximum is ${MAX_FILE_UPLOAD_COUNT} files.` });
            }
            return res.status(500).json({ error: err.message });
        }

        try {
            const { projectId } = req.params;
            const { targetPath, relativePaths, requestedFileCount: requestedFileCountRaw } = req.body;

            // Parse relative paths if provided (for folder uploads)
            let filePaths = [];
            if (relativePaths) {
                try {
                    filePaths = JSON.parse(relativePaths);
                } catch (e) {
                    console.log('[DEBUG] Failed to parse relativePaths:', relativePaths);
                }
            }

            console.log('[DEBUG] File upload request:', {
                projectId,
                targetPath: JSON.stringify(targetPath),
                targetPathType: typeof targetPath,
                filesCount: req.files?.length,
                relativePaths: filePaths
            });

            if (!req.files || req.files.length === 0) {
                return res.status(400).json({ error: 'No files provided' });
            }

            const parsedRequestedFileCount = Number.parseInt(requestedFileCountRaw, 10);
            const requestedFileCount = Number.isFinite(parsedRequestedFileCount) && parsedRequestedFileCount > 0
                ? parsedRequestedFileCount
                : req.files.length;

            // Resolve the project directory through the DB using the new projectId.
            const projectRoot = await projectsDb.getProjectPathById(projectId);
            if (!projectRoot) {
                return res.status(404).json({ error: 'Project not found' });
            }

            console.log('[DEBUG] Project root:', projectRoot);

            // Validate and resolve target path
            // If targetPath is empty or '.', use project root directly
            const targetDir = targetPath || '';
            let resolvedTargetDir;

            console.log('[DEBUG] Target dir:', JSON.stringify(targetDir));

            if (!targetDir || targetDir === '.' || targetDir === './') {
                // Empty path means upload to project root
                resolvedTargetDir = path.resolve(projectRoot);
                console.log('[DEBUG] Using project root as target:', resolvedTargetDir);
            } else {
                const validation = validatePathInProject(projectRoot, targetDir);
                if (!validation.valid) {
                    console.log('[DEBUG] Path validation failed:', validation.error);
                    return res.status(403).json({ error: validation.error });
                }
                resolvedTargetDir = validation.resolved;
                console.log('[DEBUG] Resolved target dir:', resolvedTargetDir);
            }

            // Ensure target directory exists
            try {
                await fsPromises.access(resolvedTargetDir);
            } catch {
                await fsPromises.mkdir(resolvedTargetDir, { recursive: true });
            }

            // Move uploaded files from temp to target directory
            const uploadedFiles = [];
            console.log('[DEBUG] Processing files:', req.files.map(f => ({ originalname: f.originalname, path: f.path })));
            for (let i = 0; i < req.files.length; i++) {
                const file = req.files[i];
                // Use relative path if provided (for folder uploads), otherwise use originalname
                const fileName = (filePaths && filePaths[i]) ? filePaths[i] : file.originalname;
                console.log('[DEBUG] Processing file:', fileName, '(originalname:', file.originalname + ')');
                const destPath = path.join(resolvedTargetDir, fileName);

                // Validate destination path
                const destValidation = validatePathInProject(projectRoot, destPath);
                if (!destValidation.valid) {
                    console.log('[DEBUG] Destination validation failed for:', destPath);
                    // Clean up temp file
                    await fsPromises.unlink(file.path).catch(() => {});
                    continue;
                }

                // Ensure parent directory exists (for nested files from folder upload)
                const parentDir = path.dirname(destPath);
                try {
                    await fsPromises.access(parentDir);
                } catch {
                    await fsPromises.mkdir(parentDir, { recursive: true });
                }

                // Move file (copy + unlink to handle cross-device scenarios)
                await fsPromises.copyFile(file.path, destPath);
                await fsPromises.unlink(file.path);

                uploadedFiles.push({
                    name: fileName,
                    path: destPath,
                    size: file.size,
                    mimeType: file.mimetype
                });
            }

            res.json({
                success: true,
                files: uploadedFiles,
                uploadedCount: uploadedFiles.length,
                requestedFileCount,
                targetPath: resolvedTargetDir,
                message: `Uploaded ${uploadedFiles.length} ${uploadedFiles.length === 1 ? 'file' : 'files'} successfully`
            });
        } catch (error) {
            console.error('Error uploading files:', error);
            // Clean up any remaining temp files
            if (req.files) {
                for (const file of req.files) {
                    await fsPromises.unlink(file.path).catch(() => {});
                }
            }
            if (error.code === 'EACCES') {
                res.status(403).json({ error: 'Permission denied' });
            } else {
                res.status(500).json({ error: error.message });
            }
        }
    });
};

app.post('/api/projects/:projectId/files/upload', authenticateToken, uploadFilesHandler);

// Image upload endpoint. Accepts the DB-assigned `projectId` (not a folder name)
// but the current implementation doesn't need to touch the project directory,
// so we just leave the param rename for consistency with the rest of the API.
app.post('/api/projects/:projectId/upload-images', authenticateToken, async (req, res) => {
    try {
        const multer = (await import('multer')).default;
        const path = (await import('path')).default;
        const fs = (await import('fs')).promises;
        const os = (await import('os')).default;

        // REQ-060 走查：万向文件上传——任意格式（图片 5MB、其它 50MB，共 5 个）。
        // 非图片同样转 base64 data URL 走 handleImages 落临时文件，
        // agent 经 prompt 中的路径直接读取。
        const storage = multer.diskStorage({
            destination: async (req, file, cb) => {
                const uploadDir = path.join(os.tmpdir(), 'claude-ui-uploads', String(req.user.id));
                await fs.mkdir(uploadDir, { recursive: true });
                cb(null, uploadDir);
            },
            filename: (req, file, cb) => {
                const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
                const sanitizedName = file.originalname.replace(/[^a-zA-Z0-9.-]/g, '_');
                cb(null, uniqueSuffix + '-' + sanitizedName);
            }
        });

        const fileFilter = (req, file, cb) => {
            // 拒绝可执行与脚本类（安全底线）；其余格式放行
            const blocked = ['.exe', '.bat', '.cmd', '.sh', '.ps1', '.msi', '.com', '.scr', '.vbs', '.dll'];
            const ext = path.extname(file.originalname || '').toLowerCase();
            if (blocked.includes(ext)) {
                cb(new Error('Executable and script files are not allowed.'));
            } else {
                cb(null, true);
            }
        };

        const upload = multer({
            storage,
            fileFilter,
            limits: {
                fileSize: 50 * 1024 * 1024, // 图片 5MB 由前端限制；其它格式 50MB
                files: 5
            }
        });

        // Handle multipart form data
        upload.array('images', 5)(req, res, async (err) => {
            if (err) {
                return res.status(400).json({ error: err.message });
            }

            if (!req.files || req.files.length === 0) {
                return res.status(400).json({ error: 'No files provided' });
            }

            try {
                // Process uploaded images
                const processedImages = await Promise.all(
                    req.files.map(async (file) => {
                        // Read file and convert to base64
                        const buffer = await fs.readFile(file.path);
                        const base64 = buffer.toString('base64');
                        const mimeType = file.mimetype;

                        // Clean up temp file immediately
                        await fs.unlink(file.path);

                        return {
                            name: file.originalname,
                            data: `data:${mimeType};base64,${base64}`,
                            size: file.size,
                            mimeType: mimeType
                        };
                    })
                );

                res.json({ images: processedImages });
            } catch (error) {
                console.error('Error processing images:', error);
                // Clean up any remaining files
                await Promise.all(req.files.map(f => fs.unlink(f.path).catch(() => { })));
                res.status(500).json({ error: 'Failed to process images' });
            }
        });
    } catch (error) {
        console.error('Error in image upload endpoint:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get token usage for a specific session. `projectId` is the DB primary key;
// the Claude branch below resolves it to an absolute path via the DB.
app.get('/api/projects/:projectId/sessions/:sessionId/token-usage', authenticateToken, async (req, res) => {
    try {
        const { projectId, sessionId } = req.params;
        const homeDir = os.homedir();

        // Allow only safe characters in sessionId
        const safeSessionId = String(sessionId).replace(/[^a-zA-Z0-9._-]/g, '');
        if (!safeSessionId || safeSessionId !== String(sessionId)) {
            return res.status(400).json({ error: 'Invalid sessionId' });
        }

        // Provider artifacts on disk (JSONL file names, OpenCode sqlite rows)
        // are keyed by the provider-native session id, while the caller sends
        // the app-facing id. Resolve provider and id mapping from the indexed
        // session row so the frontend does not choose provider-specific paths.
        const sessionRow = sessionsDb.getSessionById(safeSessionId);
        if (!sessionRow) {
            return res.status(404).json({ error: 'Session not found', sessionId: safeSessionId });
        }

        const provider = sessionRow.provider || 'claude';
        const providerNativeSessionId = sessionRow?.provider_session_id || safeSessionId;

        // Handle Cursor sessions - they use SQLite and don't have token usage info
        if (provider === 'cursor') {
            return res.json({
                used: 0,
                total: 0,
                inputTokens: 0,
                outputTokens: 0,
                breakdown: { input: 0, output: 0 },
                unsupported: true,
                message: 'Token usage tracking not available for Cursor sessions'
            });
        }

        if (provider === 'gemini') {
            const session = sessionsDb.getSessionById(safeSessionId);
            const sessionFilePath = session?.jsonl_path;
            if (!sessionFilePath) {
                return res.json({
                    used: 0,
                    inputTokens: 0,
                    outputTokens: 0,
                    breakdown: { input: 0, output: 0 },
                    unsupported: true,
                    message: 'Token usage tracking not available for this Gemini session'
                });
            }

            let fileContent;
            try {
                fileContent = await fsPromises.readFile(sessionFilePath, 'utf8');
            } catch (error) {
                if (error.code === 'ENOENT') {
                    return res.status(404).json({ error: 'Session file not found', path: sessionFilePath });
                }
                throw error;
            }

            const lines = fileContent.trim().split('\n');
            let inputTokens = 0;
            let outputTokens = 0;
            let totalTokens = 0;

            for (let i = lines.length - 1; i >= 0; i--) {
                try {
                    const entry = JSON.parse(lines[i]);
                    if (!entry.tokens || typeof entry.tokens !== 'object') {
                        continue;
                    }

                    inputTokens = Number(entry.tokens.input || 0);
                    outputTokens = Number(entry.tokens.output || 0);
                    totalTokens = Number(entry.tokens.total || inputTokens + outputTokens || 0);
                    break;
                } catch {
                    continue;
                }
            }

            return res.json({
                used: totalTokens,
                inputTokens,
                outputTokens,
                breakdown: {
                    input: inputTokens,
                    output: outputTokens
                }
            });
        }

        if (provider === 'opencode') {
            const dbPath = getOpenCodeDatabasePath();
            if (!fs.existsSync(dbPath)) {
                return res.status(404).json({ error: 'OpenCode database not found' });
            }

            const db = new Database(dbPath, { readonly: true, fileMustExist: true });
            try {
                const columns = db.prepare('PRAGMA table_info(session)').all();
                const columnNames = new Set(columns.map((column) => column.name));
                const requiredColumns = ['tokens_input', 'tokens_output', 'tokens_reasoning', 'tokens_cache_read', 'tokens_cache_write'];
                if (!requiredColumns.every((column) => columnNames.has(column))) {
                    return res.json({
                        used: 0,
                        inputTokens: 0,
                        outputTokens: 0,
                        breakdown: { input: 0, output: 0 },
                        unsupported: true,
                        message: 'Token usage tracking is not available in this OpenCode database schema'
                    });
                }

                const row = db.prepare(`
                    SELECT
                        tokens_input AS inputTokens,
                        tokens_output AS outputTokens,
                        tokens_reasoning AS reasoningTokens,
                        tokens_cache_read AS cacheReadTokens,
                        tokens_cache_write AS cacheWriteTokens
                    FROM session
                    WHERE id = ?
                `).get(providerNativeSessionId);

                if (!row) {
                    return res.status(404).json({ error: 'OpenCode session not found', sessionId: safeSessionId });
                }

                const inputTokens = Number(row.inputTokens || 0) + Number(row.cacheReadTokens || 0);
                const outputTokens = Number(row.outputTokens || 0);
                const totalUsed = Number(row.inputTokens || 0)
                    + outputTokens
                    + Number(row.reasoningTokens || 0)
                    + Number(row.cacheReadTokens || 0)
                    + Number(row.cacheWriteTokens || 0);

                return res.json({
                    used: totalUsed,
                    inputTokens,
                    outputTokens,
                    breakdown: {
                        input: inputTokens,
                        output: outputTokens
                    }
                });
            } finally {
                db.close();
            }
        }

        // Handle Codex sessions
        if (provider === 'codex') {
            const codexSessionsDir = path.join(homeDir, '.codex', 'sessions');

            // Find the session file by searching for the session ID
            const findSessionFile = async (dir) => {
                try {
                    const entries = await fsPromises.readdir(dir, { withFileTypes: true });
                    for (const entry of entries) {
                        const fullPath = path.join(dir, entry.name);
                        if (entry.isDirectory()) {
                            const found = await findSessionFile(fullPath);
                            if (found) return found;
                        } else if (entry.name.includes(providerNativeSessionId) && entry.name.endsWith('.jsonl')) {
                            return fullPath;
                        }
                    }
                } catch (error) {
                    // Skip directories we can't read
                }
                return null;
            };

            const sessionFilePath = await findSessionFile(codexSessionsDir);

            if (!sessionFilePath) {
                return res.status(404).json({ error: 'Codex session file not found', sessionId: safeSessionId });
            }

            // Read and parse the Codex JSONL file
            let fileContent;
            try {
                fileContent = await fsPromises.readFile(sessionFilePath, 'utf8');
            } catch (error) {
                if (error.code === 'ENOENT') {
                    return res.status(404).json({ error: 'Session file not found', path: sessionFilePath });
                }
                throw error;
            }
            const lines = fileContent.trim().split('\n');
            let inputTokens = 0;
            let outputTokens = 0;
            let totalTokens = 0;
            let contextWindow = 200000; // Default for Codex/OpenAI

            // Find the latest token_count event with info (scan from end)
            for (let i = lines.length - 1; i >= 0; i--) {
                try {
                    const entry = JSON.parse(lines[i]);

                    // Codex stores token info in event_msg with type: "token_count"
                    if (entry.type === 'event_msg' && entry.payload?.type === 'token_count' && entry.payload?.info) {
                        const tokenInfo = entry.payload.info;
                        if (tokenInfo.total_token_usage) {
                            inputTokens = tokenInfo.total_token_usage.input_tokens || 0;
                            outputTokens = tokenInfo.total_token_usage.output_tokens || 0;
                            totalTokens = tokenInfo.total_token_usage.total_tokens || inputTokens + outputTokens;
                        }
                        if (tokenInfo.model_context_window) {
                            contextWindow = tokenInfo.model_context_window;
                        }
                        break; // Stop after finding the latest token count
                    }
                } catch (parseError) {
                    // Skip lines that can't be parsed
                    continue;
                }
            }

            return res.json({
                used: totalTokens,
                total: contextWindow,
                inputTokens,
                outputTokens,
                breakdown: {
                    input: inputTokens,
                    output: outputTokens
                }
            });
        }

        // Handle Claude sessions (default)
        // Resolve the project path through the DB using the caller-supplied
        // `projectId`. Legacy code here called extractProjectDirectory with a
        // folder-encoded project name; the migration centralizes that lookup
        // in the projects table.
        const projectPath = await projectsDb.getProjectPathById(projectId);
        if (!projectPath) {
            return res.status(404).json({ error: 'Project not found' });
        }

        // Construct the JSONL file path
        // Claude stores session files in ~/.claude/projects/[encoded-project-path]/[session-id].jsonl
        // The encoding replaces any non-alphanumeric character (except -) with -
        const encodedPath = projectPath.replace(/[^a-zA-Z0-9-]/g, '-');
        const projectDir = path.join(homeDir, '.claude', 'projects', encodedPath);

        // Prefer the indexed transcript path (already produced by the trusted
        // session synchronizer); fall back to the conventional location
        // derived from the provider-native session id.
        let jsonlPath = sessionRow?.jsonl_path;
        if (!jsonlPath) {
            jsonlPath = path.join(projectDir, `${providerNativeSessionId}.jsonl`);

            // Constrain the constructed path to projectDir (the id is
            // caller-influenced in this fallback branch).
            const rel = path.relative(path.resolve(projectDir), path.resolve(jsonlPath));
            if (rel.startsWith('..') || path.isAbsolute(rel)) {
                return res.status(400).json({ error: 'Invalid path' });
            }
        }

        // Read and parse the JSONL file
        let fileContent;
        try {
            fileContent = await fsPromises.readFile(jsonlPath, 'utf8');
        } catch (error) {
            if (error.code === 'ENOENT') {
                return res.status(404).json({ error: 'Session file not found', path: jsonlPath });
            }
            throw error; // Re-throw other errors to be caught by outer try-catch
        }
        const lines = fileContent.trim().split('\n');

        const parsedContextWindow = parseInt(process.env.CONTEXT_WINDOW, 10);
        const contextWindow = Number.isFinite(parsedContextWindow) ? parsedContextWindow : 160000;
        let inputTokens = 0;
        let outputTokens = 0;
        let cacheReadTokens = 0;
        let cacheCreationTokens = 0;

        // Find the latest assistant message with usage data (scan from end)
        for (let i = lines.length - 1; i >= 0; i--) {
            try {
                const entry = JSON.parse(lines[i]);

                // Only count assistant messages which have usage data
                if (entry.type === 'assistant' && entry.message?.usage) {
                    const usage = entry.message.usage;

                    // Use token counts from latest assistant message only
                    const directInputTokens = readUsageNumber(usage.input_tokens ?? usage.inputTokens);
                    cacheReadTokens = readUsageNumber(usage.cache_read_input_tokens ?? usage.cacheReadInputTokens ?? usage.cacheReadTokens);
                    cacheCreationTokens = readUsageNumber(usage.cache_creation_input_tokens ?? usage.cacheCreationInputTokens ?? usage.cacheCreationTokens);
                    inputTokens = directInputTokens + cacheReadTokens + cacheCreationTokens;
                    outputTokens = readUsageNumber(usage.output_tokens ?? usage.outputTokens);

                    break; // Stop after finding the latest assistant message
                }
            } catch (parseError) {
                // Skip lines that can't be parsed
                continue;
            }
        }

        const totalUsed = inputTokens + outputTokens;
        const cacheTokens = cacheReadTokens + cacheCreationTokens;

        res.json({
            used: totalUsed,
            total: contextWindow,
            inputTokens,
            outputTokens,
            cacheReadTokens,
            cacheCreationTokens,
            cacheTokens,
            breakdown: {
                input: inputTokens,
                output: outputTokens
            }
        });
    } catch (error) {
        console.error('Error reading session token usage:', error);
        res.status(500).json({ error: 'Failed to read session token usage' });
    }
});

// Serve React app for all other routes (excluding static files)
app.get('*', (req, res) => {
    // Skip requests for static assets (files with extensions)
    if (path.extname(req.path)) {
        return res.status(404).send('Not found');
    }

    // Only serve index.html for HTML routes, not for static assets
    // Static assets should already be handled by express.static middleware above
    const indexPath = path.join(APP_ROOT, 'dist', 'index.html');

    // Check if dist/index.html exists (production build available)
    if (fs.existsSync(indexPath)) {
        // Set no-cache headers for HTML to prevent service worker issues
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        res.sendFile(indexPath);
    } else {
        // In development, redirect to Vite dev server only if dist doesn't exist
        const redirectHost = getConnectableHost(req.hostname);
        res.redirect(`${req.protocol}://${redirectHost}:${VITE_PORT}`);
    }
});

// global error middleware must be last
app.use((err, req, res, next) => {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        details: err.details,
      },
    });
  }

  // REQ-044: surface errors that carry their own statusCode (e.g. body-parser
  // JSON SyntaxError — type 'entity.parse.failed', status 400). Without this
  // they fall through to the anonymous 500 below, hiding the real cause and
  // making a client-side bad-JSON look like a server crash.
  if (err && typeof err.statusCode === 'number') {
    console.error(err);
    return res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code || err.type || 'ERROR',
        message: err.message || 'Request error',
      },
    });
  }

  console.error(err);

  return res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    },
  });
});

// Helper function to convert permissions to rwx format
function permToRwx(perm) {
    const r = perm & 4 ? 'r' : '-';
    const w = perm & 2 ? 'w' : '-';
    const x = perm & 1 ? 'x' : '-';
    return r + w + x;
}

// Directories that are almost never interesting for a project tree but can
// contain tens of thousands of files. Skipping them before recursion keeps
// traversal time bounded on large monorepos and high-latency filesystems
// (NFS / SMB).
const IGNORED_DIRS = new Set([
    // JS / TS toolchains
    'node_modules', 'dist', 'build', '.next', '.nuxt', '.cache', '.parcel-cache',
    // VCS
    '.git', '.svn', '.hg',
    // Python
    '__pycache__', '.pytest_cache', '.mypy_cache', '.tox', 'venv', '.venv',
    // Rust / Go / Java / Ruby
    'target', 'vendor',
    // Build output / IDE
    '.gradle', '.idea', 'coverage', '.nyc_output'
]);

const DEFAULT_FS_CONCURRENCY = 64;
const parsedFsConcurrency = Number.parseInt(process.env.FS_CONCURRENCY || '', 10);
const FS_CONCURRENCY = Number.isFinite(parsedFsConcurrency) && parsedFsConcurrency > 0
    ? parsedFsConcurrency
    : DEFAULT_FS_CONCURRENCY;
let activeFsOperations = 0;
const pendingFsOperations = [];

async function acquire() {
    if (activeFsOperations < FS_CONCURRENCY) {
        activeFsOperations += 1;
        return;
    }

    await new Promise((resolve) => {
        pendingFsOperations.push(resolve);
    });
}

function release() {
    const next = pendingFsOperations.shift();
    if (next) {
        next();
        return;
    }

    activeFsOperations = Math.max(0, activeFsOperations - 1);
}

async function getFileTree(dirPath, maxDepth = 3, currentDepth = 0, showHidden = true) {
    // Using fsPromises from import
    let entries;
    try {
        await acquire();
        try {
            entries = await fsPromises.readdir(dirPath, { withFileTypes: true });
        } finally {
            release();
        }
    } catch (error) {
        // Only log non-permission errors to avoid spam
        if (error.code !== 'EACCES' && error.code !== 'EPERM') {
            console.error('Error reading directory:', error);
        }
        return [];
    }

    const filteredEntries = entries.filter((entry) => !(entry.isDirectory() && IGNORED_DIRS.has(entry.name)));

    // Process every entry in parallel. On high-latency filesystems (NFS/SMB)
    // serial stat() was the real bottleneck — issuing them concurrently lets
    // the kernel pipeline the round-trips and the recursive calls overlap too.
    const items = await Promise.all(filteredEntries.map(async (entry) => {
        const itemPath = path.join(dirPath, entry.name);
        const item = {
            name: entry.name,
            path: itemPath,
            type: entry.isDirectory() ? 'directory' : 'file'
        };

        // Get file stats for additional metadata
        try {
            await acquire();
            try {
              const stats = await fsPromises.lstat(itemPath);
              item.size = stats.size;
              item.modified = stats.mtime.toISOString();

              // Mark symlinks so UI can distinguish them
              if (stats.isSymbolicLink()) {
                item.isSymlink = true;
              }

              // Convert permissions to rwx format
              const mode = stats.mode;
              const ownerPerm = (mode >> 6) & 7;
              const groupPerm = (mode >> 3) & 7;
              const otherPerm = mode & 7;
              item.permissions =
                ((mode >> 6) & 7).toString() +
                ((mode >> 3) & 7).toString() +
                (mode & 7).toString();
              item.permissionsRwx =
                permToRwx(ownerPerm) +
                permToRwx(groupPerm) +
                permToRwx(otherPerm);
            } finally {
                release();
            }
        } catch (statError) {
            // If stat fails, provide default values
            item.size = 0;
            item.modified = null;
            item.permissions = '000';
            item.permissionsRwx = '---------';
        }

        if (entry.isDirectory() && currentDepth < maxDepth) {
            // Recurse. Let readdir's own EACCES bubble up through the catch in
            // the recursive call rather than doing a separate access() probe
            // (which doubled the round-trip count on SMB without adding info).
            // The recursive call starts with a bounded readdir; holding a permit
            // for the whole subtree can deadlock when sibling directories are
            // waiting on their own children.
            item.children = await getFileTree(itemPath, maxDepth, currentDepth + 1, showHidden);
        }

        return item;
    }));

    return items.sort((a, b) => {
        if (a.type !== b.type) {
            return a.type === 'directory' ? -1 : 1;
        }
        return a.name.localeCompare(b.name);
    });
}

const SERVER_PORT = process.env.SERVER_PORT || 3001;
const HOST = process.env.HOST || '0.0.0.0';
const DISPLAY_HOST = getConnectableHost(HOST);
const VITE_PORT = process.env.VITE_PORT || 5173;

// Ensure a default user exists on first run. Enables passwordless desktop entry
// and provides a built-in account for LAN verification (phone → desktop).
// Override credentials via PLANRLA_DEFAULT_USER / PLANRLA_DEFAULT_PASSWORD.
function ensureDefaultUser() {
    try {
        if (userDb.hasUsers()) return;
        const username = process.env.PLANRLA_DEFAULT_USER || 'planrla';
        const password = process.env.PLANRLA_DEFAULT_PASSWORD || 'planrla';
        const hash = bcrypt.hashSync(password, 12);
        userDb.createUser(username, hash);
        console.log(`${c.info('[INFO]')} Created default user '${username}' (password: ${password}) — change it anytime in Settings.`);
    } catch (err) {
        console.error('[Auth] ensureDefaultUser failed:', err.message);
    }
}

// Register the session-query HTTP MCP server to every provider so agents can
// look up messages in other chat sessions on this host (cross-session context,
// REQ-016 L2). Hosted in-process at /api/mcp/internal — no external spawn, so
// it works inside the packaged app's asar archive where a stdio script would
// be unreadable to the provider's external `node`. Idempotent (upsert);
// providers that reject http upsert are warned and skipped.
const SESSION_QUERY_MCP_NAME = 'planrla-session-query';
async function registerSessionQueryMcp(port) {
    try {
        const results = await providerMcpService.addMcpServerToAllProviders({
            name: SESSION_QUERY_MCP_NAME,
            scope: 'user',
            transport: 'http',
            url: `http://127.0.0.1:${port}/api/mcp/internal`,
        });

        const ok = results.filter((r) => r.created).map((r) => r.provider);
        const failed = results.filter((r) => !r.created);
        console.log(`${c.info('[INFO]')} [session-query-mcp] registered to: ${ok.join(', ') || '(none)'}`);
        for (const r of failed) {
            console.warn(`[session-query-mcp] skipped for ${r.provider}: ${r.error}`);
        }
    } catch (err) {
        console.error('[session-query-mcp] registration failed:', err?.message || err);
    }
}

// Register the A2A HTTP MCP server to every provider so agents can drive
// Agent-to-Agent workflows (a2a_list / a2a_discover / a2a_call, REQ-020 S1).
// Hosted in-process at /api/mcp/a2a — same loopback-only pattern as
// session-query above. Idempotent (upsert); providers that reject http upsert
// are warned and skipped.
const A2A_MCP_NAME = 'planrla-a2a';
async function registerA2aMcp(port) {
    try {
        const results = await providerMcpService.addMcpServerToAllProviders({
            name: A2A_MCP_NAME,
            scope: 'user',
            transport: 'http',
            url: `http://127.0.0.1:${port}/api/mcp/a2a`,
        });

        const ok = results.filter((r) => r.created).map((r) => r.provider);
        const failed = results.filter((r) => !r.created);
        console.log(`${c.info('[INFO]')} [a2a-mcp] registered to: ${ok.join(', ') || '(none)'}`);
        for (const r of failed) {
            console.warn(`[a2a-mcp] skipped for ${r.provider}: ${r.error}`);
        }
    } catch (err) {
        console.error('[a2a-mcp] registration failed:', err?.message || err);
    }
}

// Initialize database and start server
async function startServer() {
    try {
        // Initialize authentication database
        await initializeDatabase();

        // Ensure a default user exists (passwordless entry + built-in LAN verification account)
        ensureDefaultUser();

        // Configure Web Push (VAPID keys)
        configureWebPush();

        // REQ-059 — session_search 三阶段启动（后台，不阻塞 server.listen）：
        //   migrating: 影子行复制 → 全量重扫 → 原子切换（首次升级，约 7.1GB 扫描）
        //   multi:     对账（追平/补齐/孤儿清理）
        //   single:    兼容旧库（正常装机不会出现；旧表继续服务）
        try {
          runSessionSearchBootstrap((label, done, total) => {
            if (total > 0 && (done % 50 === 0 || done === total)) {
              console.log(`${c.dim(`[search] ${label} ${done}/${total}`)}`);
            }
          }).then((summary) => {
            console.log(`${c.ok('[OK]')} session search bootstrap done`, summary);
          }).catch(err => console.error('[search] bootstrap failed:', err?.message));
        } catch (e) { console.error('[search] bootstrap check failed:', e?.message); }

        // Check if running in production mode (dist folder exists)
        const distIndexPath = path.join(APP_ROOT, 'dist', 'index.html');
        const isProduction = fs.existsSync(distIndexPath);

        // Log Claude implementation mode
        console.log(`${c.info('[INFO]')} Using Claude Agents SDK for Claude integration`);
        console.log('');

        if (isProduction) {
            console.log(`${c.info('[INFO]')} To run in production mode, go to http://${DISPLAY_HOST}:${SERVER_PORT}`);            
        }

        console.log(`${c.info('[INFO]')} To run in development mode with hot-module replacement, go to http://${DISPLAY_HOST}:${VITE_PORT}`);
   
        server.listen(SERVER_PORT, HOST, async () => {
            const appInstallPath = APP_ROOT;

            console.log('');
            console.log(c.dim('═'.repeat(63)));
            console.log(`  ${c.bright('planrla Server - Ready')}`);
            console.log(c.dim('═'.repeat(63)));
            console.log('');
            console.log(`${c.info('[INFO]')} Server URL:  ${c.bright('http://' + DISPLAY_HOST + ':' + SERVER_PORT)}`);
            console.log(`${c.info('[INFO]')} Installed at: ${c.dim(appInstallPath)}`);
            console.log(`${c.tip('[TIP]')}  Run "planrla status" for full configuration details`);
            console.log('');

            // Start watching the projects folder for changes
            await initializeSessionsWatcher();

            // Start the team-sync background loop (no-op if not configured yet).
            startSyncScheduler();

            // Remote-access relay agent (no-op unless enabled in Settings → 远程访问).
            try {
                autostartRelay();
            } catch (err) {
                console.warn(`[relay] autostart failed: ${err?.message || err}`);
            }

            // A2A LAN peer auto-discovery (UDP broadcast). Listens always;
            // announces itself only in LAN trust mode (Settings → A2A).
            try {
                startA2aDiscovery(SERVER_PORT, RUNNING_VERSION || '0.0.0');
            } catch (err) {
                console.warn(`[a2a-discovery] failed to start: ${err?.message || err}`);
            }

            // 定时任务 driver：载入已启用任务并注册 node-cron。
            try {
                cronPromptsDriver.setBroadcastSource(() => app.locals.wss);
                cronPromptsDriver.start();
            } catch (err) {
                console.warn(`[cron-prompts] failed to start: ${err?.message || err}`);
            }

            // Start server-side plugin processes for enabled plugins
            startEnabledPluginServers().catch(err => {
                console.error('[Plugins] Error during startup:', err.message);
            });

            // Register the session-query MCP server (stdio) to all providers.
            // Enables agents to look up messages in other chat sessions on this
            // host (cross-session context, REQ-016). Idempotent via upsert; any
            // provider that does not support stdio MCP upsert is warned, not fatal.
            registerSessionQueryMcp(SERVER_PORT).catch(err => {
                console.error('[session-query-mcp] registration failed:', err?.message || err);
            });

            // Register the A2A MCP server (http) to all providers. Exposes
            // a2a_list / a2a_discover / a2a_call to the provider CLI agent
            // (REQ-020 S1). Idempotent via upsert; failures are warned, not fatal.
            registerA2aMcp(SERVER_PORT).catch(err => {
                console.error('[a2a-mcp] registration failed:', err?.message || err);
            });
        });

        await closeSessionsWatcher();
        // Clean up plugin processes on shutdown
        const shutdownRuntimeServices = async () => {
            try {
                await browserUseService.stopAllSessions();
            } catch (err) {
                console.error('[Browser] Error stopping sessions during shutdown:', err?.message || err);
            }
            try {
                await stopAllPlugins();
            } catch (err) {
                console.error('[Plugins] Error stopping plugins during shutdown:', err?.message || err);
            }
            process.exit(0);
        };
        process.on('SIGTERM', () => void shutdownRuntimeServices());
        process.on('SIGINT', () => void shutdownRuntimeServices());
    } catch (error) {
        console.error('[ERROR] Failed to start server:', error);
        process.exit(1);
    }
}

startServer();
