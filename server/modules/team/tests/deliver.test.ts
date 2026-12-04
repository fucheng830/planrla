// REQ-065: fresh worker dispatch must capture/persist provider-native id for resume.
// Uses a fake spawnFn; no provider request or spend.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import { spawnFns } from '@/modules/providers/index.js';
import { chatRunRegistry } from '@/modules/websocket/index.js';

import { deliverToSession } from '../deliver.js';

// REQ-066: 权限三态 + WorkerRunWriter 接线。
function captureSpawn(pmSeen: { value: string | undefined }) {
  return async (_prompt: string, options: Record<string, unknown>, writer: unknown) => {
    pmSeen.value = options.permissionMode as string;
    // 先让 deliverToSession 注册 waitComplete(与 REQ-065 测试同范式),
    // 再立即终结 writer,避免每个 case 空等 120s 业务超时(断言只看 permissionMode)。
    await new Promise((r) => setImmediate(r));
    (writer as { send: (m: unknown) => void }).send({ kind: 'complete', exitCode: 0 });
  };
}

async function withIsolatedDatabase(runTest: (projectPath: string) => void | Promise<void>): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'worker-deliver-'));
  process.env.DATABASE_PATH = path.join(tempDirectory, 'auth.db');
  closeConnection();
  await initializeDatabase();
  try {
    await runTest(tempDirectory);
  } finally {
    chatRunRegistry.clearAll();
    closeConnection();
    if (previousDatabasePath === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previousDatabasePath;
    await rm(tempDirectory, { recursive: true, force: true });
  }
}

test('fresh app session: deliver starts without resume then persists emitted provider id', async () => {
  await withIsolatedDatabase(async (projectPath) => {
    sessionsDb.createAppSession('app-worker-1', 'claude', projectPath);
    assert.equal(sessionsDb.getSessionById('app-worker-1')?.provider_session_id, null);

    const original = spawnFns.claude;
    let receivedSessionId: unknown = 'not-called';
    spawnFns.claude = async (_prompt, options, writer) => {
      receivedSessionId = options.sessionId;
      // Match a real async provider stream: waitComplete is registered before frames arrive.
      await new Promise((resolve) => setImmediate(resolve));
      writer.setSessionId('provider-native-1');
      writer.send({ kind: 'text', role: 'assistant', content: 'worker result' });
      writer.send({ kind: 'complete', exitCode: 0 });
    };
    try {
      const result = await deliverToSession({ appSessionId: 'app-worker-1', message: 'do work' });
      assert.equal(result.state, 'completed');
      assert.match(result.text, /worker result/);
      assert.equal(receivedSessionId, undefined, 'first turn must not resume with app UUID');
      assert.equal(
        sessionsDb.getSessionById('app-worker-1')?.provider_session_id,
        'provider-native-1',
        'provider-native id must be persisted for the next turn',
      );
    } finally {
      spawnFns.claude = original;
    }
  });
});

test('REQ-066 权限三态: 缺省/default → default;acceptEdits/plan/auto 归一 default;显式 dontAsk 直拒;bypass 透传', async () => {
  await withIsolatedDatabase(async (projectPath) => {
    const cases: Array<{ pm?: string; expected: string }> = [
      { pm: undefined, expected: 'default' },
      { pm: 'default', expected: 'default' },
      { pm: 'acceptEdits', expected: 'default' },
      { pm: 'plan', expected: 'default' },
      { pm: 'auto', expected: 'default' },
      { pm: 'dontAsk', expected: 'dontAsk' },
      { pm: 'bypassPermissions', expected: 'bypassPermissions' },
    ];
    for (const c of cases) {
      sessionsDb.createAppSession(`app-pm-${c.expected}-${c.pm ?? 'none'}`, 'claude', projectPath);
      const seen: { value: string | undefined } = { value: 'unset' };
      const original = spawnFns.claude;
      spawnFns.claude = captureSpawn(seen);
      try {
        await deliverToSession({
          appSessionId: `app-pm-${c.expected}-${c.pm ?? 'none'}`,
          message: 'x',
          pm: c.pm,
          permissionProfile: 'worker',
        });
        assert.equal(seen.value, c.expected, `pm=${c.pm} 应归一为 ${c.expected}`);
      } finally {
        spawnFns.claude = original;
      }
    }
  });
});

