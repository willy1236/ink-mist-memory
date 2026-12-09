import { describe, expect, it } from 'vitest';
import { runPipeline } from '../src/match/pipeline.js';
import cwdSignal from '../src/match/signals/cwd.js';
import nameSignal from '../src/match/signals/name.js';
import { loadMemory } from '../src/memory/index.js';
import type { HandlerContext } from '../src/shell/types.js';
import { memoryStore } from './helpers.js';

const AGENTS = '# 共享記憶\n\n## 0. 讀取通則\n- 規則\n\n| 任務類型 | 提示關鍵字 |\n| --- | --- |\n| 部署 | 部署 |\n';

function fm(name: string, extra = ''): string {
  return `---\nname: ${name}\ndescription: ${name} 的描述\n${extra}version: 2026-11-01T00:00:00Z\n---\n`;
}

const FILES = {
  'AGENTS.md': AGENTS,
  'areas/shark.md': `${fm('shark', 'aliases: [鯊魚]\nrepos: [D:/github/shark]\n')}\n- [stated] shark 一\n`,
  'areas/xingyubot.md': `${fm('XingyuBot')}\n- [stated] bot 一\n`,
  'areas/proj/_index.md': `${fm('proj-index', 'aliases: [專案P]\n')}\n- [ref] 子檔清單\n`,
  'areas/proj/child.md': `${fm('childname', 'aliases: [子別名]\n')}\n- [stated] proj child 一\n`,
  'topics/t.md': `${fm('t-topic')}\n- [stated] 無關\n`,
};

function run(prompt: string, cwd = 'D:/elsewhere', signals = [nameSignal]) {
  const root = memoryStore(FILES);
  const ctx: HandlerContext = {
    sessionId: 's',
    cwd,
    prompt,
    memoryRoot: root,
    state: { injectedIds: [], indexInjected: false },
  };
  return runPipeline(ctx, loadMemory(root), signals);
}

function files(r: ReturnType<typeof run>): string[] {
  return [...new Set(r.candidates.map((c) => c.file))].sort();
}

describe('名稱與 aliases 訊號', () => {
  it('提示含 name 或 alias 時注入該檔條目', () => {
    expect(files(run('鯊魚的 inventory 在哪'))).toEqual(['areas/shark.md']);
    expect(files(run('部署 shark'))).toEqual(['areas/shark.md']);
    expect(run('鯊魚').candidates.every((c) => c.signal === 'name')).toBe(true);
  });

  it('子字串比對，不分大小寫與全半形', () => {
    expect(files(run('幫 xingyubot 加指令'))).toEqual(['areas/xingyubot.md']);
    expect(files(run('ＸＩＮＧＹＵＢＯＴ壞了'))).toEqual(['areas/xingyubot.md']);
    expect(files(run('看一下ＳＨＡＲＫserver'))).toEqual(['areas/shark.md']);
  });

  it('資料夾名或 _index.md 的 alias 命中整個資料夾', () => {
    const all = ['areas/proj/_index.md', 'areas/proj/child.md'];
    expect(files(run('proj 的設定'))).toEqual(all);
    expect(files(run('專案p 的設定'))).toEqual(all);
  });

  it('資料夾型子檔的 name 與它設的 aliases 不參與比對', () => {
    expect(run('childname 子別名').candidates).toEqual([]);
  });

  it('沒提到任何名稱時不命中', () => {
    expect(run('幫我看一下').candidates).toEqual([]);
  });

  it('同一條目同時被工作目錄命中時以工作目錄的優先序計', () => {
    const r = run('鯊魚', 'D:/github/shark', [nameSignal, cwdSignal]);
    expect(r.candidates.map((c) => [c.file, c.signal])).toEqual([['areas/shark.md', 'cwd']]);
  });
});

