// REQ-065: A2AInboundWriter must capture provider-native ids for session-as-worker resume.
import test from 'node:test';
import assert from 'node:assert/strict';

import { A2AInboundWriter } from './a2a-inbound-writer.js';

test('captures provider session id and invokes persistence callback from setSessionId/session_created', () => {
  const captured: string[] = [];
  const writer = new A2AInboundWriter((sid) => captured.push(sid));
  assert.equal(writer.getSessionId(), null);
  writer.setSessionId('provider-1');
  assert.equal(writer.getSessionId(), 'provider-1');
  writer.send({ kind: 'session_created', newSessionId: 'provider-2', sessionId: 'app-1', provider: 'claude' });
  assert.equal(writer.getSessionId(), 'provider-2');
  assert.deepEqual(captured, ['provider-1', 'provider-2']);
});
