/**
 * REQ-059 Task 2 — 会话文本按消息边界分块的纯函数。
 *
 * 分块口径与 Task 1 排序回归基线（session-search-ranking-regression.test.ts
 * 文件头约束 3）逐字一致：非末块以 '\n' 结尾，使所有块的拼接与单行
 * msgs.join('\n') 的字节流逐段一致，每个拼接点恰丢失 2 个跨块 trigram，
 * 由 sessionTokenTotal 的 +2×(块数-1) 记账补回——这是多行 BM25 与单行
 * bm25() 分数一致的 token 口径前提（FTS5 instance 实测验证）。
 *
 * 纯函数模块：不 import db / fs，方便 tsx 单测。
 */

/** 码点目标值，不是硬上限（单条超长消息独占一块，允许超）。 */
const CHUNK_TARGET = 4000;

/** Unicode 码点数（不是 JS UTF-16 length：emoji / 代理对算 1）。 */
function cpLen(s: string): number {
  return [...s].length;
}

/**
 * 消息数组 → 块数组。从不拆消息；单条超限的消息独占一块。
 * 加入下一条前先算：当前块码点数 + 1（'\n'）+ 新消息码点数 > CHUNK_TARGET
 * 且当前块非空 → 先 flush 开新块。非末块补尾随 '\n'（见文件头）。
 */
export function chunkMessages(messages: string[]): string[] {
  const blocks: string[] = [];
  let cur: string | null = null;
  for (const m of messages) {
    if (cur === null) {
      cur = m;
      continue;
    }
    if (cpLen(cur) + 1 + cpLen(m) > CHUNK_TARGET) {
      blocks.push(cur + '\n');
      cur = m;
    } else {
      cur = cur + '\n' + m;
    }
  }
  if (cur !== null) blocks.push(cur);
  return blocks;
}

/**
 * 文本的 trigram token 数（权威口径 = FTS5 instance 计数的镜像）：
 * max(码点数 - 2, 0)。
 * 表驱动验证值（better-sqlite3 实测）：'ab'→0，'性能优化'→2，
 * '性能优化性能优化'→6（8 码点），'🚀🚀🚀'→1（3 码点，JS length 是 6），
 * 'Docker'→4。
 */
export function countTrigramTokens(text: string): number {
  return Math.max(cpLen(text) - 2, 0);
}

/**
 * 会话 token 总数 = 各块 countTrigramTokens 之和 + 2 × (块数 - 1)。
 * （相邻消息间的 '\n' 在原文里产生 2 个跨块 trigram，分块后丢在两块之外，
 * 记账补回。前提：非末块以 '\n' 结尾，见文件头。）
 */
export function sessionTokenTotal(blocks: string[]): number {
  const per = blocks.reduce((sum, b) => sum + countTrigramTokens(b), 0);
  return per + Math.max(blocks.length - 1, 0) * 2;
}
