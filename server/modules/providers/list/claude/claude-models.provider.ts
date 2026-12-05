import { readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { sessionsDb } from '@/modules/database/index.js';
import type { IProviderModels } from '@/shared/interfaces.js';
import type {
  ProviderChangeActiveModelInput,
  ProviderCurrentActiveModel,
  ProviderModelsDefinition,
  ProviderSessionActiveModelChange,
} from '@/shared/types.js';
import {
  buildDefaultProviderCurrentActiveModel,
  writeProviderSessionActiveModelChange,
} from '@/shared/utils.js';

// ---------------- REQ-072 动态目录 ----------------

/** 推断强度后缀 value 约定：`<model-id>|reasoning=<effort>`（active-model 存储通道复用）。 */
export const REASONING_SUFFIX_PATTERN = /\|reasoning=([A-Za-z0-9_-]*)$/;

export type ModelReasoningSuffix = { model: string; reasoning: string | null };

/** 把 `<model>|reasoning=<effort>` 拆成模型 id 与 effort；无后缀/空 effort 时 reasoning=null。 */
export const splitModelReasoningSuffix = (rawValue: string): ModelReasoningSuffix => {
  const match = REASONING_SUFFIX_PATTERN.exec(rawValue);
  if (!match) {
    return { model: rawValue, reasoning: null };
  }
  return { model: rawValue.slice(0, match.index), reasoning: match[1] || null };
};

/** 拼接模型 id 与推断强度后缀；effort 为空时原样返回模型 id。 */
export const joinModelReasoningSuffix = (model: string, reasoning: string | null): string => (
  reasoning ? `${model}|reasoning=${reasoning}` : model
);

/** 代理 /v1/models 单条模型的推断强度档位。 */
export type ProxyReasoningEffort = {
  value: string;
  label: string;
  default?: boolean;
};

/** 代理 /v1/models 解析后的单模型条目。 */
export type ProxyModelEntry = {
  id: string;
  contextWindow?: number;
  reasoningEfforts: ProxyReasoningEffort[];
};

const SETTINGS_ENV_CACHE_TTL_MS = 5 * 60 * 1000;

type SettingsEnvCache = {
  env: Record<string, unknown>;
  mtimeMs: number;
  loadedAt: number;
};

let settingsEnvCache: SettingsEnvCache | null = null;

const isPlainRecord = (value: unknown): value is Record<string, unknown> => (
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
);

const readOptionalString = (value: unknown): string | null => (
  typeof value === 'string' && value.trim() ? value.trim() : null
);

const getClaudeSettingsPath = (): string => path.join(os.homedir(), '.claude', 'settings.json');

/**
 * 读取 ~/.claude/settings.json 的 env 段（REQ-072）。
 * 5 分钟 TTL + mtime 失效；只返回 env 段（AUTH_TOKEN 保留供内部使用，调用方绝不能写日志/返回体）。
 */
export const readClaudeSettingsEnv = async (
  options: { settingsPath?: string; now?: () => number } = {},
): Promise<Record<string, unknown>> => {
  const settingsPath = options.settingsPath ?? getClaudeSettingsPath();
  const now = options.now ?? (() => Date.now());

  try {
    const fileStat = await stat(settingsPath);
    const mtimeMs = fileStat.mtimeMs;
    if (
      settingsEnvCache
      && settingsEnvCache.mtimeMs === mtimeMs
      && now() - settingsEnvCache.loadedAt < SETTINGS_ENV_CACHE_TTL_MS
    ) {
      return settingsEnvCache.env;
    }

    const content = await readFile(settingsPath, 'utf8');
    const parsed = isPlainRecord(JSON.parse(content)) ? JSON.parse(content) as Record<string, unknown> : {};
    const env = isPlainRecord(parsed.env) ? parsed.env as Record<string, unknown> : {};
    settingsEnvCache = { env, mtimeMs, loadedAt: now() };
    return env;
  } catch {
    return {};
  }
};

/** 测试注入点：清空 settings env 内存缓存。 */
export const resetClaudeSettingsEnvCacheForTests = (): void => {
  settingsEnvCache = null;
};

/** 代理条目是否可作聊天候选（有 api_types 时须含对话类；无该字段视为可聊）。 */
const isChatCapableProxyEntry = (entry: ProxyModelEntry & { apiTypes?: string[] }): boolean => {
  const apiTypes = (entry as { apiTypes?: unknown }).apiTypes;
  if (!Array.isArray(apiTypes) || apiTypes.length === 0) {
    return true;
  }
  return apiTypes.some((apiType) => typeof apiType === 'string'
    && /chat|responses|messages|complete/i.test(apiType));
};

/** 四个能力档位（顺序即目录展示顺序：fable→opus→sonnet→haiku；default 行置顶由调用方处理）。 */
const TIER_KEYS = ['fable', 'opus', 'sonnet', 'haiku'] as const;

/** 各档位语义描述（ANTHROPIC_MODEL 描述缺失时的兜底文案）。 */
const TIER_DESCRIPTIONS: Record<(typeof TIER_KEYS)[number], string> = {
  fable: 'Most capable for your hardest and longest-running tasks',
  opus: 'Most capable for complex work',
  sonnet: 'Efficient for everyday tasks',
  haiku: 'Fastest for quick answers',
};

type TierRow = { value: string; label: string; description: string; tier: (typeof TIER_KEYS)[number] | 'default' };

/**
 * settings env → 目录定义（REQ-072 第一级 fallback）。
 * 四档+default 任一有值即产出行；完全没有档位模型时返回 null（调用方继续走代理/内置表）。
 */
export const buildClaudeDefinitionFromSettingsEnv = (
  env: Record<string, unknown>,
): ProviderModelsDefinition | null => {
  const defaultModel = readOptionalString(env.ANTHROPIC_DEFAULT_MODEL);

  const rows: TierRow[] = [];
  for (const tier of TIER_KEYS) {
    const value = readOptionalString(env[`ANTHROPIC_DEFAULT_${tier.toUpperCase()}_MODEL`]);
    if (!value) continue;
    const friendlyName = readOptionalString(env[`ANTHROPIC_DEFAULT_${tier.toUpperCase()}_MODEL_NAME`]);
    rows.push({
      value,
      label: friendlyName ?? value,
      description: TIER_DESCRIPTIONS[tier],
      tier,
    });
  }

  if (rows.length === 0 && !defaultModel) {
    return null;
  }

  // default 行置顶（推荐语义用排序表达，REQ-071 同约定）
  const orderedOptions: ProviderModelsDefinition['OPTIONS'] = [];
  if (defaultModel) {
    const existing = rows.find((row) => row.value === defaultModel);
    const label = readOptionalString(env.ANTHROPIC_MODEL_NAME)
      ?? (existing ? undefined : defaultModel);
    orderedOptions.push({
      value: defaultModel,
      label: existing
        ? existing.label
        : (label ?? defaultModel),
      description: existing
        ? existing.description
        : 'Recommended for most tasks',
    });
  }
  for (const row of rows) {
    if (defaultModel && row.value === defaultModel) continue;
    orderedOptions.push({ value: row.value, label: row.label, description: row.description });
  }

  return {
    OPTIONS: orderedOptions,
    DEFAULT: defaultModel ?? orderedOptions[0]?.value ?? 'default',
  };
};

/**
 * 代理 /v1/models payload → 以模型 id 为键的目录（REQ-072 第二级 fallback 的数据源）。
 * 容忍脏数据；只保留 id 为非空字符串的条目。
 */
export const parseProxyModelsPayload = (payload: unknown): Map<string, ProxyModelEntry> => {
  const result = new Map<string, ProxyModelEntry>();
  if (!isPlainRecord(payload) || !Array.isArray(payload.data)) {
    return result;
  }

  for (const item of payload.data) {
    if (!isPlainRecord(item) || typeof item.id !== 'string' || !item.id.trim()) {
      continue;
    }
    const efforts: ProxyReasoningEffort[] = Array.isArray(item.reasoning_efforts)
      ? (item.reasoning_efforts as unknown[])
        .filter((effort): effort is ProxyReasoningEffort => isPlainRecord(effort)
          && typeof (effort as { value?: unknown }).value === 'string'
          && (effort as { value: unknown }).value !== ''
          && typeof (effort as { label?: unknown }).label === 'string')
        .map((effort) => ({
          value: effort.value,
          label: effort.label,
          ...(effort.default === true ? { default: true } : {}),
        }))
      : [];
    const contextWindow = typeof item.context_window === 'number'
      ? item.context_window
      : (isPlainRecord(item.capabilities) && typeof item.capabilities.context_length === 'number'
        ? item.capabilities.context_length
        : undefined);
    result.set(item.id, {
      id: item.id,
      contextWindow,
      reasoningEfforts: efforts,
    });
  }

  return result;
};

/**
 * settings 目录行 ∪ 代理目录（REQ-072 合并层）。
 * 代理能补：缺失 label（用 id）、推断强度档位。settings 里的 friendly name 永不被代理覆盖。
 * `[1m]` 等 size 后缀在代理侧不存在时剥离后再匹配（glm/glm-5.3-flash[1m] ↔ glm/glm-5.3-flash）。
 */
export const mergeSettingsOptionsWithProxyCatalog = (
  definition: ProviderModelsDefinition,
  proxyCatalog: Map<string, ProxyModelEntry>,
): ProviderModelsDefinition => {
  const withProxy = definition.OPTIONS.map((option) => {
    const direct = proxyCatalog.get(option.value);
    if (direct) {
      return { ...option, reasoningEfforts: direct.reasoningEfforts };
    }
    const baseMatch = splitModelReasoningSuffix(option.value).model.replace(/\[[^\]]+\]$/, '');
    const base = baseMatch !== option.value ? proxyCatalog.get(baseMatch) : undefined;
    if (base) {
      return { ...option, reasoningEfforts: base.reasoningEfforts };
    }
    return { ...option, reasoningEfforts: [] };
  });

  return { OPTIONS: withProxy, DEFAULT: definition.DEFAULT };
};

