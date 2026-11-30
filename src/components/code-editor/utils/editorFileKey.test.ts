import assert from 'node:assert/strict';
import test from 'node:test';
import { getEditorFileKey, upsertEditorFile } from './editorFileKey';

const a = { name: 'index.ts', path: '/shared/index.ts', projectId: 'a' };
const b = { name: 'index.ts', path: '/shared/index.ts', projectId: 'b' };

test('same path in different project contexts has different editor identities', () => {
  assert.notEqual(getEditorFileKey(a), getEditorFileKey(b));
  assert.equal(getEditorFileKey(a), getEditorFileKey({ ...a }));
});

test('opening same path for another project keeps both project IDs', () => {
  const files = upsertEditorFile(upsertEditorFile([], a), b);
  assert.deepEqual(files.map((file) => file.projectId), ['a', 'b']);
});

test('reopening a project file updates its existing tab instead of duplicating it', () => {
  const files = upsertEditorFile(upsertEditorFile([], a), { ...a, diffInfo: { new_string: 'changed' } });
  assert.equal(files.length, 1);
  assert.equal(files[0].diffInfo?.new_string, 'changed');
});
