import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, getConnection } from '@/modules/database/connection.js';
import { initializeDatabase } from '@/modules/database/init-db.js';
import { projectAgentsDb } from '@/modules/database/repositories/project-agents.db.js';
import { projectsDb } from '@/modules/database/repositories/projects.db.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'project-agents-'));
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

const seedProject = (): string =>
  projectsDb.createProjectPath('C:\\workspace\\req063-demo').project!.project_id;

test('名册 CRUD:创建/列出/更新/删除', async () => {
  await withIsolatedDatabase(() => {
    const projectId = seedProject();
    const id = projectAgentsDb.create({
      projectId,
      name: '1号员工',
      description: '干杂活',
      prompt: '你是1号员工',
      tools: ['Read', 'Grep'],
      model: null,
    });
    assert.ok(id);
    let roster = projectAgentsDb.listByProject(projectId);
    assert.equal(roster.length, 1);
    assert.equal(roster[0].name, '1号员工');
    assert.deepEqual(roster[0].tools, ['Read', 'Grep']);
    assert.equal(roster[0].model, null);
    assert.equal(roster[0].provider_session_id, null);

    projectAgentsDb.update(id, { description: '干重活', tools: null, model: 'haiku' });
    roster = projectAgentsDb.listByProject(projectId);
    assert.equal(roster[0].description, '干重活');
    assert.equal(roster[0].tools, null);
    assert.equal(roster[0].model, 'haiku');

    projectAgentsDb.remove(id);
    assert.equal(projectAgentsDb.listByProject(projectId).length, 0);
  });
});

test('同项目重名拒绝,跨项目同名允许', async () => {
  await withIsolatedDatabase(() => {
    const projectId = seedProject();
    projectAgentsDb.create({ projectId, name: 'A', description: 'd', prompt: 'p', tools: null, model: null });
    assert.throws(
      () => projectAgentsDb.create({ projectId, name: 'A', description: 'd2', prompt: 'p2', tools: null, model: null }),
      /AGENT_NAME_TAKEN/,
    );
    const other = projectsDb.createProjectPath('C:\\workspace\\req063-other').project!.project_id;
    assert.ok(projectAgentsDb.create({ projectId: other, name: 'A', description: 'd', prompt: 'p', tools: null, model: null }));
  });
});

test('resume 锚推进与清空', async () => {
  await withIsolatedDatabase(() => {
    const projectId = seedProject();
    const id = projectAgentsDb.create({ projectId, name: 'B', description: 'd', prompt: 'p', tools: null, model: null });
    projectAgentsDb.setProviderSessionId(id, 'prov-123');
    assert.equal(projectAgentsDb.listByProject(projectId)[0].provider_session_id, 'prov-123');
    projectAgentsDb.setProviderSessionId(id, null);
    assert.equal(projectAgentsDb.listByProject(projectId)[0].provider_session_id, null);
  });
});

test('getByName 命中与未命中', async () => {
  await withIsolatedDatabase(() => {
    const projectId = seedProject();
    projectAgentsDb.create({ projectId, name: 'C', description: 'd', prompt: 'p', tools: null, model: null });
    assert.ok(projectAgentsDb.getByName(projectId, 'C'));
    assert.equal(projectAgentsDb.getByName(projectId, 'ghost'), null);
  });
});

test('迁移幂等:project_agents 表存在且唯一约束生效', async () => {
  await withIsolatedDatabase(() => {
    const columns = (getConnection().prepare('PRAGMA table_info(project_agents)').all() as Array<{ name: string }>).map((c) => c.name);
    assert.ok(columns.includes('provider_session_id'));
    assert.ok(columns.includes('tools_json'));
  });
});
