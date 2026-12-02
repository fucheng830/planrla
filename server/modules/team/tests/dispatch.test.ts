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
      providerSessionId === 'dead-id' ? null : `app-${providerSessionId}`,
    deriveSession: (input: { parentSessionId: string }) => `app-child-of-${input.parentSessionId}`,
    assignProviderSessionId: (_appSessionId: string, _providerSessionId: string) => undefined,
  };
  return { query, calls, sessions };
}

test('首次派工:无 resume,完成后返回新 provider id', async () => {
  const { query, calls, sessions } = makeQuery({ new: { replyText: 'X 做完了', newSessionId: 'prov-1' } });
  const core = createDispatchCore({ query, sessions });
  const result = await core.run({
    projectId: 'p1',
    mainAgentSessionId: 'ma-1',
    name: '1号员工',
    prompt: '做X',
    agentRow: { id: 'row1', providerSessionId: null },
    cwd: '/w',
  });
  assert.equal(result.reply, 'X 做完了');
  assert.equal(result.providerSessionId, 'prov-1');
  assert.equal(calls[0].options.resume, undefined);
});

test('二次派工:resume 上次锚', async () => {
  const { query, calls, sessions } = makeQuery({ 'prov-1': { replyText: '记得X,现在Y', newSessionId: 'prov-1' } });
  const core = createDispatchCore({ query, sessions });
  const result = await core.run({
    projectId: 'p1',
    mainAgentSessionId: 'ma-1',
    name: '1号员工',
    prompt: '做Y',
    agentRow: { id: 'row1', providerSessionId: 'prov-1' },
    cwd: '/w',
  });
  assert.match(result.reply, /记得X/);
  assert.equal(calls[0].options.resume, 'prov-1');
});

test('并发锁:同 (project,name) 第二次 AGENT_BUSY,释放后可再派', async () => {
  const { query, sessions } = makeQuery({ new: { replyText: 'slow', newSessionId: 'p' } });
  const core = createDispatchCore({ query, sessions });
  const release = core.hold('p1', '1号员工');
  const busy = await core
    .run({
      projectId: 'p1',
      mainAgentSessionId: 'ma-1',
      name: '1号员工',
      prompt: 'again',
      agentRow: { id: 'row1', providerSessionId: null },
      cwd: '/w',
    })
    .catch((e: Error) => e);
  assert.match((busy as Error).message, /AGENT_BUSY/);
  assert.equal(core.isBusy('p1', '1号员工'), true);
  release();
  assert.equal(core.isBusy('p1', '1号员工'), false);
});

test('resume 失败自动降级新会话', async () => {
  const { query, calls, sessions } = makeQuery({}, true);
  const core = createDispatchCore({ query, sessions });
  const result = await core.run({
    projectId: 'p1',
    mainAgentSessionId: 'ma-1',
    name: '1号员工',
    prompt: '做Z',
    agentRow: { id: 'row1', providerSessionId: 'dead-id' },
    cwd: '/w',
  });
  assert.equal(result.reply, 'ok');
  assert.equal(result.providerSessionId, 'fresh-id');
  assert.equal(calls[0].options.resume, 'dead-id');
  assert.equal(calls[1].options.resume, undefined);
});
