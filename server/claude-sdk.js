/**
 * Claude SDK Integration
 *
 * This module provides SDK-based integration with Claude using the @anthropic-ai/claude-agent-sdk.
 * It mirrors the interface of claude-cli.js but uses the SDK internally for better performance
 * and maintainability.
 *
 * Key features:
 * - Direct SDK integration without child processes
 * - Session management with abort capability
 * - Options mapping between CLI and SDK formats
 * - WebSocket message streaming
 */

import crypto from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';

import { query } from '@anthropic-ai/claude-agent-sdk';

import { CLAUDE_FALLBACK_MODELS, providerModelsService , sessionsService , providerAuthService , splitModelReasoningSuffix  } from './modules/providers/index.js';

/**
 * REQ-072: 拆模型值里的推断强度后缀（`<id>|reasoning=<effort>`）。
 * 纯 id 原样返回 { model, reasoning: null }；空 effort 视为未设置。
 */
const splitClaudeModelReasoningSuffix = (rawValue) => {
  const value = typeof rawValue === 'string' ? rawValue.trim() : '';
  if (!value) {
    return { model: value, reasoning: null };
  }
  const { model, reasoning } = splitModelReasoningSuffix(value);
  return { model, reasoning: reasoning || null };
};
import { resolveClaudeCodeExecutablePath } from './shared/claude-cli-path.js';
import {
  createNotificationEvent,
  notifyRunFailed,
  notifyRunStopped,
  notifyUserIfEnabled
} from './services/notification-orchestrator.js';
import { createCompleteMessage, createNormalizedMessage } from './shared/utils.js';
import { createKanbanClaudeHooks } from './modules/kanban/index.js';
import { setBashKillDeps, backgroundTaskRegistry, parseBashTaskEvent } from './modules/background-tasks/index.js';

const activeSessions = new Map();
const pendingToolApprovals = new Map();
// Sessions cancelled via abort-session. The abort handler already sent the
// terminal `complete` (aborted: true) to the client, so the run loop must not
// emit a second one when its generator winds down.
const abortedSessionIds = new Set();

const TOOL_APPROVAL_TIMEOUT_MS = parseInt(process.env.CLAUDE_TOOL_APPROVAL_TIMEOUT_MS, 10) || 55000;

const TOOLS_REQUIRING_INTERACTION = new Set(['AskUserQuestion', 'ExitPlanMode']);

// Chat-session tool approvals exposed to the message hub inbox (direct chat
// sessions waiting for permission; kanban task sessions keep their own
// pendingAskUser representation and are excluded via exposeChatApproval).
const pendingChatApprovals = new Map();
let chatApprovalListener = null;

function notifyChatApproval(kind, approval) {
  try { chatApprovalListener && chatApprovalListener(kind, approval); } catch { /* best-effort */ }
}

function extractQuestion(toolName, input) {
  if (toolName === 'AskUserQuestion') {
    const first = Array.isArray(input && input.questions) ? input.questions[0] : null;
    return {
      question: first && typeof first.question === 'string' ? first.question : 'AI 提出了一个问题,等待你的选择',
      options: Array.isArray(first && first.options)
        ? first.options.map((o) => (typeof o === 'string' ? o : o && o.label)).filter((x) => typeof x === 'string')
        : [],
    };
  }
  return { question: `工具 ${toolName} 请求执行权限`, options: [] };
}

function listPendingChatApprovals() {
  return [...pendingChatApprovals.values()];
}

function setChatApprovalListener(fn) {
  chatApprovalListener = typeof fn === 'function' ? fn : null;
}

function createRequestId() {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return crypto.randomBytes(16).toString('hex');
}

function waitForToolApproval(requestId, options = {}) {
  const { timeoutMs = TOOL_APPROVAL_TIMEOUT_MS, signal, onCancel, metadata, sessionName } = options;

  return new Promise(resolve => {
    let settled = false;

    const finalize = (decision) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(decision);
    };

    let timeout;

    const cleanup = () => {
      pendingToolApprovals.delete(requestId);
      if (pendingChatApprovals.has(requestId)) {
        const entry = pendingChatApprovals.get(requestId);
        pendingChatApprovals.delete(requestId);
        notifyChatApproval('removed', entry);
      }
      if (timeout) clearTimeout(timeout);
      if (signal && abortHandler) {
        signal.removeEventListener('abort', abortHandler);
      }
    };

    // timeoutMs 0 = wait indefinitely (interactive tools)
    if (timeoutMs > 0) {
      timeout = setTimeout(() => {
        onCancel?.('timeout');
        finalize(null);
      }, timeoutMs);
    }

    const abortHandler = () => {
      onCancel?.('cancelled');
      finalize({ cancelled: true });
    };

    if (signal) {
      if (signal.aborted) {
        onCancel?.('cancelled');
        finalize({ cancelled: true });
        return;
      }
      signal.addEventListener('abort', abortHandler, { once: true });
    }

    const resolver = (decision) => {
      finalize(decision);
    };
    // Attach metadata for getPendingApprovalsForSession lookup
    if (metadata) {
      Object.assign(resolver, metadata);
    }
    pendingToolApprovals.set(requestId, resolver);
    // Direct-chat approvals surface in the message hub until settled.
    if (options.exposeChatApproval && metadata && metadata._toolName) {
      const extracted = extractQuestion(metadata._toolName, metadata._input);
      const entry = {
        requestId,
        sessionId: metadata._sessionId || null,
        sessionName: sessionName || null,   // REQ-066 决策 E: worker 名(审批卡直显)
        toolName: metadata._toolName,
        question: extracted.question,
        options: extracted.options.length > 0 ? extracted.options : undefined,
        receivedAt: (metadata._receivedAt instanceof Date ? metadata._receivedAt : new Date()).toISOString(),
      };
      pendingChatApprovals.set(requestId, entry);
      notifyChatApproval('added', entry);
    }
  });
}

