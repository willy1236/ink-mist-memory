import { describe, expect, it } from 'vitest';
import { antigravity, findPlatform } from '../src/platforms/index.js';
import { failureNotice } from '../src/shell/notice.js';
import { memoryStore, readLogs, runCli, tempDir } from './helpers.js';

const common = { conversationId: 'c1', workspacePaths: ['D:/work/my-app'], cwd: 'D:/work/my-app', lastUserInput: '查看專案慣例' };
const pre = { ...common, hookEventName: 'PreInvocation', invocationNum: 0 };
const store = () => memoryStore({
  'AGENTS.md': '# 共享記憶\n\n## 讀取通則\n\n通則\n',
  'preferences.md': '偏好全文\n',
  'conduct.md': '紀律全文\n',
  'areas/my-app.md': '---\nname: my-app\ndescription: 專案慣例\nrepos: [D:/work/my-app]\n---\n\n- [stated] 保留完整測試資料\n',
});
const text = (stdout: string) => {
  const output = JSON.parse(stdout);
  // 輸出以嚴格的 protojson 解析，不能有多餘欄位
  expect(Object.keys(output)).toEqual(['injectSteps']);
  return output.injectSteps[0].systemMessage.systemMessage as string;
};

describe('antigravity 轉接層', () => {
  it('事件與欄位對應到核心格式', () => {
    expect(findPlatform('antigravity')).toBe(antigravity);
    expect(antigravity.readInput(pre)).toEqual({
      event: 'prompt-submit', nativeEvent: 'PreInvocation', sessionId: 'c1', cwd: 'D:/work/my-app', prompt: '查看專案慣例',
    });
    expect(antigravity.readInput({ ...common, hookEventName: 'SessionStart' })).toEqual({
      event: 'session-start', nativeEvent: 'SessionStart', sessionId: 'c1', cwd: 'D:/work/my-app',
    });
    expect(antigravity.readInput({})).toEqual({ sessionId: '', cwd: '' });
  });

  it('缺 invocationNum 視為回合開始，之後的呼叫忽略；缺 cwd 時用工作區路徑', () => {
    expect(antigravity.readInput({ ...pre, invocationNum: undefined }).ignore).toBeUndefined();
    expect(antigravity.readInput({ ...pre, invocationNum: 1 }).ignore).toBe(true);
    expect(antigravity.readInput({ ...pre, cwd: undefined }).cwd).toBe('D:/work/my-app');
  });

  it('注入必載內容與相關記憶；重複提示與後續呼叫輸出空物件', async () => {
    const root = store();
    const env = { INK_MIST_SESSION_DIR: tempDir(), INK_MIST_CACHE_DIR: tempDir() };
    const run = (input: object) => runCli(JSON.stringify(input), ['--platform', 'antigravity', '--memory-root', root], env);
    expect(text((await run({ ...common, hookEventName: 'SessionStart' })).stdout)).toContain('偏好全文');
    expect(text((await run(pre)).stdout)).toContain('- [stated] 保留完整測試資料');
    expect((await run({ ...pre, invocationNum: 1 })).stdout).toBe('{}');
    expect(readLogs(root)).toHaveLength(2);
    expect((await run(pre)).stdout).toBe('{}');
  });

  it('輸入壞掉時以同樣格式輸出失敗通知', async () => {
    const root = store();
    const r = await runCli('not json', ['--platform', 'antigravity', '--memory-root', root]);
    expect(text(r.stdout)).toBe(failureNotice(root));
  });
});
