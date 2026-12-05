import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildClaudeDefinitionFromModelPicker,
  buildClaudeDefinitionFromProxyCatalog,
  parseProxyModelsPayload,
  REASONING_SUFFIX_PATTERN,
  splitModelReasoningSuffix,
  joinModelReasoningSuffix,
} from '@/modules/providers/list/claude/claude-models.provider.js';

/**
 * REQ-072 复验修复①（Archie 更正版）：目录数据源 = ~/.claude/settings.json 顶层
 * modelPicker.options（Orca 读取的标准键）。优先级：
 *   1) modelPicker.options 存在 → 直接用（label/description 原样，value=model 字段）；
 *      replaceBuiltInOptions:true 时完全不追加其他来源。
 *   2) 无 modelPicker → 代理 /v1/models 全量 + env 友好名/置顶注解。
 *   3) 都没有 → 内置表兜底（CLAUDE_FALLBACK_MODELS，调用方处理）。
 * 推断强度分段器数据仍从代理目录来（当前模型有 efforts 才渲染）。
 */

// ---------- 一、modelPicker.options（最高优先级） ----------

const MODEL_PICKER_SETTINGS = {
  modelPicker: {
    replaceBuiltInOptions: true,
    options: [
      { model: 'glm/glm-5.3-flash[1m]', label: 'GLM-5.3 Flash · 智谱', description: '默认。快、原生看图；1M 上下文' },
      { model: 'glm/glm-5.3[1m]', label: 'GLM-5.3 · 智谱', description: '纯文本模型；图片先由 Flash 转述；1M 上下文' },
      { model: 'openai/gpt-6.2-astra', label: 'GPT-6.2 Astra · Codex', description: '新旗舰，最难任务；1.05M 上下文' },
    ],
  },
};

test('REQ-072R modelPicker.options maps directly: value=model, label/description verbatim', () => {
  const def = buildClaudeDefinitionFromModelPicker(MODEL_PICKER_SETTINGS);
  assert.ok(def, 'modelPicker present → definition built');
  assert.equal(def ? def.OPTIONS.length : 0, 3);
  assert.deepEqual(
    def ? def.OPTIONS.map((o) => o.value) : [],
    ['glm/glm-5.3-flash[1m]', 'glm/glm-5.3[1m]', 'openai/gpt-6.2-astra'],
  );
  const first = def ? def.OPTIONS[0] : null;
  assert.ok(first);
  assert.equal(first?.label, 'GLM-5.3 Flash · 智谱');
  assert.equal(first?.description, '默认。快、原生看图；1M 上下文');
});

test('REQ-072R modelPicker default: env ANTHROPIC_DEFAULT_MODEL sets DEFAULT when present in options', () => {
  const settings = {
    ...MODEL_PICKER_SETTINGS,
    ANTHROPIC_DEFAULT_MODEL: 'openai/gpt-6.2-astra',
  };
  const def = buildClaudeDefinitionFromModelPicker(settings);
  assert.ok(def && def.DEFAULT === 'openai/gpt-6.2-astra');

  // env default 不在 options 里 → DEFAULT 取首项
  const settings2 = {
    ...MODEL_PICKER_SETTINGS,
    ANTHROPIC_DEFAULT_MODEL: 'ghost/not-there',
  };
  const def2 = buildClaudeDefinitionFromModelPicker(settings2);
  assert.ok(def2 && def2.DEFAULT === 'glm/glm-5.3-flash[1m]');
});

test('REQ-072R modelPicker rows carry reasoningEfforts from proxy catalog when ids match', () => {
  const proxyModels = {
    object: 'list',
    data: [
      {
        id: 'glm/glm-5.3-flash',
        owned_by: 'z-ai',
        reasoning_efforts: [
          { value: 'low', label: 'Low Effort' },
          { value: 'high', label: 'High Effort' },
          { value: 'max', label: 'Max Effort', default: true },
          { value: 'ultra', label: 'Ultra Effort' },
        ],
      },
    ],
  };
  const catalog = parseProxyModelsPayload(proxyModels);
  const def = buildClaudeDefinitionFromModelPicker(MODEL_PICKER_SETTINGS, catalog);
  const flash = def ? def.OPTIONS.find((o) => o.value === 'glm/glm-5.3-flash[1m]') : null;
  // [1m] size 后缀剥离后匹配代理条目 → 分段器数据附上
  assert.ok(flash && (flash.reasoningEfforts ?? []).length === 4);
  const astra = def ? def.OPTIONS.find((o) => o.value === 'openai/gpt-6.2-astra') : null;
  assert.ok(astra && (astra.reasoningEfforts ?? []).length === 0);
});

