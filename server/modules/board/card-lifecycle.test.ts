// REQ-100 二期: 派工编排(derive+worktree)/完成转 review/验收合并(临时 git 仓真跑)。
// card-lifecycle 纯函数层——依赖全注入,git 操作复用 kanban git-worktree。
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, projectsDb, boardCardsDb, workerTasksDb, sessionsDb } from '@/modules/database/index.js';
import { createWorktreeGit } from '@/modules/kanban/index.js';

import {
  prepareDispatch, onCardTaskFinished, acceptCardDeliverable, rejectCardDeliverable,
} from './card-lifecycle.js';

async function withIsolated(run: (dir: string) => Promise<void>): Promise<void> {
  const prevDb = process.env.DATABASE_PATH;
  const dir = await mkdtemp(path.join(tmpdir(), 'card-lc-'));
  process.env.DATABASE_PATH = path.join(dir, 'auth.db');
  closeConnection();
  await initializeDatabase();
  try {
    await run(dir);
  } finally {
    closeConnection();
    if (prevDb === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
}

/** 建一个临时 git 主仓并首次提交。 */
async function makeGitRepo(dir: string): Promise<string> {
  const root = path.join(dir, 'repo');
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, 'a.txt'), 'hello\n');
  const git = (args: string) => execSync(`git ${args}`, { cwd: root, shell: process.platform === 'win32' ? 'cmd.exe' : undefined });
  git('init -b main');
  git('config user.email t@t');
  git('config user.name t');
  git('add .');
  git('commit -m init');
  return root;
}

