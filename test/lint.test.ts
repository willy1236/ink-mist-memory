import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { lintMemory } from '../src/lint/index.js';
import type { Issue } from '../src/memory/types.js';
import { memoryStore, tempDir } from './helpers.js';

const AGENTS =
  '# 共享記憶\n\n## 0. 讀取通則\n- 規則\n\n| 任務類型 | 提示關鍵字 |\n| --- | --- |\n| 部署 | 部署、上線 |\n';

/** 合法的 frontmatter；`extra` 為額外欄位行（需自帶換行）。 */
function fm(name: string, extra = ''): string {
  return `---\nname: ${name}\ndescription: ${name} 的描述\n${extra}version: 2026-11-01T00:00:00Z\n---\n`;
}

function store(files: Record<string, string>): string {
  return memoryStore({ 'AGENTS.md': AGENTS, ...files });
}

function rule(issues: Issue[], id: string): Issue[] {
  return issues.filter((i) => i.rule === id);
}

const ENTRY = '\n- [stated] 一條\n';

describe('lint L1 解析器既有問題', () => {
  it('name-missing：frontmatter 缺 name 為 error', () => {
    const root = store({ 'areas/a.md': `---\ndescription: d\nversion: 2026-11-01T00:00:00Z\n---\n${ENTRY}` });
    const hit = rule(lintMemory(root), 'name-missing');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.level).toBe('error');
    expect(hit[0]!.file).toBe('areas/a.md');
  });

  it('folder-child-fields：資料夾型子檔設了 aliases 或 repos 為 error', () => {
    const root = store({
      'areas/proj/_index.md': `${fm('proj-index')}${ENTRY}`,
      'areas/proj/child.md': `${fm('child', 'aliases: [子別名]\n')}${ENTRY}`,
    });
    const hit = rule(lintMemory(root), 'folder-child-fields');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.level).toBe('error');
    expect(hit[0]!.file).toBe('areas/proj/child.md');
  });

  it('task-heading-unknown：「任務：X」的 X 不在任務類型表為 error', () => {
    const root = store({
      'areas/a.md': `${fm('a')}\n## 任務：不存在的類型\n- [stated] 一條\n\n## 任務：部署\n- [stated] 合法\n`,
    });
    const hit = rule(lintMemory(root), 'task-heading-unknown');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.level).toBe('error');
    expect(hit[0]!.file).toBe('areas/a.md');
    expect(hit[0]!.message).toContain('不存在的類型');
  });
});

describe('lint L2 description-missing', () => {
  it('沒有或為空的 description 報 error，有的不報', () => {
    const root = store({
      'areas/none.md': `---\nname: none\nversion: 2026-11-01T00:00:00Z\n---\n${ENTRY}`,
      'areas/empty.md': `---\nname: empty\ndescription: ""\nversion: 2026-11-01T00:00:00Z\n---\n${ENTRY}`,
      'areas/ok.md': `${fm('ok')}${ENTRY}`,
    });
    const hit = rule(lintMemory(root), 'description-missing');
    expect(hit.map((i) => i.file).sort()).toEqual(['areas/empty.md', 'areas/none.md']);
    expect(hit.every((i) => i.level === 'error')).toBe(true);
  });
});

describe('lint L3 version-invalid', () => {
  it('沒有 version、非 ISO 8601 UTC 報 error；Z 與 .000Z 合法', () => {
    const mk = (n: string, v: string | null) =>
      `---\nname: ${n}\ndescription: d\n${v === null ? '' : `version: "${v}"\n`}---\n${ENTRY}`;
    const root = store({
      'areas/missing.md': mk('m1', null),
      'areas/date-only.md': mk('m2', '2026-11-12'),
      'areas/word.md': mk('m3', '昨天'),
      'areas/ok1.md': mk('m4', '2026-11-12T09:11:30Z'),
      'areas/ok2.md': mk('m5', '2026-11-12T09:11:30.000Z'),
    });
    const hit = rule(lintMemory(root), 'version-invalid');
    expect(hit.map((i) => i.file).sort()).toEqual(['areas/date-only.md', 'areas/missing.md', 'areas/word.md']);
    expect(hit.every((i) => i.level === 'error')).toBe(true);
  });

  it('未加引號的 YAML 時間戳（會被解析成 Date）也合法', () => {
    const root = store({
      'areas/a.md': `---\nname: a\ndescription: d\nversion: 2026-11-12T09:11:30Z\n---\n${ENTRY}`,
      'areas/b.md': `---\nname: b\ndescription: d\nversion: 2026-11-12T09:11:30.000Z\n---\n${ENTRY}`,
    });
    expect(rule(lintMemory(root), 'version-invalid')).toEqual([]);
  });
});