function resolveToolApproval(requestId, decision) {
  const resolver = pendingToolApprovals.get(requestId);
  if (resolver) {
    resolver(decision);
  }
}

// REQ-066: 外部(orchestrator needs-you 编排)按 requestId 主动移除挂起审批。
// 与超时/abort 同语义:结算 null(canUseTool 侧转 deny) + removed 事件带原因。
// 入口在 removeToolApproval 的调用方清理自己的 registry 条目,这里不依赖 onCancel。
function removeToolApproval(requestId, reason) {
  const resolver = pendingToolApprovals.get(requestId);
  if (!resolver) return;
  if (pendingChatApprovals.has(requestId)) {
    const entry = pendingChatApprovals.get(requestId);
    if (reason) entry.reason = reason;
    pendingChatApprovals.delete(requestId);
    notifyChatApproval('removed', entry);
  }
  resolver(null);
  pendingToolApprovals.delete(requestId);
}

// Match stored permission entries against a tool + input combo.
// This only supports exact tool names and the Bash(command:*) shorthand
// used by the UI; it intentionally does not implement full glob semantics,
// introduced to stay consistent with the UI's "Allow rule" format.
function matchesToolPermission(entry, toolName, input) {
  if (!entry || !toolName) {
    return false;
  }

  if (entry === toolName) {
    return true;
  }

  const bashMatch = entry.match(/^Bash\((.+):\*\)$/);
  if (toolName === 'Bash' && bashMatch) {
    const allowedPrefix = bashMatch[1];
    let command = '';

    if (typeof input === 'string') {
      command = input.trim();
    } else if (input && typeof input === 'object' && typeof input.command === 'string') {
      command = input.command.trim();
    }

    if (!command) {
      return false;
    }

    return command.startsWith(allowedPrefix);
  }

  return false;
}

/**
 * Maps CLI options to SDK-compatible options format
 * @param {Object} options - CLI options
 * @returns {Object} SDK-compatible options
 */
function mapCliOptionsToSDK(options = {}) {
  const { sessionId, cwd, toolsSettings, permissionMode } = options;

  const sdkOptions = {};

  // Forward all host env vars (e.g. ANTHROPIC_BASE_URL) to the subprocess.
  // Since SDK 0.2.113, options.env replaces process.env instead of overlaying it.
  // options.envStrip removes specific keys (kanban runner strips GLM proxy vars
  // that collapse tool-heavy runs, see KANBAN_STRIP_ENV_KEYS).
  const spawnEnv = { ...process.env };
  for (const key of options.envStrip ?? []) {
    delete spawnEnv[key];
  }
  // REQ-072: 分段器选择的推断强度经 spawn env 透传（会话级覆盖 settings.json 的全局值）。
  if (options.claudeReasoningEffort) {
    spawnEnv.CLAUDE_CODE_EFFORT_LEVEL = options.claudeReasoningEffort;
  }
  sdkOptions.env = spawnEnv;

  // Resolve the executable eagerly on Windows because the SDK uses raw child_process.spawn,
  // which does not reliably follow npm's shell wrappers like cross-spawn does.
  sdkOptions.pathToClaudeCodeExecutable = resolveClaudeCodeExecutablePath(process.env.CLAUDE_CLI_PATH);

  // Map working directory
  if (cwd) {
    sdkOptions.cwd = cwd;
  }

  // Map permission mode
  if (permissionMode && permissionMode !== 'default') {
    sdkOptions.permissionMode = permissionMode;
  }

  // Map tool settings
  const settings = toolsSettings || {
    allowedTools: [],
    disallowedTools: [],
    skipPermissions: false
  };

  // Handle tool permissions
  if (settings.skipPermissions && permissionMode !== 'plan') {
    // When skipping permissions, use bypassPermissions mode
    sdkOptions.permissionMode = 'bypassPermissions';
  }

  let allowedTools = [...(settings.allowedTools || [])];

  // Add plan mode default tools
  if (permissionMode === 'plan') {
    const planModeTools = ['Read', 'Task', 'exit_plan_mode', 'TodoRead', 'TodoWrite', 'WebFetch', 'WebSearch'];
    for (const tool of planModeTools) {
      if (!allowedTools.includes(tool)) {
        allowedTools.push(tool);
      }
    }
  }

  sdkOptions.allowedTools = allowedTools;

  // Use the tools preset to make all default built-in tools available (including AskUserQuestion).
  // This was introduced in SDK 0.1.57. Omitting this preserves existing behavior (all tools available),
  // but being explicit ensures forward compatibility and clarity.
  sdkOptions.tools = { type: 'preset', preset: 'claude_code' };

  sdkOptions.disallowedTools = settings.disallowedTools || [];

  // Map model (default to sonnet)
  // Valid models: sonnet, opus, haiku, opusplan, sonnet[1m], fable
  sdkOptions.model = options.model || CLAUDE_FALLBACK_MODELS.DEFAULT;
  // Model logged at query start below

  // Map system prompt configuration
  // REQ-100: bot 身份注入(会话关联 Bot 时)——preset 之上 append,CLAUDE.md 照常加载。
  if (options.botContextAppend && typeof options.botContextAppend === 'string') {
    sdkOptions.systemPrompt = {
      type: 'preset',
      preset: 'claude_code',  // Required to use CLAUDE.md
      append: options.botContextAppend
    };
  } else {
    sdkOptions.systemPrompt = {
      type: 'preset',
      preset: 'claude_code'  // Required to use CLAUDE.md
    };
  }

  // Map setting sources for CLAUDE.md loading
  // This loads CLAUDE.md from project, user (~/.config/claude/CLAUDE.md), and local directories
  sdkOptions.settingSources = ['project', 'user', 'local'];

  // Map resume session
  if (sessionId) {
    sdkOptions.resume = sessionId;
  }

  // REQ-063: forward programmatic subagent definitions (worker roster compiled
  // by chat-websocket). sdkOptions is built from scratch above, so anything not
  // explicitly mapped here (including `agents`) would be silently dropped.
  if (options.agents && typeof options.agents === 'object' && Object.keys(options.agents).length > 0) {
    sdkOptions.agents = options.agents;
  }

  return sdkOptions;
}

