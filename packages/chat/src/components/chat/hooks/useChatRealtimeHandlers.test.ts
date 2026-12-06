import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const realtimeSource = readFileSync(new URL('./useChatRealtimeHandlers.ts', import.meta.url), 'utf8');
const chatInterfaceSource = readFileSync(new URL('../view/ChatInterface.tsx', import.meta.url), 'utf8');

test('aborted complete notifies the view while normal completion does not', () => {
  const completeCase = realtimeSource.slice(realtimeSource.indexOf("case 'complete':"));
  assert.match(completeCase, /if\s*\(msg\.aborted\)\s*\{[\s\S]{0,240}onRunAborted\?\.\(sid\)/);
});

test('ChatInterface keeps abort state session-scoped and clears it on a new run', () => {
  assert.match(chatInterfaceSource, /const \[abortedRunSessionId,\s*setAbortedRunSessionId\] = useState/);
  assert.match(chatInterfaceSource, /if\s*\(isProcessing\)\s*setAbortedRunSessionId\(null\)/);
  assert.match(chatInterfaceSource, /onRunAborted:\s*handleRunAborted/);
  assert.match(chatInterfaceSource, /lastRunAborted=\{abortedRunSessionId === currentSessionId\}/);
  assert.match(chatInterfaceSource, /processingStartedAtMs=\{sessionActivity\?\.startedAt\}/);
});
