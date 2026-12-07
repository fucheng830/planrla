// REQ-100: 项目 ↔ root Bot 绑定。PRIMARY KEY(project_id, role) 天然一项目一 root;
// 重复 bind = 换绑(ON CONFLICT 更新 bot_id)。
import { getConnection } from '@/modules/database/connection.js';

export const projectBotBindingsDb = {
  bind(input: { projectId: string; botId: string }): void {
    getConnection().prepare(`
      INSERT INTO project_bot_bindings (project_id, bot_id, role)
      VALUES (?, ?, 'root')
      ON CONFLICT(project_id, role) DO UPDATE SET bot_id = excluded.bot_id, bound_at = CURRENT_TIMESTAMP
    `).run(input.projectId, input.botId);
  },
  unbind(projectId: string): void {
    getConnection().prepare('DELETE FROM project_bot_bindings WHERE project_id = ?').run(projectId);
  },
  getBotForProject(projectId: string): string | null {
    const row = getConnection().prepare("SELECT bot_id FROM project_bot_bindings WHERE project_id = ? AND role = 'root'").get(projectId) as { bot_id: string } | undefined;
    return row?.bot_id ?? null;
  },
};
