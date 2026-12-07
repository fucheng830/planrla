// REQ-065: 看板任务真相源 REST(CRUD + 派工联动)。
// REQ-100 二期: dispatch 服务端自动编排(prepareDispatch 派生 worker+worktree),
// 不再要求前端选已有 worker;新增 accept/reject 验收/返工路由。
// 认证挂载同 /api/projects(authenticateToken 在 server/index.js)。
import { Router } from 'express';
import type { Request, Response } from 'express';

import { AppError, asyncHandler } from '@/shared/utils.js';
import { boardCardsDb } from '@/modules/database/index.js';

type Lane = 'ready' | 'blocked' | 'release_train';
const LANES: ReadonlySet<string> = new Set(['ready', 'blocked', 'release_train']);

function parseLane(value: unknown): Lane | undefined {
  return typeof value === 'string' && LANES.has(value) ? (value as Lane) : undefined;
}

export function createBoardRouter(deps: {
  /** 卡片派工:调 orchestrator.dispatch(async),回填 running 状态。 */
  dispatchCard: (input: {
    cardId: string;
    projectId: string;
    rootSessionId: string;
    workerSessionId: string;
    workerName: string;
    message: string;
    taskId: string;
    worktreePath: string | null;
  }) => Promise<{ taskId: string }>;
  /** REQ-100 二期: 派工前置编排——derive 一次性 Worker + 代码任务建 worktree + 履历挂卡。 */
  prepareDispatch: (input: { cardId: string; rootSessionId: string; rootPath: string | null; codeChange: boolean }) => Promise<{
    workerSessionId: string; workerName: string; worktreePath: string | null; worktreeBranch: string | null; taskId: string;
  }>;
  /** REQ-100 二期: worker 终态回调装配(此处仅占位于类型;实际注入在 index.js)。 */
  onTaskFinished: (input: { taskId: string; state: 'completed' | 'failed' | 'timeout'; result: string }) => void;
  /** REQ-100 二期: owner 验收——合并 worktree 分支(代码任务)或直接完成。 */
  acceptCardDeliverable: (input: { cardId: string; rootPath: string }) => Promise<{ status: string; commit?: string }>;
  /** REQ-100 二期: owner 返工——卡回 open 留痕。 */
  rejectCardDeliverable: (input: { cardId: string; note: string }) => void;
  /** 项目主仓路径解析(派工与验收都要)。 */
  resolveRootPath: (projectId: string) => string | null;
}): Router {
  const router = Router();

  router.get(
    '/:projectId/cards',
    asyncHandler(async (req: Request, res: Response) => {
      const projectId = typeof req.params.projectId === 'string' ? req.params.projectId : '';
      const cards = boardCardsDb.listByProject(projectId).map((card) => ({
        ...card,
        verdicts: boardCardsDb.verdicts(card),
      }));
      res.json({ success: true, data: { cards } });
    }),
  );

  router.post(
    '/:projectId/cards',
    asyncHandler(async (req: Request, res: Response) => {
      const projectId = typeof req.params.projectId === 'string' ? req.params.projectId : '';
      const body = (req.body ?? {}) as Record<string, unknown>;
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      if (!title) throw new AppError('title is required.', { code: 'TITLE_REQUIRED', statusCode: 400 });
      const card = boardCardsDb.create({
        projectId,
        title,
        description: typeof body.description === 'string' ? body.description : null,
        lane: parseLane(body.lane),
        blockedReason: typeof body.blockedReason === 'string' ? body.blockedReason : null,
        sessionRef: typeof body.sessionRef === 'string' ? body.sessionRef : null,
        createdBy: typeof body.createdBy === 'string' ? body.createdBy : null,
      });
      res.status(201).json({ success: true, data: { card: { ...card, verdicts: boardCardsDb.verdicts(card) } } });
    }),
  );

  router.patch(
    '/:projectId/cards/:cardId',
    asyncHandler(async (req: Request, res: Response) => {
      const cardId = typeof req.params.cardId === 'string' ? req.params.cardId : '';
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (typeof body.action === 'string') {
        if (body.action === 'record_verdict') {
          const card = boardCardsDb.recordVerdict(cardId, String(body.verdict ?? ''));
          if (!card) throw new AppError('card not found', { code: 'CARD_NOT_FOUND', statusCode: 404 });
          return res.json({ success: true, data: { card: { ...card, verdicts: boardCardsDb.verdicts(card) } } });
        }
        if (body.action === 'complete') {
          const card = boardCardsDb.complete(cardId, typeof body.resultSummary === 'string' ? body.resultSummary : undefined);
          if (!card) throw new AppError('card not found', { code: 'CARD_NOT_FOUND', statusCode: 404 });
          return res.json({ success: true, data: { card: { ...card, verdicts: boardCardsDb.verdicts(card) } } });
        }
      }
      if (parseLane(body.lane)) {
        const card = boardCardsDb.setLane(
          cardId,
          parseLane(body.lane)!,
          typeof body.blockedReason === 'string' ? body.blockedReason : null,
        );
        if (!card) throw new AppError('card not found', { code: 'CARD_NOT_FOUND', statusCode: 404 });
        return res.json({ success: true, data: { card: { ...card, verdicts: boardCardsDb.verdicts(card) } } });
      }
      throw new AppError('nothing to update', { code: 'NOTHING_TO_UPDATE', statusCode: 400 });
    }),
  );

  router.delete(
    '/:projectId/cards/:cardId',
    asyncHandler(async (req: Request, res: Response) => {
      const removed = boardCardsDb.remove(typeof req.params.cardId === 'string' ? req.params.cardId : '');
      res.json({ success: true, data: { removed } });
    }),
  );

  /** 一键派工(REQ-100 二期):服务端自动编排——每 Item 新建一个 Worker,代码任务先建隔离 worktree。 */
  router.post(
    '/:projectId/cards/:cardId/dispatch',
    asyncHandler(async (req: Request, res: Response) => {
      const cardId = typeof req.params.cardId === 'string' ? req.params.cardId : '';
      const card = boardCardsDb.get(cardId);
      if (!card) throw new AppError('card not found', { code: 'CARD_NOT_FOUND', statusCode: 404 });
      if (card.status === 'running') {
        throw new AppError('card already running', { code: 'CARD_ALREADY_RUNNING', statusCode: 409 });
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const codeChange = body.codeChange === true;
      const rootSessionId = typeof body.rootSessionId === 'string' ? body.rootSessionId : '';
      if (!rootSessionId) {
        throw new AppError('rootSessionId is required.', { code: 'DISPATCH_PARAMS_REQUIRED', statusCode: 400 });
      }
      const rootPath = deps.resolveRootPath(card.project_id);
      const prepared = await deps.prepareDispatch({ cardId, rootSessionId, rootPath, codeChange });
      const message = `${card.title}${card.description ? `\n\n${card.description}` : ''}${prepared.worktreePath ? `\n\n[工作区] 你在隔离 worktree(${prepared.worktreeBranch})中工作,提交到当前分支即可,不要动主仓。` : ''}`;
      const out = await deps.dispatchCard({
        cardId,
        projectId: card.project_id,
        rootSessionId,
        workerSessionId: prepared.workerSessionId,
        workerName: prepared.workerName,
        message,
        taskId: prepared.taskId,
        worktreePath: prepared.worktreePath,
      });
      boardCardsDb.markRunning(cardId, prepared.workerSessionId, out.taskId);
      res.json({
        success: true,
        data: {
          card: boardCardsDb.get(cardId),
          taskId: out.taskId,
          worktreePath: prepared.worktreePath,
          worktreeBranch: prepared.worktreeBranch,
        },
      });
    }),
  );

  /** REQ-100 二期: owner 验收——合并 worktree 分支(代码任务)或直接完成;conflict 标卡。 */
  router.post(
    '/:projectId/cards/:cardId/accept',
    asyncHandler(async (req: Request, res: Response) => {
      const cardId = typeof req.params.cardId === 'string' ? req.params.cardId : '';
      const card = boardCardsDb.get(cardId);
      if (!card) throw new AppError('card not found', { code: 'CARD_NOT_FOUND', statusCode: 404 });
      const rootPath = deps.resolveRootPath(card.project_id);
      if (!rootPath) throw new AppError('找不到项目主仓路径', { code: 'ROOT_NOT_FOUND', statusCode: 404 });
      const out = await deps.acceptCardDeliverable({ cardId, rootPath });
      res.json({ success: true, data: { card: boardCardsDb.get(cardId), ...out } });
    }),
  );

  /** REQ-100 二期: owner 返工——卡回 open 留痕,worktree 保留。 */
  router.post(
    '/:projectId/cards/:cardId/reject',
    asyncHandler(async (req: Request, res: Response) => {
      const cardId = typeof req.params.cardId === 'string' ? req.params.cardId : '';
      const body = (req.body ?? {}) as Record<string, unknown>;
      const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : '按 owner 要求返工';
      deps.rejectCardDeliverable({ cardId, note });
      res.json({ success: true, data: { card: boardCardsDb.get(cardId) } });
    }),
  );

  return router;
}
