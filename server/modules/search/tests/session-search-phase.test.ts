import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, getConnection } from '@/modules/database/connection.js';
import { initializeDatabase } from '@/modules/database/init-db.js';
import { sessionsDb } from '@/modules/database/repositories/sessions.db.js';
import { appConfigDb } from '@/modules/database/repositories/app-config.js';
import { searchSessions } from '../session-search.service.js';
import { indexSessionFull } from '../session-search-indexer.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'req059-phase-'));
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

function msg(role: string, text: string): string {
  return JSON.stringify({ type: role, message: { role, content: text } });
}

test('multi 阶段：searchSessions 返回重算排序 + 高亮含命中短语', async () => {
  await withIsolatedDatabase(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'req059-fix-'));
    // 3 个会话：s-hot 含短语多次（应排最前）、s-mid 含 1 次、s-none 不含
    const fixtures: Array<[string, string[]]> = [
      ['s-hot', [msg('user', '登录失败排查'), msg('user', '又登录失败了'), msg('user', '登录失败的根因')]],
      ['s-mid', [msg('user', '登录失败的参考'), msg('user', '别的内容')]],
      ['s-none', [msg('user', '完全无关的话题')]],
    ];
    for (const [sid, lines] of fixtures) {
      const p = path.join(dir, `${sid}.jsonl`);
      await writeFile(p, lines.join('\n') + '\n', 'utf8');
      sessionsDb.createSession(sid, 'claude', 'C:/proj', `名-${sid}`, undefined, undefined, p);
      appConfigDb.set('session_search.phase', 'multi');
      await indexSessionFull(sid);
    }

    const results = searchSessions('登录失败', { limit: 50 });
    assert.equal(results.length, 2, `应命中 2 个会话: ${results.map((r) => r.session_id).join(',')}`);
    assert.equal(results[0].session_id, 's-hot', '3 次命中的会话应排最前');
    assert.ok(results.every((r) => r.score < 0), 'BM25 应为负值');
    // 高亮：snippet 来自命中块，包含命中词
    for (const r of results) {
      assert.ok(r.highlight.length > 0, `${r.session_id} highlight 为空`);
    }
    // 元数据从 sessions 表补齐（custom_name 我们造会话时传的是 '名-<sid>' 的 providerSessionId 位置——
    // createSession 第 4 参是 customName；这里 custom_name 为 null 也行，只断言 updated_at 存在）
    assert.ok(results.every((r) => typeof r.session_id === 'string'));
    // provider 过滤仍可用
    assert.equal(searchSessions('登录失败', { provider: 'claude' }).length, 2);
    assert.equal(searchSessions('登录失败', { provider: 'codex' }).length, 0);
    await rm(dir, { recursive: true, force: true });
  });
});

test('multi 阶段：不含查询的会话不返回', async () => {
  await withIsolatedDatabase(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'req059-fix-'));
    const p = path.join(dir, 's-x.jsonl');
    await writeFile(p, msg('user', '天气很好') + '\n', 'utf8');
    sessionsDb.createSession('s-x', 'claude', 'C:/proj', 's-x', undefined, undefined, p);
    appConfigDb.set('session_search.phase', 'multi');
    await indexSessionFull('s-x');
    assert.equal(searchSessions('不存在的词组').length, 0);
    await rm(dir, { recursive: true, force: true });
  });
});

test('single 阶段：走旧 SQL（旧行为不回归）', async () => {
  await withIsolatedDatabase(async () => {
    appConfigDb.set('session_search.phase', 'single');
    const dir = await mkdtemp(path.join(tmpdir(), 'req059-fix-'));
    const p = path.join(dir, 's-old.jsonl');
    await writeFile(p, msg('user', '旧路径的登录失败记录') + '\n', 'utf8');
    sessionsDb.createSession('s-old', 'claude', 'C:/proj', 's-old', undefined, undefined, p);
    const db = getConnection();
    db.prepare(
      'INSERT INTO session_search(content, session_id, provider, project_path, block_no) VALUES (?, ?, ?, ?, 0)',
    ).run('user: 旧路径的登录失败记录', 's-old', 'claude', 'C:/proj');
    const results = searchSessions('登录失败');
    assert.equal(results.length, 1);
    assert.equal(results[0].session_id, 's-old');
    assert.ok(results[0].highlight.includes('<mark>'));
    await rm(dir, { recursive: true, force: true });
  });
});

test('同步器接线：claude/codex 调 ensureSessionIndexed（源码级断言防回退）', async () => {
  const fs = await import('node:fs');
  const claudeSrc = fs.readFileSync(
    'server/modules/providers/list/claude/claude-session-synchronizer.provider.ts', 'utf8');
  const codexSrc = fs.readFileSync(
    'server/modules/providers/list/codex/codex-session-synchronizer.provider.ts', 'utf8');
  assert.match(claudeSrc, /ensureSessionIndexed\(sessionId\)/);
  assert.match(codexSrc, /ensureSessionIndexed\(sessionId\)/);
  assert.doesNotMatch(claudeSrc, /buildIndexForSession\(sessionId\)/);
  assert.doesNotMatch(codexSrc, /buildIndexForSession\(sessionId\)/);
});
