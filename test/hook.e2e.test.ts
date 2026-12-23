import { describe, expect, it } from 'vitest';
import { TIMEOUT_MS } from '../src/shell/budget.js';
import { parseMemoryRoot } from '../src/shell/cli.js';
import { failureNotice, type FailureKind } from '../src/shell/notice.js';
import { sessionState } from '../src/shell/session-state.js';
import { handlerModule, readLogs, runCli, tempDir } from './helpers.js';

const promptInput = JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: 'D:/x', prompt: 'p' });

/** 測試機忙碌時起步可能超過門檻，逾時通知依紀錄的失敗種類比對。 */
const noticeFor = (root: string, log: Record<string, unknown>) =>
  failureNotice(root, { kind: log.failure_kind as FailureKind, event: 'prompt-submit' });

describe('dist/hook.js', () => {
  it('無法解析的輸入：exit 0、輸出失敗通知並寫紀錄', async () => {
    const root = tempDir();
    const r = await runCli('not json', ['--memory-root', root], { INK_MIST_SESSION_DIR: tempDir() });
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).hookSpecificOutput.additionalContext).toBe(failureNotice(root));
    expect(readLogs(root)[0]).toMatchObject({ failure: expect.stringContaining('外殼錯誤') });
  });

  it('依 hook_event_name 分派；未登記的事件輸出失敗通知，exit 0，並記下耗時', async () => {
    const root = tempDir();
    const input = JSON.stringify({ hook_event_name: 'Stop', session_id: 's', cwd: 'D:/x', prompt: 'p' });
    const r = await runCli(input, ['--memory-root', root], { INK_MIST_SESSION_DIR: tempDir() });
    expect(r.code).toBe(0);
    const out = JSON.parse(r.stdout).hookSpecificOutput;
    expect(out.hookEventName).toBe('Stop');
    expect(out.additionalContext).toBe(failureNotice(root));
    const log = readLogs(root)[0]!;
    expect(log).toMatchObject({ session_id: 's', prompt: 'p' });
    console.log(`hook.js 牆鐘耗時 ${r.ms} ms；紀錄中 duration_ms（含啟動）${String(log.duration_ms)} ms`);
    expect(r.ms).toBeLessThan(TIMEOUT_MS);
  });

  it('處理函式準時回傳：輸出注入內容並記去重，從 spawn 起計時', async () => {
    const root = tempDir();
    const sessions = tempDir();
    const h = handlerModule(
      tempDir(),
      `return { sections: [], candidates: [{ id: 'a', file: 'areas/a.md', text: '- [stated] A', signal: 'cwd' }], isIndex: false, notes: [] };`,
    );
    const r = await runCli(promptInput, ['--memory-root', root], {
      INK_MIST_SESSION_DIR: sessions,
      INK_MIST_HANDLERS: JSON.stringify({ 'prompt-submit': h }),
    });
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).hookSpecificOutput.additionalContext).toContain('[areas/a.md]\n- [stated] A');
    expect(sessionState('s', sessions).get().injectedIds).toEqual(['a']);
    console.log(`成功路徑（含 worker）牆鐘耗時 ${r.ms} ms`);
    expect(r.ms).toBeLessThan(TIMEOUT_MS);
  });

  it('處理函式超過 3 秒、不到 5 秒完成：照常輸出注入內容', async () => {
    const root = tempDir();
    const h = handlerModule(
      tempDir(),
      `await new Promise((r) => setTimeout(r, 3000)); return { sections: ['慢但準時'], candidates: [], isIndex: false, notes: [] };`,
    );
    const r = await runCli(promptInput, ['--memory-root', root], {
      INK_MIST_SESSION_DIR: tempDir(),
      INK_MIST_HANDLERS: JSON.stringify({ 'prompt-submit': h }),
    });
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).hookSpecificOutput.additionalContext).toBe('慢但準時');
    expect(readLogs(root)[0]!.failure).toBeUndefined();
    expect(r.ms).toBeGreaterThan(3000);
  });

  it('處理函式卡死：從 spawn 起 5 秒內 exit 0 並輸出失敗通知', async () => {
    const root = tempDir();
    const h = handlerModule(tempDir(), `for (;;) {}`);
    const r = await runCli(promptInput, ['--memory-root', root], {
      INK_MIST_SESSION_DIR: tempDir(),
      INK_MIST_HANDLERS: JSON.stringify({ 'prompt-submit': h }),
    });
    expect(r.code).toBe(0);
    const log = readLogs(root)[0]!;
    expect(log.failure).toContain('處理函式逾時（超過 5 秒）');
    expect(JSON.parse(r.stdout).hookSpecificOutput.additionalContext).toBe(noticeFor(root, log));
    console.log(`處理函式卡死時牆鐘耗時 ${r.ms} ms`);
    expect(r.ms).toBeGreaterThan(4000);
    expect(r.ms).toBeLessThan(TIMEOUT_MS);
  });

  it('外殼自身卡住（stdin 未關閉）：watchdog 在 5 秒內輸出失敗通知並寫紀錄', async () => {
    const root = tempDir();
    const r = await runCli(undefined, ['--memory-root', root], { INK_MIST_SESSION_DIR: tempDir() });
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).hookSpecificOutput.additionalContext).toBe(noticeFor(root, readLogs(root)[0]!));
    // 一併記下啟動到外殼載入完成的耗時，才分得出是卡在讀 stdin 還是卡在行程啟動
    expect(readLogs(root)[0]).toMatchObject({
      failure: expect.stringMatching(/外殼逾時（超過 5 秒）：停在讀取 stdin；行程啟動到外殼載入完成花了 \d+ ms/),
    });
    console.log(`watchdog 牆鐘耗時 ${r.ms} ms`);
    expect(r.ms).toBeGreaterThan(4000);
    expect(r.ms).toBeLessThan(TIMEOUT_MS);
  });
});

describe('記憶庫路徑', () => {
  it('--memory-root 優先，其次 INK_MIST_MEMORY_ROOT，都沒有時為 undefined', () => {
    const env = { INK_MIST_MEMORY_ROOT: 'D:/env/m' };
    expect(parseMemoryRoot(['--memory-root', 'D:/save/x'], env)).toBe('D:/save/x');
    expect(parseMemoryRoot([], env)).toBe('D:/env/m');
    expect(parseMemoryRoot(['--memory-root'], env)).toBe('D:/env/m');
    expect(parseMemoryRoot([], {})).toBeUndefined();
    expect(parseMemoryRoot([], { INK_MIST_MEMORY_ROOT: '' })).toBeUndefined();
  });

  it('用環境變數指定記憶庫', async () => {
    const root = tempDir();
    const r = await runCli('not json', [], { INK_MIST_MEMORY_ROOT: root, INK_MIST_SESSION_DIR: tempDir() });
    expect(JSON.parse(r.stdout).hookSpecificOutput.additionalContext).toBe(failureNotice(root));
    expect(readLogs(root)).toHaveLength(1);
  });

  it('沒有設定時輸出「路徑未設定」的失敗通知，exit 0', async () => {
    const r = await runCli(promptInput, [], { INK_MIST_MEMORY_ROOT: '', INK_MIST_SESSION_DIR: tempDir() });
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).hookSpecificOutput).toEqual({
      hookEventName: 'UserPromptSubmit',
      additionalContext: failureNotice(undefined),
    });
  });
});
