// REQ-074 定时任务面板 UI 优化 —— 源码断言（node --test 风格,与 cronCalendar.test.ts 同套件跑法）
// 断言对象是 CronPromptsPanel.tsx 源码文本:锁定①空态引导卡（openCreate 主按钮+用例提示文案）
// ②任务卡三层信息层级（行一名称+启停、行二富描述+徽标、行三统计+操作组图标化）。
// 为什么用源码断言而非 DOM 渲染:scheduler 包无 react 测试基建（peerDep only,宿主无
// @testing-library/react）,node:test + 源码正则是本仓既有最小可行验证（同 REQ-072 UI 断言思路）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, 'CronPromptsPanel.tsx'), 'utf8');

/** 抽取「空态」分支源码段（tasks.length === 0 到列表分支之间）。 */
function emptyStateSource(): string {
  const anchor = source.indexOf('tasks.length === 0');
  assert.ok(anchor > 0, '源码应包含空态分支 tasks.length === 0');
  const end = source.indexOf(') : (', anchor);
  return source.slice(anchor, end > 0 ? end : anchor + 2000);
}

/** 抽取任务卡 map 内单个卡片的 JSX 源码段。 */
function cardSource(): string {
  const anchor = source.indexOf('tasks.map((task) => (');
  assert.ok(anchor > 0, '源码应包含任务卡 map 渲染');
  const end = source.indexOf('))}', anchor);
  assert.ok(end > anchor, '源码应包含任务卡 map 结束))}');
  return source.slice(anchor, end);
}

test('REQ-074 ① 空态引导卡:含「新建定时任务」主按钮且直接调 openCreate', () => {
  const empty = emptyStateSource();
  // 空态内要有主按钮（bg-primary 样式）并直接调 openCreate（与右上角按钮同动作）
  assert.match(empty, /onClick=\{openCreate\}/, '空态应直接绑定 openCreate');
  assert.match(empty, /bg-primary/, '空态按钮应为 bg-primary 主按钮样式');
  assert.match(empty, /新建定时任务/, '空态按钮文案应为「新建定时任务」');
});

test('REQ-074 ① 空态引导卡:含典型用例提示文案（i18n 同步双语的 key 注释）', () => {
  const empty = emptyStateSource();
  // 用例提示 key + 中英文案（i18n 同步教训:双语一起落）
  assert.match(empty, /cronEmptyExample/, '空态应引用 cronEmptyExample 文案 key');
  assert.match(empty, /每天 06:00/, '中文用例应含「每天 06:00」');
  assert.match(empty, /日报/, '中文用例应含「日报」');
});

test('REQ-074 ① 空态引导卡:Clock 图标与标题/说明保留', () => {
  const empty = emptyStateSource();
  assert.match(empty, /<Clock /, 'Clock 图标应保留');
  assert.match(empty, /还没有定时任务/, '空态标题应保留');
  assert.match(empty, /每次运行生成一个新会话/, '空态说明应保留');
});

test('REQ-074 ② 任务卡行一:名称 + emerald 启停开关同排（名称在左开关在右）', () => {
  const card = cardSource();
  // 行一:先出现名称 span,后出现启停按钮（Power/emerald）,二者在同一行容器内
  const nameAt = card.indexOf('text-sm font-semibold text-foreground">{task.name}');
  const toggleAt = card.indexOf('emerald-500/10 text-emerald-600');
  assert.ok(nameAt > 0, '任务卡应保留名称主文本');
  assert.ok(toggleAt > nameAt, '启停开关应与名称同在第一行且位于名称之后');
});

test('REQ-074 ② 任务卡行二:cron 富描述 + provider/项目路径徽标化（bg-muted px-1.5 text-[11px]）', () => {
  const card = cardSource();
  // 富描述独立文本节点;provider 与项目路径走徽标 span（chat 设计 token）
  assert.match(card, /\{describeCronRich\(task\.cronExpression\)\}/, '第二行应有 cron 富描述');
  const badges = card.match(/className="[^"]*rounded bg-muted px-1\.5[^"]*text-\[11px\][^"]*"/g) ?? [];
  assert.ok(badges.length >= 2, `provider/项目路径应徽标化（bg-muted px-1.5 text-[11px]）,实际 ${badges.length} 处`);
});

test('REQ-074 ② 任务卡行三:运行统计 + 操作组图标化（立即运行/编辑/删除）', () => {
  const card = cardSource();
  // 统计文案在操作组之前（第三行左右结构）
  const statsAt = card.indexOf('已运行 {task.runCount} 次');
  assert.ok(statsAt > 0, '第三行应有运行统计');
  // 操作组图标化:立即运行收成图标按钮（Play 图标,去掉「立即运行」文字标签）+ 编辑 Pencil + 删除 Trash2
  assert.doesNotMatch(card, />\s*立即运行\s*</, '立即运行应图标化（不再保留文字标签）');
  assert.match(card, /<Play className="h-3 w-3" \/>/, 'Play 图标保留');
  assert.match(card, /<Pencil className="h-3 w-3" \/>/, '编辑 Pencil 图标保留');
  assert.match(card, /<Trash2 className="h-3 w-3" \/>/, '删除 Trash2 图标保留');
});

test('REQ-074 ② 任务卡容器:rounded-xl border-border 规范 + 启停 opacity 过渡保留', () => {
  const card = cardSource();
  assert.match(card, /rounded-xl border bg-card/, '卡片容器对齐 rounded-xl border 规范');
  assert.match(card, /transition-opacity/, '启停 opacity 过渡应保留');
});

test('REQ-074 ③ i18n:宿主 zh-CN/en cron 面板资源同步含空态用例 key', () => {
  const localesRoot = join(here, '..', '..', '..', 'src', 'i18n', 'locales');
  for (const [dir, expect] of [
    ['zh-CN', /每天 06:00.*日报/],
    ['en', /06:00.*daily report/],
  ] as const) {
    const raw = readFileSync(join(localesRoot, dir, 'cronPanel.json'), 'utf8');
    const json = JSON.parse(raw) as { emptyState?: { example?: string } };
    assert.match(json.emptyState?.example ?? '', expect, `${dir} 应含空态用例文案`);
  }
});
