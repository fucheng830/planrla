import type { WebSocket } from 'ws';

import { projectsDb, sessionsDb } from '@/modules/database/index.js';
import { buildBotContextAppend } from '@/modules/bots/index.js';
import { chatRunRegistry } from '@/modules/websocket/services/chat-run-registry.service.js';
import { connectedClients } from '@/modules/websocket/services/websocket-state.service.js';
import type {
  AnyRecord,
  AuthenticatedWebSocketRequest,
  LLMProvider,
} from '@/shared/types.js';
import { parseIncomingJsonObject } from '@/shared/utils.js';
import { handleChatCompact } from '@/modules/websocket/services/chat-compact.handler.js';
import {
  readRequestUserId,
  readRequiredSessionId,
  sendJson,
  sendProtocolError,
} from '@/modules/websocket/services/chat-protocol.utils.js';
import type { ChatWebSocketDependencies } from '@/modules/websocket/services/chat-websocket.types.js';

/**
 * Handles `chat.send`: resolves the session row (provider, project path, and
 * provider-native id all come from the database — never from the client),
 * registers the run, and dispatches to the provider runtime.
 */
async function handleChatSend(
  ws: WebSocket,
  userId: string | number | null,
  data: AnyRecord,
  dependencies: ChatWebSocketDependencies
): Promise<void> {
  const sessionId = readRequiredSessionId(data);
  if (!sessionId) {
    sendProtocolError(ws, 'SESSION_ID_REQUIRED', 'chat.send requires a sessionId.');
    return;
  }

  const session = sessionsDb.getSessionById(sessionId);
  if (!session) {
    sendProtocolError(
      ws,
      'SESSION_NOT_FOUND',
      `Session "${sessionId}" was not found. Create it via POST /api/providers/sessions first.`,
      sessionId
    );
    return;
  }

  const provider = session.provider as LLMProvider;
  const spawnFn = dependencies.spawnFns[provider];
  if (!spawnFn) {
    sendProtocolError(ws, 'UNSUPPORTED_PROVIDER', `Provider "${provider}" is not available.`, sessionId);
    return;
  }

  // Silent runs (REQ-030 auto-rename) must NOT be rejected when a normal run
  // is already in progress for this session, and vice versa. The registry
  // isolates them under a separate key (`${sessionId}:silent`), so threading
  // the flag here is all that's needed to bypass the per-session mutex.
  const clientOptions = (data.options ?? {}) as AnyRecord;
  const silent = Boolean(clientOptions.silent);

  const run = chatRunRegistry.startRun({
    appSessionId: sessionId,
    provider,
    providerSessionId: session.provider_session_id,
    connection: ws,
    userId,
    silent,
  });

  if (!run) {
    sendProtocolError(
      ws,
      'RUN_IN_PROGRESS',
      `Session "${sessionId}" already has a run in progress.`,
      sessionId
    );
    return;
  }

  const command = typeof data.content === 'string' ? data.content : '';

  // The provider runtimes receive the provider-native session id (that is the
  // id their CLI/SDK understands for resume). Brand-new sessions have no
  // provider id yet, so the runtime starts fresh and announces one, which the
  // gateway writer captures and maps back to the app session id.
  const runtimeOptions: AnyRecord = {
    ...clientOptions,
    sessionId: session.provider_session_id ?? undefined,
    resume: Boolean(session.provider_session_id),
    cwd: clientOptions.cwd ?? session.project_path ?? undefined,
    projectPath: session.project_path ?? clientOptions.projectPath,
  };

  // REQ-062/063: only Claude main-agent sessions receive the team tools MCP.
  // The MCP URL carries this app session id; the route revalidates the binding
  // on every tool call so an unbind or rebind takes effect immediately.
  // REQ-063 also injects the worker roster as SDK `agents` so the main agent
  // can reference workers by name in its own Agent-tool calls.
  if (provider === 'claude') {
    try {
      const mainAgentProject = projectsDb.getProjectByMainAgentSessionId(sessionId);
      if (mainAgentProject && !mainAgentProject.isArchived) {
        const existingMcpServers = runtimeOptions.mcpServers && typeof runtimeOptions.mcpServers === 'object'
          ? runtimeOptions.mcpServers as Record<string, unknown>
          : {};
        const port = process.env.SERVER_PORT || '3001';
        // pm:本轮主 Agent 生效的权限模式,dispatch 时透传给员工轮(白名单校验在路由);
        // 主 Agent bypass → 员工 bypass,否则员工轮 dontAsk(不静默放权)。
        const mainAgentPermissionMode = typeof runtimeOptions.permissionMode === 'string'
          ? runtimeOptions.permissionMode
          : (runtimeOptions.toolsSettings as Record<string, unknown> | undefined)?.skipPermissions === true
            ? 'bypassPermissions'
            : undefined;
        runtimeOptions.mcpServers = {
          ...existingMcpServers,
          'planrla-team': {
            type: 'http',
            url: `http://127.0.0.1:${port}/api/mcp/team?sid=${encodeURIComponent(sessionId)}${
              mainAgentPermissionMode ? `&pm=${encodeURIComponent(mainAgentPermissionMode)}` : ''
            }`,
          },
        };
        // team MCP 工具免权限审批:server 自己注入的受信工具(loopback+sid 实时校验),
        // 不能让主 Agent 每轮为派工弹确认框(kanban runner 同理默认 bypass)。
        // 注意通道:mapCliOptionsToSDK 只认 toolsSettings.allowedTools,顶层
        // allowedTools 会被忽略;这里合并进 toolsSettings(保留前端已有白名单)。
        // REQ-066 修正:白名单换 REQ-065 五工具(旧名单是 REQ-063 退役名,导致 root 轮
        // 非 bypass 时 team 工具误弹审批框)。
        const TEAM_MCP_TOOLS = [
          'mcp__planrla-team__spawn_worker',
          'mcp__planrla-team__list_peers',
          'mcp__planrla-team__send_to_session',
          'mcp__planrla-team__board_read',
          'mcp__planrla-team__board_update',
          'mcp__planrla-team__memory_propose',
        ];
        const toolsSettings = (runtimeOptions.toolsSettings && typeof runtimeOptions.toolsSettings === 'object'
          ? runtimeOptions.toolsSettings
          : {}) as Record<string, unknown>;
        const existingAllowed = Array.isArray(toolsSettings.allowedTools)
          ? (toolsSettings.allowedTools as unknown[]).filter((t): t is string => typeof t === 'string')
          : [];
        runtimeOptions.toolsSettings = {
          ...toolsSettings,
          allowedTools: [...existingAllowed, ...TEAM_MCP_TOOLS.filter((t) => !existingAllowed.includes(t))],
        };
      }
    } catch (error) {
      // MCP/agents injection failure must not block an otherwise ordinary chat turn.
      console.warn('[Chat] team MCP/agents injection failed:', error);
    }
  }

  // REQ-100: root session 关联 Bot → 每轮注入 SOUL+MEMORY(systemPrompt.append)。
  // 未关联(bot_id null)零变化;读取失败 fail-safe 跳过(照 team MCP 容错惯例)。
  if (provider === 'claude') {
    try {
      const botId = sessionsDb.getBotIdForSession(sessionId);
      const append = await buildBotContextAppend(botId);
      if (append) {
        runtimeOptions.botContextAppend = append;
      }
    } catch (error) {
      console.warn('[Chat] bot context injection failed:', error);
    }
  }

  try {
    await spawnFn(command, runtimeOptions, run.writer);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[Chat] Provider runtime "${provider}" failed`, { sessionId, error: message });
  } finally {
    // Safety net: a runtime that crashed (or resolved) without emitting its
    // terminal `complete` would otherwise leave the session stuck in
    // "processing" forever on every connected client.
    chatRunRegistry.completeRun(sessionId, { exitCode: 1, silent });
  }
}

/**
 * Handles `chat.abort`: cancels the run for one app session and emits the
 * terminal `complete` on its behalf (runtimes skip their own complete for
 * aborted runs, and the registry drops any duplicate).
 */
async function handleChatAbort(
  ws: WebSocket,
  data: AnyRecord,
  dependencies: ChatWebSocketDependencies
): Promise<void> {
  const sessionId = readRequiredSessionId(data);
  if (!sessionId) {
    sendProtocolError(ws, 'SESSION_ID_REQUIRED', 'chat.abort requires a sessionId.');
    return;
  }

  const run = chatRunRegistry.getRun(sessionId);
  if (!run || run.status !== 'running') {
    sendProtocolError(ws, 'NO_ACTIVE_RUN', `Session "${sessionId}" has no active run.`, sessionId);
    return;
  }

  const abortFn = dependencies.abortFns[run.provider];
  let success = false;
  if (abortFn && run.providerSessionId) {
    success = Boolean(await abortFn(run.providerSessionId));
  }

  chatRunRegistry.completeRun(sessionId, {
    exitCode: success ? 0 : 1,
    aborted: true,
  });
}

/**
 * Handles `chat.subscribe`: for each requested session, reports whether a run
 * is processing, re-attaches the live stream to this socket, replays missed
 * events (seq > lastSeq), and includes pending permission requests.
 *
 * This single message replaces the old `check-session-status`,
 * `get-pending-permissions`, and Claude-only writer reconnect flows.
 */
function handleChatSubscribe(
  ws: WebSocket,
  data: AnyRecord,
  dependencies: ChatWebSocketDependencies
): void {
  const targets = Array.isArray(data.sessions) ? data.sessions : [];

  for (const target of targets) {
    if (!target || typeof target !== 'object') {
      continue;
    }

    const sessionId = typeof (target as AnyRecord).sessionId === 'string'
      ? ((target as AnyRecord).sessionId as string).trim()
      : '';
    if (!sessionId) {
      continue;
    }

    const lastSeqRaw = (target as AnyRecord).lastSeq;
    const lastSeq = typeof lastSeqRaw === 'number' && Number.isFinite(lastSeqRaw)
      ? Math.max(0, Math.floor(lastSeqRaw))
      : 0;

    const run = chatRunRegistry.getRun(sessionId);
    const isProcessing = chatRunRegistry.isProcessing(sessionId);

    // Future live events for this run should land on the socket that asked —
    // this is what makes mid-stream page refreshes work for all providers.
    if (isProcessing) {
      chatRunRegistry.attachConnection(sessionId, ws);
    }

    // Pending approvals are tracked under the provider-native id inside the
    // Claude runtime; remap their sessionId so the client only sees app ids.
    const pendingPermissions = (run?.providerSessionId
      ? dependencies.getPendingApprovalsForSession(run.providerSessionId)
      : []
    ).map((approval) =>
      approval && typeof approval === 'object'
        ? { ...(approval as AnyRecord), sessionId }
        : approval,
    );

    sendJson(ws, {
      kind: 'chat_subscribed',
      sessionId,
      isProcessing,
      lastSeq: run?.lastSeq ?? 0,
      pendingPermissions,
      timestamp: new Date().toISOString(),
    });

    // Replay only for RUNNING runs, strictly after the ack. Completed runs
    // are fully persisted to the provider transcript and served over REST —
    // replaying them (e.g. after a page reload where the client's lastSeq is
    // 0) would duplicate messages the history fetch already returned.
    if (isProcessing) {
      for (const event of chatRunRegistry.replayEvents(sessionId, lastSeq)) {
        sendJson(ws, event);
      }
    }
  }
}

/**
 * Handles `chat.permission-response`: forwards a tool-approval decision to the
 * pending approval resolver (Claude is the only provider with interactive
 * approvals today, but the message is intentionally provider-neutral).
 */
function handlePermissionResponse(data: AnyRecord, dependencies: ChatWebSocketDependencies): void {
  if (typeof data.requestId !== 'string' || data.requestId.length === 0) {
    return;
  }

  dependencies.resolveToolApproval(data.requestId, {
    allow: Boolean(data.allow),
    updatedInput: data.updatedInput,
    message: typeof data.message === 'string' ? data.message : undefined,
    rememberEntry: data.rememberEntry,
  });
}

/**
 * Handles authenticated chat websocket messages used by the main chat panel.
 *
 * Inbound protocol (client to server):
 * - `chat.send`                { sessionId, content, options? }
 * - `chat.compact`             { sessionId, options? } — REQ-052 context compaction
 * - `chat.abort`               { sessionId }
 * - `chat.subscribe`           { sessions: [{ sessionId, lastSeq? }] }
 * - `chat.permission-response` { requestId, allow, updatedInput?, message?, rememberEntry? }
 *
 * Outbound protocol (server to client): every frame is `kind`-based — either
 * a provider `NormalizedMessage` (with `seq`) or a gateway event
 * (`chat_subscribed`, `session_upserted`, `loading_progress`,
 * `protocol_error`).
 */
export function handleChatConnection(
  ws: WebSocket,
  request: AuthenticatedWebSocketRequest,
  dependencies: ChatWebSocketDependencies
): void {
  console.log('[INFO] Chat WebSocket connected');
  connectedClients.add(ws);

  const userId = readRequestUserId(request);

  ws.on('message', async (rawMessage) => {
    try {
      const parsed = parseIncomingJsonObject(rawMessage);
      if (!parsed) {
        throw new Error('Invalid websocket payload');
      }

      const data = parsed as AnyRecord;
      const messageType = typeof data.type === 'string' ? data.type : '';

      switch (messageType) {
        case 'chat.send':
          await handleChatSend(ws, userId, data, dependencies);
          return;
        case 'chat.compact':
          await handleChatCompact(ws, userId, data, dependencies);
          return;
        case 'chat.abort':
          await handleChatAbort(ws, data, dependencies);
          return;
        case 'chat.subscribe':
          handleChatSubscribe(ws, data, dependencies);
          return;
        case 'chat.permission-response':
          handlePermissionResponse(data, dependencies);
          return;
        default:
          sendProtocolError(ws, 'UNKNOWN_MESSAGE_TYPE', `Unknown message type "${messageType}".`);
          return;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[ERROR] Chat WebSocket error:', message);
      sendProtocolError(ws, 'INTERNAL_ERROR', message);
    }
  });

  ws.on('close', () => {
    console.log('[INFO] Chat client disconnected');
    connectedClients.delete(ws);
  });
}
