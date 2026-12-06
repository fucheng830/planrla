import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const source = readFileSync(new URL('./MarkdownTree.tsx', import.meta.url), 'utf8');

test('directories start collapsed and render children only when open', () => {
  assert.match(source, /const \[open, setOpen\] = useState\(false\)/);
  assert.match(source, /\{open && node\.children && \(/);
});
