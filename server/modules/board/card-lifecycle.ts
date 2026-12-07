// REQ-100 二期: board_cards(执行 Item)的生命周期纯函数层。
// 四个入口:
//   prepareDispatch       派工前编排——derive 一次性 Worker session + 代码任务建独立 worktree + 履历挂卡
//   onCardTaskFinished    worker 终态回调——completed→review+醒目;failed/timeout→open 留痕
//   acceptCardDeliverable owner 验收——主仓 clean 守卫→--no-ff 合并 worktree 分支→卡 done+worktree 清理
//   rejectCardDeliverable owner 返工——卡回 open+verdict 留痕,worktree 保留
// 依赖全注入(board.routes/index.js 装配),不 import 具体模块;git 操作复用 kanban git-worktree 纯函数。
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import { AppError } from '@/shared/utils.js';
import type { WorktreeGit } from '@/modules/kanban/index.js';
import type { BoardCardRow, WorkerTaskRow } from '@/modules/database/index.js';

type Attention = 'needs-you' | 'review' | 'conflict' | null;

type BoardCardsLike = {
  get(id: string): BoardCardRow | null;
  markRunning(id: string, workerSessionId: string, taskId: string): BoardCardRow | null;
  markReview(id: string, resultSummary: string): BoardCardRow | null;
  setAttention(id: string, attention: Attention): BoardCardRow | null;
  acceptCard(id: string, resultSummary?: string): BoardCardRow | null;
  reopenCard(id: string): BoardCardRow | null;
  recordVerdict(id: string, verdict: string): BoardCardRow | null;
  verdicts(card: BoardCardRow): Array<{ date: string; verdict: string }>;
};

type WorkerTasksLike = {
  create(input: {
    taskId: string; workerSessionId: string; rootSessionId: string; message: string; mode: 'sync' | 'async';
    boardCardId?: string | null; worktreePath?: string | null; worktreeBranch?: string | null;
  }): string;
  get(taskId: string): WorkerTaskRow | null;
  getByCard(boardCardId: string): WorkerTaskRow | null;
  markAccepted(taskId: string): void;
};

export type CardLifecycleDeps = {
  deriveSession: (input: { provider: string; projectPath: string; parentSessionId: string; deriveKind: 'manual' }) => string;
  setCustomName: (sessionId: string, name: string) => void;
  git: WorktreeGit;
  boardCardsDb: BoardCardsLike;
  workerTasksDb: WorkerTasksLike;
};

function branchForCard(cardId: string): string {
  return `worker/${cardId.replace(/-/g, '').slice(0, 8)}-${randomUUID().slice(0, 4)}`;
}

/**
 * 派工前编排:为 Item 派生一次性 Worker session(名字=卡标题),代码任务建独立 worktree,
 * 落一条挂卡执行记录(queued)。返回给 board.routes 继续走 orchestrator.dispatch(async)。
 * worktree 创建失败降级:无 worktree 继续执行(照 kanban 惯例不硬失败)。
 */
export async function prepareDispatch(deps: CardLifecycleDeps, input: {
  cardId: string;
  rootSessionId: string;
  rootPath: string | null;
  codeChange: boolean;
}): Promise<{ workerSessionId: string; workerName: string; worktreePath: string | null; worktreeBranch: string | null; taskId: string }> {
  const card = deps.boardCardsDb.get(input.cardId);
  if (!card) throw new AppError('card not found', { code: 'CARD_NOT_FOUND', statusCode: 404 });

  // 一次性 Worker:derive 自 root,名字=卡标题(侧边栏树上可读)。
  if (!input.rootPath) throw new AppError('rootPath is required', { code: 'ROOT_PATH_REQUIRED', statusCode: 400 });
  const workerSessionId = deps.deriveSession({
    provider: 'claude',
    projectPath: input.rootPath,
    parentSessionId: input.rootSessionId,
    deriveKind: 'manual',
  });
  const workerName = card.title.slice(0, 24);
  deps.setCustomName(workerSessionId, workerName);

  // 代码任务:建独立 worktree(复用 kanban git 纯函数);失败降级无 worktree 继续执行。
  let worktreePath: string | null = null;
  let worktreeBranch: string | null = null;
  if (input.codeChange && input.rootPath) {
    const branch = branchForCard(input.cardId);
    try {
      const created = await deps.git.createLinkedWorktree(input.rootPath, branch);
      worktreePath = created.path;
      worktreeBranch = created.branch;
    } catch (e) {
      console.warn('[card-lifecycle] worktree create failed, dispatch without isolation:', e instanceof Error ? e.message : String(e));
    }
  }

  const taskId = randomUUID();
  deps.workerTasksDb.create({
    taskId,
    workerSessionId,
    rootSessionId: input.rootSessionId,
    message: `${card.title}${card.description ? `\n\n${card.description}` : ''}`,
    mode: 'async',
    boardCardId: input.cardId,
    worktreePath,
    worktreeBranch,
  });
  return { workerSessionId, workerName, worktreePath, worktreeBranch, taskId };
}

/**
 * worker 终态回调:completed → 卡 review+醒目(等 owner 验收);failed/timeout → 卡回 open(结果留痕可重派)。
 * 由 orchestrator executeTask finish 块经 deps.onTaskFinished 注入调用——不挂卡的旧路径零影响。
 */
