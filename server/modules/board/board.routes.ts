// REQ-065: 看板任务真相源 REST(CRUD + 派工联动)。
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
  }) => Promise<{ taskId: string }>;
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

  /** 一键派工:卡 → worker 异步任务 → 卡 running;完成由 onComplete 落 review。 */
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
      const workerSessionId = typeof body.workerSessionId === 'string' ? body.workerSessionId : '';
      const workerName = typeof body.workerName === 'string' ? body.workerName : workerSessionId.slice(0, 8);
      const rootSessionId = typeof body.rootSessionId === 'string' ? body.rootSessionId : '';
      if (!workerSessionId || !rootSessionId) {
        throw new AppError('workerSessionId and rootSessionId are required.', {
          code: 'DISPATCH_PARAMS_REQUIRED',
          statusCode: 400,
        });
      }
      const message = `${card.title}${card.description ? `\n\n${card.description}` : ''}`;
      const out = await deps.dispatchCard({
        cardId,
        projectId: card.project_id,
        rootSessionId,
        workerSessionId,
        workerName,
        message,
      });
      boardCardsDb.markRunning(cardId, workerSessionId, out.taskId);
      res.json({ success: true, data: { card: boardCardsDb.get(cardId), taskId: out.taskId } });
    }),
  );

  return router;
}
