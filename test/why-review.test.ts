import { describe, expect, it } from 'vitest';
import { lintMemory } from '../src/lint/index.js';
import { memoryStore, readLogs, runCli, tempDir } from './helpers.js';

const AGENTS = '# m\n\n## 0. 讀取通則\n- r\n\n| 任務類型 | 提示關鍵字 |\n|---|---|\n| 部署 | 部署 |\n';
const fm = '---\nname: demo\ndescription: demo\nversion: 2026-11-01T00:00:00Z\n---\n';

describe('[why] 審查發現', () => {
  it('必載檔的頂層 [why] 由 lint 報 why-top-level，子項不報', () => {
    const root = memoryStore({
      'AGENTS.md': AGENTS,
      'conduct.md': `${fm}- [stated] r\n  - [why] 子項\n- [why] 頂層\n`,
      'preferences.md': '- [why] 沒有 frontmatter\n',
    });
    const hit = lintMemory(root).filter((i) => i.rule === 'why-top-level');
    expect(hit.map((i) => [i.file, i.level])).toEqual([
      ['preferences.md', 'error'],
      ['conduct.md', 'error'],
    ]);
    expect(hit[0]!.message).toContain('第 1 行');
    expect(hit[1]!.message).toContain('第 8 行');
  });

  it('[why] 的原因文字不觸發 time-narration', () => {
    const root = memoryStore({
      'AGENTS.md': AGENTS,
      'areas/demo.md': `${fm}- [stated] r\n  - [why] 防模型乾等；\n    模型曾經這樣\n  - [why] 曾經\n`,
    });
    expect(lintMemory(root).filter((i) => i.rule === 'time-narration')).toEqual([]);
  });

  it('頂層 [why] 寫進注入紀錄', async () => {
    const root = memoryStore({ 'AGENTS.md': AGENTS, 'areas/demo.md': `${fm}- [why] 頂層\n` });
    const input = JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: root, prompt: 'demo' });
    await runCli(input, ['--memory-root', root], { INK_MIST_SESSION_DIR: tempDir() });
    expect(JSON.stringify(readLogs(root))).toContain('[why] 是頂層項目');
  });
});