export const CLAUDE_FALLBACK_MODELS: ProviderModelsDefinition = {
  OPTIONS: [
    {
      value: 'default',
      label: 'Default',
      description: 'Use the default model (currently Opus 4.8 (1M context)) · $5/$25 per Mtok',
    },
    {
      value: 'fable',
      label: 'Fable',
      description: 'Fable 5 · Most capable for your hardest and longest-running tasks · Uses your limits ~2× faster than Opus',
    },
    {
      value: "sonnet",
      label: "Sonnet",
      description: "Sonnet 4.6 · Best for everyday tasks · $3/$15 per Mtok",
    },
    {
      value: 'sonnet[1m]',
      label: 'Sonnet (1M context)',
      description: 'Sonnet 4.6 for long sessions · $3/$15 per Mtok',
    },
    {
      value: 'opus[1m]',
      label: 'Opus 4.8 (1M context)',
      description: 'Opus 4.8 with 1M context · Most capable for complex work · $5/$25 per Mtok',
    },
    {
      value: 'haiku',
      label: 'Haiku',
      description: 'Haiku 4.5 · Fastest for quick answers · $1/$5 per Mtok',
    },
  ],
  DEFAULT: 'default',
};
type ClaudeInitEvent = {
  sessionId?: string;
  session_id?: string;
  type?: string;
  subtype?: string;
  model?: string;
  message?: {
    content?: unknown;
    model?: string;
  };
};