export function onCardTaskFinished(deps: { boardCardsDb: BoardCardsLike; workerTasksDb: WorkerTasksLike }, input: {
  taskId: string;
  state: 'completed' | 'failed' | 'timeout';
  result: string;
}): void {
  const task = deps.workerTasksDb.get(input.taskId);
  if (!task?.board_card_id) return; // 非挂卡任务(REQ-065 旧路径)零影响
  if (input.state === 'completed') {
    deps.boardCardsDb.markReview(task.board_card_id, input.result);
    deps.boardCardsDb.setAttention(task.board_card_id, 'review');
  } else {
    // 失败/超时:卡回 open 保留结果摘要(重派入口)。
    deps.boardCardsDb.reopenCard(task.board_card_id);
  }
}

/**
 * owner 验收:主仓 clean 守卫 → worktree 分支 --no-ff 合并进主仓当前分支 →
 * 卡 done + 履历 accepted_at + worktree 清理。冲突:卡 needs_attention='conflict' 保留 worktree,返回 conflict。
 * 无 worktree 的任务(非代码):直接 done。
 */
export async function acceptCardDeliverable(deps: { boardCardsDb: BoardCardsLike; workerTasksDb: WorkerTasksLike; git: WorktreeGit }, input: {
  cardId: string;
  rootPath: string;
}): Promise<{ status: 'merged' | 'conflict' | 'already-merged' | 'no-worktree'; commit?: string }> {
  const card = deps.boardCardsDb.get(input.cardId);
  if (!card) throw new AppError('card not found', { code: 'CARD_NOT_FOUND', statusCode: 404 });
  if (card.status !== 'review') {
    throw new AppError('只有 review 状态的卡才能验收', { code: 'INVALID_STATUS', statusCode: 409 });
  }
  const task = deps.workerTasksDb.getByCard(input.cardId);
  if (!task) throw new AppError('卡没有执行记录', { code: 'NO_TASK', statusCode: 409 });

  if (!task.worktree_branch || !task.worktree_path) {
    // 非代码任务:直接完成。
    deps.boardCardsDb.acceptCard(input.cardId);
    deps.workerTasksDb.markAccepted(task.task_id);
    return { status: 'no-worktree' };
  }

  // 主仓干净守卫(照 kanban acceptance 语义,只拦已跟踪文件改动)。
  const dirty = (await deps.git.runGit(input.rootPath, ['status', '--porcelain']))
    .split('\n')
    .some((line) => line.trim() && !line.startsWith('??'));
  if (dirty) {
    throw new AppError('主仓有未提交的已跟踪文件改动,请先 commit/stash 再验收', { code: 'REPO_DIRTY', statusCode: 409 });
  }
  // 自合并守卫(照 kanban acceptance):主仓当前就在任务分支上时拒绝。
  const targetBranch = (await deps.git.runGit(input.rootPath, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  if (targetBranch === task.worktree_branch) {
    throw new AppError(`主仓当前就在任务分支 ${task.worktree_branch} 上,无法自合并`, { code: 'SAME_BRANCH', statusCode: 409 });
  }
  // 幂等:分支已是 HEAD 祖先 → already-merged。
  const mergedAlready = await deps.git.runGit(input.rootPath, ['merge-base', '--is-ancestor', task.worktree_branch, 'HEAD']).then(() => true).catch(() => false);
  if (mergedAlready) {
    await cleanupWorktree(deps, task.worktree_path, input.rootPath);
    deps.boardCardsDb.acceptCard(input.cardId);
    deps.workerTasksDb.markAccepted(task.task_id);
    return { status: 'already-merged' };
  }
  try {
    await deps.git.runGit(input.rootPath, ['merge', '--no-ff', task.worktree_branch, '-m', `Merge worker/${input.cardId.slice(0, 8)}(Item 验收): ${card.title.slice(0, 60)}`]);
  } catch (e) {
    // 冲突:恢复主仓,卡标 conflict,worktree 保留人工处理。
    try { await deps.git.runGit(input.rootPath, ['merge', '--abort']); } catch { /* already clean */ }
    deps.boardCardsDb.setAttention(input.cardId, 'conflict');
    return { status: 'conflict' };
  }
  const commit = (await deps.git.runGit(input.rootPath, ['rev-parse', '--short', 'HEAD'])).trim();
  await cleanupWorktree(deps, task.worktree_path, input.rootPath);
  deps.boardCardsDb.acceptCard(input.cardId);
  deps.workerTasksDb.markAccepted(task.task_id);
  return { status: 'merged', commit };
}

async function cleanupWorktree(deps: { git: WorktreeGit }, worktreePath: string, rootPath: string): Promise<void> {
  // node_modules junction 先拆(照 kanban worktree-setup 惯例)再删 worktree。
  try { await rm(join(worktreePath, 'node_modules'), { recursive: true, force: true }); } catch { /* best-effort */ }
  try { await deps.git.removeLinkedWorktree(rootPath, worktreePath); } catch (e) {
    console.warn('[card-lifecycle] worktree cleanup failed:', e instanceof Error ? e.message : String(e));
  }
}

/** owner 返工:卡回 open + verdict 留痕;worktree 保留(重派/人工处理)。 */
export function rejectCardDeliverable(deps: { boardCardsDb: BoardCardsLike }, input: { cardId: string; note: string }): void {
  const card = deps.boardCardsDb.get(input.cardId);
  if (!card) throw new AppError('card not found', { code: 'CARD_NOT_FOUND', statusCode: 404 });
  if (card.status !== 'review') {
    throw new AppError('只有 review 状态的卡才能返工', { code: 'INVALID_STATUS', statusCode: 409 });
  }
  deps.boardCardsDb.recordVerdict(input.cardId, `返工: ${input.note}`);
  deps.boardCardsDb.reopenCard(input.cardId);
}
