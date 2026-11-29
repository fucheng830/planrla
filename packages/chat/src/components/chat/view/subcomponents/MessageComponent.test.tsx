import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('./MessageComponent.tsx', import.meta.url), 'utf8');

test('assistant header does not render a redundant provider code chip', () => {
  assert.doesNotMatch(source, /rounded-md border border-border\/50 bg-muted\/50/);
});
