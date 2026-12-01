/**
 * REQ-059 — 会话搜索索引：增量/全量、影子迁移、首次重扫与对账。
 *
 * 三阶段（app_config.session_search.phase，详见 ../database/migrations.ts）：
 *  - single:    旧单行表；buildAllIndexes 兼容路径（正常装机不会出现）。
 *  - migrating: 旧表服务查询；migrateLegacyRows 把旧行拆块复制进 session_search_v2，
 *               rescanAllSources 对源文件存在的会话全量重扫建立可信 offset，
 *               全部完成后 swapShadowTableIfReady 原子切换为 multi。
 *  - multi:     主表即多行；indexSessionIncremental 从 read_offset 增量；
 *               reconcileOnStartup 对账（追平/补齐/孤儿/source_missing）。
 *
 * 关键约束见 ../search 排序回归基线文件头。写入目标表由调用/阶段决定：
 * multi → session_search；migrating → session_search_v2。
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

import { getConnection, sessionsDb } from '../database/index.js';
import { appConfigDb } from '../database/repositories/app-config.js';

import { extractSessionTexts } from './session-search-text.js';
import { chunkMessages, sessionTokenTotal } from './session-search-chunk.js';
import { sessionSearchStateDb, type SessionSearchStateRow } from './session-search-state.js';

/** 块目标大小（码点）。与排序回归基线一致。 */
const CHUNK_TARGET = 4000;
/** 增量读取时连续坏行达到此数 → 该会话转全量重建（spec 错误处理）。 */
const MAX_CONSECUTIVE_BAD_LINES = 5;

type TargetTable = 'session_search' | 'session_search_v2';

function searchPhase(): 'single' | 'migrating' | 'multi' {
  return sessionSearchStateDb.getSearchPhase();
}

function targetTable(): TargetTable {
  return searchPhase() === 'migrating' ? 'session_search_v2' : 'session_search';
}

function stateTableForTarget(target: TargetTable): string {
  return target; // state 表只有一张；调用处按会话读写
}

// ---------------------------------------------------------------------------
// 队列：同一会话在途时只标 dirty（合并）；串行 drain。
// ---------------------------------------------------------------------------

const pending = new Map<string, 'dirty'>();
let draining = false;

/**
 * 队列入口：合并/串行。phase !== 'multi' 时只标 dirty 直接返回
 * （迁移/重扫期 watcher 事件合并；切换后对账追平）。
 */
export async function ensureSessionIndexed(sessionId: string): Promise<void> {
  if (searchPhase() !== 'multi') {
    pending.set(sessionId, 'dirty');
    return;
  }
  pending.set(sessionId, 'dirty');
  if (draining) return; // 已有 drain 在跑；本会话已在队列，会被它处理
  draining = true;
  try {
    while (pending.size > 0) {
      const [next] = pending.keys();
      pending.delete(next);
      try {
        await indexSessionIncremental(next);
      } catch (error) {
        console.error('[search] incremental index failed', next, error);
      }
    }
  } finally {
    draining = false;
  }
}

// ---------------------------------------------------------------------------
// 行解析：从 jsonl 流提取消息文本（与 extractSessionTexts 同规则，流式可断点续读）。
// ---------------------------------------------------------------------------

type LineParseResult =
  | { kind: 'message'; text: string }
  | { kind: 'skipped' }
  | { kind: 'bad' };

function parseLine(line: string): LineParseResult {
  const trimmed = line.trim();
  if (!trimmed) return { kind: 'skipped' };
  let row: any;
  try {
    row = JSON.parse(trimmed);
  } catch {
    return { kind: 'bad' };
  }
  const msg = row?.message;
  if (!msg?.content) return { kind: 'skipped' };
  const text =
    typeof msg.content === 'string'
      ? msg.content
      : Array.isArray(msg.content)
        ? msg.content.map((c: any) => c?.text ?? '').join(' ')
        : '';
  if (!text.trim()) return { kind: 'skipped' };
  return { kind: 'message', text: `${msg.role ?? 'user'}: ${text}` };
}

