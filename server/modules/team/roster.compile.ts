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

export function compileAgents(roster: RosterEntry[]): Record<string, CompiledAgent> | undefined {
  if (roster.length === 0) return undefined;
  const compiled: Record<string, CompiledAgent> = {};
  for (const entry of roster) {
    const agent: CompiledAgent = {
      description: entry.description,
      prompt: entry.prompt,
      maxTurns: DISPATCH_MAX_TURNS,
    };
    if (entry.tools && entry.tools.length > 0) agent.tools = entry.tools;
    if (entry.model) agent.model = entry.model;
    compiled[entry.name] = agent;
  }
  return compiled;
}