describe('lint L4 aliases-too-many', () => {
  it('超過 8 個報 error，剛好 8 個不報', () => {
    const list = (p: string, n: number) => `aliases: [${Array.from({ length: n }, (_, i) => `${p}${i}號`).join(', ')}]\n`;
    const root = store({
      'areas/nine.md': `${fm('nine', list('別名', 9))}${ENTRY}`,
      'areas/eight.md': `${fm('eight', list('另名', 8))}${ENTRY}`,
    });
    const hit = rule(lintMemory(root), 'aliases-too-many');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.level).toBe('error');
    expect(hit[0]!.file).toBe('areas/nine.md');
    expect(hit[0]!.message).toContain('9');
  });
});

describe('lint L5 name-collision', () => {
  it('A 檔 alias 與 B 檔 name 正規化後相同：一個 error，message 含兩個檔路徑', () => {
    const root = store({
      'areas/a.md': `${fm('alpha', 'aliases: [Shark]\n')}${ENTRY}`,
      'areas/b.md': `${fm('shark')}${ENTRY}`,
    });
    const hit = rule(lintMemory(root), 'name-collision');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.level).toBe('error');
    expect(hit[0]!.message).toContain('areas/a.md');
    expect(hit[0]!.message).toContain('areas/b.md');
  });

  it('全形與大小寫差異也算相同', () => {
    const root = store({
      'areas/a.md': `${fm('alpha', 'aliases: [ＳＨＡＲＫ]\n')}${ENTRY}`,
      'areas/b.md': `${fm('shark')}${ENTRY}`,
    });
    expect(rule(lintMemory(root), 'name-collision')).toHaveLength(1);
  });

  it('同一檔自己的 name 與 alias 相同不報', () => {
    const root = store({ 'areas/a.md': `${fm('shark', 'aliases: [Shark]\n')}${ENTRY}` });
    expect(rule(lintMemory(root), 'name-collision')).toEqual([]);
  });

  it('資料夾型 area 以資料夾名與 _index.md 的 aliases 為單位；子檔 name 不參與', () => {
    const root = store({
      'areas/proj/_index.md': `${fm('idx', 'aliases: [專案P]\n')}${ENTRY}`,
      'areas/proj/child.md': `${fm('shared-name')}${ENTRY}`,
      'areas/other.md': `${fm('shared-name')}${ENTRY}`,
      'areas/clash.md': `${fm('PROJ')}${ENTRY}`,
    });
    const hit = rule(lintMemory(root), 'name-collision');
    // 只有資料夾名 proj 與 clash 檔的 name PROJ 相撞；child 的 shared-name 不算
    expect(hit).toHaveLength(1);
    expect(hit[0]!.message).toContain('areas/clash.md');
    expect(hit[0]!.message).toMatch(/areas\/proj/);
  });
});

describe('lint L6 alias-weak', () => {
  it('過短的 ASCII alias 與常見英文字報 warning，其餘不報', () => {
    const aliases = ['SSO', 'IdP', 'app', 'server', 'shark', 'Mindustry', '析域', 'skill庫'];
    const root = store({ 'areas/w.md': `${fm('weakfile', `aliases: [${aliases.join(', ')}]\n`)}${ENTRY}` });
    const hit = rule(lintMemory(root), 'alias-weak');
    expect(hit).toHaveLength(4);
    expect(hit.every((i) => i.level === 'warning' && i.file === 'areas/w.md')).toBe(true);
    for (const a of ['SSO', 'IdP', 'app', 'server']) {
      expect(hit.filter((i) => i.message.includes(a))).toHaveLength(1);
    }
    for (const a of ['shark', 'Mindustry', '析域', 'skill庫']) {
      expect(hit.some((i) => i.message.includes(a))).toBe(false);
    }
  });

  it('name 本身短不報（只檢查 alias）', () => {
    const root = store({ 'areas/w.md': `${fm('app')}${ENTRY}` });
    expect(rule(lintMemory(root), 'alias-weak')).toEqual([]);
  });
});

