/**
 * REQ-059 — 会话级 BM25 精确重算（纯函数）。
 *
 * 口径与 FTS5 内置 bm25() 对齐（Task 1 排序回归基线验证）：
 *   rawIDF = ln((N - n + 0.5) / (n + 0.5))
 *   IDF    = rawIDF <= 0 ? 1e-6 : rawIDF   —— FTS5 为非正 IDF 设置 1e-6 下限，
 *                                            高频词（JSON/user 等）没有它排序会反向
 *   score  = -(IDF · f·(k1+1) / (f + k1·(1 - b + b·|D|/avgdl)))
 *   k1 = 1.2, b = 0.75, 结果取负（越负越相关）
 */

const K1 = 1.2;
const B = 0.75;
const IDF_FLOOR = 1e-6;

export type Bm25Input = {
  /** 短语在该会话的出现次数（instance 连续 offset 序列精确计数）。 */
  f: number;
  /** 该会话的 trigram token 总数（含块边界 +2 补偿）。 */
  docTokens: number;
  /** 语料中每个有效会话的平均 token 数。 */
  avgdl: number;
  /** 有索引块的有效会话总数 N。 */
  totalDocs: number;
  /** 含该短语的有效会话数 n。 */
  matchingDocs: number;
};

export function computeBm25Score({ f, docTokens, avgdl, totalDocs, matchingDocs }: Bm25Input): number {
  const rawIdf = Math.log((totalDocs - matchingDocs + 0.5) / (matchingDocs + 0.5));
  const idf = rawIdf <= 0 ? IDF_FLOOR : rawIdf;
  const tf = (f * (K1 + 1)) / (f + K1 * (1 - B + B * (docTokens / avgdl)));
  return -(idf * tf);
}