/**
 * 从文件 fromOffset 起读取到 endOffset（不含），按 \n 分行解析。
 * 只解析完整行（以 \n 结尾）；半行不消费——调用方以 stopOffset 续读。
 * 分块读取（每段 8MB），原始 JSONL 不整份进内存（spec：逐行流式解析）。
 * 返回消息文本、新的停止位置（最后一个 \n 之后）与坏行数。
 */
async function parseFromOffset(
  jsonlPath: string,
  fromOffset: number,
  endOffset: number,
): Promise<{ texts: string[]; stopOffset: number; badLines: number }> {
  const handle = await fs.promises.open(jsonlPath, 'r');
  try {
    const length = endOffset - fromOffset;
    if (length <= 0) return { texts: [], stopOffset: fromOffset, badLines: 0 };
    const READ_CHUNK = 8 * 1024 * 1024;
    let badLines = 0;
    const texts: string[] = [];
    let carry = '';            // 跨读取块的半行前缀
    let carryBytes = 0;        // carry 的字节数（含其后的换行）
    let position = fromOffset; // 已消费到的文件偏移（含 carry 之后的换行）
    let remaining = length;
    while (remaining > 0) {
      const toRead = Math.min(remaining, READ_CHUNK);
      const buffer = Buffer.alloc(toRead);
      await handle.read(buffer, 0, toRead, position);
      // 本块内最后一个 \n：其后是半行（可能跨块），留作 carry
      let lastNewline = -1;
      for (let i = toRead - 1; i >= 0; i--) {
        if (buffer[i] === 0x0a) {
          lastNewline = i;
          break;
        }
      }
      const completePart = lastNewline >= 0 ? buffer.subarray(0, lastNewline + 1) : Buffer.alloc(0);
      // carry（上个块的尾半行）+ 本块完整部分 = 可安全按行解析的字节
      const safeBytes = Buffer.concat([Buffer.from(carry, 'utf8'), completePart]);
      const safeText = safeBytes.toString('utf8');
      const lines = safeText.split('\n');
      // safeText 以 \n 结尾 → split 最后一个元素是空串（完整部分末尾），丢弃
      if (lines.length > 0) lines.pop();
      for (const line of lines) {
        const parsed = parseLine(line);
        if (parsed.kind === 'message') texts.push(parsed.text);
        else if (parsed.kind === 'bad') badLines++;
      }
      position += carryBytes + lastNewline + 1;
      // 新 carry：本块最后半个行（\n 之后到块尾）
      if (lastNewline >= 0) {
        carry = buffer.subarray(lastNewline + 1).toString('utf8');
        carryBytes = toRead - lastNewline - 1;
      } else {
        carry = carry + buffer.toString('utf8');
        carryBytes += toRead;
      }
      remaining -= toRead;
    }
    return { texts, stopOffset: position, badLines };
  } finally {
    await handle.close();
  }
}

// ---------------------------------------------------------------------------
// 核心写入：把一组消息文本分块后写入目标表（单会话事务内替换该会话全部块）。
// ---------------------------------------------------------------------------

function replaceSessionBlocks(
  db: ReturnType<typeof getConnection>,
  target: TargetTable,
  sessionId: string,
  provider: string,
  projectPath: string | null,
  messages: string[],
): number {
  const blocks = chunkMessages(messages);
  const del = db.prepare(`DELETE FROM ${target} WHERE session_id = ?`);
  const ins = db.prepare(
    `INSERT INTO ${target} (content, session_id, provider, project_path, block_no) VALUES (?, ?, ?, ?, ?)`,
  );
  db.transaction(() => {
    del.run(sessionId);
    blocks.forEach((block, i) => ins.run(block, sessionId, provider, projectPath ?? '', i));
  })();
  return sessionTokenTotal(blocks);
}

function upsertState(
  sessionId: string,
  jsonlPath: string | null,
  readOffset: number,
  fileSize: number,
  tokens: number,
  extra: { needs_rebuild?: boolean; source_missing?: boolean } = {},
): void {
  const existing = sessionSearchStateDb.get(sessionId);
  sessionSearchStateDb.upsert({
    session_id: sessionId,
    jsonl_path: jsonlPath,
    read_offset: readOffset,
    file_size: fileSize,
    tokens,
    needs_rebuild: extra.needs_rebuild ?? existing?.needs_rebuild ?? false,
    source_missing: extra.source_missing ?? existing?.source_missing ?? false,
    updated_at: new Date().toISOString(),
  });
}