describe('lint L7 repos', () => {
  let existing = '';
  beforeEach(() => {
    existing = tempDir('imm-repo-').replaceAll('\\', '/');
  });

  it('repos-missing：路徑不存在為 error，存在的不報', () => {
    const missing = `${existing}/不存在的資料夾`;
    const root = store({ 'areas/r.md': `${fm('r', `repos: ["${existing}", "${missing}"]\n`)}${ENTRY}` });
    const hit = rule(lintMemory(root), 'repos-missing');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.level).toBe('error');
    expect(hit[0]!.file).toBe('areas/r.md');
    expect(hit[0]!.message).toContain('不存在的資料夾');
  });

  it('repos-backslash：路徑含反斜線為 error', () => {
    const root = store({ 'areas/r.md': `${fm('r', `repos: ['C:\\foo\\bar', "${existing}"]\n`)}${ENTRY}` });
    const hit = rule(lintMemory(root), 'repos-backslash');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.level).toBe('error');
    expect(hit[0]!.file).toBe('areas/r.md');
  });

  it('路徑存在且無反斜線時兩條都不報', () => {
    const root = store({ 'areas/r.md': `${fm('r', `repos: ["${existing}"]\n`)}${ENTRY}` });
    const issues = lintMemory(root);
    expect(rule(issues, 'repos-missing')).toEqual([]);
    expect(rule(issues, 'repos-backslash')).toEqual([]);
  });
});

describe('lint L8 index-sync', () => {
  const idx = (links: string[]) => `${fm('idx')}\n${links.map((l) => `- [ref] [[${l}]]`).join('\n')}\n`;

  it('子檔存在但沒被連結：報一條，file 為 _index.md，message 含子檔名', () => {
    const root = store({
      'areas/proj/_index.md': idx(['areas/proj/a']),
      'areas/proj/a.md': `${fm('a')}${ENTRY}`,
      'areas/proj/b.md': `${fm('b')}${ENTRY}`,
    });
    const hit = rule(lintMemory(root), 'index-sync');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.level).toBe('error');
    expect(hit[0]!.file).toBe('areas/proj/_index.md');
    expect(hit[0]!.message).toContain('b');
  });

  it('連結到不存在的子檔：報一條', () => {
    const root = store({
      'areas/proj/_index.md': idx(['areas/proj/a', 'areas/proj/ghost']),
      'areas/proj/a.md': `${fm('a')}${ENTRY}`,
    });
    const hit = rule(lintMemory(root), 'index-sync');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.file).toBe('areas/proj/_index.md');
    expect(hit[0]!.message).toContain('ghost');
  });

  it('全部對上時不報', () => {
    const root = store({
      'areas/proj/_index.md': idx(['areas/proj/a', 'areas/proj/b']),
      'areas/proj/a.md': `${fm('a')}${ENTRY}`,
      'areas/proj/b.md': `${fm('b')}${ENTRY}`,
    });
    expect(rule(lintMemory(root), 'index-sync')).toEqual([]);
  });
});

describe('lint L9 entries-over-limit', () => {
  const entries = (n: number, tag: string) =>
    Array.from({ length: n }, (_, i) => `- [stated] ${tag}${i}`).join('\n') + '\n';

  it('一般檔超過 30 條報 warning，剛好 30 不報', () => {
    const root = store({
      'areas/big.md': `${fm('big')}\n${entries(31, '條')}`,
      'areas/edge.md': `${fm('edge')}\n${entries(30, '條')}`,
    });
    const hit = rule(lintMemory(root), 'entries-over-limit');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.level).toBe('warning');
    expect(hit[0]!.file).toBe('areas/big.md');
    expect(hit[0]!.message).toContain('31');
  });

  it('資料夾型 area 所有檔（含 _index.md）總和超過 30 報，剛好 30 不報；file 為 areas/<folder>/', () => {
    const root = store({
      'areas/proj/_index.md': `${fm('idx')}\n${entries(10, '甲')}`,
      'areas/proj/a.md': `${fm('a')}\n${entries(11, '乙')}`,
      'areas/proj/b.md': `${fm('b')}\n${entries(10, '丙')}`,
      'areas/fit/_index.md': `${fm('fidx')}\n${entries(10, '丁')}`,
      'areas/fit/a.md': `${fm('fa')}\n${entries(10, '戊')}`,
      'areas/fit/b.md': `${fm('fb')}\n${entries(10, '己')}`,
    });
    const hit = rule(lintMemory(root), 'entries-over-limit');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.level).toBe('warning');
    expect(hit[0]!.file).toBe('areas/proj/');
  });
});

