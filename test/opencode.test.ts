import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it, vi } from 'vitest';
import type pluginModule from '../src/opencode/server.js';
import type { PluginContext } from '../src/opencode/server.js';
import { memoryStore, readLogs, tempDir } from './helpers.js';

// 插件依相對位置找 dist/hook.js，所以載入編譯後的版本
const { default: plugin } = (await import(pathToFileURL(path.resolve('dist/opencode/server.js')).href)) as { default: typeof pluginModule };

/* eslint-disable @typescript-eslint/no-explicit-any */
async function load(memoryRoot: string, info: object = {}) {
  process.env.INK_MIST_SESSION_DIR = tempDir();
  const hooks: Record<string, (event: any) => Promise<void>> = {};
  await plugin.setup({
    options: { memoryRoot },
    location: { directory: 'D:/work/my-app' },
    session: { get: async () => info, hook: async (name: string, fn: any) => { hooks[name] = fn; } },
  } as unknown as PluginContext);
  return {
    prompt: async (sessionID: string, text: string) => {
      const event: any = { sessionID, prompt: { text }, metadata: { other: 1 } };
      await hooks.prompt!(event);
      return event;
    },
    context: async (sessionID: string, metadata?: object) => {
      const event: any = { sessionID, system: [], messages: [{ role: 'user', content: [{ type: 'text', text: '原文' }], metadata }] };
      await hooks.context!(event);
      return event;
    },
    compaction: (sessionID: string) => hooks.compaction!({ sessionID, system: [], messages: [] }),
  };
}
const store = () => memoryStore({
  'AGENTS.md': '# 共享記憶\n\n## 讀取通則\n\n通則\n',
  'preferences.md': '偏好全文\n',
  'conduct.md': '紀律全文\n',
  'areas/my-app.md': '---\nname: my-app\ndescription: 專案慣例\nrepos: [D:/work/my-app]\n---\n\n- [stated] 保留完整測試資料\n',
});
const id = () => `oc-${process.pid}-${Math.random().toString(36).slice(2)}`;

it('記憶存進訊息 metadata，呼叫模型時接回訊息與 system；壓縮後重新注入', async () => {
  const root = store();
  const p = await load(root);
  const s = id();
  const first = await p.prompt(s, '查看專案慣例');
  expect(first.prompt.text).toBe('查看專案慣例');
  expect(first.metadata).toEqual({ other: 1, inkMistMemory: expect.stringContaining('保留完整測試資料') });

  for (let i = 0; i < 2; i++) {
    const c = await p.context(s, first.metadata);
    expect(c.system).toHaveLength(1);
    expect(c.system[0].text).toContain('偏好全文');
    expect(c.messages[0].content.map((x: any) => x.text)).toEqual(['原文', first.metadata.inkMistMemory]);
  }
  expect(readLogs(root).filter((l) => l.event === 'SessionStart')).toHaveLength(1);

  expect((await p.prompt(s, '查看專案慣例')).metadata).toEqual({ other: 1 });
  await p.compaction(s);
  expect((await p.prompt(s, '查看專案慣例')).metadata.inkMistMemory).toContain('保留完整測試資料');
});

it('子 agent 的 session 不注入', async () => {
  const root = store();
  const p = await load(root, { parentID: 'parent' });
  const s = id();
  expect((await p.prompt(s, '查看專案慣例')).metadata).toEqual({ other: 1 });
  expect((await p.context(s)).system).toEqual([]);
  expect(readLogs(root)).toEqual([]);
});

it('INK_MIST_MEMORY_DISABLED=1 傳到 hook.js：不注入、不寫紀錄', async () => {
  vi.stubEnv('INK_MIST_MEMORY_DISABLED', '1');
  const root = store();
  const p = await load(root);
  const s = id();
  expect((await p.prompt(s, '查看專案慣例')).metadata).toEqual({ other: 1 });
  expect((await p.context(s)).system).toEqual([]);
  await p.compaction(s);
  expect(readLogs(root)).toEqual([]);
  vi.unstubAllEnvs();
});
