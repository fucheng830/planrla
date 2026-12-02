// REQ-063: 项目员工名册 → SDK agents 映射。纯函数可单测。
// 注入形态见 @anthropic-ai/claude-agent-sdk sdk.d.ts `agents?: Record<string, AgentDefinition>`。
export type RosterEntry = {
  name: string;
  description: string;
  prompt: string;
  tools: string[] | null;
  model: string | null;
};

export type CompiledAgent = {
  description: string;
  prompt: string;
  tools?: string[];
  model?: string;
  maxTurns: number;
};

const DISPATCH_MAX_TURNS = 200;

// 主 Agent 有两条路派工:SDK 原生 Agent tool(agents 注入,但无持久记忆链)和
// dispatch_agent MCP(resume 链,员工记得历次派工)。真实验收(REQ-063)观察到
// 不指定工具时主 Agent 常自发走前者,员工记忆链被绕过——在描述里统一引导。
const DISPATCH_HINT = ' Dispatch via the dispatch_agent tool (NOT the built-in Agent tool) so persistent memory is kept.';

export function compileAgents(roster: RosterEntry[]): Record<string, CompiledAgent> | undefined {
  if (roster.length === 0) return undefined;
  const compiled: Record<string, CompiledAgent> = {};
  for (const entry of roster) {
    const agent: CompiledAgent = {
      description: `${entry.description}${DISPATCH_HINT}`,
      prompt: entry.prompt,
      maxTurns: DISPATCH_MAX_TURNS,
    };
    if (entry.tools && entry.tools.length > 0) agent.tools = entry.tools;
    if (entry.model) agent.model = entry.model;
    compiled[entry.name] = agent;
  }
  return compiled;
}