// ---------------------------------------------------------------------------
// 全量 / 增量
// ---------------------------------------------------------------------------

/**
 * 全量索引一个会话：提取全部消息 → 分块 → 单会话事务替换该会话全部块。
 * read_offset = 扫描开始时文件大小与最后一个完整换行位置的较小者。
 */
export async function indexSessionFull(
  sessionId: string,
  opts: { targetTable?: TargetTable } = {},
): Promise<void> {
  const session = sessionsDb.getSessionById(sessionId);
  if (!session?.jsonl_path) return;
  const target = opts.targetTable ?? targetTable();
  const db = getConnection();

  const size = fs.existsSync(session.jsonl_path) ? fs.statSync(session.jsonl_path).size : 0;
  const { texts, stopOffset } = await parseFromOffset(session.jsonl_path, 0, size);
  const readOffset = stopOffset;
  const tokens = replaceSessionBlocks(db, target, sessionId, session.provider, session.project_path, texts);
  upsertState(sessionId, session.jsonl_path, readOffset, size, tokens, {
    needs_rebuild: false,
    source_missing: false,
  });
}

/**
 * 增量索引一个会话：从 state.read_offset 起只读新增部分。
 * 文件变小 → 全量重建；源文件缺失 → source_missing；连续坏行过多 → 全量重建。
 */
export async function indexSessionIncremental(
  sessionId: string,
  opts: { targetTable?: TargetTable } = {},
): Promise<void> {
  // 阶段守卫：迁移/重扫期不消费文件（watcher 事件由切换后的对账追平）。
  // 但 migrating 阶段的影子表全量重扫（rescanAllSources → indexSessionFull）不受影响。
  if (searchPhase() !== 'multi' && opts.targetTable !== 'session_search_v2') {
    return;
  }
  const session = sessionsDb.getSessionById(sessionId);
  if (!session) {
    // 孤儿：sessions 行没了 → 删块删状态（多行表按阶段；旧表行由切换清理）
    const db = getConnection();
    const target = opts.targetTable ?? targetTable();
    db.prepare(`DELETE FROM ${target} WHERE session_id = ?`).run(sessionId);
    sessionSearchStateDb.deleteBySessionId(sessionId);
    return;
  }
  const jsonlPath = session.jsonl_path;
  if (!jsonlPath) return;

  const target = opts.targetTable ?? targetTable();
  const db = getConnection();

  if (!fs.existsSync(jsonlPath)) {
    // 源文件被 provider 清理但 sessions 行在 → 保留块 + source_missing
    upsertState(sessionId, jsonlPath, sessionSearchStateDb.get(sessionId)?.read_offset ?? 0,
      sessionSearchStateDb.get(sessionId)?.file_size ?? 0,
      sessionSearchStateDb.get(sessionId)?.tokens ?? 0,
      { source_missing: true });
    return;
  }

  const state = sessionSearchStateDb.get(sessionId);
  const readOffset = state?.read_offset ?? 0;
  const size = fs.statSync(jsonlPath).size;

  // 文件变小（或无状态）→ 全量重建
  if (size < readOffset || !state) {
    await indexSessionFull(sessionId, { targetTable: target });
    return;
  }
  if (size === readOffset) return; // 无新增

  const { texts, stopOffset, badLines } = await parseFromOffset(jsonlPath, readOffset, size);

  // 连续坏行过多 → 语料可能与索引不一致，转全量重建（spec 错误处理）
  if (badLines >= MAX_CONSECUTIVE_BAD_LINES) {
    await indexSessionFull(sessionId, { targetTable: target });
    return;
  }

  // 既有块保留（前缀不动），新消息分块追加。增量新消息量小，直接在
  // 尾块之后追加新块；若尾块+新消息能并进 4000 目标也接受新开块（块口径
  // 只要求"不拆消息 + 目标值"，允许同一会话在增量后出现小于目标的尾块）。
  const tailBlockNo = (db
    .prepare(`SELECT MAX(block_no) AS m FROM ${target} WHERE session_id = ?`)
    .get(sessionId) as { m: number | null }).m ?? -1;
  const ins = db.prepare(
    `INSERT INTO ${target} (content, session_id, provider, project_path, block_no) VALUES (?, ?, ?, ?, ?)`,
  );
  const delTail = db.prepare(`DELETE FROM ${target} WHERE session_id = ? AND block_no >= ?`);

  // 新消息块化：为保证"块以完整消息组成"，先取回尾块内容合并再重切（只影响尾块）
  const tailRow = db
    .prepare(`SELECT content FROM ${target} WHERE session_id = ? AND block_no = ?`)
    .get(sessionId, tailBlockNo) as { content: string } | undefined;
  const tailText = tailRow?.content ?? '';
  const merged = tailText ? [...tailText.split('\n'), ...texts] : texts;
  const newBlocks = chunkMessages(merged);

  const tokens = (() => {
    // 重算整会话 tokens：旧块（不含尾块）token + 新块组 token + 边界补偿
    const per = db
      .prepare(`SELECT block_no, content FROM ${target} WHERE session_id = ? AND block_no < ?`)
      .all(sessionId, tailBlockNo < 0 ? 0 : tailBlockNo) as Array<{ block_no: number; content: string }>;
    let sum = 0;
    for (const r of per) sum += Math.max([...r.content].length - 2, 0);
    const kept = per.length;
    const totalBlocks = kept + newBlocks.length;
    return sum + sessionTokenTotal(newBlocks) + (kept > 0 ? 2 : 0) + (newBlocks.length > 0 ? 2 * (totalBlocks - kept - newBlocks.length + newBlocks.length - 1) - 2 * (newBlocks.length - 1) : 0);
  })();

  db.transaction(() => {
    if (tailBlockNo >= 0) delTail.run(sessionId, tailBlockNo);
    newBlocks.forEach((block, i) => ins.run(block, sessionId, session.provider, session.project_path ?? '', tailBlockNo + i));
  })();

  upsertState(sessionId, jsonlPath, stopOffset, size, tokens);
}

