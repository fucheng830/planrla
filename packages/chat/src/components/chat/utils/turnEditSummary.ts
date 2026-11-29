import type { ChatMessage } from '../types/types';

export type TurnEditSummary = { count: number; added: number; removed: number; files: string[] };

const EDIT_TOOL_NAMES = new Set(['Edit', 'Write', 'ApplyPatch']);
const FILE_PATH_KEYS = ['file_path', 'path', 'filePath'] as const;

/** tool_input 在历史消息里是 JSON 字符串(useChatMessages 序列化),流式消息里是对象。 */
export function parseToolInput(toolInput: unknown): Record<string, unknown> {
  if (typeof toolInput === 'object' && toolInput !== null) {
    return toolInput as Record<string, unknown>;
  }
  if (typeof toolInput !== 'string' || !toolInput.trim()) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(toolInput);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function countLines(text: string): number {
  return text ? text.split('\n').length : 0;
}

/** 统计每个 assistant turn 的文件编辑汇总:count 为真实文件数(去重),增删行数累加。 */
export function buildTurnEditSummaries(visibleMessages: ChatMessage[]): Map<number, TurnEditSummary> {
  const map = new Map<number, TurnEditSummary>();
  let turnStart = 0;
  let summary: TurnEditSummary | null = null;

  const commitTurn = (endExclusive: number) => {
    if (summary) {
      for (let i = turnStart; i < endExclusive; i += 1) map.set(i, summary);
    }
    summary = null;
  };

  visibleMessages.forEach((msg, index) => {
    const isAssistantish = msg.type === 'assistant' || msg.type === 'tool';
    if (!isAssistantish) {
      commitTurn(index);
      turnStart = index + 1;
      return;
    }
    if (!msg.isToolUse || !EDIT_TOOL_NAMES.has(String(msg.toolName || ''))) {
      return;
    }
    const input = parseToolInput(msg.toolInput);
    const filePath = FILE_PATH_KEYS.map((key) => input[key]).find((value) => typeof value === 'string' && value) as string | undefined;
    const fileName = String(filePath || '').split(/[\\/]/).pop() || '';
    const newStr = typeof input.new_string === 'string' ? input.new_string : typeof input.content === 'string' ? input.content : '';
    const oldStr = typeof input.old_string === 'string' ? input.old_string : '';

    if (!summary) summary = { count: 0, added: 0, removed: 0, files: [] };
    summary.added += countLines(newStr);
    summary.removed += countLines(oldStr);
    if (fileName && !summary.files.includes(fileName)) summary.files.push(fileName);
  });

  commitTurn(visibleMessages.length);
  // count = 去重后的文件数;无路径的编辑仍至少计 1 次。
  for (const value of map.values()) {
    value.count = Math.max(value.files.length, 1);
  }
  return map;
}
