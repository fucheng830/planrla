import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 回归：文件树加载期间不得显示「未找到文件」空状态（REQ-057 走查遗留）。
// 根因：rootLoading = loadingDir.has('') && entriesByDir.size === 0 —— StrictMode
// 双发请求的间隙里第一次请求已被 abort 并从 loadingDir 移除，第二次尚未把根目录
// 写入 entriesByDir，两个条件恰好都不成立 → 渲染误导性空状态 1~2 秒。
// 修复方向：根目录是否有「在途或已完成」的请求必须有单一可靠来源。
const src = readFileSync(
  new URL('./useFileTreeData.ts', import.meta.url),
  'utf8',
);

test('根目录加载判定不得只依赖 loadingDir（StrictMode 间隙会闪空状态）', () => {
  // fetchDir 内必须把根目录标记为在途且在 abort/完成路径上保持有痕
  assert.match(src, /hasRootRequest|rootRequestPending|inFlight/, '需要独立的根目录在途标记');
});

test('abort 一个 dir 后不能把更早的同 dir 在途请求标记也抹掉', () => {
  // 现实现 finally 里无条件 delete loadingDir——两次并发 fetchDir('') 时
  // 第一次完成会删掉第二次的 loading 标记。要求配对 abort controller。
  assert.match(src, /abortRefByDir\.current\.get\(dir\)\s*===\s*controller/, 'finally 只清理自己的 controller 对应的 loading 标记');
});
