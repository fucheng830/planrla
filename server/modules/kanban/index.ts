// server/modules/kanban/index.ts
//
// Public barrel for the kanban module. The eslint boundaries rule requires
// cross-module imports to enter through this file instead of deep-importing
// module internals (files inside the module keep importing siblings directly).
// Currently only the Claude SDK hook factory is consumed from outside
// (server/claude-sdk.js); the rest of the module is wired internally by
// assembly.ts.

export { createKanbanClaudeHooks, formatInjectedAnswers } from '@/modules/kanban/claude-hooks.js';
export type { HookApprovalDecision, KanbanClaudeHooksDeps } from '@/modules/kanban/claude-hooks.js';
// REQ-046 — background-tasks 模块需要 TaskAuxFlags 做 kanban 详情类型。
export type { TaskAuxFlags, PendingAskUser, TaskStatus } from '@/modules/kanban/types.js';
// REQ-100 二期 — board card-lifecycle 复用 git worktree 纯函数(创建/清理/判存/runGit)。
export { createWorktreeGit, resolveWorktreePath } from '@/modules/kanban/git-worktree.js';
export type { WorktreeGit, CreatedWorktree } from '@/modules/kanban/git-worktree.js';
