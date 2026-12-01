import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { readSessionTitleFromEnd } from '@/shared/utils.js';

/** 造一个会话 jsonl：`padding` 是无关节点，`titleRows` 是末尾的状态行。 */
async function makeTranscript(dir: string, name: string, paddingBytes: number, titleRows: unknown[]): Promise<string> {
  const head = JSON.stringify({ type: 'user', sessionId: 's1', cwd: '/x', message: { role: 'user', content: 'hello' } });
  const filler = JSON.stringify({ type: 'user', message: { role: 'user', content: 'x'.repeat(64 * 1024) } });
  const rows: string[] = [head];
  for (let n = 0; n < Math.ceil(paddingBytes / filler.length); n += 1) rows.push(filler);
  rows.push(...titleRows.map((r) => JSON.stringify(r)));
  const file = path.join(dir, name);
  await writeFile(file, rows.join('\n') + '\n');
  return file;
}

const TITLE_SESSION_ID = 's1';

test('readSessionTitleFromEnd 返回文件末尾的 ai-title', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'planrla-title-'));
  try {
    const file = await makeTranscript(dir, 'a.jsonl', 4096, [
      { type: 'ai-title', sessionId: TITLE_SESSION_ID, aiTitle: '修复登录 bug' },
    ]);
    assert.equal(await readSessionTitleFromEnd(file, TITLE_SESSION_ID), '修复登录 bug');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('readSessionTitleFromEnd 优先取离末尾最近的那条，且忽略坏行', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'planrla-title-'));
  try {
    const file = await makeTranscript(dir, 'b.jsonl', 4096, [
      { type: 'custom-title', sessionId: TITLE_SESSION_ID, customTitle: '旧标题' },
      { type: 'last-prompt', sessionId: TITLE_SESSION_ID, lastPrompt: '中间提示' },
      '{ this is not json',
      { type: 'ai-title', sessionId: TITLE_SESSION_ID, aiTitle: '新标题' },
    ]);
    assert.equal(await readSessionTitleFromEnd(file, TITLE_SESSION_ID), '新标题');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('readSessionTitleFromEnd 忽略属于其它 session 的标题行', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'planrla-title-'));
  try {
    const file = await makeTranscript(dir, 'c.jsonl', 4096, [
      { type: 'custom-title', sessionId: TITLE_SESSION_ID, customTitle: '我的标题' },
      { type: 'ai-title', sessionId: 'someone-else', aiTitle: '别人的标题' },
    ]);
    assert.equal(await readSessionTitleFromEnd(file, TITLE_SESSION_ID), '我的标题');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('readSessionTitleFromEnd 不把带 aiTitle 字段的普通消息行当作标题', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'planrla-title-'));
  try {
    // 与原实现一致：只有 type 为 ai-title / custom-title / last-prompt 的行才算标题
    const file = await makeTranscript(dir, 'g.jsonl', 4096, [
      { type: 'custom-title', sessionId: TITLE_SESSION_ID, customTitle: '真正的标题' },
      { type: 'user', sessionId: TITLE_SESSION_ID, aiTitle: '伪装的标题', message: { role: 'user', content: 'hi' } },
    ]);
    assert.equal(await readSessionTitleFromEnd(file, TITLE_SESSION_ID), '真正的标题');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('readSessionTitleFromEnd 在标题行前面有一段超大的末尾内容时仍能找到（逐块向前读）', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'planrla-title-'));
  try {
    // 标题之后又追加了 2MB 内容 —— 超过任何固定的尾部读取窗口
    const file = await makeTranscript(dir, 'd.jsonl', 2 * 1024 * 1024, []);
    const big = JSON.stringify({ type: 'user', message: { role: 'assistant', content: 'y'.repeat(512 * 1024) } });
    await writeFile(file, [JSON.stringify({ type: 'ai-title', sessionId: TITLE_SESSION_ID, aiTitle: '被挤到前面的标题' })]
      .concat(Array.from({ length: 8 }, () => big)).join('\n').concat('\n'), { flag: 'a' });
    assert.equal(await readSessionTitleFromEnd(file, TITLE_SESSION_ID), '被挤到前面的标题');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('readSessionTitleFromEnd 没有标题行、文件不存在时返回 undefined', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'planrla-title-'));
  try {
    const file = await makeTranscript(dir, 'e.jsonl', 4096, [
      { type: 'user', message: { role: 'user', content: 'plain message' } },
    ]);
    assert.equal(await readSessionTitleFromEnd(file, TITLE_SESSION_ID), undefined);
    assert.equal(await readSessionTitleFromEnd(path.join(dir, 'missing.jsonl'), TITLE_SESSION_ID), undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('readSessionTitleFromEnd 不会整份读取大文件（内存修复的核心保证）', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'planrla-title-'));
  try {
    // 24MB 的会话，标题在最末尾。整份读入至少要占 24MB 堆（utf8 解码后的字符串），
    // 而只读尾部一块远不到 1MB —— 两者差距足够大，断言不会抖。
    const file = await makeTranscript(dir, 'f.jsonl', 24 * 1024 * 1024, [
      { type: 'ai-title', sessionId: TITLE_SESSION_ID, aiTitle: '大文件标题' },
    ]);
    const size = (await stat(file)).size;
    assert.ok(size > 24 * 1024 * 1024, '测试文件应足够大，否则无法区分"整读"与"尾部读"');

    // 先用同一实现跑一遍小文件做预热，排除模块首次加载带来的噪声
    await readSessionTitleFromEnd(file, TITLE_SESSION_ID);
    // node:test 默认不暴露 gc，用 --expose-gc 运行时可获得更干净的基线；没有时也能工作
    if (typeof globalThis.gc === 'function') globalThis.gc();
    const before = process.memoryUsage().heapUsed;

    assert.equal(await readSessionTitleFromEnd(file, TITLE_SESSION_ID), '大文件标题');

    const growthMb = (process.memoryUsage().heapUsed - before) / 1048576;
    assert.ok(growthMb < 4, `不应把整个 ${Math.round(size / 1048576)}MB 文件读进内存，堆内存却增长了 ${growthMb.toFixed(1)}MB`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