test('REQ-072R missing modelPicker → null (caller falls to proxy full catalog)', () => {
  assert.equal(buildClaudeDefinitionFromModelPicker({}), null);
  assert.equal(buildClaudeDefinitionFromModelPicker({ modelPicker: { options: [] } }), null);
  assert.equal(buildClaudeDefinitionFromModelPicker({ modelPicker: { options: 'nope' } }), null);
  // 条目缺 model 字段的行被跳过；全无效 → null
  assert.equal(
    buildClaudeDefinitionFromModelPicker({ modelPicker: { options: [{ label: 'x' }] } }),
    null,
  );
});

// ---------- 二、代理 /v1/models 全量（无 modelPicker 时） ----------

const PROXY_MODELS = {
  object: 'list',
  data: [
    {
      id: 'openai/gpt-6.2-astra',
      owned_by: 'openai',
      reasoning_efforts: [
        { value: 'low', label: 'Low Effort', default: true },
        { value: 'medium', label: 'Medium Effort' },
        { value: 'high', label: 'High Effort' },
        { value: 'xhigh', label: 'Xhigh Effort' },
        { value: 'max', label: 'Max Effort' },
        { value: 'ultra', label: 'Ultra Effort' },
      ],
      context_window: 872000,
      api_types: ['chat_completions', 'responses', 'anthropic_messages'],
    },
    {
      id: 'openai/gpt-6-sol--fast',
      owned_by: 'openai',
      reasoning_efforts: [{ value: 'low', label: 'Low Effort' }],
      context_length: 400000,
      api_types: ['chat_completions', 'responses', 'anthropic_messages'],
    },
    {
      id: 'openai/gpt-6-sol',
      owned_by: 'openai',
      context_length: 400000,
      api_types: ['chat_completions', 'responses', 'anthropic_messages'],
    },
    {
      id: 'glm/glm-5.3',
      owned_by: 'z-ai',
      reasoning_efforts: [
        { value: 'low', label: 'Low Effort' },
        { value: 'high', label: 'High Effort', default: true },
        { value: 'max', label: 'Max Effort' },
      ],
      api_types: ['chat_completions', 'responses', 'anthropic_messages'],
    },
    {
      id: 'glm/glm-5.3-flash',
      owned_by: 'z-ai',
      reasoning_efforts: [],
      api_types: ['chat_completions', 'responses', 'anthropic_messages'],
    },
    {
      id: 'token6688/claude-opus-5-5',
      owned_by: 'anthropic',
      api_types: ['chat_completions', 'responses', 'anthropic_messages'],
    },
    {
      id: 'token6688/kimi-k3',
      owned_by: 'moonshot',
      api_types: ['chat_completions', 'responses', 'anthropic_messages'],
    },
    {
      // 非对话模型（whisper/tts 族）应被 NON_CHAT 过滤器排除
      id: 'token6688/whisper-1',
      owned_by: 'openai',
      api_types: ['chat_completions'],
    },
  ],
};

test('REQ-072R proxy full catalog lists every chat-capable model; non-chat filtered', () => {
  const catalog = parseProxyModelsPayload(PROXY_MODELS);
  const def = buildClaudeDefinitionFromProxyCatalog(catalog, {});
  assert.ok(def, 'proxy catalog builds a definition');
  const values = def ? def.OPTIONS.map((o) => o.value) : [];
  assert.equal(values.length, 7);
  for (const id of [
    'openai/gpt-6.2-astra',
    'openai/gpt-6-sol--fast',
    'openai/gpt-6-sol',
    'glm/glm-5.3',
    'glm/glm-5.3-flash',
    'token6688/claude-opus-5-5',
    'token6688/kimi-k3',
  ]) {
    assert.ok(values.includes(id), `full catalog includes ${id}`);
  }
  assert.ok(!values.includes('token6688/whisper-1'), 'non-chat models filtered out');
});

test('REQ-072R proxy labels beautify id tail with source prefix', () => {
  const catalog = parseProxyModelsPayload(PROXY_MODELS);
  const def = buildClaudeDefinitionFromProxyCatalog(catalog, {});
  const byValue = new Map((def ? def.OPTIONS : []).map((o) => [o.value, o]));

  const astra = byValue.get('openai/gpt-6.2-astra');
  assert.ok(astra);
  assert.match(astra?.label ?? '', /Gpt 6\.2 Astra/);
  assert.ok(!(astra?.label ?? '').includes('openai/'), 'prefix not duplicated for openai-owned models');

  const opus = byValue.get('token6688/claude-opus-5-5');
  assert.ok(opus);
  assert.match(opus?.label ?? '', /Claude Opus 5 5/);
  assert.match(opus?.label ?? '', /anthropic/i);
});

