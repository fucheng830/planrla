// server/modules/bots/bots.routes.ts
//
// REQ-100: /api/bots REST(挂 authenticateToken——挂载点在 server/index.js)。
// CRUD 双写:文件(bot-files)+索引(bots 表),文件为准。批准动作 = appendMemoryLine
// + audit.decide(先文件后状态;文件写失败不置 approved,重试安全)。
import { Router } from 'express';
import type { Request, Response } from 'express';

import { asyncHandler, AppError } from '@/shared/utils.js';
import { botMemoryAuditDb, botsDb, projectBotBindingsDb, projectsDb, sessionsDb } from '@/modules/database/index.js';

import { appendMemoryLine, createBot, deleteBotDir, listBots, updateBotFile } from './bot-files.js';

const router = Router();

function parseBotPayload(body: Record<string, unknown>) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const description = typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null;
  const soul = typeof body.soul === 'string' ? body.soul : null;
  const defaultProvider = typeof body.defaultProvider === 'string' && body.defaultProvider.trim() ? body.defaultProvider.trim() : null;
  const defaultModel = typeof body.defaultModel === 'string' && body.defaultModel.trim() ? body.defaultModel.trim() : null;
  return { name, description, soul, defaultProvider, defaultModel };
}

// ---- CRUD ----

router.get('/', asyncHandler(async (_req: Request, res: Response) => {
  // 文件为准:listBots 扫目录;顺带把文件结果 upsert 进索引(读路径自愈)
  const bots = await listBots();
  for (const bot of bots) {
    if (!botsDb.getById(bot.id)) {
      botsDb.upsert({ id: bot.id, name: bot.name, description: bot.description, defaultProvider: bot.defaultProvider, defaultModel: bot.defaultModel });
    }
  }
  res.json({ data: { bots } });
}));

router.post('/', asyncHandler(async (req: Request, res: Response) => {
  const payload = parseBotPayload((req.body ?? {}) as Record<string, unknown>);
  if (!payload.name) {
    throw new AppError('name is required.', { code: 'BOT_NAME_REQUIRED', statusCode: 400 });
  }
  const record = await createBot(payload);
  botsDb.upsert({ id: record.id, name: record.name, description: record.description, defaultProvider: record.defaultProvider, defaultModel: record.defaultModel });
  res.status(201).json({ data: record });
}));

router.put('/:botId', asyncHandler(async (req: Request, res: Response) => {
  const botId = typeof req.params.botId === 'string' ? req.params.botId : '';
  const payload = parseBotPayload((req.body ?? {}) as Record<string, unknown>);
  const updated = await updateBotFile(botId, payload);
  if (!updated) {
    throw new AppError('bot not found', { code: 'BOT_NOT_FOUND', statusCode: 404 });
  }
  botsDb.upsert({ id: updated.id, name: updated.name, description: updated.description, defaultProvider: updated.defaultProvider, defaultModel: updated.defaultModel });
  res.json({ data: updated });
}));

router.delete('/:botId', asyncHandler(async (req: Request, res: Response) => {
  const botId = typeof req.params.botId === 'string' ? req.params.botId : '';
  // 先清索引再删目录(避免悬挂索引;绑定残留无害——getBotForProject 只返回 id,
  // 注入层 readBotSoul/Memory 读不到文件即 fail-safe)
  botsDb.remove(botId);
  await deleteBotDir(botId);
  res.json({ data: { removed: true } });
}));

// ---- 项目绑定 ----

// item65: 侧边栏 Bots 区用——某 Bot 绑定了哪些项目(含 root session 直达信息)。
// 只读;不改变绑定语义。
router.get('/:botId/bindings', asyncHandler(async (req: Request, res: Response) => {
  const botId = typeof req.params.botId === 'string' ? req.params.botId : '';
  res.json({ data: { bindings: projectBotBindingsDb.listByBot(botId) } });
}));

