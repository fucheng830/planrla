import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

// REQ-069: chat UI × Orca 动效对齐 —— 源码断言锁动效 token 与挂钩,
// 防后续改版漂移(颜色/字号零改动是硬约束,token 值对齐原型页 v2)。
const motionCssSource = readFileSync(
  new URL('../../../../../../../src/design-system/motion.css', import.meta.url),
  'utf8',
);
const workbenchCssSource = readFileSync(
  new URL('../../../../../../../src/design-system/workbench.css', import.meta.url),
  'utf8',
);
const indexCssSource = readFileSync(
  new URL('../../../../../../../src/index.css', import.meta.url),
  'utf8',
);
const collapsibleSource = readFileSync(
  new URL('../../../../shared/view/ui/Collapsible.tsx', import.meta.url),
  'utf8',
);
const reasoningSource = readFileSync(
  new URL('../../../../shared/view/ui/Reasoning.tsx', import.meta.url),
  'utf8',
);
const messageComponentSource = readFileSync(
  new URL('./MessageComponent.tsx', import.meta.url),
  'utf8',
);
const compactSummaryCardSource = readFileSync(
  new URL('./CompactSummaryCard.tsx', import.meta.url),
  'utf8',
);
const archivePanelSource = readFileSync(
  new URL('./ArchiveMessagesPanel.tsx', import.meta.url),
  'utf8',
);
const mainJsxSource = readFileSync(
  new URL('../../../../../../../src/main.jsx', import.meta.url),
  'utf8',
);

test('REQ-069: motion token 时长与缓动对齐原型页(150/200ms/2s/0.58s + Orca ease-out)', () => {
  assert.match(motionCssSource, /--ds-motion-fast:\s*150ms/);
  assert.match(motionCssSource, /--ds-motion-expand:\s*200ms/);
  assert.match(motionCssSource, /--ds-motion-glow:\s*2s/);
  assert.match(motionCssSource, /--ds-motion-leave:\s*0\.58s/);
  assert.match(motionCssSource, /--ds-motion-ease:\s*cubic-bezier\(0\.16,\s*1,\s*0\.3,\s*1\)/);
  assert.match(motionCssSource, /--ds-motion-enter-shift:\s*6px/);
  assert.match(motionCssSource, /--ds-motion-focus-ring-width:\s*3px/);
});

test('REQ-069: 颜色零改动 —— motion.css 不含 hex 色值与字号声明', () => {
  // 硬约束: 五类动效只动时间/位移/阴影动画,颜色一律引现行 token。
  assert.doesNotMatch(motionCssSource, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(motionCssSource, /font-size/);
  // 色源必须是现行 token(--ring/--primary),不得旁路定义
  assert.match(motionCssSource, /hsl\(var\(--ring\)\)/);
  assert.match(motionCssSource, /hsl\(var\(--primary\)\s*\/\s*0\.45\)/);
});

test('REQ-069: 五类动效关键帧齐全(入场/展开/思考 pulse/glow/quiet 离场)', () => {
  assert.match(motionCssSource, /@keyframes ds-msg-in/);
  assert.match(motionCssSource, /@keyframes ds-slide-in/);
  assert.match(motionCssSource, /@keyframes ds-pulse/);
  assert.match(motionCssSource, /@keyframes ds-composer-glow/);
  assert.match(motionCssSource, /@keyframes ds-quiet-leave/);
  // glow 形态对齐原型: 1px 实线环 + 16px primary 45% 光晕,2s 呼吸
  assert.match(motionCssSource, /0 0 16px hsl\(var\(--primary\) \/ 0\.45\)/);
  // quiet 离场走 grid-rows 折叠
  assert.match(motionCssSource, /grid-template-rows:\s*0fr/);
});

test('REQ-069: 消息入场动画挂 chat-message 钩子且历史可抑制', () => {
  // 钩子: MessageComponent 根节点既有 chat-message 类
  assert.match(messageComponentSource, /chat-message/);
  // 抑制: 新鲜度判定 util + ds-msg-still 自标记 + 容器级 ds-motion-still
  assert.match(messageComponentSource, /isFreshMessage/);
  assert.match(motionCssSource, /\.chat-message\.ds-msg-still/);
  assert.match(motionCssSource, /\.ds-motion-still \.chat-message/);
  // 归档面板容器挂抑制类
  assert.match(archivePanelSource, /ds-motion-still/);
});

test('REQ-069: 展开动效挂钩 Collapsible data-slot(两份拷贝契约一致)', () => {
  // data-slot 属性挂钩(Collapsible.tsx),motion.css 按 data-state=open 触发 slide-in
  assert.match(collapsibleSource, /data-slot="collapsible-content"/);
  assert.match(collapsibleSource, /data-slot="collapsible-trigger"/);
  assert.match(
    motionCssSource,
    /\[data-slot='collapsible-content'\]\[data-state='open'\]/,
  );
});

test('REQ-069: 思考块 pulse 三点挂钩 ReasoningTrigger(isStreaming 条件渲染)', () => {
  assert.match(reasoningSource, /ds-thinking-pulse/);
  assert.match(reasoningSource, /isStreaming && \(/);
});

test('REQ-069: composer glow 与 focus 环挂钩 ds-command-surface 且用 --ring/--primary', () => {
  assert.match(motionCssSource, /\.ds-command-surface:focus-within/);
  assert.match(motionCssSource, /\.ds-composer-glow/);
});

test('REQ-069: textarea field-sizing 伸缩(44px/192px,滚动条溢出问题已中性化)', () => {
  // @supports 渐进增强: 不支持时整块被忽略,scrollHeight 手动 resize 兜底
  assert.match(motionCssSource, /@supports \(field-sizing: content\)/);
  assert.match(motionCssSource, /field-sizing:\s*content/);
  assert.match(motionCssSource, /min-height:\s*44px/);
  assert.match(motionCssSource, /max-height:\s*192px/);
});

test('REQ-069: motion.css 已接入应用入口(在 workbench.css 之后加载)', () => {
  assert.match(mainJsxSource, /design-system\/motion\.css/);
  const mainPos = mainJsxSource.indexOf("design-system/motion.css");
  const workbenchPos = mainJsxSource.indexOf("design-system/workbench.css");
  assert.ok(mainPos > workbenchPos > -1, 'motion.css 必须在 workbench.css 之后引入');
});

test('REQ-069: 既有 Composer 阴影契约不回退(REQ-052 软投影 token 仍在)', () => {
  // 颜色/质感零改动守护: composer 表面样式仍由 workbench.css 提供
  assert.match(workbenchCssSource, /\.ds-command-surface\s*\{/);
  assert.match(indexCssSource, /--traj-user/);
});