describe('名稱訊號：ASCII 單字邊界', () => {
  function runWith(extra: Record<string, string>, prompt: string, cwd = 'D:/elsewhere', signals = [nameSignal]) {
    const root = memoryStore({ 'AGENTS.md': AGENTS, ...extra });
    const ctx: HandlerContext = { sessionId: 's', cwd, prompt, memoryRoot: root, state: { injectedIds: [], indexInjected: false } };
    return runPipeline(ctx, loadMemory(root), signals);
  }
  const SSO = { 'areas/sso.md': `${fm('sso-area', 'aliases: [SSO]\n')}\n- [stated] sso 一\n` };
  const TRUKU = { 'areas/truku.md': `${fm('Truku')}\n- [stated] truku 一\n` };
  const SHARK = { 'areas/sharkx.md': `${fm('shark')}\n- [stated] shark 一\n` };
  const hit = (r: ReturnType<typeof run>) => r.candidates.length > 0;

  it('alias SSO 不被 accessories 命中，緊鄰非英數字時命中', () => {
    expect(hit(runWith(SSO, 'accessories 在哪'))).toBe(false);
    expect(hit(runWith(SSO, 'SSO 登入'))).toBe(true);
    expect(hit(runWith(SSO, '用SSO登入'))).toBe(true);
    expect(hit(runWith(SSO, 'sso'))).toBe(true);
    expect(hit(runWith(SSO, '(SSO)'))).toBe(true);
  });

  it('底線與連字號算邊界', () => {
    expect(hit(runWith(TRUKU, '改 Truku_backend'))).toBe(true);
    expect(hit(runWith(SHARK, '連 shark-server'))).toBe(true);
  });

  it('前後緊鄰英數字不命中', () => {
    expect(hit(runWith(SHARK, 'sharks'))).toBe(false);
    expect(hit(runWith(SHARK, 'loanshark'))).toBe(false);
    expect(hit(runWith(SHARK, 'shark2'))).toBe(false);
  });

  it('含非 ASCII 字元的 alias 維持子字串比對', () => {
    const files = { 'areas/skill.md': `${fm('skills', 'aliases: [skill庫]\n')}\n- [stated] skill 一\n` };
    expect(hit(runWith(files, '我的skill庫呢'))).toBe(true);
    expect(hit(runWith(files, '我的xskill庫y呢'))).toBe(true);
  });
});

describe('名稱訊號：命中檔案數上限', () => {
  const mk = (n: string) => ({ [`areas/${n}.md`]: `${fm(n)}\n- [stated] ${n} 一\n` });
  const run3 = (prompt: string, extra: Record<string, string> = {}, cwd = 'D:/elsewhere', signals = [nameSignal]) => {
    const root = memoryStore({ 'AGENTS.md': AGENTS, ...mk('alpha'), ...mk('beta'), ...mk('gamma'), ...extra });
    const ctx: HandlerContext = { sessionId: 's', cwd, prompt, memoryRoot: root, state: { injectedIds: [], indexInjected: false } };
    return runPipeline(ctx, loadMemory(root), signals);
  };

  it('剛好 2 個單位照常回傳', () => {
    expect(files(run3('alpha beta'))).toEqual(['areas/alpha.md', 'areas/beta.md']);
  });

  it('超過 2 個單位：整批不回傳，note 提到命中數量', () => {
    const r = run3('alpha beta gamma');
    expect(r.candidates).toEqual([]);
    expect(r.notes.some((n) => n.includes('訊號 name：') && n.includes('3'))).toBe(true);
  });

  it('直接呼叫 signal.match：回傳 { entries, notes }', () => {
    const root = memoryStore({ 'AGENTS.md': AGENTS, ...mk('alpha'), ...mk('beta'), ...mk('gamma') });
    const ctx: HandlerContext = { sessionId: 's', cwd: 'D:/x', prompt: 'alpha beta gamma', memoryRoot: root, state: { injectedIds: [], indexInjected: false } };
    const r = nameSignal.match(ctx, loadMemory(root));
    expect(Array.isArray(r)).toBe(false);
    const o = r as { entries: unknown[]; notes?: string[] };
    expect(o.entries).toEqual([]);
    expect(o.notes?.join('')).toContain('3');
  });

  it('資料夾型 area 算 1 個單位，即使展開成多個子檔', () => {
    const folder = {
      'areas/proj/_index.md': `${fm('proj-index')}\n- [ref] 子檔清單\n`,
      'areas/proj/c1.md': `${fm('c1')}\n- [stated] c1 一\n`,
      'areas/proj/c2.md': `${fm('c2')}\n- [stated] c2 一\n`,
    };
    expect(files(run3('proj alpha', folder))).toEqual([
      'areas/alpha.md',
      'areas/proj/_index.md',
      'areas/proj/c1.md',
      'areas/proj/c2.md',
    ]);
    expect(run3('proj alpha beta', folder).candidates).toEqual([]);
  });

  it('工作目錄訊號不受上限影響', () => {
    const repos = (n: string) => ({ [`areas/${n}.md`]: `${fm(n, 'repos: [D:/github/same]\n')}\n- [stated] ${n} 一\n` });
    const root = memoryStore({ 'AGENTS.md': AGENTS, ...repos('alpha'), ...repos('beta'), ...repos('gamma') });
    const ctx: HandlerContext = { sessionId: 's', cwd: 'D:/github/same', prompt: 'alpha beta gamma', memoryRoot: root, state: { injectedIds: [], indexInjected: false } };
    const r = runPipeline(ctx, loadMemory(root), [nameSignal, cwdSignal]);
    expect(files(r)).toEqual(['areas/alpha.md', 'areas/beta.md', 'areas/gamma.md']);
    expect(r.candidates.every((c) => c.signal === 'cwd')).toBe(true);
  });
});
