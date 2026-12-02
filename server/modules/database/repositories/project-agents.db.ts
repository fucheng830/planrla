// REQ-063: 项目员工代理名册。每行=一名员工(角色卡+resume锚)。
// resume 锚存 provider-native 会话 id(SDK resume 参数),不是 app session id。
import { randomUUID } from 'node:crypto';

import { getConnection } from '@/modules/database/connection.js';

export type ProjectAgentRow = {
  id: string;
  project_id: string;
  name: string;
  description: string;
  prompt: string;
  tools: string[] | null;
  model: string | null;
  provider_session_id: string | null;
  created_at: string;
  updated_at: string;
};

type AgentDbRow = {
  id: string;
  project_id: string;
  name: string;
  description: string;
  prompt: string;
  tools_json: string | null;
  model: string | null;
  provider_session_id: string | null;
  created_at: string;
  updated_at: string;
};

function rowToAgent(row: AgentDbRow): ProjectAgentRow {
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
    id: row.id,
    project_id: row.project_id,
    name: row.name,
    description: row.description,
    prompt: row.prompt,
    tools,
    model: row.model,
    provider_session_id: row.provider_session_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export const projectAgentsDb = {
  create(input: {
    projectId: string;
    name: string;
    description: string;
    prompt: string;
    tools: string[] | null;
    model: string | null;
  }): string {
    const db = getConnection();
    const dup = db
      .prepare('SELECT id FROM project_agents WHERE project_id = ? AND name = ?')
      .get(input.projectId, input.name) as { id: string } | undefined;
    if (dup) throw new Error(`AGENT_NAME_TAKEN: ${input.name}`);
    const id = randomUUID();
    db.prepare(
      `INSERT INTO project_agents (id, project_id, name, description, prompt, tools_json, model)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.projectId,
      input.name,
      input.description,
      input.prompt,
      input.tools ? JSON.stringify(input.tools) : null,
      input.model,
    );
    return id;
  },

  listByProject(projectId: string): ProjectAgentRow[] {
    return (
      getConnection()
        .prepare('SELECT * FROM project_agents WHERE project_id = ? ORDER BY created_at ASC, id ASC')
        .all(projectId) as AgentDbRow[]
    ).map(rowToAgent);
  },

  getByName(projectId: string, name: string): ProjectAgentRow | null {
    const row = getConnection()
      .prepare('SELECT * FROM project_agents WHERE project_id = ? AND name = ? LIMIT 1')
      .get(projectId, name) as AgentDbRow | undefined;
    return row ? rowToAgent(row) : null;
  },

  getById(id: string): ProjectAgentRow | null {
    const row = getConnection().prepare('SELECT * FROM project_agents WHERE id = ? LIMIT 1').get(id) as
      | AgentDbRow
      | undefined;
    return row ? rowToAgent(row) : null;
  },

  update(
    id: string,
    patch: { description?: string; prompt?: string; tools?: string[] | null; model?: string | null },
  ): void {
    const db = getConnection();
    const sets: string[] = [];
    const params: unknown[] = [];
    if (patch.description !== undefined) {
      sets.push('description = ?');
      params.push(patch.description);
    }
    if (patch.prompt !== undefined) {
      sets.push('prompt = ?');
      params.push(patch.prompt);
    }
    if (patch.tools !== undefined) {
      sets.push('tools_json = ?');
      params.push(patch.tools ? JSON.stringify(patch.tools) : null);
    }
    if (patch.model !== undefined) {
      sets.push('model = ?');
      params.push(patch.model);
    }
    if (sets.length === 0) return;
    sets.push('updated_at = CURRENT_TIMESTAMP');
    params.push(id);
    db.prepare(`UPDATE project_agents SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  },

  remove(id: string): void {
    getConnection().prepare('DELETE FROM project_agents WHERE id = ?').run(id);
  },

  setProviderSessionId(id: string, providerSessionId: string | null): void {
    getConnection()
      .prepare('UPDATE project_agents SET provider_session_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(providerSessionId, id);
  },
};
