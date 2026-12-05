import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// REQ-070: 用户气泡切 Orca 中性灰 —— 源码断言锁 token 定义与组件引用,
// 防写死色值与 assistant 气泡/圆角字号内边距漂移(基准原型区块 05 右候选)。
const indexCssSource = readFileSync(
  new URL('../../../../../../../src/index.css', import.meta.url),
  'utf8',
);
const messageComponentSource = readFileSync(
  new URL('./MessageComponent.tsx', import.meta.url),
  'utf8',
);

test('REQ-070: index.css 定义 --chat-user-bubble token 且明暗两套(浅 7% / 深 4%)', () => {
  // 底色: color-mix(in srgb, fg 7%, canvas) —— 浅色套
  assert.match(
    indexCssSource,
    /--chat-user-bubble:\s*color-mix\(in srgb,\s*hsl\(var\(--foreground\)\)\s*7%,\s*hsl\(var\(--background\)\)\)/,
  );
  // 暗色按原型调低到 4%
  const darkIdx = indexCssSource.indexOf('.dark {');
  const tokenIdx = indexCssSource.indexOf('--chat-user-bubble:', darkIdx);
  assert.ok(tokenIdx > darkIdx, '.dark 块内必须重定义 --chat-user-bubble(暗色 4%)');
  assert.match(
    indexCssSource.slice(tokenIdx, tokenIdx + 140),
    /--chat-user-bubble:\s*color-mix\(in srgb,\s*hsl\(var\(--foreground\)\)\s*4%,\s*hsl\(var\(--background\)\)/,
  );
});

test('REQ-070: index.css 定义 --chat-user-bubble-border token 且明暗两套(fg 6% 透明)', () => {
  assert.match(
    indexCssSource,
    /--chat-user-bubble-border:\s*color-mix\(in srgb,\s*hsl\(var\(--foreground\)\)\s*6%,\s*transparent\)/,
  );
  const darkIdx = indexCssSource.indexOf('.dark {');
  const tokenIdx = indexCssSource.indexOf('--chat-user-bubble-border:', darkIdx);
  assert.ok(tokenIdx > darkIdx, '.dark 块内必须重定义 --chat-user-bubble-border');
  assert.match(
    indexCssSource.slice(tokenIdx, tokenIdx + 160),
    /--chat-user-bubble-border:\s*color-mix\(in srgb,\s*hsl\(var\(--foreground\)\)\s*6%,\s*transparent\)/,
  );
});

test('REQ-070: 用户气泡组件引用 token,不再写死 traj-user 蓝 14%', () => {
  // 旧写法彻底退场
  assert.doesNotMatch(messageComponentSource, /bg-\[hsl\(var\(--traj-user\)\/0\.14\)\]/);
  // 新写法: 底色 + 1px 细边都引 token(Tailwind 3.4 方括号 var() 语法;v4 括号简写 bg-(--x) 在 3.4 不生成 CSS)
  assert.match(messageComponentSource, /bg-\[var\(--chat-user-bubble\)\]/);
  assert.match(messageComponentSource, /border-\[var\(--chat-user-bubble-border\)\]/);
});

test('REQ-070: 气泡几何零改动(圆角/字号/内边距/最大宽不动),assistant 路径零涉及', () => {
  // 用户气泡: 圆角/内边距/字号/宽度类保持原样
  assert.match(
    messageComponentSource,
    /group max-w-\[85%\] rounded-2xl rounded-tr-md bg-\[var\(--chat-user-bubble\)\] border border-\[var\(--chat-user-bubble-border\)\] px-4 py-2\.5 text-workbench-ink shadow-sm sm:max-w-xl/,
  );
  // assistant 气泡(工具/Markdown 路径)不引用用户气泡 token:
  // 全文件恰好 2 处 = 用户气泡 bg + border,多一处即越界
  const refs = messageComponentSource.match(/--chat-user-bubble/g) || [];
  assert.equal(refs.length, 2, 'token 只允许在用户气泡 bg+border 两处引用');
});
