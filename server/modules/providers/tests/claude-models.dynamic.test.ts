import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildClaudeDefinitionFromSettingsEnv,
  parseProxyModelsPayload,
  mergeSettingsOptionsWithProxyCatalog,
  REASONING_SUFFIX_PATTERN,
  splitModelReasoningSuffix,
  joinModelReasoningSuffix,
} from '@/modules/providers/list/claude/claude-models.provider.js';

// ---------- helpers ----------

const FULL_ENV = {
  ANTHROPIC_AUTH_TOKEN: 'sk-should-never-leak-1234567890',
  ANTHROPIC_BASE_URL: 'http://127.0.0.1:10100',
  ANTHROPIC_MODEL: 'glm/glm-5.3-flash[1m]',
  ANTHROPIC_DEFAULT_MODEL: 'glm/glm-5.3-flash[1m]',
  ANTHROPIC_DEFAULT_FABLE_MODEL: 'openai/gpt-6.2-astra',
  ANTHROPIC_DEFAULT_FABLE_MODEL_NAME: 'Codex · GPT-6.2 Astra',
  ANTHROPIC_DEFAULT_OPUS_MODEL: 'openai/gpt-6.2-sol',
  ANTHROPIC_DEFAULT_OPUS_MODEL_NAME: 'Codex · GPT-6.2 Sol',
  ANTHROPIC_DEFAULT_SONNET_MODEL: 'glm/glm-5.3[1m]',
  ANTHROPIC_DEFAULT_SONNET_MODEL_NAME: '智谱 · GLM-5.3',
  ANTHROPIC_DEFAULT_HAIKU_MODEL: 'glm/glm-5.3-flash[1m]',
  ANTHROPIC_DEFAULT_HAIKU_MODEL_NAME: '智谱 · GLM-5.3 Flash',
};

const PROXY_MODELS = {
  object: 'list',
  data: [
    {
      id: 'gpt-6.2-astra',
      reasoning_efforts: [
        { value: 'low', label: 'Low Effort', default: true },
        { value: 'medium', label: 'Medium Effort' },
        { value: 'high', label: 'High Effort' },
        { value: 'xhigh', label: 'Xhigh Effort' },
        { value: 'max', label: 'Max Effort' },
        { value: 'ultra', label: 'Ultra Effort' },
      ],
      context_window: 872000,
    },
    {
      id: 'glm/glm-5.3',
      reasoning_efforts: [
        { value: 'low', label: 'Low Effort' },
        { value: 'high', label: 'High Effort', default: true },
        { value: 'max', label: 'Max Effort' },
      ],
    },
    { id: 'glm/glm-5.3-flash', reasoning_efforts: [] },
    { id: 'unrelated/model' },
  ],
};

// ---------- 一、settings.json env → 目录映射 ----------

test('REQ-072 full settings env maps to real-id options with friendly names, default first', () => {
  const def = buildClaudeDefinitionFromSettingsEnv(FULL_ENV);

  assert.equal(def, null === def ? null : def); // shape guard
  assert.ok(def && def.OPTIONS.length === 4, 'four tier rows when all tiers configured');
  assert.ok(def && def.DEFAULT === 'glm/glm-5.3-flash[1m]', 'DEFAULT is ANTHROPIC_DEFAULT_MODEL id');

  // default 档（ANTHROPIC_DEFAULT_MODEL）置顶
  assert.ok(def && def.OPTIONS[0].value === 'glm/glm-5.3-flash[1m]');
  assert.ok(def && def.OPTIONS[0].label === '智谱 · GLM-5.3 Flash');

  const values = def ? def.OPTIONS.map((o) => o.value) : [];
  assert.deepEqual(values, [
    'glm/glm-5.3-flash[1m]',
    'openai/gpt-6.2-astra',
    'openai/gpt-6.2-sol',
    'glm/glm-5.3[1m]',
  ]);

  const labels = def ? def.OPTIONS.map((o) => o.label) : [];
  assert.deepEqual(labels, [
    '智谱 · GLM-5.3 Flash',
    'Codex · GPT-6.2 Astra',
    'Codex · GPT-6.2 Sol',
    '智谱 · GLM-5.3',
  ]);

  // 描述按档位语义（fastest/everyday/hard）
  const descriptions = def ? def.OPTIONS.map((o) => o.description || '') : [];
  assert.ok(descriptions.every((d) => d.length > 0), 'tier semantic descriptions present');
});

