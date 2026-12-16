import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { lintMemory } from '../src/lint/index.js';
import { loadMemory, type Issue } from '../src/memory/index.js';
import { memoryStore, runCli, tempDir } from './helpers.js';

const AGENTS =
  '# 共享記憶\n\n## 0. 讀取通則\n- 規則\n\n| 任務類型 | 提示關鍵字 |\n| --- | --- |\n| 部署 | 部署、上線 |\n';
const REPO = 'D:/github/proj';
const FILE = 'areas/proj.md';

/** 記憶庫只有一個記憶檔；frontmatter 佔第 1–6 行，`body` 第一行是原檔第 7 行。 */
function store(body: string[]): string {
  const fm = `---\nname: proj\ndescription: proj 的描述\nrepos: [${REPO}]\nversion: 2026-11-01T00:00:00Z\n---\n`;
  // repos 指向的假路徑不存在，lint 的 repos-missing 與本檔無關，斷言時用 withoutRepos 濾掉
  return memoryStore({ 'AGENTS.md': AGENTS, [FILE]: `${fm}${body.join('\n')}\n` });
}

const withoutRepos = (issues: Issue[]) => issues.filter((i) => i.rule !== 'repos-missing');
const entryTexts = (root: string) => loadMemory(root).files[0]!.entries.map((e) => e.text);
/** message 裡出現獨立的行號 `n`（不是其他數字的一部分）。 */
const lineNo = (n: number) => new RegExp(`(?<!\\d)${n}(?!\\d)`);

async function inject(root: string): Promise<string> {
  const input = JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: REPO, prompt: '幫我看一下' });
  const r = await runCli(input, ['--memory-root', root], { INK_MIST_SESSION_DIR: tempDir() });
  expect(r.code).toBe(0);
  return JSON.parse(r.stdout).hookSpecificOutput.additionalContext as string;
}

const RULE_WITH_WHY = [
  '- [stated] 測試跑太久要介入',
  '  - [why] 防模型乾等背景任務；模型會自己檢查中途輸出時可拿掉',
];

/** 各種列表符號的頂層 [why]，穿插在一般條目之間；行號依序為原檔第 8–12 行。 */
const TOP_LEVEL_WHY = [
  '- [stated] 前一條',
  '- [why] 甲原因',
  '* [why] 乙原因',
  '+ [why] 丙原因',
  '1. [why] 丁原因',
  '2) [why] 戊原因',
  '- [stated] 後一條',
];

describe('[why] 子項', () => {
  it('given 條目底下有 [why] 子項，when 解析，then 父子是同一條目', () => {
    expect(entryTexts(store(RULE_WITH_WHY))).toEqual([RULE_WITH_WHY.join('\n')]);
  });

  it('given 條目底下有 [why] 子項，when UserPromptSubmit 注入，then 父子一起出現', async () => {
    expect(await inject(store(RULE_WITH_WHY))).toContain(`[${FILE}]\n${RULE_WITH_WHY.join('\n')}`);
  });

  it('given [why] 在子項或更深層，when lint，then 不報任何問題', () => {
    const root = store([
      ...RULE_WITH_WHY,
      '- [stated] 深層巢狀',
      '  - 補充',
      '    * [why] 第二層原因',
      '      1. [why] 第三層原因',
      '- 無標籤父項',
      '  - [why] 無標籤父項下的原因',
    ]);
    expect(withoutRepos(lintMemory(root))).toEqual([]);
  });

  it('given 既有條目沒有 [why]，when lint，then 不報任何問題', () => {
    const root = store(['- [stated] 不要直接推到 main', '- [inferred] 改設定前先備份', '- [ref] https://example.com']);
    expect(withoutRepos(lintMemory(root))).toEqual([]);
  });
});

describe('頂層 [why]', () => {
  it('given 頂層 [why]（任何列表符號），when 解析，then 不是條目、也不併進前一條', () => {
    expect(entryTexts(store(TOP_LEVEL_WHY))).toEqual(['- [stated] 前一條', '- [stated] 後一條']);
  });

  it('given 頂層 [why]，when UserPromptSubmit 注入，then 不出現在輸出', async () => {
    const out = await inject(store(TOP_LEVEL_WHY));
    expect(out).toContain('前一條');
    expect(out).toContain('後一條');
    expect(out).not.toContain('[why]');
    expect(out).not.toContain('原因');
  });

  it('given 頂層 [why]（任何列表符號），when 解析，then 每一處回報一個帶原檔行號的 why-top-level error', () => {
    const issues = loadMemory(store(TOP_LEVEL_WHY)).issues.filter((i) => i.rule === 'why-top-level');
    expect(issues).toHaveLength(5);
    issues.forEach((i, n) => {
      expect(i).toMatchObject({ level: 'error', file: FILE });
      expect(i.message).toMatch(lineNo(8 + n));
    });
  });

  // 頂層 [why] 在原檔第 21 行
  const AT_LINE_21 = [...Array.from({ length: 14 }, (_, i) => `- [stated] 條目${'甲'.repeat(i + 1)}`), '- [why] 放錯層的原因'];

  it('given 頂層 [why]，when lintMemory，then 回報一次 why-top-level', () => {
    const hit = lintMemory(store(AT_LINE_21)).filter((i) => i.rule === 'why-top-level');
    expect(hit).toEqual([
      { rule: 'why-top-level', level: 'error', file: FILE, message: expect.stringMatching(lineNo(21)) },
    ]);
  });

  it('given 頂層 [why]，when 跑 lint CLI，then exit 1 並列出 error、why-top-level、檔案與行號', () => {
    const r = spawnSync(process.execPath, [path.resolve('dist/lint.js'), '--memory-root', store(AT_LINE_21)], {
      encoding: 'utf8',
    });
    const line = r.stdout.split('\n').find((l) => l.includes('why-top-level'));
    expect(line).toBeDefined();
    expect(line).toMatch(/^error\s/);
    expect(line).toContain(FILE);
    expect(line).toMatch(lineNo(21));
    expect(r.status).toBe(1);
  });
});
