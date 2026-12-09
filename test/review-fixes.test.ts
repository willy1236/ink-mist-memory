import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { lintMemory } from '../src/lint/index.js';
import { NAME_NOISE_NOTE } from '../src/match/signals/name.js';
import { buildReport } from '../src/report/index.js';
import { memoryStore } from './helpers.js';

const AGENTS = '# 共享記憶\n\n## 0. 讀取通則\n- 規則\n\n| 任務類型 | 提示關鍵字 |\n| --- | --- |\n| 部署 | 部署 |\n';
const fm = (name: string) => `---\nname: ${name}\ndescription: ${name} 的描述\nversion: 2026-11-01T00:00:00Z\n---\n`;
const log = (prompts: string[], notes: string[][] = []) =>
  prompts
    .map((prompt, i) =>
      JSON.stringify({ time: '2026-12-01T10:00:00.000Z', event: 'UserPromptSubmit', session_id: 's', cwd: 'D:/x', prompt, entries: [], index: false, notes: notes[i] ?? [], duration_ms: 100 }),
    )
    .join('\n');

describe('審查修正：報告', () => {
  it('開頭裡每次不同的引號內容歸成同一組漏網格式', () => {
    const root = memoryStore({
      'AGENTS.md': AGENTS,
      'topics/foo.md': `${fm('foo')}\n- [stated] foo 一\n`,
      '_injection-log/2026-12-01.jsonl': log(['Build "alpha" failed for foo', 'Build "beta" failed for foo']),
    });
    const report = buildReport(root, 7);
    expect(report).toMatch(/Build "…" failed for foo[^\n]*\b2\b/);
  });

  it('名稱雜訊的計數與 name 訊號共用同一個字樣', () => {
    const root = memoryStore({
      'AGENTS.md': AGENTS,
      '_injection-log/2026-12-01.jsonl': log(['a', 'b'], [[`訊號 name：命中 3 個，${NAME_NOISE_NOTE}`], []]),
    });
    expect(buildReport(root, 7)).toMatch(/雜訊[^\n]*\b1\b/);
  });

  it('有 _injection-log 但 0 筆紀錄時，異常列出沒有紀錄', () => {
    const root = memoryStore({ 'AGENTS.md': AGENTS });
    const abnormal = buildReport(root, 7).split('## 注入健康')[0]!;
    expect(abnormal).toContain('無注入紀錄');
  });

  it('CLI：記憶庫路徑不存在時 exit 2', () => {
    const r = spawnSync(process.execPath, [path.resolve('dist/report.js'), '--memory-root', 'D:/nonexistent_ink_mist_xyz'], { encoding: 'utf8' });
    expect(r.status).toBe(2);
  });
});

describe('審查修正：time-narration', () => {
  it('「自己」「自動」開頭的詞不算「自…起」', () => {
    const root = memoryStore({
      'AGENTS.md': AGENTS,
      'topics/a.md': `${fm('a')}\n- [stated] 使用者偏好自己和家人一起旅行\n- [stated] 自動備份起始於每晚\n`,
    });
    expect(lintMemory(root).filter((i) => i.rule === 'time-narration')).toEqual([]);
  });
});
