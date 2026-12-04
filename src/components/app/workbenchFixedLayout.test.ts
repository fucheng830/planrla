import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

// REQ-068: 桌面端 titlebar inset(env(titlebar-area-height))把固定工作台 top
// 压下 40px 后,继承自 .ds-workbench 的 min-height:100dvh 会让容器底部越过窗口
// 底缘,聊天输入区被裁切。固定定位容器不得再叠加最小高度。
const appContentSource = readFileSync(new URL('./AppContent.tsx', import.meta.url), 'utf8');
const workbenchCssSource = readFileSync(new URL('../../design-system/workbench.css', import.meta.url), 'utf8');

test('REQ-068: AppContent 固定工作台挂 ds-workbench-fixed 覆盖 min-height', () => {
  // 两类各自独立断言(顺序无关,避免等价书写被误报)
  assert.match(appContentSource, /ds-workbench/);
  assert.match(appContentSource, /ds-workbench-fixed/);
});

test('REQ-068: ds-workbench-fixed 将 min-height 归零(不继承 100dvh)', () => {
  assert.match(workbenchCssSource, /\.ds-workbench-fixed\s*\{[^}]*min-height:\s*0/);
  // 级联顺序守护:同特异性下靠源序取胜,fixed 规则必须声明在基类之后
  assert.ok(
    workbenchCssSource.indexOf('.ds-workbench-fixed') > workbenchCssSource.indexOf('.ds-workbench {'),
    '.ds-workbench-fixed 必须声明在 .ds-workbench 基类之后,否则 min-height:0 不生效',
  );
});

test('REQ-068: 普通工作台 .ds-workbench 仍保留 min-height:100dvh(认证页/非固定容器零回归)', () => {
  assert.match(workbenchCssSource, /\.ds-workbench\s*\{[^}]*min-height:\s*100dvh/);
});

test('REQ-068: AppContent 固定根仍使用 titlebar inset 与键盘变量(不回退布局契约)', () => {
  assert.match(appContentSource, /env\(titlebar-area-height,\s*0px\)/);
  assert.match(appContentSource, /var\(--keyboard-height,\s*0px\)/);
});
