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
  ownedBy?: string;
  apiTypes?: string[];
};

const SETTINGS_ENV_CACHE_TTL_MS = 5 * 60 * 1000;

type SettingsEnvCache = {
  env: Record<string, unknown>;
  /** REQ-072 复验修复①：settings.json 顶层 modelPicker 段（Orca 同款数据源）。 */
  modelPicker: Record<string, unknown> | null;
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
 * modelPicker 段经 readClaudeSettingsModelPicker 单独读取（同缓存）。
 */
export const readClaudeSettingsEnv = async (
  options: { settingsPath?: string; now?: () => number } = {},
): Promise<Record<string, unknown>> => {
  await readClaudeSettingsDocument(options);
  return settingsEnvCache?.env ?? {};
};

/**
 * 读取 settings.json 顶层 modelPicker 段（REQ-072 复验修复①）。
 * 与 readClaudeSettingsEnv 共享同一文件缓存（mtime + TTL）。
 */
export const readClaudeSettingsModelPicker = async (
  options: { settingsPath?: string; now?: () => number } = {},
): Promise<Record<string, unknown> | null> => {
  await readClaudeSettingsDocument(options);
  return settingsEnvCache?.modelPicker ?? null;
};

/** 内部：读 settings.json 全文并刷新缓存（env 段 + modelPicker 段）。 */
const readClaudeSettingsDocument = async (
  options: { settingsPath?: string; now?: () => number } = {},
): Promise<void> => {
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
      return;
    }

    const content = await readFile(settingsPath, 'utf8');
    const parsed = isPlainRecord(JSON.parse(content)) ? JSON.parse(content) as Record<string, unknown> : {};
    const env = isPlainRecord(parsed.env) ? parsed.env as Record<string, unknown> : {};
    const modelPicker = isPlainRecord(parsed.modelPicker) ? parsed.modelPicker as Record<string, unknown> : null;
    settingsEnvCache = { env, modelPicker, mtimeMs, loadedAt: now() };
  } catch {
    settingsEnvCache = { env: {}, modelPicker: null, mtimeMs: 0, loadedAt: now() };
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
    const ownedBy = typeof item.owned_by === 'string' && item.owned_by.trim()
      ? item.owned_by.trim()
      : undefined;
    const apiTypes = Array.isArray(item.api_types)
      ? (item.api_types as unknown[]).filter((apiType): apiType is string => typeof apiType === 'string')
      : undefined;
    result.set(item.id, {
      id: item.id,
      contextWindow,
      reasoningEfforts: efforts,
      ownedBy,
      apiTypes,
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

// ---------------- REQ-072 复验修复①：目录全量化 ----------------

/** settings.json modelPicker.options 单条目（Orca 同款标准键）。 */
type ModelPickerOption = {
  value: string;
  label: string;
  description: string;
  reasoningEfforts: ProxyReasoningEffort[];
};

const MODEL_PICKER_DEFAULT_TAIL_PATTERN = /^(?:默认|default)/i;

/**
 * settings.json 顶层 modelPicker.options → 目录定义（REQ-072 复验修复①最高优先级）。
 * label/description 原样使用（Orca 同款），value=model 字段；
 * options 缺 label 时回退 model id；缺 description 时回退空串。
 * 推断强度分段器数据：proxyCatalog 非空时按 id（剥 [size] 后缀）匹配附 reasoningEfforts。
 * 无 modelPicker / options 为空 / 全部条目无效 → null（调用方走代理全量/内置表）。
 */
export const buildClaudeDefinitionFromModelPicker = (
  settings: Record<string, unknown>,
  proxyCatalog: Map<string, ProxyModelEntry> | null = null,
): ProviderModelsDefinition | null => {
  const modelPicker = isPlainRecord(settings.modelPicker) ? settings.modelPicker : null;
  const rawOptions = modelPicker && Array.isArray(modelPicker.options) ? modelPicker.options : [];
  if (rawOptions.length === 0) {
    return null;
  }

  const pickOptions: ModelPickerOption[] = [];
  for (const raw of rawOptions) {
    if (!isPlainRecord(raw) || typeof raw.model !== 'string' || !raw.model.trim()) {
      continue;
    }
    pickOptions.push({
      value: raw.model.trim(),
      label: typeof raw.label === 'string' && raw.label.trim() ? raw.label : raw.model.trim(),
      description: typeof raw.description === 'string' ? raw.description : '',
      reasoningEfforts: [],
    });
  }
  if (pickOptions.length === 0) {
    return null;
  }

  // 推断强度分段器：代理目录可匹配时附 efforts（id 直配失败剥 [size] 后缀再配）
  if (proxyCatalog && proxyCatalog.size > 0) {
    for (const option of pickOptions) {
      const direct = proxyCatalog.get(option.value);
      if (direct) {
        option.reasoningEfforts = direct.reasoningEfforts;
        continue;
      }
      const baseId = option.value.replace(/\[[^\]]+\]$/, '');
      const base = baseId !== option.value ? proxyCatalog.get(baseId) : undefined;
      if (base) {
        option.reasoningEfforts = base.reasoningEfforts;
      }
    }
  }

  const defaultModel = readOptionalString(settings.ANTHROPIC_DEFAULT_MODEL);
  const ordered = [...pickOptions].sort((a, b) => {
    const aIsDefault = defaultModel ? a.value === defaultModel : MODEL_PICKER_DEFAULT_TAIL_PATTERN.test(a.description);
    const bIsDefault = defaultModel ? b.value === defaultModel : MODEL_PICKER_DEFAULT_TAIL_PATTERN.test(b.description);
    if (aIsDefault !== bIsDefault) {
      return aIsDefault ? -1 : 1;
    }
    return 0;
  });

  return {
    OPTIONS: ordered.map((option) => ({
      value: option.value,
      label: option.label,
      description: option.description,
      reasoningEfforts: option.reasoningEfforts,
    })),
    DEFAULT: defaultModel && ordered.some((option) => option.value === defaultModel)
      ? defaultModel
      : ordered[0]?.value ?? 'default',
  };
};

/** ProxyModelEntry 上的可选来源字段（owned_by / 首段 namespace）。 */
type ProxyModelEntryWithSource = ProxyModelEntry & { ownedBy?: string };

/** 非 chat 模型的 id 特征（tts/图像/视频/embedding 等）。目录面向聊天模型选择，过滤掉。 */
const NON_CHAT_MODEL_PATTERN = /(?:^|[\\/])(?:tts|whisper|voice(?:-clone|-design)?|music|speech|seedream|imagine|mj_imagine|face-repaint|viduq\w*|pixverse\w*|qwen3-embedding|qwen3-reranker|image|music-2|dance)/i;

/** id 末段 → 展示名美化：`gpt-6.2-astra` → `Gpt 6.2 Astra`、`glm-5.3-flash` → `Glm 5.3 Flash`。 */
const beautifyModelTail = (tail: string): string => {
  const stripped = tail.replace(/\[[^\]]+\]$/, '');
  const words = stripped
    .split('-')
    .flatMap((segment) => {
      // 版本号内的点（6.2）与上下文后缀（5.3）保持一点式（v6.2 / 5.3），不拆成两位
      if (/^\d+(?:\.\d+)*$/.test(segment)) {
        return [segment];
      }
      return segment
        .split('.')
        .filter(Boolean)
        .map((word) => (/^\d/.test(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)));
    });
  return words.filter(Boolean).join(' ');
};

/**
 * 代理条目 → 目录行 label（REQ-072 复验修复①）。
 * 规则：`来源前缀 + 末段美化`；来源 = owned_by 优先，缺省用 id 首段 namespace。
 * owned_by 与首段同源（如 openai/gpt-* 且 owned_by=openai）时不重复前缀。
 */
export const buildProxyModelLabel = (
  entry: ProxyModelEntry & { ownedBy?: string },
): string => {
  const separatorIndex = entry.id.indexOf('/');
  const namespace = separatorIndex > 0 ? entry.id.slice(0, separatorIndex) : '';
  const tail = separatorIndex > 0 ? entry.id.slice(separatorIndex + 1) : entry.id;
  const beautified = beautifyModelTail(tail);

  const ownedBy = entry.ownedBy?.trim();
  let source: string;
  if (ownedBy && ownedBy.toLowerCase() !== namespace.toLowerCase()) {
    source = ownedBy;
  } else if (!ownedBy && namespace) {
    source = namespace;
  } else {
    source = '';
  }

  if (/--fast$/.test(tail) || /--fast/.test(entry.id)) {
    return source ? `${source} · ${beautified} (Fast)` : `${beautified} (Fast)`;
  }
  return source ? `${source} · ${beautified}` : beautified;
};

/**
 * 代理条目 → 目录行描述（REQ-072 复验修复①）。
 * 上下文窗口（K 缩写）+ 推断强度能力；无数据时降级为来源/对话能力说明。
 */
export const buildProxyModelDescription = (
  entry: ProxyModelEntry & { ownedBy?: string },
): string => {
  const parts: string[] = [];
  const contextWindow = entry.contextWindow;
  if (typeof contextWindow === 'number' && contextWindow > 0) {
    parts.push(contextWindow >= 1_000_000
      ? `${(contextWindow / 1_000_000).toFixed(contextWindow % 1_000_000 === 0 ? 0 : 1)}M context`
      : `${Math.round(contextWindow / 1000)}K context`);
  }
  if (entry.reasoningEfforts.length > 0) {
    parts.push(`Reasoning: ${entry.reasoningEfforts.length} levels`);
  }
  if (parts.length === 0) {
    const ownedBy = entry.ownedBy?.trim();
    parts.push(ownedBy ? `Chat model by ${ownedBy}` : 'Chat model');
  }
  return parts.join(' · ');
};

/**
 * 代理全量目录 → claude 目录定义（REQ-072 复验修复①核心）。
 * 列表 = 代理全部对话类模型（settings 四档不再决定列表内容）；settings env 仅用于：
 *   a) ANTHROPIC_DEFAULT_MODEL（及四档）对应行置顶/DEFAULT 标记；
 *   b) `*_MODEL_NAME` 替换对应 id 行显示名（仅当该 id 在代理目录中存在）。
 * 代理目录为空时返回 null（调用方回落内置表）。
 */
export const buildClaudeDefinitionFromProxyCatalog = (
  proxyCatalog: Map<string, ProxyModelEntry>,
  settingsEnv: Record<string, unknown>,
): ProviderModelsDefinition | null => {
  if (proxyCatalog.size === 0) {
    return null;
  }

  const entries = [...proxyCatalog.values()] as ProxyModelEntryWithSource[];
  for (const entry of entries) {
    entry.ownedBy = (entry as { ownedBy?: unknown }).ownedBy as string | undefined;
  }

  const chatEntries = entries.filter((entry) => {
    if (NON_CHAT_MODEL_PATTERN.test(entry.id)) {
      return false;
    }
    return isChatCapableProxyEntry(entry as ProxyModelEntry & { apiTypes?: string[] });
  });
  if (chatEntries.length === 0) {
    return null;
  }

  // settings 注解表：id → 友好名（`*_MODEL_NAME` / ANTHROPIC_MODEL_NAME）
  const friendlyNames = new Map<string, string>();
  const collectFriendlyName = (modelId: unknown, nameKey: string): void => {
    const id = readOptionalString(modelId);
    const name = readOptionalString(settingsEnv[nameKey]);
    if (id && name) {
      friendlyNames.set(id, name);
    }
  };
  collectFriendlyName(settingsEnv.ANTHROPIC_MODEL, 'ANTHROPIC_MODEL_NAME');
  collectFriendlyName(settingsEnv.ANTHROPIC_DEFAULT_MODEL, 'ANTHROPIC_MODEL_NAME');
  for (const tier of TIER_KEYS) {
    collectFriendlyName(
      settingsEnv[`ANTHROPIC_DEFAULT_${tier.toUpperCase()}_MODEL`],
      `ANTHROPIC_DEFAULT_${tier.toUpperCase()}_MODEL_NAME`,
    );
  }

  // 置顶集合：default + 四档命中的 id（保持代理原顺序，仅提升命中行到头部）
  const pinnedIds: string[] = [];
  const collectPinned = (modelId: unknown): void => {
    const id = readOptionalString(modelId);
    if (id && chatEntries.some((entry) => entry.id === id) && !pinnedIds.includes(id)) {
      pinnedIds.push(id);
    }
  };
  collectPinned(settingsEnv.ANTHROPIC_DEFAULT_MODEL);
  for (const tier of TIER_KEYS) {
    collectPinned(settingsEnv[`ANTHROPIC_DEFAULT_${tier.toUpperCase()}_MODEL`]);
  }

  const orderedEntries = [
    // default 恒置顶，其余 pin 行（四档）按 pin 集合顺序（collectPinned 已按 default→四档追加）
    ...pinnedIds
      .map((pinnedId) => chatEntries.find((entry) => entry.id === pinnedId))
      .filter((entry): entry is ProxyModelEntryWithSource => Boolean(entry)),
    ...chatEntries.filter((entry) => !pinnedIds.includes(entry.id)),
  ];

  const options = orderedEntries.map((entry) => ({
    value: entry.id,
    label: friendlyNames.get(entry.id) ?? buildProxyModelLabel(entry),
    description: buildProxyModelDescription(entry),
    reasoningEfforts: entry.reasoningEfforts,
  }));

  const defaultModel = readOptionalString(settingsEnv.ANTHROPIC_DEFAULT_MODEL);
  return {
    OPTIONS: options,
    DEFAULT: defaultModel && options.some((option) => option.value === defaultModel)
      ? defaultModel
      : options[0]?.value ?? 'default',
  };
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
   * REQ-072 复验修复①目录 fallback 链（Archie 更正版）：
   * 1) settings.json modelPicker.options（Orca 标准键，replaceBuiltInOptions 时唯一来源）
   * 2) 代理 /v1/models 全量 + env 友好名/置顶注解
   * 3) settings env 四档映射（代理不可达时的降级列表）
   * 4) 内置表兜底
   */
  async getSupportedModels(): Promise<ProviderModelsDefinition> {
    // AUTH_TOKEN 只在内部使用（作为代理 Authorization 头），绝不进返回体
    const settingsEnv = await readClaudeSettingsEnv();
    const modelPicker = await readClaudeSettingsModelPicker();
    const settingsDocument = modelPicker ? { ...settingsEnv, modelPicker } : settingsEnv;

    // 第一级：modelPicker.options 直接用（分段器数据从代理目录补）
    const proxyCatalog = await this.fetchProxyModelCatalog(settingsEnv);
    const pickerDefinition = buildClaudeDefinitionFromModelPicker(settingsDocument, proxyCatalog);
    if (pickerDefinition) {
      return pickerDefinition;
    }

    // 第二级：代理全量目录（env 仅注解）
    const proxyDefinition = buildClaudeDefinitionFromProxyCatalog(proxyCatalog ?? new Map(), settingsEnv);
    if (proxyDefinition) {
      return proxyDefinition;
    }

    // 第三级：settings env 四档映射降级列表
    const settingsDefinition = buildClaudeDefinitionFromSettingsEnv(settingsEnv);
    if (settingsDefinition) {
      return settingsDefinition;
    }

    // 第四级：内置兜底表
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