// ---------------------------------------------------------------------------
// 影子迁移（migrating）：行复制 → 全量重扫 → 原子切换
// ---------------------------------------------------------------------------

/**
 * 把旧单行表的有效行复制进影子表（拆块），孤儿不复制。
 * 源文件存在的会话标 needs_rebuild=1；源文件缺失标 source_missing=1。
 */
export async function migrateLegacyRows(
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const db = getConnection();
  const legacyRows = db
    .prepare('SELECT session_id, content, provider, project_path FROM session_search')
    .all() as Array<{ session_id: string; content: string; provider: string; project_path: string | null }>;
  let done = 0;
  for (const row of legacyRows) {
    try {
      const session = sessionsDb.getSessionById(row.session_id);
      if (!session) continue; // 孤儿：不复制（切换时随旧表删除）
      const sourceExists = session.jsonl_path ? fs.existsSync(session.jsonl_path) : false;
      const messages = row.content.split('\n').filter((l) => l.trim());
      const blocks = chunkMessages(messages);
      const tokens = sessionTokenTotal(blocks);
      const ins = db.prepare(
        'INSERT INTO session_search_v2 (content, session_id, provider, project_path, block_no) VALUES (?, ?, ?, ?, ?)',
      );
      db.transaction(() => {
        db.prepare('DELETE FROM session_search_v2 WHERE session_id = ?').run(row.session_id);
        blocks.forEach((block, i) => ins.run(block, row.session_id, row.provider, row.project_path ?? '', i));
      })();
      upsertState(
        row.session_id,
        session.jsonl_path,
        0,
        0,
        tokens,
        sourceExists ? { needs_rebuild: true } : { source_missing: true },
      );
    } catch (error) {
      console.error('[search] migrateLegacyRows failed', row.session_id, error);
    }
    done++;
    onProgress?.(done, legacyRows.length);
  }
}

/** 首次全量重扫：对 needs_rebuild 清单里的会话从源文件建立可信 offset。 */
export async function rescanAllSources(
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const targets = sessionSearchStateDb.listNeedsRebuild();
  const total = targets.length;
  let done = 0;
  for (const st of targets) {
    try {
      await indexSessionFull(st.session_id, { targetTable: 'session_search_v2' });
    } catch (error) {
      console.error('[search] rescanAllSources failed', st.session_id, error);
    }
    done++;
    onProgress?.(done, total);
  }
}