test('REQ-072R --fast variants annotated (Fast), both rows keep true ids', () => {
  const catalog = parseProxyModelsPayload(PROXY_MODELS);
  const def = buildClaudeDefinitionFromProxyCatalog(catalog, {});
  const byValue = new Map((def ? def.OPTIONS : []).map((o) => [o.value, o]));

  const fast = byValue.get('openai/gpt-6-sol--fast');
  const base = byValue.get('openai/gpt-6-sol');
  assert.ok(fast && base, 'both fast variant and base remain distinct rows');
  assert.match(fast?.label ?? '', /[Ff]ast/);
});

test('REQ-072R proxy descriptions carry context window / capability hints', () => {
  const catalog = parseProxyModelsPayload(PROXY_MODELS);
  const def = buildClaudeDefinitionFromProxyCatalog(catalog, {});
  const byValue = new Map((def ? def.OPTIONS : []).map((o) => [o.value, o]));

  const astra = byValue.get('openai/gpt-6.2-astra');
  assert.ok(astra);
  assert.match(astra?.description ?? '', /872[,\s]?000|872K|0\.87M|872k/i);

  const flash = byValue.get('glm/glm-5.3-flash');
  assert.ok(flash && (flash?.description ?? '').length > 0);
});

test('REQ-072R env annotates proxy catalog: default pinning + friendly-name rename only', () => {
  const catalog = parseProxyModelsPayload(PROXY_MODELS);
  const settingsEnv = {
    ANTHROPIC_DEFAULT_MODEL: 'glm/glm-5.3-flash',
    ANTHROPIC_DEFAULT_OPUS_MODEL: 'openai/gpt-6.2-astra',
    ANTHROPIC_DEFAULT_OPUS_MODEL_NAME: 'Codex · GPT-6.2 Astra',
    ANTHROPIC_DEFAULT_HAIKU_MODEL: 'glm/glm-5.3-flash',
    ANTHROPIC_DEFAULT_HAIKU_MODEL_NAME: '智谱 · GLM-5.3 Flash',
    // 指向不在代理目录的 id —— 不产生新行
    ANTHROPIC_DEFAULT_SONNET_MODEL: 'ghost/not-on-proxy',
    ANTHROPIC_DEFAULT_SONNET_MODEL_NAME: 'Ghost Model',
  };

  const def = buildClaudeDefinitionFromProxyCatalog(catalog, settingsEnv);
  const values = def ? def.OPTIONS.map((o) => o.value) : [];

  assert.equal(values.length, 7);
  assert.ok(!values.includes('ghost/not-on-proxy'));
  assert.ok(def && def.OPTIONS[0].value === 'glm/glm-5.3-flash');
  const flash = def ? def.OPTIONS[0] : null;
  assert.ok(flash && flash.label === '智谱 · GLM-5.3 Flash');
  const astra = def ? def.OPTIONS.find((o) => o.value === 'openai/gpt-6.2-astra') : null;
  assert.ok(astra && astra.label === 'Codex · GPT-6.2 Astra');
  assert.ok(def && def.DEFAULT === 'glm/glm-5.3-flash');
});

test('REQ-072R empty proxy catalog → null (builtin table fallback path)', () => {
  assert.equal(buildClaudeDefinitionFromProxyCatalog(new Map(), {}), null);
});

// ---------- 既有约定回归 ----------

test('REQ-072 proxy payload parse tolerates junk and returns empty map', () => {
  assert.equal(parseProxyModelsPayload(null).size, 0);
  assert.equal(parseProxyModelsPayload({ data: 'nope' }).size, 0);
  assert.equal(parseProxyModelsPayload({ data: [null, 42, { id: 5 }] }).size, 0);
});

test('REQ-072 reasoning suffix value convention: <model-id>|reasoning=<effort>', () => {
  assert.equal(joinModelReasoningSuffix('glm/glm-5.3', 'high'), 'glm/glm-5.3|reasoning=high');
  const split = splitModelReasoningSuffix('glm/glm-5.3|reasoning=high');
  assert.deepEqual(split, { model: 'glm/glm-5.3', reasoning: 'high' });
  assert.deepEqual(splitModelReasoningSuffix('glm/glm-5.3[1m]'), { model: 'glm/glm-5.3[1m]', reasoning: null });
  assert.deepEqual(splitModelReasoningSuffix('glm/glm-5.3|reasoning='), { model: 'glm/glm-5.3', reasoning: null });
  assert.match(REASONING_SUFFIX_PATTERN.source, /reasoning=/);
});
