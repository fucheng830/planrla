import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('./MessageComponent.tsx', import.meta.url), 'utf8');

test('assistant header does not render a redundant provider code chip', () => {
  assert.doesNotMatch(source, /rounded-md border border-border\/50 bg-muted\/50/);
});

test('user message meta row is outside the bubble', () => {
  const branch = source.slice(source.indexOf('/* User message bubble on the right */'), source.indexOf(') : message.isTaskNotification'));
  const beforeMeta = branch.slice(0, branch.indexOf('{/* User bubble meta:'));
  assert.equal((beforeMeta.match(/<div\b/g) || []).length - (beforeMeta.match(/<\/div>/g) || []).length, 1);
});
