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

test('空名册编译为 undefined(注入层跳过)', () => {
  assert.equal(compileAgents([]), undefined);
});
