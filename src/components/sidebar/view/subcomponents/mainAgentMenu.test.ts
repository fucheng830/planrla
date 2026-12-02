import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./SidebarSessionItem.tsx', import.meta.url), 'utf8');
const apiSource = readFileSync(new URL('../../../../utils/api.js', import.meta.url), 'utf8');

test('会话右键菜单有主 Agent 切换项', () => {
  assert.match(source, /mainAgent/);
});

test('主 Agent 行有 crown 徽标', () => {
  assert.match(source, /Crown/);
});

test('绑定调用使用项目 main-agent API', () => {
  assert.match(source, /setProjectMainAgent/);
  assert.match(apiSource, /\/main-agent/);
});
