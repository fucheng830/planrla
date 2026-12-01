import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, appendFile, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, getConnection } from '@/modules/database/connection.js';
import { initializeDatabase } from '@/modules/database/init-db.js';
import { sessionsDb } from '@/modules/database/repositories/sessions.db.js';
import { appConfigDb } from '@/modules/database/repositories/app-config.js';
import {
  ensureSessionIndexed,
  indexSessionFull,
  indexSessionIncremental,
  reconcileOnStartup,
  migrateLegacyRows,
  rescanAllSources,
  swapShadowTableIfReady,
} from '../session-search-indexer.js';
import { sessionSearchStateDb } from '../session-search-state.js';

async function withIsolatedDatabase(runTest: () => void | Promise<void>): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'req059-idx-'));
  process.env.DATABASE_PATH = path.join(tempDirectory, 'auth.db');

  closeConnection();
  await initializeDatabase();
  // Task 3 的仓储默认表已由迁移建好；phase 置 multi（增量路径的前置条件）
  appConfigDb.set('session_search.phase', 'multi');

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

/** 造一个会话 + 一个 jsonl 源文件。 */
async function makeSession(dir: string, sessionId: string, lines: string[]): Promise<string> {
  const jsonlPath = path.join(dir, `${sessionId}.jsonl`);
  await writeFile(jsonlPath, lines.join('\n') + '\n', 'utf8');
  sessionsDb.createSession(sessionId, 'claude', 'C:/proj', sessionId, undefined, undefined, jsonlPath);
  return jsonlPath;
}

function msg(role: string, text: string): string {
  return JSON.stringify({ type: role, message: { role, content: text } });
}

function ftsRows(table: string, sessionId: string): Array<{ block_no: number; content: string }> {
  const db = getConnection();
  return db
    .prepare(`SELECT block_no, content FROM ${table} WHERE session_id = ? ORDER BY block_no`)
    .all(sessionId) as Array<{ block_no: number; content: string }>;
}

test('全量索引：state 有正确 offset/tokens，FTS 行数 = 块数', async () => {
  await withIsolatedDatabase(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'req059-fix-'));
    const lines = [msg('user', '第一问'), msg('assistant', '回答内容'), msg('user', '追问')];
    const jsonlPath = await makeSession(dir, 's-full', lines);

    await indexSessionFull('s-full');

    const rows = ftsRows('session_search', 's-full');
    assert.ok(rows.length >= 1);
    assert.deepEqual(rows.map((r) => r.block_no), rows.map((_, i) => i));
    const st = sessionSearchStateDb.get('s-full')!;
    const size = await stat(jsonlPath);
    assert.equal(st.read_offset, size.size);
    assert.equal(st.file_size, size.size);
    assert.ok(st.tokens > 0);
    assert.equal(st.needs_rebuild, false);
    assert.equal(st.source_missing, false);
    // 块内容是消息文本
    assert.ok(rows[0].content.includes('第一问'));
    await rm(dir, { recursive: true, force: true });
  });
});

test('增量：追加 2 行后内容完整（旧块保留或尾块重切），offset 前移', async () => {
  await withIsolatedDatabase(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'req059-fix-'));
    const lines = [msg('user', '第一问')];
    const jsonlPath = await makeSession(dir, 's-inc', lines);
    await indexSessionFull('s-inc');
    const before = ftsRows('session_search', 's-inc');
    const stBefore = sessionSearchStateDb.get('s-inc')!;

    // 追加 2 行
    await appendFile(jsonlPath, [msg('assistant', '回答'), msg('user', '追问')].join('\n') + '\n', 'utf8');
    await indexSessionIncremental('s-inc');

    const after = ftsRows('session_search', 's-inc');
    const stAfter = sessionSearchStateDb.get('s-inc')!;
    // 全部内容都在（块数可能不变——短消息尾块重切后仍 ≤4000 是允许的）
    const allContent = after.map((r) => r.content).join('\n');
    assert.ok(allContent.includes('第一问'));
    assert.ok(allContent.includes('回答'));
    assert.ok(allContent.includes('追问'));
    assert.deepEqual(after.map((r) => r.block_no), after.map((_, i) => i));
    assert.ok(stAfter.read_offset > stBefore.read_offset);
    assert.ok(stAfter.tokens >= stBefore.tokens);
    await rm(dir, { recursive: true, force: true });
  });
});

