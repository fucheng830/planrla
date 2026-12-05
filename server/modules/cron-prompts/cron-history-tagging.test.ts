import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, getConnection, initializeDatabase } from '@/modules/database/index.js';
import { cronPromptsStore } from '@/modules/cron-prompts/cron-prompts.store.js';
import { tagCronHistoryMessages } from '@/modules/cron-prompts/cron-history-tagging.js';
import type { NormalizedMessage } from '@/shared/types.js';

/**
 * REQ-071 unit tests for the REST history tagging helper.
 *
 * `fetchHistory` reads provider transcripts where cron prompts were persisted
 * as plain user-role text rows. `tagCronHistoryMessages` re-attaches the run
 * origin metadata (from `cron_prompt_runs`) so the frontend renders those rows
 * as standalone trigger cards instead of fake human bubbles.
 */

function msg(overrides: Partial<NormalizedMessage>): NormalizedMessage {
  return {
    id: 'm',
    sessionId: 'app-1',
    timestamp: new Date().toISOString(),
    provider: 'claude',
    kind: 'text',
    role: 'user',
    content: 'hello',
    ...overrides,
  } as NormalizedMessage;
}

/** Insert one completed cron run row directly (bypasses the driver). */
function seedRun(opts: {
  runId: string;
  sessionId: string;
  startedAt: string;
  finishedAt?: string | null;
}): void {
  const taskId = opts.runId;
  if (!cronPromptsStore.getById(taskId)) {
    const created = cronPromptsStore.create({
      name: `task-${taskId}`,
      cronExpression: '0 9 * * *',
      prompt: 'p',
      provider: 'claude',
      projectPath: '/tmp',
    });
    // create() mints its own uuid — rename the row to our deterministic id.
    getConnection().prepare(`UPDATE cron_prompts SET id = ? WHERE id = ?`).run(taskId, created.id);
  }
  const db = getConnection();
  db.prepare(
    `INSERT INTO cron_prompt_runs (run_id, task_id, trigger, status, session_id, scheduled_at, started_at, finished_at)
     VALUES (?, ?, 'schedule', 'completed', ?, '2026-12-05 08:00:00', ?, ?)`
  ).run(opts.runId, taskId, opts.sessionId, opts.startedAt, opts.finishedAt ?? null);
}

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'cron-history-tag-'));
  const databasePath = path.join(tempDirectory, 'auth.db');

  closeConnection();
  process.env.DATABASE_PATH = databasePath;
  await initializeDatabase();

  try {
    await runTest();
  } finally {
    closeConnection();
    if (previousDatabasePath === undefined) {
      delete process.env.DATABASE_PATH;
    } else {
      process.env.DATABASE_PATH = previousDatabasePath;
    }
    await rm(tempDirectory, { recursive: true, force: true });
  }
}

test('REQ-071 tags the first user text row inside a cron run window', async () => {
  await withIsolatedDatabase(() => {
    // SQLite CURRENT_TIMESTAMP is UTC "YYYY-MM-DD HH:MM:SS" — seed in that form.
    seedRun({
      runId: 'run-1',
      sessionId: 'app-1',
      startedAt: '2026-12-05 08:00:00',
      finishedAt: '2026-12-05 08:01:30',
    });

    const before = Date.UTC(2026, 11, 5, 7, 59, 0);
    const inside = Date.UTC(2026, 11, 5, 8, 0, 10);
    const messages: NormalizedMessage[] = [
      msg({ id: 'a', role: 'assistant', content: 'earlier reply', timestamp: new Date(before).toISOString() }),
      msg({ id: 'b', content: 'cron prompt 全文', timestamp: new Date(inside).toISOString() }),
      msg({ id: 'c', role: 'assistant', content: '回复', timestamp: new Date(inside + 1000).toISOString() }),
    ];

    const tagged = tagCronHistoryMessages(messages, 'app-1');
    assert.equal(tagged[0]?.cronMeta, undefined, 'row outside the window stays untagged');
    assert.equal(tagged[1]?.cronMeta?.source, 'cron');
    assert.equal(tagged[1]?.cronMeta?.taskId, 'run-1');
    assert.equal(tagged[1]?.cronMeta?.taskName, 'task-run-1');
    assert.equal(tagged[2]?.cronMeta, undefined, 'assistant reply is not tagged');
  });
});

test('REQ-071 tags only the first user row per run window', async () => {
  await withIsolatedDatabase(() => {
    seedRun({
      runId: 'run-2',
      sessionId: 'app-1',
      startedAt: '2026-12-05 08:00:00',
      finishedAt: '2026-12-05 08:05:00',
    });

    const t0 = Date.UTC(2026, 11, 5, 8, 0, 5);
    const t1 = Date.UTC(2026, 11, 5, 8, 1, 0);
    const messages: NormalizedMessage[] = [
      msg({ id: 'first', content: 'prompt', timestamp: new Date(t0).toISOString() }),
      msg({ id: 'second', content: 'mid-run user answer', timestamp: new Date(t1).toISOString() }),
    ];

    const tagged = tagCronHistoryMessages(messages, 'app-1');
    assert.equal(tagged[0]?.cronMeta?.source, 'cron');
    assert.equal(tagged[1]?.cronMeta, undefined, 'only the run-opening user row is the trigger card');
  });
});

test('REQ-071 rows outside every run window stay untagged', async () => {
  await withIsolatedDatabase(() => {
    seedRun({
      runId: 'run-3',
      sessionId: 'app-1',
      startedAt: '2026-12-05 08:00:00',
      finishedAt: '2026-12-05 08:01:00',
    });

    const messages: NormalizedMessage[] = [
      msg({ id: 'x', content: 'hand-typed', timestamp: new Date(Date.UTC(2026, 11, 5, 10, 0, 0)).toISOString() }),
    ];

    const tagged = tagCronHistoryMessages(messages, 'app-1');
    assert.equal(tagged[0]?.cronMeta, undefined);
  });
});

test('REQ-071 other sessions run rows never leak across sessions', async () => {
  await withIsolatedDatabase(() => {
    seedRun({
      runId: 'run-4',
      sessionId: 'app-other',
      startedAt: '2026-12-05 08:00:00',
      finishedAt: '2026-12-05 08:01:00',
    });

    const messages: NormalizedMessage[] = [
      msg({ id: 'y', content: 'prompt', timestamp: new Date(Date.UTC(2026, 11, 5, 8, 0, 10)).toISOString() }),
    ];

    const tagged = tagCronHistoryMessages(messages, 'app-1');
    assert.equal(tagged[0]?.cronMeta, undefined, 'no cross-session tagging');
  });
});

test('REQ-071 messages with no matching runs pass through untouched', async () => {
  await withIsolatedDatabase(() => {
    const messages: NormalizedMessage[] = [
      msg({ id: 'z', content: 'manual', timestamp: new Date().toISOString() }),
    ];
    const tagged = tagCronHistoryMessages(messages, 'app-none');
    assert.equal(tagged, messages, 'same array reference when nothing to tag');
  });
});
