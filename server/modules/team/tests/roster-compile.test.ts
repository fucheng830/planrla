import { test } from 'node:test';
import assert from 'node:assert/strict';

import { compileAgents, type RosterEntry } from '../roster.compile.js';

test('名册编译为 SDK agents 映射(maxTurns 恒 200)', () => {
  const roster: RosterEntry[] = [
    { name: '1号员工', description: '干杂活', prompt: '你是1号', tools: ['Read'], model: null },
    { name: '2号员工', description: '写文档', prompt: '你是2号', tools: null, model: 'haiku' },
  ];
  const compiled = compileAgents(roster);
  assert.deepEqual(Object.keys(compiled!), ['1号员工', '2号员工']);
  assert.equal(compiled!['1号员工'].maxTurns, 200);
  assert.deepEqual(compiled!['1号员工'].tools, ['Read']);
  assert.equal(compiled!['2号员工'].model, 'haiku');
  assert.equal('model' in compiled!['1号员工'], false, 'null model must omit key');
  assert.equal('tools' in compiled!['2号员工'], false, 'null tools must omit key');
});

test('description 自动追加 dispatch_agent 引导(保住 resume 记忆链)', () => {
  const compiled = compileAgents([
    { name: '1号员工', description: '干杂活', prompt: '你是1号', tools: null, model: null },
  ]);
  assert.match(compiled!['1号员工'].description, /^干杂活/);
  assert.match(compiled!['1号员工'].description, /dispatch_agent/);
  assert.equal(compiled!['1号员工'].prompt, '你是1号', 'prompt 不受引导污染');
});

test('空名册编译为 undefined(注入层跳过)', () => {
  assert.equal(compileAgents([]), undefined);
});
