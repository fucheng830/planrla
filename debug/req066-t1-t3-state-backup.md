# REQ-066 T1-T3 完成状态留档(2026-12-04,git .git 目录丢失期间)

## T1 spike —— RESULT=A(流保持)

- 脚本:debug/req066-spike-canusetool-pending.mjs(已写入 worktree,共 60 行)
- 真跑:本机 Claude 已登录,完整 660s 挂起(Write 工具触发 canUseTool,Bash/echo 会被 SDK 前置放行不触发——首轮假阳性已用 Write 修正)
- 结果:CLAUDE_CODE_STREAM_CLOSE_TIMEOUT=300000 下 canUseTool 挂起 660s(>300s),消息流不断开;释放后事件继续、for-await 正常退出,总耗时 671092ms,共 30 事件,exit 0
- 结论:plan「Spike 结论:RESULT=A」分支生效 → Task 5 stream-close 对齐保守保留(仅 approvalWindowMs > 300000 才调大,300s 以下行为不变)

## T2 TEAM_MCP_TOOLS 白名单修正 —— 完成

- server/modules/websocket/services/chat-websocket.service.ts:TEAM_MCP_TOOLS 常量从 ['mcp__planrla-team__roster', 'mcp__planrla-team__dispatch_agent'] 换成 REQ-065 五工具(spawn_worker/list_peers/send_to_session/board_read/board_update),带 REQ-066 注释
- 新增 server/modules/websocket/tests/team-mcp-tools.test.ts(source-pattern:五工具在、roster/dispatch_agent 无)
- 测试:1 PASS;`npx tsc --noEmit -p server/tsconfig.json` 无错

## T3 needs-you registry —— 完成

- 新增 server/modules/team/needs-you-registry.ts:工厂 createNeedsYouRegistry({onRemoved}),Map 双索引(bySession/byRequestId),add(同 requestId 幂等)/remove(reason 回调,未知 id 安全)/clearSession/needsYouCount/listNeedsYou/getByRequestId(plan T7 要求补的)/summary(含 worker 名+工具+摘要文案)
- 新增 server/modules/team/tests/needs-you-registry.test.ts:5 tests 全 PASS(add/count/list、remove 带原因、clearSession 跨 worker 互不串扰、summary 文案、getByRequestId)
- getByRequestId 是 plan Task 7 说明里要求在 Task 3 补的(超时通知先取 entry 再 remove)

## 未做(等 git 恢复后继续)

- T1-T3 的独立 commit(fix(066)/feat(066) 各一个)——git 恢复后需补
- T4 WorkerRunWriter、T5 claude-sdk、T6 deliver

## 环境注意

- Edit 工具改 chat-websocket.service.ts 时 CRLF 匹配正常
- spike 脚本要点:必须用 Write 工具触发审批(default 模式下 Bash echo 会被 SDK 前置放行)