test('半行：只处理到最后换行符；补完整后下次继续', async () => {
  await withIsolatedDatabase(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'req059-fix-'));
    const jsonlPath = await makeSession(dir, 's-half', [msg('user', '第一问')]);
    await indexSessionFull('s-half');
    const st0 = sessionSearchStateDb.get('s-half')!;

    // 追加一条完整行 + 一条半行（无结尾换行）
    const fullLine = msg('assistant', '完整回答');
    await appendFile(jsonlPath, fullLine + '\n' + '{"type":"user","message":{"role":"user","con', 'utf8');
    await indexSessionIncremental('s-half');
    const st1 = sessionSearchStateDb.get('s-half')!;
    const all1 = ftsRows('session_search', 's-half').map((r) => r.content).join('\n');
    assert.ok(all1.includes('完整回答'));
    assert.ok(!all1.includes('补上的追问'), '半行不应被消费');
    assert.ok(st1.read_offset > st0.read_offset);
    // offset 停在完整行末尾（半行未消费）
    const sizeNow = await stat(jsonlPath);
    assert.ok(st1.read_offset < sizeNow.size);

    // 补完整半行（原文截断于 `"con` → 续写 `tent":"补上的追问"}}`）
    await appendFile(jsonlPath, 'tent":"补上的追问"}}\n', 'utf8');
    await indexSessionIncremental('s-half');
    const st2 = sessionSearchStateDb.get('s-half')!;
    const all2 = ftsRows('session_search', 's-half').map((r) => r.content).join('\n');
    assert.ok(all2.includes('补上的追问'));
    assert.equal(st2.read_offset, (await stat(jsonlPath)).size);
    await rm(dir, { recursive: true, force: true });
  });
});

test('文件变小 → 全量重建', async () => {
  await withIsolatedDatabase(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'req059-fix-'));
    const jsonlPath = await makeSession(dir, 's-trunc', [msg('user', '原始内容很多'), msg('user', '第二条')]);
    await indexSessionFull('s-trunc');
    const st0 = sessionSearchStateDb.get('s-trunc')!;

    // 截断成更短的文件（内容也变了）
    await writeFile(jsonlPath, msg('user', '重写后的全新内容') + '\n', 'utf8');
    await indexSessionIncremental('s-trunc');

    const rows = ftsRows('session_search', 's-trunc');
    assert.equal(rows.length, 1);
    assert.ok(rows[0].content.includes('重写后的全新内容'));
    assert.ok(!rows[0].content.includes('原始内容'));
    const st = sessionSearchStateDb.get('s-trunc')!;
    assert.ok(st.read_offset < st0.read_offset);
    await rm(dir, { recursive: true, force: true });
  });
});

test('源文件删除但 sessions 行在 → 块保留 + source_missing', async () => {
  await withIsolatedDatabase(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'req059-fix-'));
    const jsonlPath = await makeSession(dir, 's-gone', [msg('user', '保留的内容')]);
    await indexSessionFull('s-gone');

    await unlink(jsonlPath);
    await indexSessionIncremental('s-gone');

    const rows = ftsRows('session_search', 's-gone');
    assert.ok(rows.length >= 1, '块应保留');
    const st = sessionSearchStateDb.get('s-gone')!;
    assert.equal(st.source_missing, true);
    await rm(dir, { recursive: true, force: true });
  });
});