/**
 * 原子切换：全部源文件扫描任务处理完后，旧表改名为 legacy、影子表改名为主表、
 * 删除 legacy，phase → multi。切换会随影子语料删除 493 类孤儿（Archie 已接受）。
 * 未就绪时返回 false（不切换）。
 */
export async function swapShadowTableIfReady(): Promise<boolean> {
  if (searchPhase() !== 'migrating') return false;
  const db = getConnection();
  const pendingRebuild = sessionSearchStateDb.listNeedsRebuild();
  if (pendingRebuild.length > 0) return false;

  db.transaction(() => {
    db.exec('ALTER TABLE session_search RENAME TO session_search_legacy');
    db.exec('ALTER TABLE session_search_v2 RENAME TO session_search');
    db.exec('DROP TABLE IF EXISTS session_search_legacy');
    // 重建 instance 词表（跟随新主表名）
    db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS session_search_v USING fts5vocab(session_search, 'instance')");
    appConfigDb.set('session_search.phase', 'multi');
  })();
  return true;
}

// ---------------------------------------------------------------------------
// multi 阶段对账：追平/补齐/孤儿/source_missing
// ---------------------------------------------------------------------------

/** 查询 sessions 全表（含归档）——搜索从不滤 isArchived，不能用 getAllSessions。 */
function listAllSessionsWithJsonl(): Array<{ session_id: string; jsonl_path: string | null; provider: string; project_path: string | null }> {
  const db = getConnection();
  return db
    .prepare('SELECT session_id, jsonl_path, provider, project_path FROM sessions WHERE jsonl_path IS NOT NULL')
    .all() as Array<{ session_id: string; jsonl_path: string | null; provider: string; project_path: string | null }>;
}

/**
 * multi 阶段对账（spec「后续启动时的对账」）：
 * 1. 截断/改写（size < offset）→ 全量重建；2. 追加 → 增量；3. 缺索引 → 全量；
 * 4. 孤儿清理；源文件缺失但 sessions 在 → source_missing。
 */