/**
 * Adds a session to the active sessions map
 * @param {string} sessionId - Session identifier
 * @param {Object} queryInstance - SDK query instance
 * @param {Array<string>} tempImagePaths - Temp image file paths for cleanup
 * @param {string} tempDir - Temp directory for cleanup
 */
function addSession(sessionId, queryInstance, tempImagePaths = [], tempDir = null, writer = null) {
  activeSessions.set(sessionId, {
    instance: queryInstance,
    startTime: Date.now(),
    status: 'active',
    tempImagePaths,
    tempDir,
    writer
  });
}

/**
 * Removes a session from the active sessions map
 * @param {string} sessionId - Session identifier
 */
function removeSession(sessionId) {
  activeSessions.delete(sessionId);
}

/**
 * Gets a session from the active sessions map
 * @param {string} sessionId - Session identifier
 * @returns {Object|undefined} Session data or undefined
 */
function getSession(sessionId) {
  return activeSessions.get(sessionId);
}

// REQ-046 §13 ③ — bash kill 调度器:把 (appSessionId, bashTaskId) → SDK stopTask。
// 方案 C 精简版:不扫进程、不 abort 整个 run,直接调 queryInstance.stopTask。
// sessionManager(addSession/getSession)已存 queryInstance 句柄(L247)。
setBashKillDeps({
  resolveQueryInstance: (appSessionId) => {
    const session = getSession(appSessionId);
    // SDK queryInstance 提供 stopTask(taskId): Promise<void>(sdk.d.ts:2403-2408)
    const instance = session?.instance;
    if (instance && typeof instance.stopTask === 'function') {
      return { stopTask: (taskId) => instance.stopTask(taskId) };
    }
    return undefined;
  },
});

/**
 * Gets all active session IDs
 * @returns {Array<string>} Array of active session IDs
 */
function getAllSessions() {
  return Array.from(activeSessions.keys());
}

/**
 * Transforms SDK messages to WebSocket format expected by frontend
 * @param {Object} sdkMessage - SDK message object
 * @returns {Object} Transformed message ready for WebSocket
 */
function transformMessage(sdkMessage) {
  // Extract parent_tool_use_id for subagent tool grouping
  if (sdkMessage.parent_tool_use_id) {
    return {
      ...sdkMessage,
      parentToolUseId: sdkMessage.parent_tool_use_id
    };
  }
  return sdkMessage;
}

function readNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Extracts token usage from SDK messages.
 * Prefers per-step `message.usage` (Claude message payload), then falls back
 * to result-level usage/modelUsage for compatibility across SDK versions.
 * @param {Object} sdkMessage - SDK stream message
 * @returns {Object|null} Token budget object or null
 */
