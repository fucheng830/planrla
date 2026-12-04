// REQ-066 spike: 验证 default 权限模式下 canUseTool 长挂起(默认 11min > 300s
// stream-close 超时)时,SDK 消息流是否断开/报错。
// 用法: node debug/req066-spike-canusetool-pending.mjs [--hang-ms=660000]
// 前置: 本机 Claude Code 已安装且已登录(claude-sdk 同款前置)。
// 结论按脚本尾部分类填回本 plan 的「Spike 结论」checkbox。
// 注意:用 Write 工具触发审批(echo/Bash 只读命令在 default 模式下会被 SDK
// 前置放行,canUseTool 不会触发——首轮 spike 用 Bash 假阳性过)。
import { query } from '@anthropic-ai/claude-agent-sdk';

// 镜像 claude-sdk.js:784 的生产 env(Query 构造器同步读取)。
process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT = '300000';

const argv = process.argv.slice(2);
const hangMs = Number(argv.find((a) => a.startsWith('--hang-ms='))?.split('=')[1] ?? 660_000);
const startedAt = Date.now();
let events = 0;

console.log(`[spike] hang=${hangMs}ms CLAUDE_CODE_STREAM_CLOSE_TIMEOUT=300000 start=${new Date().toISOString()}`);

let releaseHang;
const hang = new Promise((resolve) => { releaseHang = resolve; });
const releaseTimer = setTimeout(() => {
  console.log(`[spike] hang window elapsed @${Date.now() - startedAt}ms — releasing canUseTool`);
  releaseHang();
}, hangMs);
releaseTimer.unref?.();

try {
  const q = query({
    prompt: 'Use the Write tool to create a file named spike-pending.txt with content "spike-ok", then report completion.',
    options: {
      permissionMode: 'default',
      tools: { type: 'preset', preset: 'claude_code' },
      canUseTool: async (toolName) => {
        console.log(`[spike] canUseTool called: ${toolName} @${Date.now() - startedAt}ms — hanging`);
        await hang;
        console.log(`[spike] canUseTool released @${Date.now() - startedAt}ms — returning deny`);
        return { behavior: 'deny', message: 'spike deny after hang' };
      },
    },
  });
  for await (const message of q) {
    events += 1;
    console.log(`[spike] event @${Date.now() - startedAt}ms: ${message.type}${message.subtype ? ':' + message.subtype : ''}`);
  }
  console.log(`[spike] RESULT=A 流正常结束(for-await 退出,共 ${events} 事件,总耗时 ${Date.now() - startedAt}ms)`);
} catch (error) {
  console.log(`[spike] RESULT=B 流报错 @${Date.now() - startedAt}ms: ${error?.message ?? error}`);
}
