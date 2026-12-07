// REQ-100: bots 表索引镜像(文件真相源在 bot-files;本表加速查询,文件为准)。
import { getConnection } from '@/modules/database/connection.js';

export type BotRow = {
  id: string;
  name: string;
  description: string | null;
  default_provider: string | null;
  default_model: string | null;
  created_at: string;
  updated_at: string;
};

export const botsDb = {
  upsert(input: { id: string; name: string; description: string | null; defaultProvider: string | null; defaultModel: string | null }): void {
    getConnection().prepare(`
      INSERT INTO bots (id, name, description, default_provider, default_model)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        description = excluded.description,
        default_provider = excluded.default_provider,
        default_model = excluded.default_model,
        updated_at = CURRENT_TIMESTAMP
    `).run(input.id, input.name, input.description, input.defaultProvider, input.defaultModel);
  },
  getById(id: string): BotRow | null {
    return (getConnection().prepare('SELECT * FROM bots WHERE id = ?').get(id) as BotRow | undefined) ?? null;
  },
  list(): BotRow[] {
    return getConnection().prepare('SELECT * FROM bots ORDER BY created_at ASC').all() as BotRow[];
  },
  remove(id: string): void {
    getConnection().prepare('DELETE FROM bots WHERE id = ?').run(id);
  },
};