const ANSI_PATTERN = new RegExp(
  '[\\u001B\\u009B][[\\]()#;?]*(?:'
  + '(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]'
  + '|(?:[\\dA-PR-TZcf-ntqry=><~]))',
  'g',
);

const extractClaudeEventModel = (event: ClaudeInitEvent, sessionId: string): string | null => {
  const eventSessionId = event.sessionId ?? event.session_id;
  if (eventSessionId && eventSessionId !== sessionId) {
    return null;
  }

  const contentModel = extractClaudeModelFromMessageContent(event.message?.content);
  if (contentModel) {
    return contentModel;
  }

  const directModel = event.model?.trim();
  if (directModel) {
    return directModel;
  }

  const messageModel = event.message?.model?.trim();
  return messageModel || null;
};

const stripAnsi = (value: string): string => value.replace(ANSI_PATTERN, '');

const extractTaggedContent = (content: string, tagName: string): string | null => {
  const escapedTagName = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`<${escapedTagName}>([\\s\\S]*?)<\\/${escapedTagName}>`).exec(content);
  return match ? match[1] : null;
};

const extractClaudeModelFromTextContent = (content: string): string | null => {
  const localCommandStdout = extractTaggedContent(content, 'local-command-stdout');
  if (localCommandStdout !== null) {
    const cleanedStdout = stripAnsi(localCommandStdout).replace(/\s+/g, ' ').trim();
    const changedModel = /(?:set|changed|switched)\s+model\s+to\s+(.+?)\.?$/i.exec(cleanedStdout);
    if (changedModel?.[1]?.trim()) {
      return changedModel[1].trim();
    }
  }

  const modelTag = extractTaggedContent(content, 'model')?.trim();
  return modelTag || null;
};

const extractClaudeModelFromMessageContent = (content: unknown): string | null => {
  if (typeof content === 'string') {
    return extractClaudeModelFromTextContent(content);
  }

  if (!Array.isArray(content)) {
    return null;
  }

  for (const part of content) {
    if (!part || typeof part !== 'object' || !('text' in part) || typeof part.text !== 'string') {
      continue;
    }

    const model = extractClaudeModelFromTextContent(part.text);
    if (model) {
      return model;
    }
  }

  return null;
};

