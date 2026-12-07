// server/modules/bots/bot-files.ts
//
// REQ-100: Bot 文件真相源层。目录布局(PLANRLA_BOTS_DIR 可覆盖,缺省 ~/.planrla/bots):
//   <root>/<bot-id>/bot.json   { id, name, description, defaultProvider, defaultModel, createdAt }
//   <root>/<bot-id>/SOUL.md    人格(owner 管理,Bot 只读)
//   <root>/<bot-id>/MEMORY.md  长期记忆(只有 owner 批准的行——写入唯一入口是 appendMemoryLine)
// 纯 IO 层:DB 索引(bots 表)由 bots.db 负责;本模块不知道 DB 存在。
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export type BotFileRecord = {
  id: string;
  name: string;
  description: string | null;
  defaultProvider: string | null;
  defaultModel: string | null;
  createdAt: string;
};

let botsRootOverride: string | null = null;

export function setBotsRoot(root: string | null): void {
  botsRootOverride = root;
}

function botsRoot(): string {
  return botsRootOverride ?? process.env.PLANRLA_BOTS_DIR ?? path.join(os.homedir(), '.planrla', 'bots');
}

function botDir(botId: string): string {
  return path.join(botsRoot(), botId);
}

/** 扫描全部 Bot 目录;bot.json 解析失败的目录跳过(文件为准,降级不抛错)。 */
export async function listBots(): Promise<BotFileRecord[]> {
  const root = botsRoot();
  if (!existsSync(root)) return [];
  const entries = await readdir(root, { withFileTypes: true });
  const bots: BotFileRecord[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      const raw = await readFile(path.join(root, entry.name, 'bot.json'), 'utf8');
      const parsed = JSON.parse(raw) as Partial<BotFileRecord>;
      if (typeof parsed.id === 'string' && typeof parsed.name === 'string') {
        bots.push({
          id: parsed.id,
          name: parsed.name,
          description: typeof parsed.description === 'string' ? parsed.description : null,
          defaultProvider: typeof parsed.defaultProvider === 'string' ? parsed.defaultProvider : null,
          defaultModel: typeof parsed.defaultModel === 'string' ? parsed.defaultModel : null,
          createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
        });
      }
    } catch {
      // 单目录损坏不影响其余 Bot(列表降级)
    }
  }
  return bots;
}

export async function getBot(botId: string): Promise<BotFileRecord | null> {
  const bots = await listBots();
  return bots.find((b) => b.id === botId) ?? null;
}

/** 新建 Bot:建目录 + bot.json + 模板 SOUL.md/MEMORY.md。返回落盘记录。 */
export async function createBot(input: {
  name: string;
  description?: string | null;
  defaultProvider?: string | null;
  defaultModel?: string | null;
  soul?: string | null;
}): Promise<BotFileRecord> {
  const id = randomUUID();
  const dir = botDir(id);
  await mkdir(dir, { recursive: true });
  const record: BotFileRecord = {
    id,
    name: input.name.trim(),
    description: input.description?.trim() || null,
    defaultProvider: input.defaultProvider ?? null,
    defaultModel: input.defaultModel ?? null,
    createdAt: new Date().toISOString(),
  };
  await writeFile(path.join(dir, 'bot.json'), JSON.stringify(record, null, 2));
  await writeFile(path.join(dir, 'SOUL.md'), input.soul?.trim() || `# SOUL\n\n# ${input.name}\n\n(在此描述这个 Bot 的人格与职责——由 owner 维护)\n`);
  await writeFile(path.join(dir, 'MEMORY.md'), '# Memory\n\n(这里只存放 owner 批准的长期记忆,一行一条)\n');
  return record;
}

/** 更新 bot.json 字段(name/description/provider/model)。不碰 SOUL/MEMORY。 */
export async function updateBotFile(botId: string, patch: Partial<Pick<BotFileRecord, 'name' | 'description' | 'defaultProvider' | 'defaultModel'>>): Promise<BotFileRecord | null> {
  const existing = await getBot(botId);
  if (!existing) return null;
  const next: BotFileRecord = { ...existing, ...patch };
  await writeFile(path.join(botDir(botId), 'bot.json'), JSON.stringify(next, null, 2));
  return next;
}

/** 读 SOUL.md;不存在返回 null(注入层跳过,fail-safe)。 */
export async function readBotSoul(botId: string): Promise<string | null> {
  try {
    return await readFile(path.join(botDir(botId), 'SOUL.md'), 'utf8');
  } catch {
    return null;
  }
}

/** 读 MEMORY.md;不存在返回 null。 */
export async function readBotMemory(botId: string): Promise<string | null> {
  try {
    return await readFile(path.join(botDir(botId), 'MEMORY.md'), 'utf8');
  } catch {
    return null;
  }
}

/**
 * 记忆唯一写入入口:append 一行(日期前缀,格式照 Orca 惯例)。
 * 调用方(owner 批准动作)已保证内容经过审批;本函数只负责原子落盘
 * (writeFile 整文件回写——MEMORY 体量小,整写即可)。
 */
export async function appendMemoryLine(botId: string, content: string): Promise<void> {
  const line = `- ${new Date().toISOString().slice(0, 10)} ${content.trim()}\n`;
  const dir = botDir(botId);
  await mkdir(dir, { recursive: true });
  const existing = (await readBotMemory(botId)) ?? '# Memory\n\n';
  await writeFile(path.join(dir, 'MEMORY.md'), existing.endsWith('\n') ? `${existing}${line}` : `${existing}\n${line}`);
}

/** 删除 Bot 目录(绑定时 DB 层先解绑)。 */
export async function deleteBotDir(botId: string): Promise<void> {
  const dir = botDir(botId);
  if (existsSync(dir)) {
    await rm(dir, { recursive: true, force: true });
  }
}
