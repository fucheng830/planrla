// server/modules/bots/bot-context.ts
//
// REQ-100: Bot 身份注入拼接。注入形态:SDK systemPrompt.append(preset claude_code 之上追加),
// 标签包裹便于 transcript 可读。SOUL/MEMORY 读取失败返回 null(fail-safe,不阻断会话)。
import { readBotMemory, readBotSoul } from './bot-files.js';

export async function buildBotContextAppend(botId: string | null): Promise<string | null> {
  if (!botId) return null;
  const [soul, memory] = await Promise.all([readBotSoul(botId), readBotMemory(botId)]);
  const sections: string[] = [];
  if (soul && soul.trim()) sections.push(`<bot-soul>\n${soul.trim()}\n</bot-soul>`);
  if (memory && memory.trim()) sections.push(`<bot-memory>\n${memory.trim()}\n</bot-memory>`);
  if (sections.length === 0) return null;
  return `<bot-identity>\n你是本会话绑定的 Bot(身份与记忆如下,长期生效)。\n\n${sections.join('\n\n')}\n</bot-identity>`;
}