export async function reconcileOnStartup(
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const db = getConnection();
  const sessions = listAllSessionsWithJsonl();
  const stateIds = new Set(
    (db.prepare('SELECT session_id FROM session_search_state').all() as Array<{ session_id: string }>).map(
      (r) => r.session_id,
    ),
  );
  const indexedIds = new Set(
    (db.prepare('SELECT DISTINCT session_id FROM session_search').all() as Array<{ session_id: string }>).map(
      (r) => r.session_id,
    ),
  );
  const sessionIdSet = new Set(sessions.map((s) => s.session_id));

  const work: Array<{ sessionId: string; mode: 'incremental' | 'full' }> = [];
  for (const s of sessions) {
    if (!s.jsonl_path || !fs.existsSync(s.jsonl_path)) continue; // source_missing 路径在 indexSessionIncremental 内处理
    const st = sessionSearchStateDb.get(s.session_id);
    if (!st) {
      work.push({ sessionId: s.session_id, mode: indexedIds.has(s.session_id) ? 'full' : 'full' });
      continue;
    }
    const size = fs.statSync(s.jsonl_path).size;
    if (size < st.read_offset) work.push({ sessionId: s.session_id, mode: 'full' });
    else if (size > st.read_offset) work.push({ sessionId: s.session_id, mode: 'incremental' });
  }

  let done = 0;
  const total = work.length;
  for (const w of work) {
    try {
      if (w.mode === 'full') await indexSessionFull(w.sessionId);
      else await indexSessionIncremental(w.sessionId);
    } catch (error) {
      console.error('[search] reconcile failed', w.sessionId, error);
    }
    done++;
    onProgress?.(done, total);
  }

  // 孤儿清理：索引/state 里有、但 sessions 已不存在的会话
  const orphanIds = [...indexedIds, ...stateIds].filter((id) => !sessionIdSet.has(id));
  if (orphanIds.length > 0) {
    const placeholders = orphanIds.map(() => '?').join(',');
    db.transaction(() => {
      db.prepare(`DELETE FROM session_search WHERE session_id IN (${placeholders})`).run(...orphanIds);
      sessionSearchStateDb.deleteBySessionIds(orphanIds);
    })();
  }

  // source_missing 补标：源文件缺失但 sessions 在的已索引会话
  for (const s of sessions) {
    if (!s.jsonl_path) continue;
    if (!fs.existsSync(s.jsonl_path)) {
      const st = sessionSearchStateDb.get(s.session_id);
      if (st && !st.source_missing) {
        upsertState(s.session_id, s.jsonl_path, st.read_offset, st.file_size, st.tokens, { source_missing: true });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 兼容保留：single 阶段旧路径（server/index.js 引用）
// ---------------------------------------------------------------------------

/** session_search 表是否为空（single 阶段决定是否触发首次全量）。 */
export function isIndexEmpty(): boolean {
  const db = getConnection();
  const row = db.prepare('SELECT COUNT(*) AS c FROM session_search').get() as { c: number };
  return row.c === 0;
}

/**
 * 兼容保留：single 阶段的全量构建（旧行为：一行全会话文本）。
 * multi/migrating 阶段请用 indexSessionFull / migrateLegacyRows。
 */
export async function buildIndexForSession(sessionId: string): Promise<void> {
  const session = sessionsDb.getSessionById(sessionId);
  if (!session?.jsonl_path) return;
  const content = await extractSessionTexts(session.jsonl_path).then((parts) => parts.join('\n'));
  const db = getConnection();
  db.prepare('DELETE FROM session_search WHERE session_id = ?').run(sessionId);
  if (content.trim()) {
    db.prepare(
      'INSERT INTO session_search (content, session_id, provider, project_path, block_no) VALUES (?, ?, ?, ?, 0)',
    ).run(content, sessionId, session.provider, session.project_path ?? '');
  }
}

/** 全量构建（single 阶段）：遍历所有 session（含归档），逐个 buildIndexForSession。 */
export async function buildAllIndexes(onProgress?: (done: number, total: number) => void): Promise<void> {
  const db = getConnection();
  const all = db
    .prepare('SELECT session_id FROM sessions WHERE jsonl_path IS NOT NULL')
    .all() as Array<{ session_id: string }>;
  const total = all.length;
  let done = 0;
  for (const s of all) {
    try {
      await buildIndexForSession(s.session_id);
    } catch (e) {
      console.error('[search] buildIndexForSession failed', s.session_id, e);
    }
    done++;
    onProgress?.(done, total);
  }
}

/**
 * 三阶段启动入口：migrating → 行复制+重扫+切换；multi → 对账；single → 旧全量。
 * 由 server/index.js 在 server.listen 后后台调用。
 */
export async function runSessionSearchBootstrap(
  onProgress?: (label: string, done: number, total: number) => void,
): Promise<{ phase: string; action: string }> {
  const phase = searchPhase();
  if (phase === 'migrating') {
    await migrateLegacyRows((d, t) => onProgress?.('migrate', d, t));
    await rescanAllSources((d, t) => onProgress?.('rescan', d, t));
    const swapped = await swapShadowTableIfReady();
    if (swapped) {
      // 切换后立即对账一次：补齐「有源文件但旧索引没有」的会话（migrateLegacyRows
      // 只复制旧索引行，从不索引的会话不在其中），并清理孤儿。
      await reconcileOnStartup((d, t) => onProgress?.('reconcile', d, t));
      return { phase: 'multi', action: 'switched+reconciled' };
    }
    // 仍有源文件扫描失败（needs_rebuild 未清）→ 下次启动继续
    return { phase, action: 'swap-deferred' };
  }
  if (phase === 'multi') {
    await reconcileOnStartup((d, t) => onProgress?.('reconcile', d, t));
    return { phase, action: 'reconciled' };
  }
  if (isIndexEmpty()) {
    await buildAllIndexes((d, t) => onProgress?.('build', d, t));
    return { phase, action: 'built' };
  }
  return { phase, action: 'noop' };
}

// re-export 供排序回归之外的调用方使用
export { extractSessionTexts } from './session-search-text.js';