router.post('/projects/:projectId/binding', asyncHandler(async (req: Request, res: Response) => {
  const projectId = typeof req.params.projectId === 'string' ? req.params.projectId : '';
  const body = (req.body ?? {}) as Record<string, unknown>;
  const botId = typeof body.botId === 'string' ? body.botId.trim() : '';
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  if (!botId || !sessionId) {
    throw new AppError('botId and sessionId are required.', { code: 'BINDING_FIELDS_REQUIRED', statusCode: 400 });
  }
  const projectPath = projectsDb.getProjectPathById(projectId);
  if (!projectPath) {
    throw new AppError('project not found', { code: 'PROJECT_NOT_FOUND', statusCode: 404 });
  }
  // 校验 sessionId 确属该项目的 root(main agent)
  const bound = projectsDb.getProjectByMainAgentSessionId(sessionId);
  if (!bound || bound.project_id !== projectId) {
    throw new AppError('sessionId is not the main agent of this project', { code: 'NOT_MAIN_AGENT', statusCode: 400 });
  }
  projectBotBindingsDb.bind({ projectId, botId });
  sessionsDb.assignBotId(sessionId, botId);
  res.json({ data: { projectId, botId, sessionId } });
}));

router.delete('/projects/:projectId/binding', asyncHandler(async (req: Request, res: Response) => {
  const projectId = typeof req.params.projectId === 'string' ? req.params.projectId : '';
  projectBotBindingsDb.unbind(projectId);
  // 顺带清该项目 root session 的 bot_id(若有)
  const bound = projectsDb.getProjectById(projectId);
  const rootSessionId = bound?.main_agent_session_id;
  if (rootSessionId && sessionsDb.getBotIdForSession(rootSessionId)) {
    sessionsDb.assignBotId(rootSessionId, null);
  }
  res.json({ data: { projectId, botId: null } });
}));

// ---- 记忆审计 ----

router.get('/:botId/memory-audit', asyncHandler(async (req: Request, res: Response) => {
  const botId = typeof req.params.botId === 'string' ? req.params.botId : '';
  // 查询参数 pending 对应 DB 终态前的 proposed
  const status = req.query.status === 'pending' ? 'proposed' : req.query.status === 'approved' ? 'approved' : req.query.status === 'rejected' ? 'rejected' : 'all';
  const rows = botMemoryAuditDb.listAll(botId);
  const filtered = status === 'all' ? rows : rows.filter((r) => r.status === status);
  res.json({ data: { requests: filtered } });
}));

router.post('/:botId/memory-approve/:auditId', asyncHandler(async (req: Request, res: Response) => {
  const botId = typeof req.params.botId === 'string' ? req.params.botId : '';
  const auditId = Number(req.params.auditId);
  const row = botMemoryAuditDb.getById(auditId);
  if (!row || row.bot_id !== botId) {
    throw new AppError('audit entry not found', { code: 'AUDIT_NOT_FOUND', statusCode: 404 });
  }
  if (row.status !== 'proposed') {
    // 幂等:已批准的直接返回(不重复写 MEMORY)
    res.json({ data: { id: auditId, status: row.status, idempotent: true } });
    return;
  }
  await appendMemoryLine(botId, row.content); // 先写文件(失败抛错→状态保持 proposed,可重试)
  botMemoryAuditDb.decide(auditId, 'approved');
  res.json({ data: { id: auditId, status: 'approved' } });
}));

router.post('/:botId/memory-reject/:auditId', asyncHandler(async (req: Request, res: Response) => {
  const botId = typeof req.params.botId === 'string' ? req.params.botId : '';
  const auditId = Number(req.params.auditId);
  const row = botMemoryAuditDb.getById(auditId);
  if (!row || row.bot_id !== botId) {
    throw new AppError('audit entry not found', { code: 'AUDIT_NOT_FOUND', statusCode: 404 });
  }
  if (row.status === 'proposed') {
    botMemoryAuditDb.decide(auditId, 'rejected');
  }
  res.json({ data: { id: auditId, status: 'rejected' } });
}));

export function createBotsRouter(): Router {
  return router;
}