describe('lint L10 time-narration', () => {
  const body = (n: string, line: string) => `${fm(n)}\n- [stated] ${line}\n`;

  it('曾經、自…起、原本…現/改 報 warning，file 為所在檔', () => {
    const root = store({
      'areas/p1.md': body('p1', '曾經用過 Redis 當 cache'),
      'areas/p2.md': body('p2', '自 11 月起改用 pnpm'),
      'areas/p3.md': body('p3', '原本用 A，現改為 B'),
      'areas/p4.md': body('p4', '原本跑在 NAS，後來改放雲端'),
    });
    const hit = rule(lintMemory(root), 'time-narration');
    expect(hit.every((i) => i.level === 'warning')).toBe(true);
    expect([...new Set(hit.map((i) => i.file))].sort()).toEqual([
      'areas/p1.md',
      'areas/p2.md',
      'areas/p3.md',
      'areas/p4.md',
    ]);
  });

  it('不報：自動化、早上起床、單獨的原本、自與起之間有標點', () => {
    const root = store({
      'areas/n1.md': body('n1', '自動化每天跑'),
      'areas/n2.md': body('n2', '早上起床後先看信'),
      'areas/n3.md': body('n3', '原本的設定很重要'),
      'areas/n4.md': body('n4', '自己做，然後起飛'),
    });
    expect(rule(lintMemory(root), 'time-narration')).toEqual([]);
  });
});

describe('lint L11 乾淨記憶庫', () => {
  it('合法記憶庫回傳空陣列', () => {
    const root = store({
      'profile.md': `${fm('profile', 'aliases: [個人檔案]\n')}\n- [stated] 住在台北\n`,
      'areas/shark.md': `${fm('shark', 'aliases: [鯊魚專案]\n')}\n## 任務：部署\n- [stated] 用 docker 部署\n`,
      'areas/proj/_index.md': `${fm('idx', 'aliases: [專案甲]\n')}\n- [ref] [[areas/proj/a]]\n`,
      'areas/proj/a.md': `${fm('a')}${ENTRY}`,
    });
    expect(lintMemory(root)).toEqual([]);
  });
});

describe('lint CLI（dist/lint.js）', () => {
  const LINT = path.resolve('dist/lint.js');
  const run = (args: string[]) => spawnSync(process.execPath, [LINT, ...args], { encoding: 'utf8' });

  const cleanRoot = () => store({ 'areas/a.md': `${fm('alpha')}${ENTRY}` });
  const errorRoot = () => store({ 'areas/a.md': `---\ndescription: d\nversion: 2026-11-01T00:00:00Z\n---\n${ENTRY}` });
  const warningRoot = () => store({ 'areas/a.md': `${fm('alpha', 'aliases: [app]\n')}${ENTRY}` });

  it('C1：有 error 時 exit 1，stdout 每個問題一行含 level、rule、file', () => {
    const r = run(['--memory-root', errorRoot()]);
    expect(r.status).toBe(1);
    const lines = r.stdout.split('\n').filter((l) => l.trim() !== '');
    const line = lines.find((l) => l.includes('name-missing'));
    expect(line).toBeDefined();
    expect(line).toContain('error');
    expect(line).toContain('areas/a.md');
  });

  it('C1：只有 warning 時 exit 0，stdout 仍列出', () => {
    const r = run(['--memory-root', warningRoot()]);
    expect(r.status).toBe(0);
    const line = r.stdout.split('\n').find((l) => l.includes('alias-weak'));
    expect(line).toBeDefined();
    expect(line).toContain('warning');
    expect(line).toContain('areas/a.md');
  });

  it('C1：沒問題時 exit 0', () => {
    expect(run(['--memory-root', cleanRoot()]).status).toBe(0);
  });

  it('C2：--json 時 stdout 是 Issue[] 的 JSON', () => {
    const root = errorRoot();
    const r = run(['--memory-root', root, '--json']);
    expect(r.status).toBe(1);
    const parsed = JSON.parse(r.stdout) as Issue[];
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed).toEqual(lintMemory(root));
    expect(parsed.some((i) => i.rule === 'name-missing' && i.level === 'error' && i.file === 'areas/a.md')).toBe(true);
  });

  it('C2：沒問題時 --json 輸出空陣列', () => {
    const r = run(['--memory-root', cleanRoot(), '--json']);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual([]);
  });

  it('C3：沒給 --memory-root：exit 2，stderr 有說明', () => {
    const r = run([]);
    expect(r.status).toBe(2);
    expect(r.stderr.trim()).not.toBe('');
  });

  it('C3：路徑不存在：exit 2，stderr 有說明', () => {
    const missing = path.join(tempDir(), 'nope');
    expect(fs.existsSync(missing)).toBe(false);
    const r = run(['--memory-root', missing]);
    expect(r.status).toBe(2);
    expect(r.stderr.trim()).not.toBe('');
  });
});
