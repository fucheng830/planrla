// REQ-062 主 Agent 身份校验纯函数。sid 来自注入的 MCP URL query，
// 实时查库验证绑定关系(不缓存放行——解绑/换绑立即失权)。
import type { ProjectRepositoryRow } from '@/shared/types.js';

export type OrchestratorIdentityDeps = {
  getProjectByMainAgentSessionId: (sessionId: string) => ProjectRepositoryRow | null;
};

export type MainAgentValidation =
  | { ok: true; project: ProjectRepositoryRow }
  | { ok: false; error: string };

export function validateMainAgent(
  deps: OrchestratorIdentityDeps,
  sid: string | null | undefined,
): MainAgentValidation {
  if (!sid || typeof sid !== 'string') {
    return { ok: false, error: 'not a main agent session (missing sid)' };
  }

  const project = deps.getProjectByMainAgentSessionId(sid);
  if (!project) {
    return { ok: false, error: 'not a main agent session' };
  }
  if (project.isArchived) {
    return { ok: false, error: 'main agent project is archived' };
  }

  return { ok: true, project };
}
