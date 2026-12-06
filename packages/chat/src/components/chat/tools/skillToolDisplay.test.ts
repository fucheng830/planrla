import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { getToolConfig, shouldHideToolResult } from './configs/toolConfigs';
import { getToolCategory } from './toolCategory';

const toolConfigSource = readFileSync(new URL('./configs/toolConfigs.ts', import.meta.url), 'utf8');
const toolCategorySource = readFileSync(new URL('./toolCategory.ts', import.meta.url), 'utf8');
const oneLineSource = readFileSync(new URL('./components/OneLineDisplay.tsx', import.meta.url), 'utf8');
const collapsibleSource = readFileSync(new URL('./components/CollapsibleDisplay.tsx', import.meta.url), 'utf8');
const messageComponentSource = readFileSync(new URL('../view/subcomponents/MessageComponent.tsx', import.meta.url), 'utf8');

function readLocale(relativePath: string) {
  return JSON.parse(readFileSync(new URL(relativePath, import.meta.url), 'utf8'));
}

test('item53 Skill tool uses a one-line config and displays input.skill verbatim', () => {
  const skillConfig = toolConfigSource.match(/^  Skill: \{([\s\S]*?)^  \/\//m)?.[1] || '';
  assert.ok(skillConfig, 'Skill must have a dedicated config before the fallback');
  assert.match(skillConfig, /type: 'one-line'/);
  assert.match(skillConfig, /label: 'Call Skill'/);
  assert.match(skillConfig, /getValue: \(input\) => input\?\.skill \|\| ''/);
  assert.doesNotMatch(skillConfig, /JSON\.stringify/);

  const input = getToolConfig('Skill').input;
  assert.equal(input.type, 'one-line');
  assert.equal(input.getValue?.({ skill: 'superpowers:using-superpowers' }), 'superpowers:using-superpowers');
  assert.equal(input.getValue?.({ skill: 'media-gen:image-gen' }), 'media-gen:image-gen');
  assert.equal(input.getValue?.({}), '');
});

test('item53 Skill success result is hidden while errors remain visible', () => {
  const skillConfig = toolConfigSource.match(/^  Skill: \{([\s\S]*?)^  \/\//m)?.[1] || '';
  assert.match(skillConfig, /hideOnSuccess: true/);
  assert.match(toolConfigSource, /if \(toolResult\?\.isError\) return false;/);
  assert.equal(shouldHideToolResult('Skill', { content: 'launched' }), true);
  assert.equal(shouldHideToolResult('Skill', { content: 'failed', isError: true }), false);
});

test('item53 Skill category uses the reasoning trajectory dot in both displays', () => {
  assert.match(toolCategorySource, /if \(toolName === 'Skill'\) return 'skill';/);
  assert.equal(getToolCategory('Skill'), 'skill');
  const reasoningDot = "skill: 'bg-[hsl(var(--traj-reasoning))]'";
  assert.ok(oneLineSource.includes(reasoningDot));
  assert.ok(collapsibleSource.includes(reasoningDot));
});

test('item53 call-skill label is localized in package and host resources', () => {
  const locales = [
    readLocale('../../../i18n/locales/en/chat.json'),
    readLocale('../../../i18n/locales/zh-CN/chat.json'),
    readLocale('../../../../../../src/i18n/locales/en/chat.json'),
    readLocale('../../../../../../src/i18n/locales/zh-CN/chat.json'),
  ];
  assert.deepEqual(locales.map((locale) => locale.tools.callSkill), [
    'Call Skill',
    '调用 Skill',
    'Call Skill',
    '调用 Skill',
  ]);
  assert.ok(oneLineSource.includes("t('tools.callSkill'"));
});

test('item53 suppresses only flagged Launching skill stdout at the message component', () => {
  assert.match(messageComponentSource, /const isSkillLaunchEcho = message\.isLocalCommandStdout === true/);
  assert.match(messageComponentSource, /if \(isSkillLaunchEcho\)\s*\{\s*return null;/);
  assert.match(messageComponentSource, /message\.content\.startsWith\('Launching skill:'\)/);
  assert.match(messageComponentSource, /ordinary local-command stdout remains visible/i);
});
