import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('./SidebarProjectItem.tsx', import.meta.url), 'utf8');

test('project rows no longer expose add/remove favorite actions on desktop or mobile', () => {
  assert.doesNotMatch(source, /onToggleStarProject/);
  assert.doesNotMatch(source, /tooltips\.(?:add|remove)FromFavorites/);
  assert.doesNotMatch(source, /<Star\b/);
});