function extractTokenBudget(sdkMessage) {
  if (!sdkMessage || typeof sdkMessage !== 'object') {
    return null;
  }

  const messageUsage = sdkMessage.message?.usage || sdkMessage.usage;
  if (messageUsage && typeof messageUsage === 'object') {
    const directInputTokens = readNumber(messageUsage.input_tokens ?? messageUsage.inputTokens);
    const cacheCreationTokens = readNumber(messageUsage.cache_creation_input_tokens ?? messageUsage.cacheCreationInputTokens ?? messageUsage.cacheCreationTokens);
    const cacheReadTokens = readNumber(messageUsage.cache_read_input_tokens ?? messageUsage.cacheReadInputTokens ?? messageUsage.cacheReadTokens);
    const cacheTokens = cacheCreationTokens + cacheReadTokens;
    const inputTokens = directInputTokens + cacheTokens;
    const outputTokens = readNumber(messageUsage.output_tokens ?? messageUsage.outputTokens);
    const totalUsed = inputTokens + outputTokens;
    const contextWindow = parseInt(process.env.CONTEXT_WINDOW, 10) || 160000;

    return {
      used: totalUsed,
      total: contextWindow,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheCreationTokens,
      cacheTokens,
      breakdown: {
        input: inputTokens,
        output: outputTokens,
      },
    };
  }

  if (!sdkMessage.modelUsage || typeof sdkMessage.modelUsage !== 'object') {
    return null;
  }

  // Fallback for older SDK messages with only modelUsage
  const modelKey = Object.keys(sdkMessage.modelUsage)[0];
  const modelData = sdkMessage.modelUsage[modelKey];

  if (!modelData || typeof modelData !== 'object') {
    return null;
  }

  const inputTokens = readNumber(modelData.cumulativeInputTokens ?? modelData.inputTokens);
  const outputTokens = readNumber(modelData.cumulativeOutputTokens ?? modelData.outputTokens);
  const totalUsed = inputTokens + outputTokens;
  const contextWindow = parseInt(process.env.CONTEXT_WINDOW, 10) || 160000;

  return {
    used: totalUsed,
    total: contextWindow,
    inputTokens,
    outputTokens,
    breakdown: {
      input: inputTokens,
      output: outputTokens,
    },
  };
}

/**
 * Handles image processing for SDK queries
 * Saves base64 images to temporary files and returns modified prompt with file paths
 * @param {string} command - Original user prompt
 * @param {Array} images - Array of image objects with base64 data
 * @param {string} cwd - Working directory for temp file creation
 * @returns {Promise<Object>} {modifiedCommand, tempImagePaths, tempDir}
 */
async function handleImages(command, images, cwd) {
  const tempImagePaths = [];
  let tempDir = null;

  if (!images || images.length === 0) {
    return { modifiedCommand: command, tempImagePaths, tempDir };
  }

  try {
    // Create temp directory in the project directory
    const workingDir = cwd || process.cwd();
    tempDir = path.join(workingDir, '.tmp', 'images', Date.now().toString());
    await fs.mkdir(tempDir, { recursive: true });

    // Save each image to a temp file
    for (const [index, image] of images.entries()) {
      // Extract base64 data and mime type
      const matches = image.data.match(/^data:([^;]+);base64,(.+)$/);
      if (!matches) {
        console.error('Invalid image data format');
        continue;
      }

      const [, mimeType, base64Data] = matches;
      const extension = mimeType.split('/')[1] || 'png';
      const filename = `image_${index}.${extension}`;
      const filepath = path.join(tempDir, filename);

      // Write base64 data to file
      await fs.writeFile(filepath, Buffer.from(base64Data, 'base64'));
      tempImagePaths.push(filepath);
    }

    // Include the full image paths in the prompt
    let modifiedCommand = command;
    if (tempImagePaths.length > 0 && command && command.trim()) {
      const imageNote = `\n\n[Images provided at the following paths:]\n${tempImagePaths.map((p, i) => `${i + 1}. ${p}`).join('\n')}`;
      modifiedCommand = command + imageNote;
    }

    // Images processed
    return { modifiedCommand, tempImagePaths, tempDir };
  } catch (error) {
    console.error('Error processing images for SDK:', error);
    return { modifiedCommand: command, tempImagePaths, tempDir };
  }
}

/**
 * Cleans up temporary image files
 * @param {Array<string>} tempImagePaths - Array of temp file paths to delete
 * @param {string} tempDir - Temp directory to remove
 */
async function cleanupTempFiles(tempImagePaths, tempDir) {
  if (!tempImagePaths || tempImagePaths.length === 0) {
    return;
  }

  try {
    // Delete individual temp files
    for (const imagePath of tempImagePaths) {
      await fs.unlink(imagePath).catch(err =>
        console.error(`Failed to delete temp image ${imagePath}:`, err)
      );
    }

    // Delete temp directory
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(err =>
        console.error(`Failed to delete temp directory ${tempDir}:`, err)
      );
    }

    // Temp files cleaned
  } catch (error) {
    console.error('Error during temp file cleanup:', error);
  }
}

/**
 * Loads MCP server configurations from ~/.claude.json
 * @param {string} cwd - Current working directory for project-specific configs
 * @returns {Object|null} MCP servers object or null if none found
 */