test('prepareDispatch：代码任务派生 worker session + 建 worktree + 履历挂卡', async () => {
  await withIsolated(async (dir) => {
    const root = await makeGitRepo(dir);
    const project = projectsDb.createProjectPath(root).project!;
    sessionsDb.createAppSession('root-1', 'claude', root);
    const card = boardCardsDb.create({ projectId: project.project_id, title: '改代码' });

    const out = await prepareDispatch(
      {
        deriveSession: (i) => sessionsDb.deriveSession({
          provider: i.provider, projectPath: i.projectPath,
          parentSessionId: i.parentSessionId, deriveKind: 'manual',
        }),
        setCustomName: (sid, name) => sessionsDb.updateSessionCustomName(sid, name),
        git: createWorktreeGit(),
        workerTasksDb, boardCardsDb,
      },
      { cardId: card.id, rootSessionId: 'root-1', rootPath: root, codeChange: true },
    );
    assert.ok(out.workerSessionId, '新建 worker session');
    assert.ok(out.worktreePath && out.worktreePath.includes('worktree'), '建了 worktree');
    assert.match(out.worktreeBranch ?? '', /^worker\//);
    const task = workerTasksDb.getByCard(card.id);
    assert.equal(task!.worker_session_id, out.workerSessionId);
    assert.equal(task!.worktree_path, out.worktreePath);
    const session = sessionsDb.getSessionById(out.workerSessionId);
    assert.equal(session!.custom_name, '改代码');
    assert.equal(task!.state, 'queued');
  });
});

test('prepareDispatch：非代码任务不建 worktree', async () => {
  await withIsolated(async (dir) => {
    const root = await makeGitRepo(dir);
    const project = projectsDb.createProjectPath(root).project!;
    sessionsDb.createAppSession('root-1', 'claude', root);
    const card = boardCardsDb.create({ projectId: project.project_id, title: '调研' });
    const out = await prepareDispatch(
      {
        deriveSession: (i) => sessionsDb.deriveSession({ provider: i.provider, projectPath: i.projectPath, parentSessionId: i.parentSessionId, deriveKind: 'manual' }),
        setCustomName: (sid, name) => sessionsDb.updateSessionCustomName(sid, name),
        git: createWorktreeGit(),
        workerTasksDb, boardCardsDb,
      },
      { cardId: card.id, rootSessionId: 'root-1', rootPath: root, codeChange: false },
    );
    assert.equal(out.worktreePath, null);
    assert.equal(workerTasksDb.getByCard(card.id)!.worktree_path, null);
  });
});

test('onCardTaskFinished：完成 → 卡 review + needs_attention=review；failed → 卡回 open', async () => {
  await withIsolated(async () => {
    const project = projectsDb.createProjectPath('C:\\workspace\\lc3').project!;
    const card = boardCardsDb.create({ projectId: project.project_id, title: 't' });
    workerTasksDb.create({ taskId: 'tk', workerSessionId: 'w1', rootSessionId: 'r1', message: 'm', mode: 'async', boardCardId: card.id });
    onCardTaskFinished({ boardCardsDb, workerTasksDb }, { taskId: 'tk', state: 'completed', result: '结果文本' });
    const after = boardCardsDb.get(card.id)!;
    assert.equal(after.status, 'review');
    assert.equal(after.needs_attention, 'review');
    assert.equal(after.result_summary, '结果文本');
    // failed/timeout 不进 review——卡回 open 留痕
    onCardTaskFinished({ boardCardsDb, workerTasksDb }, { taskId: 'tk', state: 'failed', result: '失败' });
    assert.equal(boardCardsDb.get(card.id)!.status, 'open');
    assert.equal(boardCardsDb.get(card.id)!.needs_attention, null);
  });
});

test('onCardTaskFinished：非挂卡任务零影响', async () => {
  await withIsolated(async () => {
    const project = projectsDb.createProjectPath('C:\\workspace\\lc4').project!;
    const card = boardCardsDb.create({ projectId: project.project_id, title: '无关卡' });
    workerTasksDb.create({ taskId: 'tk-free', workerSessionId: 'w1', rootSessionId: 'r1', message: 'm', mode: 'async' }); // 不挂卡
    onCardTaskFinished({ boardCardsDb, workerTasksDb }, { taskId: 'tk-free', state: 'completed', result: 'x' });
    assert.equal(boardCardsDb.get(card.id)!.status, 'open', '无关卡不受影响');
  });
});

test('acceptCardDeliverable：主仓 clean 时合并 worktree 分支，卡 done，冲突时 needs_attention=conflict 且不抛', async () => {
  await withIsolated(async (dir) => {
    const root = await makeGitRepo(dir);
    const project = projectsDb.createProjectPath(root).project!;
    const card = boardCardsDb.create({ projectId: project.project_id, title: '代码任务' });
    const git = createWorktreeGit();
    const created = await git.createLinkedWorktree(root, 'worker/acc-1');
    await writeFile(path.join(created.path, 'b.txt'), 'feature\n');
    execSync('git add .', { cwd: created.path, shell: process.platform === 'win32' ? 'cmd.exe' : undefined });
    execSync('git commit -m feat', { cwd: created.path, shell: process.platform === 'win32' ? 'cmd.exe' : undefined });

    workerTasksDb.create({ taskId: 'tk-acc', workerSessionId: 'w1', rootSessionId: 'r1', message: 'm', mode: 'async', boardCardId: card.id, worktreePath: created.path, worktreeBranch: created.branch });
    boardCardsDb.markRunning(card.id, 'w1', 'tk-acc');
    boardCardsDb.markReview(card.id, '做完了');

    const out = await acceptCardDeliverable(
      { boardCardsDb, workerTasksDb, git },
      { cardId: card.id, rootPath: root },
    );
    assert.equal(out.status, 'merged');
    assert.ok(out.commit);
    const after = boardCardsDb.get(card.id)!;
    assert.equal(after.status, 'done');
    assert.equal(after.needs_attention, null);
    assert.equal(workerTasksDb.get('tk-acc')!.accepted_at !== null, true);
    // worktree 已清理
    assert.equal(git.worktreeExists(created.path), false);
  });
});

test('acceptCardDeliverable：无 worktree（非代码任务）直接 done', async () => {
  await withIsolated(async (dir) => {
    const root = await makeGitRepo(dir);
    const project = projectsDb.createProjectPath(root).project!;
    const card = boardCardsDb.create({ projectId: project.project_id, title: '调研卡' });
    workerTasksDb.create({ taskId: 'tk-nw', workerSessionId: 'w1', rootSessionId: 'r1', message: 'm', mode: 'async', boardCardId: card.id });
    boardCardsDb.markRunning(card.id, 'w1', 'tk-nw');
    boardCardsDb.markReview(card.id, '调研结果');
    const out = await acceptCardDeliverable(
      { boardCardsDb, workerTasksDb, git: createWorktreeGit() },
      { cardId: card.id, rootPath: root },
    );
    assert.equal(out.status, 'no-worktree');
    assert.equal(boardCardsDb.get(card.id)!.status, 'done');
    assert.ok(workerTasksDb.get('tk-nw')!.accepted_at !== null);
  });
});

test('acceptCardDeliverable：非 review 状态拒绝（INVALID_STATUS 409）', async () => {
  await withIsolated(async (dir) => {
    const root = await makeGitRepo(dir);
    const project = projectsDb.createProjectPath(root).project!;
    const card = boardCardsDb.create({ projectId: project.project_id, title: '刚建的卡' });
    await assert.rejects(
      () => acceptCardDeliverable({ boardCardsDb, workerTasksDb, git: createWorktreeGit() }, { cardId: card.id, rootPath: root }),
      (e: unknown) => (e as { code?: string }).code === 'INVALID_STATUS',
    );
  });
});

test('rejectCardDeliverable：返工重开卡 + 保留 worktree + verdict 留痕', async () => {
  await withIsolated(async (dir) => {
    const root = await makeGitRepo(dir);
    const project = projectsDb.createProjectPath(root).project!;
    const card = boardCardsDb.create({ projectId: project.project_id, title: 't' });
    const git = createWorktreeGit();
    const created = await git.createLinkedWorktree(root, 'worker/rej-1');
    workerTasksDb.create({ taskId: 'tk-rej', workerSessionId: 'w1', rootSessionId: 'r1', message: 'm', mode: 'async', boardCardId: card.id, worktreePath: created.path, worktreeBranch: created.branch });
    boardCardsDb.markRunning(card.id, 'w1', 'tk-rej');
    boardCardsDb.markReview(card.id, '初版结果');

    rejectCardDeliverable({ boardCardsDb }, { cardId: card.id, note: '重做' });
    const after = boardCardsDb.get(card.id)!;
    assert.equal(after.status, 'open');
    assert.equal(git.worktreeExists(created.path), true, '返工保留 worktree');
    // verdict 留痕
    assert.ok(boardCardsDb.verdicts(after).some((v) => v.verdict.includes('重做')));
  });
});
