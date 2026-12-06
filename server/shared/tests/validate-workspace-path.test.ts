import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { validateWorkspacePath } from '@/shared/utils.js';

const isWindows = process.platform === 'win32';
test('allows external workspace paths but rejects system directories, including symlink targets', async () => {
  const outsideRoot = path.join(path.parse(os.homedir()).root, 'workspace', '项目');
  assert.equal((await validateWorkspacePath(outsideRoot)).valid, true);
  assert.equal((await validateWorkspacePath(isWindows ? 'C:\\Windows' : '/etc')).valid, false);
  assert.equal((await validateWorkspacePath('~')).valid, true);
  const directory = await mkdtemp(path.join(os.homedir(), '.planrla-path-'));
  try {
    const link = path.join(directory, 'system');
    await symlink(isWindows ? 'C:\\Windows' : '/etc', link, isWindows ? 'junction' : 'dir');
    const result = await validateWorkspacePath(link);
    assert.equal(result.valid, false);
    assert.match(result.error ?? '', /system directory/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
