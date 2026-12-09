import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildReport } from '../src/report/index.js';
import { memoryStore } from './helpers.js';

const AGENTS = '# 共享記憶\n\n## 0. 讀取通則\n- 規則\n\n| 任務類型 | 提示關鍵字 |\n| --- | --- |\n| 部署 | 部署 |\n';
const fm = (name: string, extra = '') =>
  `---\nname: ${name}\ndescription: ${name} 的描述\n${extra}version: 2026-11-01T00:00:00Z\n---\n`;

const MEMORY_FILES: Record<string, string> = {
  'AGENTS.md': AGENTS,
  'areas/shark.md': `${fm('shark')}\n- [stated] shark 一\n`,
  'areas/other.md': `${fm('otherproj')}\n- [stated] other 一\n`,
};

interface Rec {
  time?: string;
  event?: 'SessionStart' | 'UserPromptSubmit';
  prompt?: string;
  entries?: { id: string; file: string; signal: string }[];
  notes?: string[];
  failure?: string;
  duration_ms?: number;
}

function rec(r: Rec = {}): Record<string, unknown> {
  return {
    time: r.time ?? '2026-12-01T10:00:00.000Z',
    event: r.event ?? 'UserPromptSubmit',
    session_id: 's1',
    cwd: 'D:/elsewhere',
    ...(r.prompt !== undefined ? { prompt: r.prompt } : {}),
    entries: r.entries ?? [],
    index: false,
    notes: r.notes ?? [],
    ...(r.failure !== undefined ? { failure: r.failure } : {}),
    duration_ms: r.duration_ms ?? 100,
    ...(r.failure === undefined
      ? { timing: { worker_called_ms: 1, worker_online_ms: 5, module_loaded_ms: 10, handler_done_ms: r.duration_ms ?? 100 } }
      : {}),
  };
}

const jsonl = (recs: Record<string, unknown>[]) => recs.map((r) => JSON.stringify(r)).join('\n') + '\n';

/** logs：日期 → 紀錄（或原始字串）。 */
function makeRoot(logs: Record<string, Record<string, unknown>[] | string>, files = MEMORY_FILES): string {
  const out = { ...files };
  for (const [date, v] of Object.entries(logs)) {
    out[`_injection-log/${date}.jsonl`] = typeof v === 'string' ? v : jsonl(v);
  }
  return memoryStore(out);
}