async function loadMcpConfig(cwd) {
  try {
    const claudeConfigPath = path.join(os.homedir(), '.claude.json');

    // Check if config file exists
    try {
      await fs.access(claudeConfigPath);
    } catch (error) {
      // File doesn't exist, return null
      // No config file
      return null;
    }

    // Read and parse config file
    let claudeConfig;
    try {
      const configContent = await fs.readFile(claudeConfigPath, 'utf8');
      claudeConfig = JSON.parse(configContent);
    } catch (error) {
      console.error('Failed to parse ~/.claude.json:', error.message);
      return null;
    }

    // Extract MCP servers (merge global and project-specific)
    let mcpServers = {};

    // Add global MCP servers
    if (claudeConfig.mcpServers && typeof claudeConfig.mcpServers === 'object') {
      mcpServers = { ...claudeConfig.mcpServers };
      // Global MCP servers loaded
    }

    // Add/override with project-specific MCP servers
    if (claudeConfig.claudeProjects && cwd) {
      const projectConfig = claudeConfig.claudeProjects[cwd];
      if (projectConfig && projectConfig.mcpServers && typeof projectConfig.mcpServers === 'object') {
        mcpServers = { ...mcpServers, ...projectConfig.mcpServers };
        // Project MCP servers merged
      }
    }

    // Return null if no servers found
    if (Object.keys(mcpServers).length === 0) {
      return null;
    }
    return mcpServers;
  } catch (error) {
    console.error('Error loading MCP config:', error.message);
    return null;
  }
}

/**
 * Executes a Claude query using the SDK
 * @param {string} command - User prompt/command
 * @param {Object} options - Query options
 * @param {Object} ws - WebSocket connection
 * @returns {Promise<void>}
 */
