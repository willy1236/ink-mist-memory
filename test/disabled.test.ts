import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { memoryStore, readLogs, runCli, tempDir } from './helpers.js';

const CWD = 'D:/work/my-app';
const store = () => memoryStore({
  'AGENTS.md': '# 共享記憶\n\n## 讀取通則\n\n通則\n',
  'preferences.md': '偏好全文\n',
  'conduct.md': '紀律全文\n',
  'areas/my-app.md': '---\nname: my-app\ndescription: 專案慣例\nrepos: [D:/work/my-app]\n---\n\n- [stated] 保留完整測試資料\n',
});

const jsonInput = (event: string) =>
  JSON.stringify({ hook_event_name: event, session_id: 's', cwd: CWD, prompt: '查看專案慣例', source: 'startup' });
const agyInput = (event: string) =>
  JSON.stringify({ hookEventName: event, conversationId: 's', cwd: CWD, lastUserInput: '查看專案慣例' });

const PLATFORMS = [
  { platform: 'claude-code', empty: '', input: jsonInput, prompt: 'UserPromptSubmit' },
  { platform: 'codex', empty: '', input: jsonInput, prompt: 'UserPromptSubmit' },
  { platform: 'opencode', empty: '', input: jsonInput, prompt: 'UserPromptSubmit' },
  { platform: 'antigravity', empty: '{}', input: agyInput, prompt: 'PreInvocation' },
];
const CASES = PLATFORMS.flatMap((p) => [
  { ...p, event: 'SessionStart', expected: '偏好全文' },
  { ...p, event: p.prompt, expected: '保留完整測試資料' },
]);

/** 每次用全新的 session 與快取資料夾，回傳輸出與 hook 寫過的東西。 */
async function run(stdin: string, args: string[], disabled: string | undefined) {
  const sessions = tempDir();
  const cache = tempDir();
  const r = await runCli(stdin, args, {
    INK_MIST_MEMORY_DISABLED: disabled,
    INK_MIST_MEMORY_ROOT: undefined,
    INK_MIST_SESSION_DIR: sessions,
    INK_MIST_CACHE_DIR: cache,
  });
  return { ...r, written: [...fs.readdirSync(sessions), ...fs.readdirSync(cache)] };
}

describe('INK_MIST_MEMORY_DISABLED', () => {
  it.each(CASES)('$platform $event：設 1 時只輸出空內容，不寫紀錄、狀態與快取', async ({ platform, event, input, empty }) => {
    const root = store();
    const r = await run(input(event), ['--platform', platform, '--memory-root', root], '1');
    expect(r).toMatchObject({ code: 0, stdout: empty, written: [] });
    expect(readLogs(root)).toEqual([]);
  });

  it.each(CASES)('$platform $event：未設、空字串與其他值照常注入，輸出相同', async ({ platform, event, input, expected }) => {
    const root = store();
    const args = ['--platform', platform, '--memory-root', root];
    const unset = await run(input(event), args, undefined);
    expect(unset.stdout).toContain(expected);
    for (const value of ['', '0', 'true', ' 1']) {
      expect((await run(input(event), args, value)).stdout).toBe(unset.stdout);
    }
    expect(readLogs(root)).toHaveLength(5);
  });

  it.each(CASES)('$platform $event：設 1 且沒給記憶庫路徑仍是空輸出', async ({ platform, event, input, empty }) => {
    const r = await run(input(event), ['--platform', platform], '1');
    expect(r).toMatchObject({ code: 0, stdout: empty });
  });

  it('設 1 時平台名稱打錯、stdin 不是 JSON 也安靜', async () => {
    const root = store();
    const typo = await run(jsonInput('SessionStart'), ['--platform', 'nope', '--memory-root', root], '1');
    expect(typo).toMatchObject({ code: 0, stdout: '' });
    for (const { platform, empty } of PLATFORMS) {
      expect(await run('not json', ['--platform', platform, '--memory-root', root], '1')).toMatchObject({ code: 0, stdout: empty });
    }
    expect(readLogs(root)).toEqual([]);
  });

  it('設 1 且 stdin 沒關閉：仍在 3 秒內以空輸出結束', async () => {
    const root = store();
    const r = await runCli(undefined, ['--platform', 'antigravity', '--memory-root', root], { INK_MIST_MEMORY_DISABLED: '1' });
    expect(r).toMatchObject({ code: 0, stdout: '{}' });
    expect(r.ms).toBeLessThan(3000);
    expect(readLogs(root)).toEqual([]);
  });
});
