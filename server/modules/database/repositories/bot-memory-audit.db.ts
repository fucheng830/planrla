// REQ-100: 记忆审批审计。只增不改(decide 更新终态 status);MEMORY.md 只写批准行。
import { getConnection } from '@/modules/database/connection.js';

export type BotMemoryAuditRow = {
  id: number;
  bot_id: string;
  content: string;
  rationale: string | null;
  origin_project_id: string | null;
  status: 'proposed' | 'approved' | 'rejected';
  decided_at: string | null;
  created_at: string;
};

export const botMemoryAuditDb = {
  propose(input: { botId: string; content: string; rationale: string | null; originProjectId: string | null }): number {
    const result = getConnection().prepare(`
      INSERT INTO bot_memory_audit (bot_id, content, rationale, origin_project_id, status)
      VALUES (?, ?, ?, ?, 'proposed')
    `).run(input.botId, input.content, input.rationale, input.originProjectId);
    return Number(result.lastInsertRowid);
  },
  decide(id: number, status: 'approved' | 'rejected'): void {
    getConnection().prepare("UPDATE bot_memory_audit SET status = ?, decided_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'proposed'")
      .run(status, id);
  },
  getById(id: number): BotMemoryAuditRow | null {
    return (getConnection().prepare('SELECT * FROM bot_memory_audit WHERE id = ?').get(id) as BotMemoryAuditRow | undefined) ?? null;
  },
  listPending(botId: string): BotMemoryAuditRow[] {
    return getConnection().prepare("SELECT * FROM bot_memory_audit WHERE bot_id = ? AND status = 'proposed' ORDER BY id DESC").all(botId) as BotMemoryAuditRow[];
  },
  listAll(botId: string): BotMemoryAuditRow[] {
    return getConnection().prepare('SELECT * FROM bot_memory_audit WHERE bot_id = ? ORDER BY id DESC').all(botId) as BotMemoryAuditRow[];
  },
};