test('坏行跳过；大量坏行（>=5 连续）→ 全量重建', async () => {
  await withIsolatedDatabase(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'req059-fix-'));
    const jsonlPath = await makeSession(dir, 's-bad', [msg('user', '好的内容')]);
    await indexSessionFull('s-bad');
    const before = ftsRows('session_search', 's-bad');

    // 追加 5 条坏行 + 1 条好行
    const bad = Array.from({ length: 5 }, (_, i) => `broken-json-${i}`).join('\n');
    await appendFile(jsonlPath, bad + '\n' + msg('user', '追加的好内容') + '\n', 'utf8');
    await indexSessionIncremental('s-bad');

    // 坏行比例过高触发全量重建——结果必须仍正确：老内容 + 好行内容都在
    const rows = ftsRows('session_search', 's-bad');
    assert.ok(rows.some((r) => r.content.includes('好的内容')));
    assert.ok(rows.some((r) => r.content.includes('追加的好内容')));
    assert.deepEqual(rows.map((r) => r.block_no), rows.map((_, i) => i));
    assert.notDeepEqual(rows.map((r) => r.content), before.map((r) => r.content));
    await rm(dir, { recursive: true, force: true });
  });
});

test('队列合并：同一会话并发触发只执行一次', async () => {
  await withIsolatedDatabase(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'req059-fix-'));
    const jsonlPath = await makeSession(dir, 's-queue', [msg('user', '初始')]);
    await indexSessionFull('s-queue');

    // 并发触发 5 次（不 await）
    const promises = Array.from({ length: 5 }, () => ensureSessionIndexed('s-queue'));
    await Promise.all(promises);

    // 结果正确：无重复块、offset 正确
    const size = await stat(jsonlPath);
    const st = sessionSearchStateDb.get('s-queue')!;
    assert.equal(st.read_offset, size.size);
    const rows = ftsRows('session_search', 's-queue');
    const contents = rows.map((r) => r.content);
    assert.equal(new Set(contents).size, contents.length, '不应有重复块');
    await rm(dir, { recursive: true, force: true });
  });
});

test('阶段守卫：非 multi 阶段增量不执行', async () => {
  await withIsolatedDatabase(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'req059-fix-'));
    const jsonlPath = await makeSession(dir, 's-guard', [msg('user', '初始')]);
    await indexSessionFull('s-guard');
    const st0 = sessionSearchStateDb.get('s-guard')!;
    const rows0 = ftsRows('session_search', 's-guard');

    appConfigDb.set('session_search.phase', 'migrating');
    await appendFile(jsonlPath, msg('user', '迁移期追加') + '\n', 'utf8');
    await indexSessionIncremental('s-guard');
    const st1 = sessionSearchStateDb.get('s-guard')!;
    assert.equal(st1.read_offset, st0.read_offset, 'migrating 阶段不应消费文件');
    assert.deepEqual(ftsRows('session_search', 's-guard'), rows0);

    appConfigDb.set('session_search.phase', 'multi');
    await indexSessionIncremental('s-guard');
    const st2 = sessionSearchStateDb.get('s-guard')!;
    assert.ok(st2.read_offset > st0.read_offset);
    await rm(dir, { recursive: true, force: true });
  });
});