test('REQ-066 root profile: 唤醒轮缺省保持 dontAsk(自治轮不挂起)', async () => {
  await withIsolatedDatabase(async (projectPath) => {
    sessionsDb.createAppSession('app-root-1', 'claude', projectPath);
    const seen: { value: string | undefined } = { value: 'unset' };
    const original = spawnFns.claude;
    spawnFns.claude = captureSpawn(seen);
    try {
      await deliverToSession({ appSessionId: 'app-root-1', message: 'wake', permissionProfile: 'root' });
      assert.equal(seen.value, 'dontAsk', 'root 唤醒轮缺省维持 REQ-065 行为');
    } finally {
      spawnFns.claude = original;
    }
  });
});

test('REQ-066 worker profile: spawn options 注入 permissionApprovalTimeoutMs 与 sessionSummary(worker 名)', async () => {
  await withIsolatedDatabase(async (projectPath) => {
    sessionsDb.createAppSession('app-ny-1', 'claude', projectPath);
    sessionsDb.updateSessionCustomName('app-ny-1', '1号员工');
    const seen: Record<string, unknown> = {};
    const original = spawnFns.claude;
    spawnFns.claude = async (_p: string, options: Record<string, unknown>, writer: unknown) => {
      Object.assign(seen, { permissionApprovalTimeoutMs: options.permissionApprovalTimeoutMs, sessionSummary: options.sessionSummary });
      // 同上:先等 waitComplete 注册,再 complete(否则 resolver 未挂导致挂死)。
      await new Promise((r) => setImmediate(r));
      (writer as { send: (m: unknown) => void }).send({ kind: 'complete', exitCode: 0 });
    };
    try {
      await deliverToSession({ appSessionId: 'app-ny-1', message: 'x', permissionProfile: 'worker' });
      assert.equal(seen.permissionApprovalTimeoutMs, 86_400_000, '默认 24h 窗口注入');
      assert.equal(seen.sessionSummary, '1号员工', 'worker 名透传(审批卡决策 E 数据源)');
    } finally {
      spawnFns.claude = original;
    }
  });
});

test('REQ-066 审批事件经 writer 转发进 run registry 事件缓冲(实时到前端)', async () => {
  await withIsolatedDatabase(async (projectPath) => {
    sessionsDb.createAppSession('app-fwd-1', 'claude', projectPath);
    const original = spawnFns.claude;
    spawnFns.claude = async (_p: string, _o: Record<string, unknown>, writer: unknown) => {
      await new Promise((r) => setImmediate(r));
      (writer as { send: (m: unknown) => void }).send({ kind: 'permission_request', requestId: 'r-fwd', toolName: 'Bash', input: { command: 'ls' } });
      (writer as { send: (m: unknown) => void }).send({ kind: 'text', role: 'assistant', content: 'done after approval' });
      (writer as { send: (m: unknown) => void }).send({ kind: 'complete', exitCode: 0 });
    };
    try {
      const result = await deliverToSession({ appSessionId: 'app-fwd-1', message: 'x', permissionProfile: 'worker' });
      assert.equal(result.state, 'completed');
      // registry 事件缓冲应含转发的 permission_request(带 seq)
      const run = chatRunRegistry.getRun('app-fwd-1');
      assert.ok(run, 'run 仍在 registry(retention 窗口内)');
      const permissionEvent = run!.events.find((e) => e.kind === 'permission_request');
      assert.ok(permissionEvent, 'permission_request 应进事件缓冲(前端 chat.subscribe 可见)');
      assert.ok(typeof permissionEvent!.seq === 'number', '转发事件应有 seq');
      assert.equal(permissionEvent!.sessionId, 'app-fwd-1', 'sessionId 已被 registry 归一为 app id');
    } finally {
      spawnFns.claude = original;
    }
  });
});
