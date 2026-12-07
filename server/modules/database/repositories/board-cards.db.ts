// REQ-065: 看板任务真相源(wanxiang backlog 产品化)。
// 三档泳道(ready/blocked/release_train)+ 裁决留痕 + 会话溯源 + worker 派工联动。
// 与 kanban SDLC tasks 解耦(独立表),完成不移除——留痕文化。
import { randomUUID } from 'node:crypto';

import { getConnection } from '@/modules/database/connection.js';
import { AppError } from '@/shared/utils.js';

export type BoardCardRow = {
  id: string;
  project_id: string;
  title: string;
  description: string | null;
  lane: 'ready' | 'blocked' | 'release_train';
  blocked_reason: string | null;
  status: 'open' | 'running' | 'review' | 'done';
  verdicts_json: string;
  session_ref: string | null;
  worker_session_id: string | null;
  task_id: string | null;
  result_summary: string | null;
  completed_at: string | null;
  // REQ-100 二期: 看板醒目态(needs-you|review|conflict|null)+ root session 溯源。
  needs_attention: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type Verdict = { date: string; verdict: string };

function rowToCard(row: BoardCardRow): BoardCardRow {
  return row;
}

function parseVerdicts(card: BoardCardRow): Verdict[] {
  try {
    const parsed: unknown = JSON.parse(card.verdicts_json);
    return Array.isArray(parsed) ? (parsed as Verdict[]) : [];
  } catch {
    return [];
  }
}

export const boardCardsDb = {
  create(input: {
    projectId: string;
    title: string;
    description?: string | null;
    lane?: 'ready' | 'blocked' | 'release_train';
    blockedReason?: string | null;
    sessionRef?: string | null;
    createdBy?: string | null;
  }): BoardCardRow {
    const id = randomUUID();
    const lane = input.lane ?? 'ready';
    if (lane === 'blocked' && !input.blockedReason?.trim()) {
      throw new AppError('等条件卡必须写明「等什么」', { code: 'BLOCKED_REASON_REQUIRED', statusCode: 400 });
    }
    getConnection()
      .prepare(
        `INSERT INTO board_cards (id, project_id, title, description, lane, blocked_reason, session_ref, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.projectId,
        input.title,
        input.description ?? null,
        lane,
        input.blockedReason ?? null,
        input.sessionRef ?? null,
        input.createdBy ?? null,
      );
    return boardCardsDb.get(id)!;
  },

  get(id: string): BoardCardRow | null {
    const row = getConnection()
      .prepare('SELECT * FROM board_cards WHERE id = ? LIMIT 1')
      .get(id) as BoardCardRow | undefined;
    return row ?? null;
  },

  listByProject(projectId: string): BoardCardRow[] {
    return getConnection()
      .prepare(
        `SELECT * FROM board_cards WHERE project_id = ?
         ORDER BY CASE lane WHEN 'ready' THEN 0 WHEN 'blocked' THEN 1 ELSE 2 END, created_at DESC`
      )
      .all(projectId) as BoardCardRow[];
  },

  setLane(id: string, lane: 'ready' | 'blocked' | 'release_train', blockedReason?: string | null): BoardCardRow | null {
    if (lane === 'blocked' && !blockedReason?.trim()) {
      throw new AppError('等条件卡必须写明「等什么」', { code: 'BLOCKED_REASON_REQUIRED', statusCode: 400 });
    }
    getConnection()
      .prepare(
        `UPDATE board_cards SET lane = ?, blocked_reason = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
      )
      .run(lane, lane === 'blocked' ? blockedReason ?? null : null, id);
    return boardCardsDb.get(id);
  },

  recordVerdict(id: string, verdict: string): BoardCardRow | null {
    const card = boardCardsDb.get(id);
    if (!card) return null;
    const verdicts = parseVerdicts(card);
    verdicts.push({ date: new Date().toISOString(), verdict });
    getConnection()
      .prepare(`UPDATE board_cards SET verdicts_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
      .run(JSON.stringify(verdicts), id);
    return boardCardsDb.get(id);
  },

  markRunning(id: string, workerSessionId: string, taskId: string): BoardCardRow | null {
    getConnection()
      .prepare(
        `UPDATE board_cards SET status = 'running', worker_session_id = ?, task_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
      )
      .run(workerSessionId, taskId, id);
    return boardCardsDb.get(id);
  },

  markReview(id: string, resultSummary: string): BoardCardRow | null {
    getConnection()
      .prepare(
        `UPDATE board_cards SET status = 'review', result_summary = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
      )
      .run(resultSummary.slice(0, 2000), id);
    return boardCardsDb.get(id);
  },

  complete(id: string, resultSummary?: string): BoardCardRow | null {
    getConnection()
      .prepare(
        `UPDATE board_cards SET status = 'done', completed_at = CURRENT_TIMESTAMP,
           result_summary = COALESCE(?, result_summary), updated_at = CURRENT_TIMESTAMP WHERE id = ?`
      )
      .run(resultSummary ?? null, id);
    return boardCardsDb.get(id);
  },

  remove(id: string): boolean {
    const out = getConnection().prepare('DELETE FROM board_cards WHERE id = ?').run(id);
    return out.changes > 0;
  },

  verdicts(card: BoardCardRow): Verdict[] {
    return parseVerdicts(card);
  },

  /** REQ-100 二期: 看板醒目态(needs-you|review|conflict|null)。 */
  setAttention(id: string, attention: 'needs-you' | 'review' | 'conflict' | null): BoardCardRow | null {
    getConnection()
      .prepare(`UPDATE board_cards SET needs_attention = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
      .run(attention, id);
    return boardCardsDb.get(id);
  },

  /** REQ-100 二期: 验收终态——done + accepted 留痕(卡级;履约 worker_tasks.markAccepted 由调用方分开调)。 */
  acceptCard(id: string, resultSummary?: string): BoardCardRow | null {
    getConnection()
      .prepare(
        `UPDATE board_cards SET status = 'done', completed_at = CURRENT_TIMESTAMP,
           result_summary = COALESCE(?, result_summary), needs_attention = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
      )
      .run(resultSummary ?? null, id);
    return boardCardsDb.get(id);
  },

  /** REQ-100 二期: 失败/超时/返工回 open(结果摘要保留,清 worker 引用)。 */
  reopenCard(id: string): BoardCardRow | null {
    getConnection()
      .prepare(`UPDATE board_cards SET status = 'open', needs_attention = NULL, worker_session_id = NULL, task_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
      .run(id);
    return boardCardsDb.get(id);
  },
};