async function queryClaudeSDK(command, options = {}, ws) {
  const { sessionId, sessionSummary } = options;
  let capturedSessionId = sessionId;
  let sessionCreatedSent = false;
  let tempImagePaths = [];
  let tempDir = null;

  const emitNotification = (event) => {
    notifyUserIfEnabled({
      userId: ws?.userId || null,
      writer: ws,
      event
    });
  };

  try {
    const resolvedModel = await providerModelsService.resolveResumeModel(
      'claude',
      sessionId,
      options.model,
    );

    // REQ-072: 模型值可带推断强度后缀（<model-id>|reasoning=<effort>，模型选择器分段器写入）。
    // 拆开后 model 只传纯 id 给 SDK；effort 经 spawn env CLAUDE_CODE_EFFORT_LEVEL 透传给 CLI
    // （env 链路已有注释：SDK 0.2.113 起 options.env 整体替换进程 env，mapCliOptionsToSDK 负责）。
    const parsedModelValue = splitClaudeModelReasoningSuffix(resolvedModel || options.model);

    // Map CLI options to SDK format
    const sdkOptions = mapCliOptionsToSDK({
      ...options,
      model: parsedModelValue.model || options.model,
      ...(parsedModelValue.reasoning ? { claudeReasoningEffort: parsedModelValue.reasoning } : {}),
    });

    // Load MCP configuration (~/.claude.json) + merge any caller-provided servers.
    // The kanban runner injects the planrla-kanban MCP here so the agent can
    // self-drive via the task_next/task_status tools, without relying on a
    // worktree .mcp.json being auto-discovered.
    const fileMcp = await loadMcpConfig(options.cwd);
    const mcpServers = { ...(fileMcp || {}), ...(options.mcpServers || {}) };
    if (Object.keys(mcpServers).length > 0) {
      sdkOptions.mcpServers = mcpServers;
    }

    // REQ-043: goal stage 的 maxTurns 上限(SDK 原生截断 → error_max_turns reject)
    if (options.maxTurns) sdkOptions.maxTurns = options.maxTurns;

    // REQ-063: worker dispatch 会经 options.agents 传单条目角色卡,但同一 query
    // 也允许主 Agent 轮带多名员工(mapCliOptionsToSDK 透传)。两处兼容,主轮优先。

    // Handle images - save to temp files and modify prompt
    const imageResult = await handleImages(command, options.images, options.cwd);
    const finalCommand = imageResult.modifiedCommand;
    tempImagePaths = imageResult.tempImagePaths;
    tempDir = imageResult.tempDir;

    sdkOptions.hooks = {
      Notification: [{
        matcher: '',
        hooks: [async (input) => {
          const message = typeof input?.message === 'string' ? input.message : 'Claude requires your attention.';
          emitNotification(createNotificationEvent({
            provider: 'claude',
            sessionId: capturedSessionId || sessionId || null,
            kind: 'action_required',
            code: 'agent.notification',
            meta: { message, sessionName: sessionSummary },
            severity: 'warning',
            requiresUserAction: true,
            dedupeKey: `claude:hook:notification:${capturedSessionId || sessionId || 'none'}:${message}`
          }));
          return {};
        }]
      }],
      // REQ-038/REQ-037: PreToolUse interception of AskUserQuestion in
      // bypassPermissions mode (where canUseTool below is skipped), plus
      // opt-in hook_event liveness signals for the kanban runner
      // (options.emitHookEvents). See server/modules/kanban/claude-hooks.ts.
      ...createKanbanClaudeHooks({
        send: (msg) => ws.send(msg),
        waitForToolApproval,
        createRequestId,
        getSessionId: () => capturedSessionId || sessionId || null,
        emitHookEvents: options.emitHookEvents === true,
        goalCondition: options.goalCondition,  // REQ-043
        askUserQuestionAutoContinue: options.askUserQuestionAutoContinue === true,
        askUserQuestionAutoContinueTimeoutMs: options.askUserQuestionAutoContinueTimeoutMs,
        onActionRequired: ({ requestId, toolName }) => {
          emitNotification(createNotificationEvent({
            provider: 'claude',
            sessionId: capturedSessionId || sessionId || null,
            kind: 'action_required',
            code: 'permission.required',
            meta: { toolName, sessionName: sessionSummary },
            severity: 'warning',
            requiresUserAction: true,
            dedupeKey: `claude:permission:${capturedSessionId || sessionId || 'none'}:${requestId}`
          }));
        },
        log: (m) => console.log(m),
      }),
    };

    // Caveat: in 'auto' and 'bypassPermissions' modes the SDK resolves approval
    // at the permission-mode step and skips this callback, so interactive tools
    // won't reach the UI through it — the classifier/bypass auto-approves them
    // and the model acts on a generated answer. AskUserQuestion is therefore
    // intercepted by the PreToolUse hook above (runs before the mode check);
    // ExitPlanMode remains plan-mode-only, where this callback does fire.
    sdkOptions.canUseTool = async (toolName, input, context) => {
      const requiresInteraction = TOOLS_REQUIRING_INTERACTION.has(toolName);

      if (!requiresInteraction) {
        if (sdkOptions.permissionMode === 'bypassPermissions') {
          return { behavior: 'allow', updatedInput: input };
        }

        const isDisallowed = (sdkOptions.disallowedTools || []).some(entry =>
          matchesToolPermission(entry, toolName, input)
        );
        if (isDisallowed) {
          return { behavior: 'deny', message: 'Tool disallowed by settings' };
        }

        const isAllowed = (sdkOptions.allowedTools || []).some(entry =>
          matchesToolPermission(entry, toolName, input)
        );
        if (isAllowed) {
          return { behavior: 'allow', updatedInput: input };
        }
      }

      const requestId = createRequestId();
      ws.send(createNormalizedMessage({ kind: 'permission_request', requestId, toolName, input, sessionId: capturedSessionId || sessionId || null, provider: 'claude' }));
      emitNotification(createNotificationEvent({
        provider: 'claude',
        sessionId: capturedSessionId || sessionId || null,
        kind: 'action_required',
        code: 'permission.required',
        meta: { toolName, sessionName: sessionSummary },
        severity: 'warning',
        requiresUserAction: true,
        dedupeKey: `claude:permission:${capturedSessionId || sessionId || 'none'}:${requestId}`
      }));

      const decision = await waitForToolApproval(requestId, {
        // AskUserQuestion respects the auto-continue timeout when enabled;
        // ExitPlanMode and other interactive tools keep waiting indefinitely.
        // REQ-066: deliver 路径可注入 permissionApprovalTimeoutMs(needs-you 窗口,
        // 默认 24h);chat 路径不传 → undefined → 沿用 55s 默认,行为字节不变。
        timeoutMs: requiresInteraction && toolName === 'AskUserQuestion' && options.askUserQuestionAutoContinue
          ? (Number(options.askUserQuestionAutoContinueTimeoutMs) || 300000)
          : (requiresInteraction ? 0
            : (options.permissionApprovalTimeoutMs
              ? Math.max(1000, Number(options.permissionApprovalTimeoutMs) || 55000)
              : undefined)),
        signal: context?.signal,
        metadata: {
          _sessionId: capturedSessionId || sessionId || null,
          _toolName: toolName,
          _input: input,
          _receivedAt: new Date(),
        },
        sessionName: sessionSummary || null,   // REQ-066 决策 E: 审批卡会话名
        exposeChatApproval: options.emitHookEvents !== true,
        onCancel: (reason) => {
          ws.send(createNormalizedMessage({ kind: 'permission_cancelled', requestId, reason, sessionId: capturedSessionId || sessionId || null, provider: 'claude' }));
        }
      });
      if (!decision) {
        // Timeout. For AskUserQuestion auto-continue, frame the denial so the
        // model knows the user simply did not answer and should proceed with a
        // reasonable default rather than treating it as a hard error.
        const autoContinue = requiresInteraction && toolName === 'AskUserQuestion' && options.askUserQuestionAutoContinue;
        return {
          behavior: 'deny',
          message: autoContinue
            ? 'The user did not respond within the auto-continue timeout. Proceed with a reasonable default.'
            : 'Permission request timed out',
        };
      }

      if (decision.cancelled) {
        return { behavior: 'deny', message: 'Permission request cancelled' };
      }

      if (decision.allow) {
        if (decision.rememberEntry && typeof decision.rememberEntry === 'string') {
          if (!sdkOptions.allowedTools.includes(decision.rememberEntry)) {
            sdkOptions.allowedTools.push(decision.rememberEntry);
          }
          if (Array.isArray(sdkOptions.disallowedTools)) {
            sdkOptions.disallowedTools = sdkOptions.disallowedTools.filter(entry => entry !== decision.rememberEntry);
          }
        }
        return { behavior: 'allow', updatedInput: decision.updatedInput ?? input };
      }

      return { behavior: 'deny', message: decision.message ?? 'User denied tool use' };
    };

    // Set stream-close timeout for interactive tools (Query constructor reads it synchronously). Claude Agent SDK has a default of 5s and this overrides it
    const prevStreamTimeout = process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT;
    // REQ-066: needs-you 窗口超过默认 300s 时把 stream-close 超时对齐到
    // 窗口+60s 余量,防 SDK 在长挂起期间断流。spike 结论 RESULT=A(实测 660s
    // 挂起流保持)——本分支保守保留,只影响注入大窗口的 deliver 路径。
    const approvalWindowMs = Number(options.permissionApprovalTimeoutMs) || 0;
    if (approvalWindowMs > 300_000) {
      process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT = String(approvalWindowMs + 60_000);
    }
    process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT = '300000';

    let queryInstance;
    try {
      queryInstance = query({
        prompt: finalCommand,
        options: sdkOptions
      });
    } catch (hookError) {
      // Older/newer SDK versions may not accept hook shapes yet.
      // Keep notification behavior operational via runtime events even if hook registration fails.
      console.warn('Failed to initialize Claude query with hooks, retrying without hooks:', hookError?.message || hookError);
      delete sdkOptions.hooks;
      queryInstance = query({
        prompt: finalCommand,
        options: sdkOptions
      });
    }

    // Restore immediately — Query constructor already captured the value
    if (prevStreamTimeout !== undefined) {
      process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT = prevStreamTimeout;
    } else {
      delete process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT;
    }

    // Track the query instance for abort capability
    if (capturedSessionId) {
      addSession(capturedSessionId, queryInstance, tempImagePaths, tempDir, ws);
    }

    // Process streaming messages
    console.log('Starting async generator loop for session:', capturedSessionId || 'NEW');
    for await (const message of queryInstance) {
      // Capture session ID from first message
      if (message.session_id && !capturedSessionId) {

        capturedSessionId = message.session_id;
        addSession(capturedSessionId, queryInstance, tempImagePaths, tempDir, ws);

        // Set session ID on writer
        if (ws.setSessionId && typeof ws.setSessionId === 'function') {
          ws.setSessionId(capturedSessionId);
        }

        // Send session-created event only once for new sessions
        if (!sessionId && !sessionCreatedSent) {
          sessionCreatedSent = true;
          ws.send(createNormalizedMessage({ kind: 'session_created', newSessionId: capturedSessionId, sessionId: capturedSessionId, provider: 'claude' }));
        }
      } else {
        // session_id already captured
      }

      // Transform and normalize message via adapter
      const transformedMessage = transformMessage(message);
      const sid = capturedSessionId || sessionId || null;

      // Use adapter to normalize SDK events into NormalizedMessage[]
      const normalized = sessionsService.normalizeMessage('claude', transformedMessage, sid);

      // REQ-046 §13 ⑤ — background bash 解析(parser 纯函数 + registry.apply)。
      // provider 的 normalizeMessage 对 `type:'system'` 的 task_* 消息**不产出归一化项**
      // (只识别 content_block_delta / role:user|assistant / tool_use 等),所以 task_*
      // 会在归一化时被丢。这里为 task_* system 消息合成一个伪 NormalizedMessage(带
      // subtype + task_id + patch + status)再喂 parser。parser 识别这些字段产出 op。
      try {
        const ctx = { priorTaskIds: backgroundTaskRegistry.bashTaskIdsForSession(sid || '') };
        const rawType = transformedMessage?.type || transformedMessage?.message?.type;
        const rawSubtype = transformedMessage?.subtype;
        if (rawType === 'system' && typeof rawSubtype === 'string' &&
            (rawSubtype === 'task_started' || rawSubtype === 'task_updated' || rawSubtype === 'task_notification')) {
          const synth = createNormalizedMessage({
            kind: 'task_notification',
            sessionId: sid,
            provider: 'claude',
            ...transformedMessage, // 透传 task_id / tool_use_id / patch / status
          });
          const op = parseBashTaskEvent(synth, ctx);
          if (op && op.kind !== 'noop') backgroundTaskRegistry.apply(op);
        }
        for (const msg of normalized) {
          const op = parseBashTaskEvent(msg, ctx);
          if (op && op.kind !== 'noop') backgroundTaskRegistry.apply(op);
        }
      } catch (bgErr) {
        // 单坏 event 不崩主循环
        console.warn('[bg-task] bash parse failed:', bgErr?.message || bgErr);
      }

      for (const msg of normalized) {
        // Preserve parentToolUseId from SDK wrapper for subagent tool grouping
        if (transformedMessage.parentToolUseId && !msg.parentToolUseId) {
          msg.parentToolUseId = transformedMessage.parentToolUseId;
        }
        ws.send(msg);
      }

      // Extract and send token budget updates from assistant/result usage payloads
      const tokenBudgetData = extractTokenBudget(message);
      if (tokenBudgetData) {
        ws.send(createNormalizedMessage({ kind: 'status', text: 'token_budget', tokenBudget: tokenBudgetData, sessionId: capturedSessionId || sessionId || null, provider: 'claude' }));
      }
    }

    // Clean up session on completion
    if (capturedSessionId) {
      removeSession(capturedSessionId);
    }

    // Clean up temporary image files
    await cleanupTempFiles(tempImagePaths, tempDir);

    // Send the terminal completion event — skipped for aborted runs, whose
    // terminal `complete` (aborted: true) was already sent by abort-session.
    const wasAborted = capturedSessionId ? abortedSessionIds.delete(capturedSessionId) : false;
    if (!wasAborted) {
      ws.send(createCompleteMessage({ provider: 'claude', sessionId: capturedSessionId || sessionId || null, exitCode: 0 }));
    }
    notifyRunStopped({
      userId: ws?.userId || null,
      provider: 'claude',
      sessionId: capturedSessionId || sessionId || null,
      sessionName: sessionSummary,
      stopReason: wasAborted ? 'aborted' : 'completed'
    });
    // Complete

  } catch (error) {
    console.error('SDK query error:', error);

    // Clean up session on error
    if (capturedSessionId) {
      removeSession(capturedSessionId);
    }

    // Clean up temporary image files on error
    await cleanupTempFiles(tempImagePaths, tempDir);

    const wasAborted = capturedSessionId ? abortedSessionIds.delete(capturedSessionId) : false;
    if (wasAborted) {
      // The abort already produced the terminal complete; a generator throw
      // caused by interrupt() is expected noise, not a user-facing error.
      return;
    }

    // Check if Claude CLI is installed for a clearer error message
    const installed = await providerAuthService.isProviderInstalled('claude');
    const errorContent = !installed
      ? 'Claude Code is not installed. Please install it first: https://docs.anthropic.com/en/docs/claude-code'
      : error.message;

    // Send error to WebSocket, then the terminal complete
    ws.send(createNormalizedMessage({ kind: 'error', content: errorContent, sessionId: capturedSessionId || sessionId || null, provider: 'claude' }));
    ws.send(createCompleteMessage({ provider: 'claude', sessionId: capturedSessionId || sessionId || null, exitCode: 1 }));
    notifyRunFailed({
      userId: ws?.userId || null,
      provider: 'claude',
      sessionId: capturedSessionId || sessionId || null,
      sessionName: sessionSummary,
      error
    });
  }
}

