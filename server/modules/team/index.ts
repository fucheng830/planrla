// REQ-063 team module barrel:员工代理(名册编译/派工/MCP/身份校验)。
export { compileAgents, type RosterEntry, type CompiledAgent } from './roster.compile.js';
export { validateMainAgent, type OrchestratorIdentityDeps, type MainAgentValidation } from './identity.js';
export { createTeamMcpRouter } from './team.routes.js';
export { dispatchCore, isBusy, type DispatchCore, type QueryExecutor } from './dispatch.service.js';
export { createOrchestrator, type Orchestrator, type OrchestratorDeps } from './orchestrator.js';