test('REQ-072 settings env without *_MODEL_NAME falls back to proxy label or raw id', () => {
  const env = {
    ANTHROPIC_DEFAULT_MODEL: 'glm/glm-5.3-flash[1m]',
    ANTHROPIC_DEFAULT_SONNET_MODEL: 'glm/glm-5.3[1m]',
    // names missing on purpose
  };
  const def = buildClaudeDefinitionFromSettingsEnv(env);
  assert.ok(def, 'definition built even without names');
  const sonnet = def ? def.OPTIONS.find((o) => o.value === 'glm/glm-5.3[1m]') : null;
  // 无名字时 label 退化为 id 本身（后续代理目录可覆盖 label）
  assert.ok(sonnet && sonnet.label === 'glm/glm-5.3[1m]');
});

test('REQ-072 no tier models in settings env → null (caller falls through to proxy/builtin)', () => {
  assert.equal(buildClaudeDefinitionFromSettingsEnv({}), null);
  assert.equal(buildClaudeDefinitionFromSettingsEnv({ ANTHROPIC_AUTH_TOKEN: 'x', API_TIMEOUT_MS: '1' }), null);
});

test('REQ-072 settings env never leaks ANTHROPIC_AUTH_TOKEN into the definition', () => {
  const def = buildClaudeDefinitionFromSettingsEnv(FULL_ENV);
  const serialized = JSON.stringify(def ?? {});
  assert.ok(!serialized.includes('sk-should-never-leak'));
  assert.ok(!serialized.includes('AUTH_TOKEN'));
});

// ---------- 二、代理 /v1/models 解析 ----------

test('REQ-072 proxy payload parses id/label/efforts/context', () => {
  const catalog = parseProxyModelsPayload(PROXY_MODELS);
  assert.ok(catalog);
  const astra = catalog ? catalog.get('gpt-6.2-astra') : null;
  assert.ok(astra);
  assert.ok(astra && astra.reasoningEfforts.length === 6);
  assert.ok(astra && astra.reasoningEfforts[0].label === 'Low Effort');
  assert.ok(astra && astra.reasoningEfforts[0].default === true);
});

test('REQ-072 proxy payload parse tolerates junk and returns empty map', () => {
  assert.equal(parseProxyModelsPayload(null).size, 0);
  assert.equal(parseProxyModelsPayload({ data: 'nope' }).size, 0);
  assert.equal(parseProxyModelsPayload({ data: [null, 42, { id: 5 }] }).size, 0);
});

test('REQ-072 proxy catalog fills missing labels and effort descriptions for settings options', () => {
  const env = {
    ANTHROPIC_DEFAULT_MODEL: 'gpt-6.2-astra',
    ANTHROPIC_DEFAULT_FABLE_MODEL: 'gpt-6.2-astra',
    ANTHROPIC_DEFAULT_SONNET_MODEL: 'glm/glm-5.3',
    ANTHROPIC_DEFAULT_HAIKU_MODEL: 'glm/glm-5.3-flash',
  };
  const settingsDef = buildClaudeDefinitionFromSettingsEnv(env);
  assert.ok(settingsDef);
  const catalog = parseProxyModelsPayload(PROXY_MODELS);
  const merged = mergeSettingsOptionsWithProxyCatalog(settingsDef ?? { OPTIONS: [], DEFAULT: '' }, catalog);

  // proxy knowledge attached to the matching row
  const astra = merged.OPTIONS.find((o) => o.value === 'gpt-6.2-astra');
  assert.ok(astra);
  assert.ok(Array.isArray(astra.reasoningEfforts) && (astra.reasoningEfforts ?? []).length === 6);
  const glm = merged.OPTIONS.find((o) => o.value === 'glm/glm-5.3');
  assert.ok(glm && Array.isArray(glm.reasoningEfforts) && (glm.reasoningEfforts ?? []).length === 3);
  // flash has empty efforts on proxy → still no efforts
  const flash = merged.OPTIONS.find((o) => o.value === 'glm/glm-5.3-flash');
  assert.ok(flash && (flash.reasoningEfforts ?? []).length === 0);
});

// ---------- 推断强度后缀 value 约定 ----------

test('REQ-072 reasoning suffix value convention: <model-id>|reasoning=<effort>', () => {
  assert.equal(joinModelReasoningSuffix('glm/glm-5.3', 'high'), 'glm/glm-5.3|reasoning=high');
  const split = splitModelReasoningSuffix('glm/glm-5.3|reasoning=high');
  assert.deepEqual(split, { model: 'glm/glm-5.3', reasoning: 'high' });
  assert.deepEqual(splitModelReasoningSuffix('glm/glm-5.3[1m]'), { model: 'glm/glm-5.3[1m]', reasoning: null });
  assert.deepEqual(splitModelReasoningSuffix('glm/glm-5.3|reasoning='), { model: 'glm/glm-5.3', reasoning: null });
  assert.match(REASONING_SUFFIX_PATTERN.source, /reasoning=/);
});
