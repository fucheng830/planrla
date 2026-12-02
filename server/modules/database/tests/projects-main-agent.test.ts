import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, getConnection } from '@/modules/database/connection.js';
import { initializeDatabase } from '@/modules/database/init-db.js';
import { projectsDb } from '@/modules/database/repositories/projects.db.js';
import { sessionsDb } from '@/modules/database/repositories/sessions.db.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'projects-main-agent-'));
  process.env.DATABASE_PATH = path.join(tempDirectory, 'auth.db');
  closeConnection();
  await initializeDatabase();
  try {
    await runTest();
  } finally {
    closeConnection();
    if (previousDatabasePath === undefined) {
      delete process.env.DATABASE_PATH;
    } else {
      process.env.DATABASE_PATH = previousDatabasePath;
    }
    await rm(tempDirectory, { recursive: true, force: true });
  }
}

const seedProject = (projectPath: string): string => {
  const record = projectsDb.createProjectPath(projectPath);
  return record.project!.project_id;
};

const seedSession = (sessionId: string, projectPath: string): void => {
  sessionsDb.createAppSession(sessionId, 'claude', projectPath);
};

test('setProjectMainAgent 绑定后 getProjectByMainAgentSessionId 命中', async () => {
  await withIsolatedDatabase(() => {
    const projectId = seedProject('C:\workspace\alpha');
    seedSession('ma-1', 'C:\workspace\alpha');
    projectsDb.setProjectMainAgent('C:\workspace\alpha', 'ma-1');

    const hit = projectsDb.getProjectByMainAgentSessionId('ma-1');
    assert.ok(hit);
    assert.equal(hit.project_id, projectId);

    const row = getConnection()
      .prepare('SELECT main_agent_session_id FROM projects WHERE project_id = ?')
      .get(projectId) as { main_agent_session_id: string | null };
    assert.equal(row.main_agent_session_id, 'ma-1');
  });
});

test('setProjectMainAgent(null) 解绑', async () => {
  await withIsolatedDatabase(() => {
    seedProject('C:\workspace\beta');
    seedSession('ma-2', 'C:\workspace\beta');
    projectsDb.setProjectMainAgent('C:\workspace\beta', 'ma-2');
    projectsDb.setProjectMainAgent('C:\workspace\beta', null);
    assert.equal(projectsDb.getProjectByMainAgentSessionId('ma-2'), null);
  });
});

test('跨项目绑定被拒(会话属于别的项目)且原绑定不受影响', async () => {
  await withIsolatedDatabase(() => {
    seedProject('C:\workspace\gamma');
    seedProject('C:\workspace\delta');
    seedSession('ma-3', 'C:\workspace\gamma');
    projectsDb.setProjectMainAgent('C:\workspace\gamma', 'ma-3');
    // 会话属于 gamma,绑到 delta → PROJECT_AGENT_MISMATCH
    assert.throws(
      () => projectsDb.setProjectMainAgent('C:\workspace\delta', 'ma-3'),
      /PROJECT_AGENT_MISMATCH/,
    );
    // gamma 绑定不受失败调用影响
    assert.ok(projectsDb.getProjectByMainAgentSessionId('ma-3'));
  });
});

test('绑定不存在的会话 → 抛 SESSION_NOT_FOUND', async () => {
  await withIsolatedDatabase(() => {
    seedProject('C:\workspace\epsilon');
    assert.throws(
      () => projectsDb.setProjectMainAgent('C:\workspace\epsilon', 'ghost'),
      /SESSION_NOT_FOUND/,
    );
  });
});

test('换绑替换旧主:项目主从 ma-4 换 ma-5,ma-4 失权', async () => {
  await withIsolatedDatabase(() => {
    seedProject('C:\workspace\zeta');
    seedSession('ma-4', 'C:\workspace\zeta');
    seedSession('ma-5', 'C:\workspace\zeta');
    projectsDb.setProjectMainAgent('C:\workspace\zeta', 'ma-4');
    projectsDb.setProjectMainAgent('C:\workspace\zeta', 'ma-5');
    assert.equal(projectsDb.getProjectByMainAgentSessionId('ma-4'), null);
    assert.ok(projectsDb.getProjectByMainAgentSessionId('ma-5'));
  });
});

test('删除主 Agent 会话 → 项目绑定自动解除(删除断链)', async () => {
  await withIsolatedDatabase(() => {
    seedProject('C:\workspace\eta');
    seedSession('ma-6', 'C:\workspace\eta');
    projectsDb.setProjectMainAgent('C:\workspace\eta', 'ma-6');
    sessionsDb.deleteSessionById('ma-6');
    assert.equal(projectsDb.getProjectByMainAgentSessionId('ma-6'), null);
    const row = getConnection()
      .prepare('SELECT main_agent_session_id FROM projects WHERE project_path = ?')
      .get('C:\workspace\eta') as { main_agent_session_id: string | null };
    assert.equal(row.main_agent_session_id, null);
  });
});

test('迁移幂等:projects 表带 main_agent_session_id 列', async () => {
  await withIsolatedDatabase(() => {
    const columns = (getConnection().prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>)
      .map((c) => c.name);
    assert.ok(columns.includes('main_agent_session_id'));
  });
});
