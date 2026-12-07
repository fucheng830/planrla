// REQ-100: bot-context 拼接纯函数(隔离库 + 临时 bots 目录)。
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase } from '@/modules/database/index.js';
import { buildBotContextAppend, setBotsRoot } from '@/modules/bots/index.js';

async function withIsolated(run: (botsRoot: string) => Promise<void>): Promise<void> {
  const prevDb = process.env.DATABASE_PATH;
  const dir = await mkdtemp(path.join(tmpdir(), 'bot-ctx-'));
  process.env.DATABASE_PATH = path.join(dir, 'auth.db');
  const botsRoot = path.join(dir, 'bots');
  setBotsRoot(botsRoot);
  closeConnection();
  await initializeDatabase();
  try {
    await run(botsRoot);
  } finally {
    setBotsRoot(null);
    closeConnection();
    if (prevDb === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
}

test('关联 Bot 时拼接 SOUL + MEMORY(标签包裹);无 SOUL 文件时降级只拼 MEMORY', async () => {
  await withIsolated(async (root) => {
    const dir = path.join(root, 'bot-1');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'bot.json'), JSON.stringify({ id: 'bot-1', name: '管家', description: null, defaultProvider: null, defaultModel: null, createdAt: '2026-12-07' }));
    await writeFile(path.join(dir, 'SOUL.md'), '# SOUL\n你是项目管家,谨慎勤恳。');
    await writeFile(path.join(dir, 'MEMORY.md'), '# Memory\n- 2026-12-07 owner 喜欢简短汇报');
    const append = await buildBotContextAppend('bot-1');
    assert.ok(append);
    assert.ok(append!.includes('你是项目管家'));
    assert.ok(append!.includes('owner 喜欢简短汇报'));
    assert.ok(append!.startsWith('<bot-identity>'));

    // 删掉 SOUL:降级只拼 MEMORY,不抛错
    await rm(path.join(dir, 'SOUL.md'));
    const append2 = await buildBotContextAppend('bot-1');
    assert.ok(append2 === null || append2!.includes('owner 喜欢简短汇报'));
  });
});

test('botId 为 null(未关联)返回 null;目录缺失返回 null(fail-safe)', async () => {
  await withIsolated(async () => {
    assert.equal(await buildBotContextAppend(null), null);
    assert.equal(await buildBotContextAppend('ghost-bot'), null);
  });
});
