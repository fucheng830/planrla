// REQ-100 二期: board_cards.needs_attention/created_by + worker_tasks.board_card_id/worktree_path/worktree_branch/accepted_at。
// 覆盖:迁移幂等 / create 挂卡字段落库+getByCard 反查 / 挂卡履历免 20 条滚动清理 / reopenCard。
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, getConnection, initializeDatabase, projectsDb, boardCardsDb, workerTasksDb } from '@/modules/database/index.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const prev = process.env.DATABASE_PATH;
  const dir = await mkdtemp(path.join(tmpdir(), 'req100-p2-'));
  process.env.DATABASE_PATH = path.join(dir, 'auth.db');
  closeConnection();
  await initializeDatabase();
  try {
    await runTest();
  } finally {
    closeConnection();
    if (prev === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = prev;
    await rm(dir, { recursive: true, force: true });
  }
}

test('迁移幂等：board_cards 加 needs_attention/created_by；worker_tasks 加四列', async () => {
  await withIsolatedDatabase(async () => {
    const db = getConnection();
    await initializeDatabase(); // 二次跑=幂等验证
    const bc = db.prepare('PRAGMA table_info(board_cards)').all() as Array<{ name: string }>;
    assert.ok(bc.some((c) => c.name === 'needs_attention'));
    assert.ok(bc.some((c) => c.name === 'created_by'));
    const wt = db.prepare('PRAGMA table_info(worker_tasks)').all() as Array<{ name: string }>;
    assert.ok(wt.some((c) => c.name === 'board_card_id'));
    assert.ok(wt.some((c) => c.name === 'worktree_path'));
    assert.ok(wt.some((c) => c.name === 'worktree_branch'));
    assert.ok(wt.some((c) => c.name === 'accepted_at'));
  });
});

test('worker_tasks.create 挂卡字段落库 + getByCard 反查 + markAccepted 幂等', async () => {
  await withIsolatedDatabase(async () => {
    const project = projectsDb.createProjectPath('C:\\workspace\\p2-mig');
    const card = boardCardsDb.create({ projectId: project.project!.project_id, title: 't1' });
    workerTasksDb.create({
      taskId: 'task-a', workerSessionId: 'w1', rootSessionId: 'r1',
      message: 'm', mode: 'async',
      boardCardId: card.id, worktreePath: 'C:\\wt\\x', worktreeBranch: 'worker/abc',
    });
    const row = workerTasksDb.getByCard(card.id);
    assert.equal(row!.task_id, 'task-a');
    assert.equal(row!.worktree_branch, 'worker/abc');
    assert.equal(row!.accepted_at, null);
    workerTasksDb.markAccepted('task-a');
    workerTasksDb.markAccepted('task-a'); // 幂等
    assert.ok(workerTasksDb.get('task-a')!.accepted_at !== null);
  });
});

test('挂卡的履历不受 20 条滚动清理影响', async () => {
  await withIsolatedDatabase(async () => {
    const project = projectsDb.createProjectPath('C:\\workspace\\p2-keep');
    const card = boardCardsDb.create({ projectId: project.project!.project_id, title: 't2' });
    // 25 条同 worker 旧履历
    for (let i = 0; i < 25; i++) {
      workerTasksDb.create({ taskId: `old-${i}`, workerSessionId: 'w1', rootSessionId: 'r1', message: 'm', mode: 'async' });
    }
    workerTasksDb.create({
      taskId: 'card-task', workerSessionId: 'w1', rootSessionId: 'r1', message: 'm', mode: 'async',
      boardCardId: card.id,
    });
    workerTasksDb.finish('card-task', { state: 'completed', result: 'done' }); // finish 触发滚动清理
    const survived = workerTasksDb.get('card-task');
    assert.ok(survived, '挂卡行必须免于滚动清理');
    assert.equal(survived!.state, 'completed');
  });
});

test('board_cards: setAttention/acceptCard/reopenCard/createdBy', async () => {
  await withIsolatedDatabase(async () => {
    const project = projectsDb.createProjectPath('C:\\workspace\\p2-card');
    const card = boardCardsDb.create({ projectId: project.project!.project_id, title: 't3', createdBy: 'root-9' });
    assert.equal(card.created_by, 'root-9');
    boardCardsDb.markRunning(card.id, 'w1', 'task-1');
    const reviewing = boardCardsDb.setAttention(card.id, 'review');
    assert.equal(reviewing!.needs_attention, 'review');
    assert.equal(reviewing!.status, 'running');
    const done = boardCardsDb.acceptCard(card.id, '验收结论');
    assert.equal(done!.status, 'done');
    assert.equal(done!.needs_attention, null);
    assert.equal(done!.result_summary, '验收结论');
    assert.ok(done!.completed_at !== null);
    // reopen:回 open + 清 attention + 清 worker 引用
    const reopened = boardCardsDb.reopenCard(card.id);
    assert.equal(reopened!.status, 'open');
    assert.equal(reopened!.needs_attention, null);
    assert.equal(reopened!.worker_session_id, null);
    assert.equal(reopened!.task_id, null);
  });
});
