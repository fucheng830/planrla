import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { resolveProjectRowClick } from './projectRowClick';

test('项目展开时不能自动滚动列表(否则点击位置下变成会话行,再点会误开会话)', () => {
  const source = readFileSync(new URL('./SidebarProjectItem.tsx', import.meta.url), 'utf8');
  // 展开后把项目行滚到容器顶,会让用户点击的坐标落到新展开的会话行上:
  // 第一次点=展开,第二次点=打开了那个会话,项目永远收不起。
  assert.doesNotMatch(source, /scroller\.scrollTo\(/);
  assert.doesNotMatch(source, /scroller\.scrollIntoView\(/);
});

test('项目行的 isExpanded 必须读取 expandedProjects 状态,不能写死为 true', () => {
  const source = readFileSync(new URL('./SidebarProjectList.tsx', import.meta.url), 'utf8');
  // `<SidebarProjectItem ... isExpanded />`(无值的布尔属性)会让所有项目永远展开,
  // toggleProject 更新了状态界面也不变。
  assert.doesNotMatch(source, /^\s*isExpanded\s*$/m);
  assert.match(source, /isExpanded=\{expandedProjects\.has\(project\.projectId\)\}/);
});

test('点击未选中的项目 → 选中并展开(一击完成,不依赖自动展开 effect)', () => {
  // 关键回归:此前 select 只选中,展开靠控制器的「见过即不再拉」effect,
  // 项目一旦被收起过,再选中就要第二次点击才展开。现在 select 同拍
  // 同时展开,一击到位。
  assert.deepEqual(
    resolveProjectRowClick({ isSelected: false, isExpanded: false }),
    { action: 'select-and-expand' },
  );
});

test('点击未选中但已展开的项目 → 仅选中(保持已展开,不重复 toggle)', () => {
  assert.deepEqual(
    resolveProjectRowClick({ isSelected: false, isExpanded: true }),
    { action: 'select' },
  );
});

test('点击已选中且已展开的项目 → 收起', () => {
  assert.deepEqual(
    resolveProjectRowClick({ isSelected: true, isExpanded: true }),
    { action: 'collapse' },
  );
});

test('点击已选中但已收起的项目 → 重新展开', () => {
  assert.deepEqual(
    resolveProjectRowClick({ isSelected: true, isExpanded: false }),
    { action: 'expand' },
  );
});
