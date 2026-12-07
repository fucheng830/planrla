// REQ-100: 项目 ↔ root Bot 绑定。PRIMARY KEY(project_id, role) 天然一项目一 root;
// 重复 bind = 换绑(ON CONFLICT 更新 bot_id)。
import path from 'node:path';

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
  // item65: 侧边栏 Bots 区「bot → 绑了哪些项目」。只读 JOIN;displayName 取
  // custom_project_name(为空回退路径末段),rootSessionId/provider 供前端点击
  // 直达主聊天。
  listByBot(botId: string): Array<{ projectId: string; displayName: string; rootSessionId: string | null; provider: string | null }> {
    const rows = getConnection().prepare(`
        SELECT b.project_id AS projectId,
               p.project_path AS projectPath,
               p.custom_project_name AS customName,
               p.main_agent_session_id AS rootSessionId,
               s.provider AS provider
        FROM project_bot_bindings b
        LEFT JOIN projects p ON p.project_id = b.project_id
        LEFT JOIN sessions s ON s.session_id = p.main_agent_session_id
        WHERE b.bot_id = ?
        ORDER BY b.bound_at DESC, b.project_id ASC
    `).all(botId) as Array<{ projectId: string; projectPath: string | null; customName: string | null; rootSessionId: string | null; provider: string | null }>;
    return rows.map((row) => ({
      projectId: row.projectId,
      displayName: row.customName?.trim() || path.basename(row.projectPath ?? '') || row.projectPath || row.projectId,
      rootSessionId: row.rootSessionId,
      provider: row.provider,
    }));
  },
};