const readClaudeSessionModelFromJsonl = async (
  sessionId: string,
  jsonlPath: string,
): Promise<ProviderCurrentActiveModel | null> => {
  const content = await readFile(jsonlPath, 'utf8');
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const event = JSON.parse(lines[index]) as ClaudeInitEvent;
      const model = extractClaudeEventModel(event, sessionId);
      if (model) {
        return { model };
      }
    } catch {
      // Skip malformed JSONL lines that can happen during concurrent writes.
    }
  }

  return null;
};

export class ClaudeProviderModels implements IProviderModels {
  /**
   * REQ-072 目录 fallback 链：真机 settings.json env 四档 → 本地代理 /v1/models 补全 → 内置表。
   * 任一级产出目录即返回；代理标签只用于补缺（settings 友好名不被覆盖）。
   */
  async getSupportedModels(): Promise<ProviderModelsDefinition> {
    // 第一级：~/.claude/settings.json env 段（AUTH_TOKEN 只在内部使用，绝不进返回体）
    const settingsEnv = await readClaudeSettingsEnv();
    const settingsDefinition = buildClaudeDefinitionFromSettingsEnv(settingsEnv);
    if (settingsDefinition) {
      // 第二级：代理目录补全（推断强度/缺失标签）；代理不可达时静默用 settings 目录
      const proxyCatalog = await this.fetchProxyModelCatalog(settingsEnv);
      return proxyCatalog
        ? mergeSettingsOptionsWithProxyCatalog(settingsDefinition, proxyCatalog)
        : settingsDefinition;
    }

    // 第二级（settings 无任何档位模型时代理独立成目录）
    const proxyCatalog = await this.fetchProxyModelCatalog(settingsEnv);
    if (proxyCatalog && proxyCatalog.size > 0) {
      const options = [...proxyCatalog.values()]
        .filter((entry) => isChatCapableProxyEntry(entry))
        .map((entry) => ({
          value: entry.id,
          label: entry.id,
          description: '',
          reasoningEfforts: entry.reasoningEfforts,
        }));
      if (options.length > 0) {
        const defaultModel = readOptionalString(settingsEnv.ANTHROPIC_DEFAULT_MODEL);
        return {
          OPTIONS: options,
          DEFAULT: defaultModel && options.some((option) => option.value === defaultModel)
            ? defaultModel
            : options[0]?.value ?? 'default',
        };
      }
    }

    // 第三级：内置兜底表
    return CLAUDE_FALLBACK_MODELS;
  }

  /**
   * 拉取本地代理 /v1/models 目录（REQ-072）。
   * base URL 取 env 段 ANTHROPIC_BASE_URL（settings.json 优先，回落进程 env）。
   * 拉取失败/超时返回 null（调用方走下一级 fallback），绝不抛错打断目录构建。
   * AUTH_TOKEN 只作为 Authorization 头使用，不写日志。
   */
  private async fetchProxyModelCatalog(
    settingsEnv: Record<string, unknown>,
  ): Promise<Map<string, ProxyModelEntry> | null> {
    const baseUrl = readOptionalString(settingsEnv.ANTHROPIC_BASE_URL)
      ?? readOptionalString(process.env.ANTHROPIC_BASE_URL);
    if (!baseUrl) {
      return null;
    }

    const authToken = readOptionalString(settingsEnv.ANTHROPIC_AUTH_TOKEN)
      ?? readOptionalString(process.env.ANTHROPIC_AUTH_TOKEN);

    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
      }
      const response = await fetch(new URL('/v1/models', baseUrl), {
        headers,
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) {
        return null;
      }
      return parseProxyModelsPayload(await response.json());
    } catch {
      return null;
    }
  }

  async getCurrentActiveModel(sessionId?: string): Promise<ProviderCurrentActiveModel> {
    if (!sessionId?.trim()) {
      return buildDefaultProviderCurrentActiveModel(await this.getSupportedModels());
    }

    try {
      const jsonlPath = sessionsDb.getSessionById(sessionId)?.jsonl_path;
      const activeModel = jsonlPath
        ? await readClaudeSessionModelFromJsonl(sessionId, jsonlPath)
        : null;
      if (activeModel?.model) {
        return activeModel;
      }
    } catch {
      // Fall through to the provider default when the session-backed lookup fails.
    }

    return buildDefaultProviderCurrentActiveModel(await this.getSupportedModels());
  }

  async changeActiveModel(
    input: ProviderChangeActiveModelInput,
  ): Promise<ProviderSessionActiveModelChange> {
    return writeProviderSessionActiveModelChange('claude', input);
  }
}
