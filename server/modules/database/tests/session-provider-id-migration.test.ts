// Regression: subsequent server startup migrations must not turn app-allocated
// sessions with no provider transcript into provider session ids.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';

test('rerunning migrations preserves NULL provider id on a fresh app session', async () => {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const temporaryDirectory = await mkdtemp(path.join(tmpdir(), 'session-provider-id-'));
  process.env.DATABASE_PATH = path.join(temporaryDirectory, 'auth.db');
  closeConnection();

  try {
    await initializeDatabase();
    sessionsDb.createAppSession('app-session-without-transcript', 'claude', 'C:/workspace/demo');
    assert.equal(sessionsDb.getSessionById('app-session-without-transcript')?.provider_session_id, null);

    // A normal process restart reruns the idempotent migration on this same DB.
    closeConnection();
    await initializeDatabase();

    assert.equal(
      sessionsDb.getSessionById('app-session-without-transcript')?.provider_session_id,
      null,
      'the migration must only backfill provider ids for legacy rows when the column is first added',
    );
  } finally {
    closeConnection();
    if (previousDatabasePath === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previousDatabasePath;
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});
