// REQ-065: worker 角色卡(spawn_worker 可选 prompt 落此表),派工时每轮重注入。
import { getConnection } from '@/modules/database/connection.js';

export type SessionRoleRow = {
  session_id: string;
  rolePrompt: string;
  tools: string[] | null;
  model: string | null;
  created_at: string;
  updated_at: string;
};

type RoleDbRow = {
  session_id: string;
  role_prompt: string;
  tools_json: string | null;
  model: string | null;
  created_at: string;
  updated_at: string;
};

function rowToRole(row: RoleDbRow): SessionRoleRow {
  let tools: string[] | null = null;
  if (row.tools_json) {
    try {
      const parsed: unknown = JSON.parse(row.tools_json);
      tools = Array.isArray(parsed) ? parsed.map(String) : null;
    } catch {
      tools = null;
    }
  }
  return {
    session_id: row.session_id,
    rolePrompt: row.role_prompt,
    tools,
    model: row.model,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export const sessionRolesDb = {
  upsert(input: { sessionId: string; rolePrompt: string; tools: string[] | null; model: string | null }): void {
    getConnection()
      .prepare(
        `INSERT INTO session_roles (session_id, role_prompt, tools_json, model)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           role_prompt = excluded.role_prompt,
           tools_json = excluded.tools_json,
           model = excluded.model,
           updated_at = CURRENT_TIMESTAMP`
      )
      .run(input.sessionId, input.rolePrompt, input.tools ? JSON.stringify(input.tools) : null, input.model);
  },

  get(sessionId: string): SessionRoleRow | null {
    const row = getConnection()
      .prepare('SELECT * FROM session_roles WHERE session_id = ? LIMIT 1')
      .get(sessionId) as RoleDbRow | undefined;
    return row ? rowToRole(row) : null;
  },

  remove(sessionId: string): void {
    getConnection().prepare('DELETE FROM session_roles WHERE session_id = ?').run(sessionId);
  },
};