/**
 * Aborts an active SDK session
 * @param {string} sessionId - Session identifier
 * @returns {boolean} True if session was aborted, false if not found
 */
async function abortClaudeSDKSession(sessionId) {
  const session = getSession(sessionId);

  if (!session) {
    console.log(`Session ${sessionId} not found`);
    return false;
  }

  try {
    console.log(`Aborting SDK session: ${sessionId}`);

    // Mark before interrupting so the run loop knows not to emit its own
    // terminal complete (the abort handler sends the aborted one).
    abortedSessionIds.add(sessionId);

    // Call interrupt() on the query instance
    await session.instance.interrupt();

    // Update session status
    session.status = 'aborted';

    // Clean up temporary image files
    await cleanupTempFiles(session.tempImagePaths, session.tempDir);

    // Clean up session
    removeSession(sessionId);

    return true;
  } catch (error) {
    console.error(`Error aborting session ${sessionId}:`, error);
    // The run keeps going; let it emit its own terminal complete.
    abortedSessionIds.delete(sessionId);
    return false;
  }
}

/**
 * Checks if an SDK session is currently active
 * @param {string} sessionId - Session identifier
 * @returns {boolean} True if session is active
 */
function isClaudeSDKSessionActive(sessionId) {
  const session = getSession(sessionId);
  return session && session.status === 'active';
}