test('影子迁移：migrateLegacyRows 复制旧行拆块；rescanAllSources 重扫；swap 原子切换', async () => {
  await withIsolatedDatabase(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'req059-fix-'));
    const db = getConnection();
    // 模拟 migrating 起点：旧表有 3 行（2 个有效会话 + 1 个孤儿），v2 为空
    appConfigDb.set('session_search.phase', 'migrating');
    db.prepare("INSERT INTO session_search(content, session_id, provider, project_path) VALUES (?, ?, ?, ?)")
      .run('user: 旧内容一\nuser: 旧内容二', 's-keep', 'claude', 'C:/proj');
    db.prepare("INSERT INTO session_search(content, session_id, provider, project_path) VALUES (?, ?, ?, ?)")
      .run('user: 孤儿内容', 's-orphan', 'claude', 'C:/proj');
    // 有效会话的源文件
    const jsonlPath = path.join(dir, 's-keep.jsonl');
    await writeFile(jsonlPath, [msg('user', '旧内容一'), msg('user', '旧内容二'), msg('user', '重扫新增')].join('\n') + '\n', 'utf8');
    sessionsDb.createSession('s-keep', 'claude', 'C:/proj', 's-keep', undefined, undefined, jsonlPath);

    // 1) 行迁移：孤儿不复制
    await migrateLegacyRows();
    assert.ok(ftsRows('session_search_v2', 's-keep').length >= 1);
    assert.equal(ftsRows('session_search_v2', 's-orphan').length, 0);
    const stKeep = sessionSearchStateDb.get('s-keep')!;
    assert.equal(stKeep.needs_rebuild, true);   // 源文件存在 → 需重扫
    // 孤儿会话无 state
    assert.equal(sessionSearchStateDb.get('s-orphan'), null);

    // 2) 全量重扫：建立可信 offset
    await rescanAllSources();
    const stAfter = sessionSearchStateDb.get('s-keep')!;
    const size = await stat(jsonlPath);
    assert.equal(stAfter.read_offset, size.size);
    assert.equal(stAfter.needs_rebuild, false);
    const v2Rows = ftsRows('session_search_v2', 's-keep');
    assert.ok(v2Rows.some((r) => r.content.includes('重扫新增')));

    // 3) 原子切换
    const swapped = await swapShadowTableIfReady();
    assert.equal(swapped, true);
    assert.equal(appConfigDb.get('session_search.phase'), 'multi');
    // 切换后主表即新内容
    const mainRows = ftsRows('session_search', 's-keep');
    assert.ok(mainRows.some((r) => r.content.includes('重扫新增')));
    // 孤儿不在主表
    assert.equal(ftsRows('session_search', 's-orphan').length, 0);
    await rm(dir, { recursive: true, force: true });
  });
});

test('reconcileOnStartup：追平/补齐/孤儿清理', async () => {
  await withIsolatedDatabase(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'req059-fix-'));
    const db = getConnection();
    appConfigDb.set('session_search.phase', 'multi');

    // a) 落后会话：索引已建但文件追加了
    const p1 = path.join(dir, 's-lag.jsonl');
    await writeFile(p1, msg('user', '第一版') + '\n', 'utf8');
    sessionsDb.createSession('s-lag', 'claude', 'C:/proj', 's-lag', undefined, undefined, p1);
    await indexSessionFull('s-lag');
    await appendFile(p1, msg('user', '第二版') + '\n', 'utf8');

    // b) 缺失会话：有源文件但无索引
    const p2 = path.join(dir, 's-new.jsonl');
    await writeFile(p2, msg('user', '新会话内容') + '\n', 'utf8');
    sessionsDb.createSession('s-new', 'claude', 'C:/proj', 's-new', undefined, undefined, p2);

    // c) 孤儿：索引有但 sessions 无
    db.prepare("INSERT INTO session_search(content, session_id, provider, project_path, block_no) VALUES (?, 's-orphan2', 'claude', 'C:/proj', 0)")
      .run('user: 孤儿块');

    // d) source_missing：源文件没了但 sessions 在——先把有索引的会话源文件删掉
    const p3 = path.join(dir, 's-frozen.jsonl');
    await writeFile(p3, msg('user', '冻结内容') + '\n', 'utf8');
    sessionsDb.createSession('s-frozen', 'claude', 'C:/proj', 's-frozen', undefined, undefined, p3);
    await indexSessionFull('s-frozen');
    await unlink(p3);

    await reconcileOnStartup();

    // a) 追平
    const lagRows = ftsRows('session_search', 's-lag');
    assert.ok(lagRows.some((r) => r.content.includes('第二版')));
    // b) 补齐
    assert.ok(ftsRows('session_search', 's-new').some((r) => r.content.includes('新会话内容')));
    // c) 孤儿清理
    assert.equal(ftsRows('session_search', 's-orphan2').length, 0);
    assert.equal(sessionSearchStateDb.get('s-orphan2'), null);
    // d) 冻结保留
    assert.ok(ftsRows('session_search', 's-frozen').some((r) => r.content.includes('冻结内容')));
    assert.equal(sessionSearchStateDb.get('s-frozen')!.source_missing, true);
    await rm(dir, { recursive: true, force: true });
  });
});
