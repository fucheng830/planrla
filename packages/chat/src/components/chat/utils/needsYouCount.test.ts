import assert from 'node:assert/strict';
import test from 'node:test';

test('needs-you count stays unknown until the initial summary load completes', async () => {
  const module = await import('./needsYouCount').catch(() => null);
  assert.ok(module, 'needs-you count selector should exist');
  if (!module) return;

  assert.equal(module.countPendingNeedsYou(null, ['worker-1']), null);
  assert.equal(module.countPendingNeedsYou(null, []), 0);
});

test('needs-you targets the active chat and its direct manual worker sessions', async () => {
  const module = await import('./needsYouCount').catch(() => null);
  assert.ok(module, 'needs-you session selector should exist');
  if (!module) return;

  assert.deepEqual(
    module.getNeedsYouSessionIds('root', [
      { id: 'worker-1', deriveKind: 'manual', parentSessionId: 'root' },
      { id: 'worker-2', deriveKind: 'manual', parentSessionId: 'other-root' },
      { id: 'a2a-child', deriveKind: 'a2a', parentSessionId: 'root' },
    ]),
    ['root', 'worker-1'],
  );
});

test('needs-you glow activates and clears with live pending-count transitions', async () => {
  const module = await import('./needsYouCount').catch(() => null);
  assert.ok(module, 'needs-you count selector should exist');
  if (!module) return;

  const ids = ['worker-1', 'worker-2'];
  const empty = { 'worker-1': { needsYouCount: 0 }, 'worker-2': { needsYouCount: 0 } };
  assert.equal(module.countPendingNeedsYou(empty, ids), 0, 'an empty queue must not glow');
  assert.equal(module.countPendingNeedsYou({ 'worker-1': { needsYouCount: 1 } }, ids), 1);
  assert.equal(module.countPendingNeedsYou({ 'worker-1': { needsYouCount: 0 } }, ids), null);
});
