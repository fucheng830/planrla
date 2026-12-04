// REQ-066: TEAM_MCP_TOOLS 白名单必须是 REQ-065 五工具(退役名清空)。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../services/chat-websocket.service.ts', import.meta.url), 'utf8');

test('REQ-066: TEAM_MCP_TOOLS 覆盖 REQ-065 五工具,退役名不再出现', () => {
  for (const tool of ['spawn_worker', 'list_peers', 'send_to_session', 'board_read', 'board_update']) {
    assert.ok(
      source.includes(`'mcp__planrla-team__${tool}'`),
      `白名单应包含 mcp__planrla-team__${tool}`,
    );
  }
  assert.doesNotMatch(source, /mcp__planrla-team__roster/, 'REQ-063 退役工具 roster 不应残留');
  assert.doesNotMatch(source, /mcp__planrla-team__dispatch_agent/, 'REQ-063 退役工具 dispatch_agent 不应残留');
});
