// REQ-063 team module barrel:员工代理(名册编译/派工/MCP/身份校验)。
export { validateMainAgent, type OrchestratorIdentityDeps, type MainAgentValidation } from './identity.js';
export { createTeamMcpRouter } from './team.routes.js';
export { createOrchestrator, type Orchestrator, type OrchestratorDeps } from './orchestrator.js';
export { createNeedsYouRegistry, type NeedsYouEntry, type NeedsYouRegistry, type NeedsYouRemoveReason } from './needs-you-registry.js';
