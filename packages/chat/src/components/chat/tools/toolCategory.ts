/** Pure tool-name classification shared by the renderer and turn grouping. */
export function getToolCategory(toolName: string): string {
  if (toolName === 'Read') return 'read';
  if (['Edit', 'Write', 'ApplyPatch'].includes(toolName)) return 'edit';
  if (['Grep', 'Glob'].includes(toolName)) return 'search';
  // Codex shell tools share the terminal category with Claude Bash.
  if (['Bash', 'exec', 'shell'].includes(toolName)) return 'bash';
  if (['TodoWrite', 'TodoRead'].includes(toolName)) return 'todo';
  if (['TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet'].includes(toolName)) return 'task';
  if (toolName === 'Skill') return 'skill';
  if (toolName === 'Task') return 'agent';
  if (toolName === 'exit_plan_mode' || toolName === 'ExitPlanMode') return 'plan';
  if (toolName === 'AskUserQuestion') return 'question';
  return 'default';
}
