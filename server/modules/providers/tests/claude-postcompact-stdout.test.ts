import assert from 'node:assert/strict';
import test from 'node:test';

import { ClaudeSessionsProvider } from '@/modules/providers/list/claude/claude-sessions.provider.js';

/**
 * REQ-072 复验修复①：压缩后消息流多出的裸文本
 * `<local-command-stdout>Compacted PostCompact [C:\WINDOWS\System32\cmd.exe ... orca-agent-hook.exe claude || (echo {}& exit 0)] completed successfully: {}</local-command-stdout>`
 * 是 PostCompact hook 的执行回显——CLI 把 hook stdout 以 <local-command-stdout> 包裹写成 user 行。
 * localCommandStdout remap 分支应把「hook 执行回显型」stdout 过滤为 0 条消息；
 * 普通命令 stdout（如 Set model to ...）展示行为不变。
 */

const provider = new ClaudeSessionsProvider();

const SESSION_ID = 'req072-stdout-session';

const userStringRow = (text: string): Record<string, unknown> => ({
  type: 'user',
  uuid: 'uuid-stdout-1',
  timestamp: '2026-12-05T12:00:00.000Z',
  sessionId: SESSION_ID,
  isMeta: false,
  message: { role: 'user', content: text },
});

test('REQ-072 PostCompact hook stdout echo produces zero messages', () => {
  const row = userStringRow(
    '<local-command-stdout>Compacted PostCompact [C:\\WINDOWS\\System32\\cmd.exe /d /v:off /c 2>nul C:\\Users\\HONOR\\.orca\\agent-hooks\\orca-agent-hook.exe claude || (echo {}& exit 0)] completed successfully: {}</local-command-stdout>',
  );

  const messages = provider.normalizeMessage(row, SESSION_ID);
  assert.equal(messages.length, 0, 'hook execution echo must not produce a message');
});

test('REQ-072 hook echo filter matches hook-path and completion patterns (case variants)', () => {
  const variants = [
    '<local-command-stdout>Compacted PostCompact [C:\\WINDOWS\\System32\\cmd.exe /c orca-agent-hook.exe claude] completed successfully: {}</local-command-stdout>',
    '<local-command-stdout>PreCompact [D:\\tools\\agent-hook.exe claude] completed successfully</local-command-stdout>',
    '<local-command-stdout>PostToolUse hook C:\\Users\\x\\.orca\\agent-hooks\\orca-agent-hook.exe claude || (echo {}& exit 0) completed</local-command-stdout>',
  ];
  for (const text of variants) {
    const messages = provider.normalizeMessage(userStringRow(text), SESSION_ID);
    assert.equal(messages.length, 0, `hook echo variant must be filtered: ${text.slice(0, 60)}`);
  }
});

test('REQ-072 ordinary command stdout still remaps to assistant text', () => {
  const row = userStringRow('<local-command-stdout>Set model to `glm/glm-5.3-flash[1m]`</local-command-stdout>');
  const messages = provider.normalizeMessage(row, SESSION_ID);
  assert.equal(messages.length, 1);
  assert.equal(messages[0]?.role, 'assistant');
  assert.equal(messages[0]?.kind, 'text');
  assert.match(messages[0]?.content ?? '', /Set model to/);
});

test('REQ-072 command-user rows (command-name wrapper) are unaffected by the filter', () => {
  const row = {
    type: 'user',
    uuid: 'uuid-cmd-1',
    timestamp: '2026-12-05T12:00:01.000Z',
    sessionId: SESSION_ID,
    isMeta: false,
    message: { role: 'user', content: '<command-name>/model</command-name><command-message>model</command-message>' },
  };
  const messages = provider.normalizeMessage(row, SESSION_ID);
  // 命令行本身仍走 commandName 分支（isLocalCommand user 行），不经 stdout 过滤
  assert.ok(messages.every((m) => m.role === 'user'), 'command rows stay user-labeled');
});
