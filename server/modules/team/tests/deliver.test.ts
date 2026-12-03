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