/** 取 `## 標題` 到下一個二級標題之間的內容。 */
function section(report: string, title: string): string {
  const parts = report.split(/^## /m).slice(1);
  const hit = parts.find((p) => p.startsWith(title));
  expect(hit, `找不到區段 ${title}`).toBeDefined();
  return hit!;
}

const many = (n: number, f: (i: number) => Rec) => Array.from({ length: n }, (_, i) => rec(f(i)));

describe('report R1 結構', () => {
  it('含四個二級標題且依序出現', () => {
    const report = buildReport(makeRoot({ '2026-12-01': [rec()] }), 7);
    const idx = ['## 異常', '## 注入健康', '## 注入量', '## 漏網格式'].map((h) => report.indexOf(h));
    expect(idx.every((i) => i >= 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
  });
});

describe('report R2 days 範圍', () => {
  it('只看依檔名排序的最近 days 個檔，更早的不計', () => {
    const root = makeRoot({
      '2026-12-01': many(7, () => ({ failure: '舊的失敗（x）', duration_ms: 100 })),
      '2026-12-02': many(3, () => ({})),
      '2026-12-03': many(4, () => ({})),
    });
    const health = section(buildReport(root, 2), '注入健康');
    expect(health).toMatch(/\b7\b/); // 2 個檔共 7 筆
    expect(health).not.toContain('舊的失敗');
    expect(health).toMatch(/失敗[^\n]*\b0\b/);
    const all = section(buildReport(root, 3), '注入健康');
    expect(all).toContain('舊的失敗');
    expect(all).toMatch(/\b14\b/);
  });
});

describe('report R3 注入健康', () => {
  it('100 筆中 2 筆失敗：顯示 2、100、2.0%，失敗依第一個「（」或「：」前分類', () => {
    const recs = [
      ...many(60, () => ({ duration_ms: 120 })),
      ...many(38, () => ({ duration_ms: 2000 })),
      rec({ failure: '處理函式逾時（超過 800 ms）', duration_ms: 9999 }),
      rec({ failure: '外殼逾時：stdin 沒關閉', duration_ms: 9999 }),
    ];
    const health = section(buildReport(makeRoot({ '2026-12-01': recs }), 7), '注入健康');
    expect(health).toContain('100');
    expect(health).toContain('2.0%');
    expect(health).toMatch(/\b2\b/);
    expect(health).toMatch(/處理函式逾時[^\n]*\b1\b/);
    expect(health).toMatch(/外殼逾時[^\n]*\b1\b/);
    expect(health).not.toContain('超過 800 ms'); // 只用分類鍵，不列完整原因
  });

  it('同一分類的失敗合併計數', () => {
    const recs = [
      ...many(5, () => ({})),
      rec({ failure: '處理函式逾時（a）' }),
      rec({ failure: '處理函式逾時（b）' }),
      rec({ failure: '外殼逾時：c' }),
    ];
    const health = section(buildReport(makeRoot({ '2026-12-01': recs }), 7), '注入健康');
    expect(health).toMatch(/處理函式逾時[^\n]*\b2\b/);
    expect(health).toMatch(/外殼逾時[^\n]*\b1\b/);
  });

  it('成功呼叫的 duration_ms p50 與 p95 出現在報告中，失敗的不計入', () => {
    const recs = [
      ...many(60, () => ({ duration_ms: 120 })),
      ...many(38, () => ({ duration_ms: 2000 })),
      rec({ failure: '外殼逾時：x', duration_ms: 9999 }),
      rec({ failure: '外殼逾時：y', duration_ms: 9999 }),
    ];
    const health = section(buildReport(makeRoot({ '2026-12-01': recs }), 7), '注入健康');
    expect(health).toMatch(/p50[^\n]*\b120\b/i);
    expect(health).toMatch(/p95[^\n]*\b2000\b/i);
    expect(health).not.toContain('9999');
  });
});

describe('report R4 注入量', () => {
  it('UserPromptSubmit 筆數、有注入條目的筆數、雜訊筆數與最多被注入的檔案', () => {
    const e = (file: string, i: number) => ({ id: `${file}#${i}`, file, signal: 'name' });
    const noise = '命中 3 個檔案或資料夾，超過 2 個，視為雜訊不注入：a、b、c';
    const recs = [
      rec({ event: 'SessionStart' }),
      rec({ entries: [1, 2, 3, 4, 5].map((i) => e('areas/a.md', i)) }),
      rec({ entries: [1, 2, 3, 4].map((i) => e('areas/b.md', i)) }),
      rec({ entries: [1, 2, 3].map((i) => e('areas/c.md', i)) }),
      rec({ entries: [e('areas/d.md', 1)] }),
      rec({ notes: [noise] }),
      rec({ notes: [noise] }),
    ];
    const volume = section(buildReport(makeRoot({ '2026-12-01': recs }), 7), '注入量');
    expect(volume).toMatch(/UserPromptSubmit[^\n]*\b6\b/); // 6 筆提示事件
    expect(volume).toMatch(/\b4\b/); // 其中 4 筆有注入
    expect(volume).toMatch(/雜訊[^\n]*\b2\b/);
    expect(volume).toMatch(/areas\/a\.md[^\n]*\b5\b/);
    expect(volume).toMatch(/areas\/b\.md[^\n]*\b4\b/);
    expect(volume).toMatch(/areas\/c\.md[^\n]*\b3\b/);
    // 排名：a 在 b 前、b 在 c 前
    expect(volume.indexOf('areas/a.md')).toBeLessThan(volume.indexOf('areas/b.md'));
    expect(volume.indexOf('areas/b.md')).toBeLessThan(volume.indexOf('areas/c.md'));
  });
});

describe('report R5 異常', () => {
  it('失敗率 > 1% 列「失敗率」；p95 > 1500 列「p95」', () => {
    const slow = many(98, () => ({ duration_ms: 2000 }));
    const bad = [rec({ failure: '外殼逾時：x' }), rec({ failure: '外殼逾時：y' })];
    const abnormal = section(buildReport(makeRoot({ '2026-12-01': [...slow, ...bad] }), 7), '異常');
    expect(abnormal).toContain('失敗率');
    expect(abnormal).toContain('p95');
    expect(abnormal).not.toMatch(/^\s*無\s*$/);
  });

  it('失敗率 ≤ 1% 且 p95 ≤ 1500 且無漏網格式：內容為「無」', () => {
    const recs = [...many(99, () => ({ duration_ms: 50 })), rec({ failure: '外殼逾時：x', duration_ms: 9999 })];
    const abnormal = section(buildReport(makeRoot({ '2026-12-01': recs }), 7), '異常');
    expect(abnormal).toContain('無');
    expect(abnormal).not.toContain('失敗率');
    expect(abnormal).not.toContain('p95');
    expect(abnormal).not.toContain('漏網');
  });

  it('漏網格式有任何一組時列「漏網」', () => {
    const recs = [rec({ prompt: 'shark 第1次回報格式' }), rec({ prompt: 'shark 第2次回報格式' })];
    const abnormal = section(buildReport(makeRoot({ '2026-12-01': recs }), 7), '異常');
    expect(abnormal).toContain('漏網');
  });
});

describe('report R6 漏網格式', () => {
  it('仍靠名稱命中且開頭（去數字後）相同、出現 ≥ 2 次的列出開頭與次數；只 1 次的不列', () => {
    const recs = [
      rec({ prompt: 'shark 第1次回報格式\n其他內容 A' }),
      rec({ prompt: 'shark 第22次回報格式\n其他內容 B' }),
      rec({ prompt: 'shark 第3次回報格式\n其他內容 C' }),
      rec({ prompt: 'shark 只出現一次的開頭' }),
      rec({ prompt: '無關鍵字的訊息 第1次' }),
      rec({ prompt: '無關鍵字的訊息 第2次' }),
    ];
    const leaks = section(buildReport(makeRoot({ '2026-12-01': recs }), 7), '漏網格式');
    expect(leaks).toContain('shark 第次回報格式');
    expect(leaks).toMatch(/shark 第次回報格式[^\n]*\b3\b/);
    expect(leaks).not.toContain('只出現一次的開頭');
    expect(leaks).not.toContain('無關鍵字的訊息');
  });

  it('已被 matchText 去掉的機器訊息不算漏網', () => {
    const recs = [
      rec({ prompt: '[Orca: status 1]\nshark 在這裡' }),
      rec({ prompt: '[Orca: status 2]\nshark 在這裡' }),
    ];
    const report = buildReport(makeRoot({ '2026-12-01': recs }), 7);
    expect(section(report, '漏網格式')).not.toContain('Orca: status');
    expect(section(report, '異常')).not.toContain('漏網');
  });
});

describe('report R7／R8 容錯', () => {
  it('R7：壞掉的 JSON 行（最後一行只寫一半）略過，不丟例外', () => {
    const good = jsonl([rec(), rec(), rec()]);
    const root = makeRoot({ '2026-12-01': `${good}{"time":"2026-12-01T10:00:00.000Z","event":"UserProm` });
    const report = buildReport(root, 7);
    expect(section(report, '注入健康')).toMatch(/\b3\b/);
  });

  it('R7：中間夾一行垃圾也略過', () => {
    const root = makeRoot({ '2026-12-01': `${JSON.stringify(rec())}\nnot json\n${JSON.stringify(rec())}\n` });
    expect(() => buildReport(root, 7)).not.toThrow();
    expect(section(buildReport(root, 7), '注入健康')).toMatch(/\b2\b/);
  });

  it('R8：沒有任何紀錄檔（含沒有 _injection-log 資料夾）不丟例外，各節顯示 0 或「無」', () => {
    const report = buildReport(makeRoot({}), 7);
    for (const t of ['異常', '注入健康', '注入量', '漏網格式']) {
      expect(section(report, t)).toMatch(/0|無/);
    }
    expect(section(report, '異常')).toContain('無');
    expect(section(report, '漏網格式')).toContain('無');
  });

  it('R8：_injection-log 資料夾存在但是空的也不丟例外', () => {
    const root = makeRoot({});
    fs.mkdirSync(path.join(root, '_injection-log'));
    expect(() => buildReport(root, 7)).not.toThrow();
  });
});

describe('report CLI（dist/report.js）', () => {
  const REPORT = path.resolve('dist/report.js');
  const run = (args: string[]) => spawnSync(process.execPath, [REPORT, ...args], { encoding: 'utf8' });

  it('P1：stdout 為 buildReport 的結果、exit 0；預設 7 天', () => {
    const root = makeRoot({ '2026-12-01': [rec(), rec()] });
    const r = run(['--memory-root', root]);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(buildReport(root, 7).trim());
  });

  it('P1：--days N 生效', () => {
    const root = makeRoot({ '2026-12-01': [rec(), rec()], '2026-12-02': [rec()] });
    const r = run(['--memory-root', root, '--days', '1']);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(buildReport(root, 1).trim());
  });

  it.each(['0', '-1', 'abc', '1.5', ''])('P2：--days %j 不是正整數：exit 2', (d) => {
    const root = makeRoot({ '2026-12-01': [rec()] });
    expect(run(['--memory-root', root, '--days', d]).status).toBe(2);
  });

  it('P2：缺 --memory-root：exit 2', () => {
    expect(run([]).status).toBe(2);
    expect(run(['--days', '3']).status).toBe(2);
  });
});
