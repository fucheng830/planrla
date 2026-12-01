/**
 * REQ-059 Task 2 — 按消息提取文本 / 消息数组分块的纯函数测试（TDD）。
 *
 * 与 Task 1 排序回归基线（session-search-ranking-regression.test.ts）的两处对齐，
 * 均以 better-sqlite3 FTS5 instance 实测探针裁决，非臆断：
 *  1. 非末块以 '\n' 结尾（Task 1 文件头约束 3）：无尾随 '\n' 时每个拼接点丢 3 个
 *     跨块 trigram，+2 记账差 1，sessionTokenTotal 无法镜像单行口径 → 按约束 3 断言
 *     块尾含 '\n'。
 *  2. countTrigramTokens('性能优化性能优化') = 6（8 码点 - 2；FTS5 instance 实测 6，
 *     分词为 性能优×2 / 能优化×2 / 优化性 / 化性能）。任务书表格里的 4 系笔误，
 *     与其自带的权威公式矛盾，以公式 + FTS5 实测为准。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { extractSessionTexts } from '../session-search-text.js';
import { chunkMessages, countTrigramTokens, sessionTokenTotal } from '../session-search-chunk.js';

test('extractSessionTexts 每条消息一个元素，跳过 meta/坏行/空行/无文本行', async () => {
  const tmp = path.join(process.env.TEMP ?? '/tmp', `sess-multi-${Date.now()}.jsonl`);
  fs.writeFileSync(tmp, [
    JSON.stringify({ type: 'last-prompt', leafUuid: 'x', sessionId: 's1' }),  // meta 行跳过
    JSON.stringify({ type: 'user', message: { role: 'user', content: '第一问' } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '答' }] } }),
    '',  // 空行跳过
    'not-json',  // 坏行跳过
    JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: '工具输出' }] } }),  // 无 text 字段 → 空串跳过
  ].join('\n'));
  const texts = await extractSessionTexts(tmp);
  assert.deepEqual(texts, ['user: 第一问', 'assistant: 答']);
  fs.unlinkSync(tmp);
});

test('extractSessionTexts 文件不存在返回空数组', async () => {
  const texts = await extractSessionTexts('/nonexistent/path.jsonl');
  assert.deepEqual(texts, []);
});

test('chunkMessages 不拆消息：超长消息独占一块', () => {
  const long = 'x'.repeat(5000);
  const blocks = chunkMessages(['a'.repeat(3000), long, 'b']);
  assert.equal(blocks.length, 3);
  // Task 1 约束 3：非末块以 '\n' 结尾（与单行 join('\n') 字节流逐段一致）
  assert.equal(blocks[0], 'a'.repeat(3000) + '\n');
  assert.equal(blocks[1], long + '\n');
  assert.equal(blocks[2], 'b');  // 末块无尾随 '\n'
});

test('chunkMessages 4000 目标值：连续短消息并入，超限开新块', () => {
  const m1 = 'm'.repeat(1500);
  const m2 = 'n'.repeat(1500);
  const m3 = 'o'.repeat(1500);
  const blocks = chunkMessages([m1, m2, m3]);
  assert.equal(blocks.length, 2);
  // 前两条并入一块：1500 + 1 + 1500 = 3001 码点 ≤ 4000（含尾随 '\n' 共 3002）
  assert.equal(blocks[0], m1 + '\n' + m2 + '\n');
  assert.equal([...blocks[0]].length, 3002);
  assert.equal(blocks[1], m3);
});

test('chunkMessages 边界：空数组 / 单条消息', () => {
  assert.deepEqual(chunkMessages([]), []);
  assert.deepEqual(chunkMessages(['only']), ['only']);
});

test('countTrigramTokens 与 FTS5 trigram instance 计数一致（表驱动）', () => {
  const cases: Array<[string, number]> = [
    ['ab', 0],                 // 2 码点，不足 3 → 0
    ['性能优化', 2],            // 4 码点 - 2
    ['性能优化性能优化', 6],    // 8 码点 - 2（FTS5 实测 6，见文件头注 2）
    ['🚀🚀🚀', 1],             // 3 码点（JS length 是 6）
    ['Docker', 4],             // 6 码点 - 2
    ['a', 0],
    ['', 0],
  ];
  for (const [text, expected] of cases) {
    assert.equal(countTrigramTokens(text), expected, text);
  }
});

test('sessionTokenTotal = Σ块token + 2×(块数-1)（公式自洽）', () => {
  const msgs = [
    'user: 性能优化问题的排查记录',
    'assistant: 已定位到数据库索引缺失，补了定时任务里的统计口径',
    'x'.repeat(5000),
    'user: 后续确认部署',
  ];
  const blocks = chunkMessages(msgs);
  assert.ok(blocks.length > 1, '语料必须产生多块');
  const manual = blocks.reduce((sum, b) => sum + countTrigramTokens(b), 0) + 2 * (blocks.length - 1);
  assert.equal(sessionTokenTotal(blocks), manual);
});

test('sessionTokenTotal 镜像单行 join 的 token 数（生产消息长度下精确）', () => {
  // 精确前提：每边界的下一块 ≥ 2 码点；extractSessionTexts 产出最短 "x: y"（4 码点），恒满足。
  const msgs = [
    'user: 登录失败三次，账号被临时锁定',
    'assistant: 配置文件里数据库连接字段写错了',
    'x'.repeat(5000),
    'user: 后续确认部署',
  ];
  const blocks = chunkMessages(msgs);
  assert.ok(blocks.length > 1);
  assert.equal(sessionTokenTotal(blocks), countTrigramTokens(msgs.join('\n')));
});

test('sessionTokenTotal 边界：空数组为 0；短于 3 码点的块 token 记 0', () => {
  assert.equal(sessionTokenTotal([]), 0);
  assert.equal(sessionTokenTotal(['ab']), 0);
  assert.equal(sessionTokenTotal(['ab', 'cd']), 2);  // 0 + 0 + 2×1
});