/**
 * Gets all active SDK session IDs
 * @returns {Array<string>} Array of active session IDs
 */
function getActiveClaudeSDKSessions() {
  return getAllSessions();
}

/**
 * Get pending tool approvals for a specific session.
 * @param {string} sessionId - The session ID
 * @returns {Array} Array of pending permission request objects
 */
function getPendingApprovalsForSession(sessionId) {
  const pending = [];
  for (const [requestId, resolver] of pendingToolApprovals.entries()) {
    if (resolver._sessionId === sessionId) {
      pending.push({
        requestId,
        toolName: resolver._toolName || 'UnknownTool',
        input: resolver._input,
        context: resolver._context,
        sessionId,
        receivedAt: resolver._receivedAt || new Date(),
      });
    }
  }
  return pending;
}

/**
 * Reconnect a session's WebSocketWriter to a new raw WebSocket.
 * Called when client reconnects (e.g. page refresh) while SDK is still running.
 * @param {string} sessionId - The session ID
 * @param {Object} newRawWs - The new raw WebSocket connection
 * @returns {boolean} True if writer was successfully reconnected
 */
function reconnectSessionWriter(sessionId, newRawWs) {
  const session = getSession(sessionId);
  if (!session?.writer?.updateWebSocket) return false;
  session.writer.updateWebSocket(newRawWs);
  console.log(`[RECONNECT] Writer swapped for session ${sessionId}`);
  return true;
}

// Export public API
export {
  queryClaudeSDK,
  abortClaudeSDKSession,
  isClaudeSDKSessionActive,
  getActiveClaudeSDKSessions,
  resolveToolApproval,
  removeToolApproval,
  getPendingApprovalsForSession,
  reconnectSessionWriter,
  waitForToolApproval,
  listPendingChatApprovals,
  setChatApprovalListener
};
