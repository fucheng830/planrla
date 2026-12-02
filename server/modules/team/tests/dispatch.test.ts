import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createDispatchCore } from '../dispatch.service.js';

type FakeTurn = {
  replyText: string;
  newSessionId: string;
};

function makeQuery(turns: Record<string, FakeTurn>, failResume = false) {
  const calls: Array<{ prompt: string; options: Record<string, unknown> }> = [];
  const query = async (prompt: string, options: Record<string, unknown>) => {
    calls.push({ prompt, options });
    if (options.resume && failResume) throw new Error('session not found');
    const key = String(options.resume ?? 'new');
    const turn = turns[key];
    return { reply: turn?.replyText ?? 'ok', sessionId: turn?.newSessionId ?? 'fresh-id' };
  };
  const sessions = {
    getAppSessionIdByProviderSessionId: (_provider: string, providerSessionId: string) =>
      providerSessionId === 'orphan-id' ? null : `app-${providerSessionId}`,
    deriveSession: (input: { parentSessionId: string }) => `app-child-of-${input.parentSessionId}`,
    assignProviderSessionId: (_appSessionId: string, _providerSessionId: string) => undefined,
  };
  return { query, calls, sessions };
}

const ROLE = {
  id: 'row1',
  providerSessionId: null as string | null,
  prompt: '你是1号员工',
  description: '干杂活',
  tools: ['Read'] as string[] | null,
  model: null as string | null,
};

function makeInput(overrides: Partial<{ prompt: string; providerSessionId: string | null }> = {}) {
  return {
    projectId: 'p1',
    mainAgentSessionId: 'ma-1',
    name: '1号员工',
    prompt: overrides.prompt ?? '做X',
    agentRow: { ...ROLE, providerSessionId: overrides.providerSessionId ?? null },
    cwd: '/w',
  };
}

test('首次派工:无 resume,完成后返回新 provider id', async () => {
  const { query, calls, sessions } = makeQuery({ new: { replyText: 'X 做完了', newSessionId: 'prov-1' } });
  const core = createDispatchCore({ query, sessions });
  const result = await core.run(makeInput({ prompt: '做X' }));
  assert.equal(result.reply, 'X 做完了');
  assert.equal(result.providerSessionId, 'prov-1');
  assert.equal(calls[0].options.resume, undefined);
});

test('角色卡必须进入 query(角色提示词/tools/员工名,续轮同样注入)', async () => {
  const { query, calls, sessions } = makeQuery({ 'prov-1': { replyText: '记得X,现在Y', newSessionId: 'prov-1' } });
  const core = createDispatchCore({ query, sessions });
  await core.run(makeInput({ prompt: '做Y', providerSessionId: 'prov-1' }));
  const agent = calls[0].options.agent as Record<string, unknown>;
  assert.equal(agent.prompt, '你是1号员工');
  assert.equal(agent.description, '干杂活');
  // ROLE.tools=['Read'] 存在于角色卡;断言键而非具体值(null 时实现须省略键)。
  assert.deepEqual(agent.tools, ['Read']);
  assert.equal(calls[0].options.workerName, '1号员工');
});

test('二次派工:resume 上次锚', async () => {
  const { query, calls, sessions } = makeQuery({ 'prov-1': { replyText: '记得X,现在Y', newSessionId: 'prov-1' } });
  const core = createDispatchCore({ query, sessions });
  const result = await core.run(makeInput({ prompt: '做Y', providerSessionId: 'prov-1' }));
  assert.match(result.reply, /记得X/);
  assert.equal(calls[0].options.resume, 'prov-1');
});

test('并发锁:同 (project,name) 第二次 AGENT_BUSY,释放后可再派', async () => {
  const { query, sessions } = makeQuery({ new: { replyText: 'slow', newSessionId: 'p' } });
  const core = createDispatchCore({ query, sessions });
  const release = core.hold('p1', '1号员工');
  const busy = await core.run(makeInput({ prompt: 'again' })).catch((e: Error) => e);
  assert.match((busy as Error).message, /AGENT_BUSY/);
  assert.equal(core.isBusy('p1', '1号员工'), true);
  release();
  assert.equal(core.isBusy('p1', '1号员工'), false);
});

test('resume 失败自动降级新会话', async () => {
  const { query, calls, sessions } = makeQuery({}, true);
  const core = createDispatchCore({ query, sessions });
  const result = await core.run(makeInput({ prompt: '做Z', providerSessionId: 'dead-id' }));
  assert.equal(result.reply, 'ok');
  assert.equal(result.providerSessionId, 'fresh-id');
  assert.equal(calls[0].options.resume, 'dead-id');
  assert.equal(calls[1].options.resume, undefined);
});


test('锚在但 app 行丢失:重建行再派,不空挂 assignProviderSessionId', async () => {
  const { query, calls } = makeQuery({ new: { replyText: '重建后干完', newSessionId: 'prov-2' } });
  const assigned: Array<[string, string]> = [];
  const sessions = {
    getAppSessionIdByProviderSessionId: () => null,
    deriveSession: (input: { parentSessionId: string }) => `app-rebuilt-of-${input.parentSessionId}`,
    assignProviderSessionId: (appSessionId: string, providerSessionId: string) => {
      assigned.push([appSessionId, providerSessionId]);
    },
  };
  const core = createDispatchCore({ query, sessions });
  const result = await core.run(makeInput({ prompt: '做W', providerSessionId: 'orphan-id' }));
  assert.equal(result.appSessionId, 'app-rebuilt-of-ma-1');
  assert.equal(calls[0].options.resume, undefined, '孤儿锚必须丢弃,全新起跑');
  assert.deepEqual(assigned, [['app-rebuilt-of-ma-1', 'prov-2']]);
});
