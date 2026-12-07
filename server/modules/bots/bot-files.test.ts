// REQ-100: ~/.planrla/bots/<id>/ 文件层纯函数(bot.json/SOUL.md/MEMORY.md)。
// 临时目录注入式单测,不碰真实 ~/.planrla。
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  listBots, createBot, readBotSoul, readBotMemory, appendMemoryLine, setBotsRoot,
} from './bot-files.js';

async function withTempRoot(run: (root: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), 'bot-files-'));
  setBotsRoot(dir);
  try {
    await run(dir);
  } finally {
    setBotsRoot(null); // 恢复缺省 ~/.planrla/bots
    await rm(dir, { recursive: true, force: true });
  }
}

test('createBot 落盘 bot.json + SOUL/MEMORY；listBots 回读一致', async () => {
  await withTempRoot(async (root) => {
    const bot = await createBot({ name: '项目管家', description: 'demo', defaultProvider: 'claude' });
    assert.ok(/^[0-9a-f-]{36}$/.test(bot.id));
    const raw = JSON.parse(await readFile(path.join(root, bot.id, 'bot.json'), 'utf8'));
    assert.equal(raw.name, '项目管家');
    assert.equal(raw.defaultProvider, 'claude');
    const bots = await listBots();
    assert.equal(bots.length, 1);
    assert.equal(bots[0].name, '项目管家');
    // SOUL/MEMORY 创建为模板文件
    const soul = await readBotSoul(bot.id);
    const memory = await readBotMemory(bot.id);
    assert.ok(soul !== null && soul.includes('SOUL'));
    assert.ok(memory !== null && memory.includes('Memory'));
  });
});

test('appendMemoryLine 原子追加一行(带日期前缀);readBotMemory 回读含新行', async () => {
  await withTempRoot(async () => {
    const bot = await createBot({ name: 'b1' });
    await appendMemoryLine(bot.id, 'owner 偏好中文汇报');
    const memory = await readBotMemory(bot.id);
    assert.ok(memory!.includes('owner 偏好中文汇报'));
    await appendMemoryLine(bot.id, '第二条');
    const after = await readBotMemory(bot.id);
    assert.ok(after!.indexOf('owner 偏好中文汇报') < after!.indexOf('第二条'));
  });
});

test('bot.json 损坏时 listBots 跳过该目录且不抛错(文件为准,降级)', async () => {
  await withTempRoot(async (root) => {
    const bot = await createBot({ name: 'good' });
    mkdirSync(path.join(root, 'broken-bot'));
    writeFileSync(path.join(root, 'broken-bot', 'bot.json'), '{not json');
    const bots = await listBots();
    assert.equal(bots.length, 1);
    assert.equal(bots[0].id, bot.id);
  });
});

test('目录不存在时 listBots 返回空数组', async () => {
  await withTempRoot(async () => {
    assert.deepEqual(await listBots(), []);
  });
});
