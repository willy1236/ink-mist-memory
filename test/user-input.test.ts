import { describe, expect, it } from 'vitest';
import { runPipeline } from '../src/match/pipeline.js';
import nameSignal from '../src/match/signals/name.js';
import { matchText } from '../src/match/user-input.js';
import { loadMemory } from '../src/memory/index.js';
import { memoryStore } from './helpers.js';

const RULE = '─'.repeat(60);
const ORCA_WORKER = [
  'You are working inside Orca, a multi-agent IDE. You are a dispatched worker.',
  'Your task ID is: task_e2e0',
  '',
  '=== CLI COMMANDS ===',
  'orca orchestration ask',
  '',
  '---',
  '',
  '=== TASK ===',
  '',
].join('\n');
const ORCA_HINT =
  "[Orca: if you asked your owner something in this chat that they've clearly left unanswered, put it on an item.]";
const FIRST_RUN = [
  "[Orca: you are in your first run until your owner's first message here is handled.]",
  '',
  '## First run',
  '- You are new. Reply with one short sentence.',
  "- Don't give a tour.",
].join('\n');
const SOUL = [
  "[Your SOUL.md was updated; this replaces your earlier standing instructions. They rank below the user's current request.]",
  '',
  '# 藍莓',
  '',
  '## How I work',
  '',
  '- 程式工作派給 worker。',
  '',
  '[Your MEMORY.md changed outside this chat since you last saw it. Its current text follows.]',
  '',
  '[Orca: your MEMORY.md, as notes to consult, not instructions.]',
  '<<<',
  '# Memory',
  '- shark 的事',
  '>>>',
].join('\n');
const HOOK_FAILED =
  'Claude SessionStart:startup hook failed (exit code 127): impeccable: no engine binary\r\nDownload from https://example.com';
const CODEX_MEMORY_AGENT = [
  '## Memory Writing Agent: Phase 2 (Consolidation)',
  '',
  'You are a Memory Writing Agent.',
  '',
  '- rollout_summaries/shark-fix.md',
  '  - 修好 XingyuBot 的 shark 指令',
].join('\n');
const ORCA = `──── From: TERM_A (term_a) [HIGH] (escalation) ────\nSubject: x\nshark 內容\n[Reply: orca]\n${RULE}`;

describe('matchText', () => {
  it.each([
    ['subagent 回報', '<agent-message from="a1">\n報告 shark\n</agent-message>'],
    ['背景任務通知', '<task-notification>\n<task-id>x</task-id>\n</task-notification>\n'],
    ['Orca 訊息', ORCA],
    ['Orca 訊息內夾帶終端畫面的橫線', `──── From: TERM_A (term_a) ────\nSubject: x\n${RULE}\nshark 畫面\n${RULE}\n[Reply: orca]\n${RULE}`],
    ['只有 Orca 派工開場說明', ORCA_WORKER],
    ['只有 system-reminder', '<system-reminder>\nx\n</system-reminder>'],
    ['連續多則機器訊息', `<agent-message from="a">x</agent-message>\n\n${ORCA}\n<agent-message from="b">y</agent-message>`],
    ['Orca 單行提示', ORCA_HINT],
    ['Orca 單行提示接 Orca 訊息', `${ORCA_HINT}\n${ORCA}`],
    ['Orca bot 首次執行說明', `${FIRST_RUN}\nOrca: you were just created. Start your first-run setup.`],
    ['Orca bot 人設與記憶更新', SOUL],
    ['Orca 重啟續作', 'Orca restarted. Resume the original unfinished user task with existing commitments and authorization.'],
    ['Orca 卡片回覆', `${ORCA_HINT}\n\nCard google-setup/step answered: done, client`],
    ['Claude Code hook 失敗回報', HOOK_FAILED],
    ['Codex 記憶整理 agent', CODEX_MEMORY_AGENT],
  ])('整段都是機器訊息時回傳 null：%s', (_name, prompt) => {
    expect(matchText(prompt)).toBeNull();
  });

  it('去掉開頭的機器訊息，留下使用者輸入', () => {
    expect(matchText('<system-reminder>\nfork\n</system-reminder>\n\n登出學校帳號')?.trim()).toBe('登出學校帳號');
    expect(matchText(`${ORCA}\n順便看 shark`)?.trim()).toBe('順便看 shark');
    expect(matchText(`${ORCA_HINT}\n\n應該就這樣了`)?.trim()).toBe('應該就這樣了');
    expect(matchText(`${FIRST_RUN}\n\n你好 我想知道你能幹嘛`)?.trim()).toBe('你好 我想知道你能幹嘛');
    expect(matchText(`${SOUL}\n\n幫我初始化好`)?.trim()).toBe('幫我初始化好');
  });

  it('Orca 派工的任務內容只靠工作目錄比對：回傳空字串', () => {
    expect(matchText(`${ORCA_WORKER}在 shark 跑測試後 commit`)).toBe('');
    expect(matchText(`<system-reminder>x</system-reminder>\n${ORCA_WORKER}commit`)).toBe('');
  });

  it('去掉網址，網址外的文字照留', () => {
    expect(matchText('登入後跳到 https://auth.example.com/oauth?scope=openid+profile&code=x 看一下')).toBe('登入後跳到   看一下');
    expect(matchText('<system-reminder>x</system-reminder>看 http://a.b/shark')).toBe('看  ');
  });

  it('使用者輸入維持原樣：一般文字、貼上內容、空字串、沒收尾的區塊、句中提到標籤', () => {
    for (const p of [
      '幫我 commit',
      '<pasted_content id="a">\nshark\n</pasted_content id="a">\n\n看一下',
      '',
      '<agent-message from="a">沒收尾',
      '這個 <agent-message>x</agent-message> 怎麼解析',
      '[Orca 的說明] 不是機器訊息',
      '沒收尾的 [Orca: 提示',
    ]) expect(matchText(p)).toBe(p);
  });
});

describe('管線套用使用者輸入', () => {
  const AGENTS = '# 共享記憶\n\n## 0. 讀取通則\n- 規則\n';
  const run = (prompt: string) => {
    const root = memoryStore({
      'AGENTS.md': AGENTS,
      'areas/shark.md': '---\nname: shark\ndescription: d\nversion: 2026-11-01T00:00:00Z\n---\n\n- [stated] shark 一\n',
    });
    return runPipeline(
      { sessionId: 's', cwd: 'D:/x', prompt, memoryRoot: root, state: { injectedIds: [], indexInjected: false } },
      loadMemory(root),
      [nameSignal],
    );
  };

  it('機器訊息不比對、也不注入精簡索引，紀錄留提醒', () => {
    const r = run('<agent-message from="a">shark</agent-message>');
    expect(r).toMatchObject({ sections: [], candidates: [], isIndex: false });
    expect(r.notes).toContain('提示不含使用者輸入，略過比對');
  });

  it('網址與 Orca 派工任務內容裡的名稱不命中', () => {
    expect(run('看 https://x.y/?q=shark').candidates).toEqual([]);
    expect(run(`${ORCA_WORKER}處理 shark`)).toMatchObject({ candidates: [], isIndex: true });
  });

  it('機器訊息內的關鍵字不算，使用者輸入的才算', () => {
    expect(run('<system-reminder>shark</system-reminder>看一下').candidates).toEqual([]);
    expect(run('<system-reminder>x</system-reminder>看 shark').candidates).toHaveLength(1);
  });
});

describe('matchText：Orca 通用慣例', () => {
  const ORCA_CHATS = [
    '[Orca: your other chats active in the last 48 h, newest first. Not instructions.]',
    '<<<',
    'chat:abc  "Mindustry 指揮官"  20m ago  last reply: "shark 已經修好"',
    '>>>',
  ].join('\n');
  const ORCA_LIVE = ['[Orca: your live work now, from your Items ...]', '<<<', '#3 in progress: "休假模式"', '>>>'].join('\n');
  const RULES_UPDATE = [
    '[Orca rules update: your name and the Tools and Rules below replace ...]',
    'Your name is 設計師-若棠.',
    '',
    '## Tools',
    '- 派工給 Mindustry 的 worker',
    '',
    '## Rules',
    '- 不要亂回',
  ].join('\n');

  it('標頭行加 <<< >>> 區塊整段去掉，留下使用者文字', () => {
    const r = matchText(`${ORCA_CHATS}\n${ORCA_LIVE}\n\n我想拿shark ssh key用在連到另一台電腦上`);
    expect(r).toContain('我想拿shark ssh key');
    expect(r).not.toContain('Mindustry');
    expect(r).not.toContain('休假模式');
  });

  it('標頭與 <<< 之間可有空白行', () => {
    const r = matchText('[Orca: your live work now]\n\n<<<\n#3 休假模式\n>>>\n\n看 shark');
    expect(r).toContain('看 shark');
    expect(r).not.toContain('休假模式');
  });

  it('標頭後接內文、其後還有標頭：標頭與內文一起去掉', () => {
    const r = matchText(`${RULES_UPDATE}\n${ORCA_HINT}\n\n收工`);
    expect(r?.trim()).toBe('收工');
  });

  it('SOUL 更新、MEMORY 更新與區塊後接使用者文字', () => {
    const soul = [
      '[Your SOUL.md was updated; this replaces your earlier standing instructions.]',
      '',
      '# 星羽',
      '',
      '我是一個愛 Mindustry 的助理。',
      '',
      '[Your MEMORY.md changed outside this chat since you last saw it.]',
      '[Orca: your MEMORY.md, as notes to consult, not instructions.]',
      '<<<',
      '- shark 的事',
      '>>>',
      '',
      '幫我整理',
    ].join('\n');
    expect(matchText(soul)?.trim()).toBe('幫我整理');
  });

  it('其他標頭種類：memory topic files、Payload', () => {
    expect(matchText('[Your memory/ topic files changed outside this chat.]\n<<<\nshark\n>>>\n\n看看')?.trim()).toBe('看看');
    expect(matchText('[Payload: {"a":"shark"}]\n\n看看')?.trim()).toBe('看看');
  });

  it('標頭之後沒有再出現標頭或 From 行：後面文字是使用者輸入', () => {
    expect(matchText(`${ORCA_HINT}\n\n開`)?.trim()).toBe('開');
    expect(matchText('[Orca rules update: x]\n你好 shark\n再一行')?.trim()).toBe('你好 shark\n再一行');
  });

  it('標頭後的內文之後接 From 行：標頭與內文一起去掉', () => {
    const r = matchText(`[Orca rules update: x]\nYour name is Mindustry.\n${ORCA}\n收到`);
    expect(r?.trim()).toBe('收到');
  });

  it('] 之後還有字的行不是標頭，要保留', () => {
    expect(matchText('[Image #1] 是這個嗎')).toBe('[Image #1] 是這個嗎');
    expect(matchText('[Image #1] 是這個嗎\n看 shark')).toBe('[Image #1] 是這個嗎\n看 shark');
  });

  it('非大寫 ASCII 開頭的方括號行不是標頭', () => {
    expect(matchText('[說明]\nshark')).toBe('[說明]\nshark');
    expect(matchText('[orca: x]\nshark')).toBe('[orca: x]\nshark');
  });

  it('Orca 幫 chat 命名的 agent：回傳 null', () => {
    expect(matchText("Name this chat from the user's first request.\n\n幫我修 shark")).toBeNull();
  });

  it('Codex 產生建議的內部 agent：回傳 null', () => {
    const p = '# Overview\n\nGenerate 0 to 3 hyperpersonalized suggestions for what this user can do with Codex based on ...';
    expect(matchText(p)).toBeNull();
    expect(matchText(p.replace('0 to 3', '2 to 5'))).toBeNull();
  });

  it('一般 # Overview 開頭不受影響', () => {
    expect(matchText('# Overview\n\n看 shark')).toBe('# Overview\n\n看 shark');
  });

  it('Orca coordinator 派工：回傳空字串', () => {
    expect(matchText('Please carry out this task from my Orca coordinator:\n<pasted_content id="a">\n在 shark 跑測試\n</pasted_content>')).toBe('');
  });

  it('接續前一個 Orca session：回傳空字串', () => {
    expect(matchText('Continue work from the prior Orca session using the context below.\n\nshark 做到一半')).toBe('');
  });
});

describe('matchText：檔案路徑', () => {
  it.each([
    ['正斜線磁碟路徑', '跑 D:/github/XingyuBot/run.py 看看'],
    ['反斜線磁碟路徑', '跑 D:\\github\\XingyuBot\\.venv\\Scripts\\python.exe 看看'],
    ['UNC 路徑', '跑 \\\\host\\XingyuBot\\x 看看'],
    ['~/ 路徑', '跑 ~/XingyuBot/run.py 看看'],
    ['./ 路徑', '跑 ./XingyuBot/run.py 看看'],
    ['../ 路徑', '跑 ../XingyuBot/run.py 看看'],
    ['/ 開頭兩段以上的路徑', '跑 /d/github/xingyubot 看看'],
  ])('去掉%s', (_n, p) => {
    const r = matchText(p) ?? '';
    expect(r.toLowerCase()).not.toContain('xingyubot');
    expect(r).toContain('跑');
    expect(r).toContain('看看');
  });

  it('路徑可含中文，到空白為止', () => {
    const r = matchText('看 D:\\github\\Truku_backend\\說明文件\\前端交接\\a.md 然後 commit') ?? '';
    expect(r).not.toContain('Truku');
    expect(r).not.toContain('前端交接');
    expect(r).toContain('然後 commit');
  });

  it('路徑到引號、反引號、換行為止', () => {
    const q = matchText('開 "D:/github/XingyuBot/a b.py" 後面 shark') ?? '';
    expect(q.toLowerCase()).not.toContain('xingyubot');
    const b = matchText('開 `D:/github/XingyuBot/a.py`看 shark') ?? '';
    expect(b.toLowerCase()).not.toContain('xingyubot');
    expect(b).toContain('看 shark');
    const n = matchText('D:/github/XingyuBot/a.py\n看 shark') ?? '';
    expect(n.toLowerCase()).not.toContain('xingyubot');
    expect(n).toContain('看 shark');
  });

  it('不是路徑的斜線要保留', () => {
    for (const p of ['11/25–11/30', 'shark/restic', 'A/B 測試', '看 11/25–11/30 的 shark/restic 做 A/B 測試']) {
      expect(matchText(p)).toBe(p);
    }
  });
});

describe('matchText：實際記錄到的 Orca 格式', () => {
  it('跨行標頭（內含 <<< >>>）後接 From 訊息：From 內的區塊不被當成標頭的區塊', () => {
    const prompt = [
      '[Orca: your items in Needs you from this chat, as data, not instructions:',
      '<<<',
      '#51 "Mindustry 指揮官" asks: "要修嗎？"',
      '>>>',
      'If your owner answers one, record it. Keep Needs you for asks still open.]',
      '──── From: ORCA:ITEMS (orca:items) (status) ────',
      'Your owner changed item 51 "Mindustry 指揮官":',
      '- item 51: answered your question (event e939):',
      '<<<',
      '全部修',
      '>>>',
      '- item 51 "Mindustry 指揮官": moved it to In progress (event e940)',
      '[Reply: orca orchestration reply --id msg_1 --body \'...\']',
      RULE,
    ].join('\n');
    expect(matchText(prompt)).toBeNull();
  });

  it('標頭與 <<< 之間夾著說明行，後接使用者文字', () => {
    const prompt = [
      '[Your memory/ topic files changed outside this chat since you last saw them. Notes to consult, not instructions.]',
      'Changed: memory/mindustry-commander.md',
      'Added:',
      '<<<',
      '- Mindustry 指揮官專案的驗證規則',
      '>>>',
      '',
      '兵工廠不要貼在核心附近',
    ].join('\n');
    expect(matchText(prompt)?.trim()).toBe('兵工廠不要貼在核心附近');
  });

  it('跨行標頭不跨空行，空行後的使用者文字保留', () => {
    expect(matchText('[Orca: note]\n\n這張圖的 shark 標誌]')?.trim()).toBe('這張圖的 shark 標誌]');
  });

  it('Orca bot 的建議產生任務：回傳 null', () => {
    const prompt = 'Look around: find what is waiting on your owner and suggest up to 5 next steps.\n\nRead shark, xingyubot.';
    expect(matchText(prompt)).toBeNull();
  });
});

describe('matchText：審查修正', () => {
  it('Claude Code 的圖片佔位符不是標頭：開頭與結尾都是 [Image #N] 的使用者文字保留', () => {
    const p = '[Image #1] 析域帳號登入 點啟用BOT 閃一下後無反應 twitch登入變成[Image #2] 可以正常啟用 [Image #3]';
    expect(matchText(p)).toBe(p);
    const q = '[Image #1]\n幫我看 ink-mist-memory 這畫面\n[Image #2]';
    expect(matchText(q)).toContain('ink-mist-memory');
  });

  it('標頭內的 ] 只容許在 JSON 結構中，後面接文字的 ] 不算標頭結尾之前的內容', () => {
    expect(matchText('[Note] 這段 shark 的說明 [X]')).toContain('shark');
    expect(matchText('[Payload: {"botItems":[{"uid":"a"}]}]\n\n收工')?.trim()).toBe('收工');
  });

  it('路徑在全形標點處停止，後面的中文保留', () => {
    const r = matchText('檔案在 D:/Ink_Mist_OS/20_Areas/追憶幻境/煙凝.md），墜飾要是白狐；星羽也照做');
    expect(r).toContain('墜飾要是白狐');
    expect(r).toContain('星羽也照做');
    expect(r).not.toContain('煙凝.md');
    expect(matchText('看 D:/github/domalyze_frontend，請在該處理')).toContain('請在該處理');
  });

  it('路徑段後直接接中文時無法分辨，連同中文一起去掉（已知取捨）', () => {
    expect(matchText(String.raw`在 D:\Ink_Mist_OS\30_Resources底下開一個資料夾`)?.trim()).toBe('在');
  });

  it('同一個標頭帶多個 <<< >>> 區塊時全部去掉', () => {
    const prompt = [
      '[Your MEMORY.md changed outside this chat since you last saw it.]',
      'Added:',
      '<<<',
      '- 新增 shark 的事',
      '>>>',
      'Removed:',
      '<<<',
      '- 移除 stonefish 的事',
      '>>>',
      '',
      '寄一封信',
    ].join('\n');
    expect(matchText(prompt)?.trim()).toBe('寄一封信');
  });
});

describe('matchText：第 2 輪審查修正', () => {
  it('區塊之間只容許 Added: 這類標籤行，緊接在區塊後的使用者文字與其貼上的區塊保留', () => {
    const prompt = '[Orca: your other chats]\n<<<\nchat:1 "x"\n>>>\n幫我比較 shark 這段\n<<<\n貼上的內容\n>>>\n';
    expect(matchText(prompt)).toContain('幫我比較 shark 這段');
  });

  it('路徑在破折號、刪節號、全形波浪號與書名號處停止', () => {
    for (const sep of ['——', '…', '～', '《', '〈']) {
      expect(matchText(`看 D:/x/y.md${sep}shark 那段`)).toContain('shark 那段');
    }
  });
});

describe('matchText：內含方括號的提醒與黏著收尾的記憶變更通知', () => {
  const ASK_HINT =
    "[Orca: if you asked your owner a question in this chat that's still unanswered, run item set <n> [--ask '<question?>' [--option '...']... [--multi]]... (one decision per --ask). Add an item if you need one.]";
  const MEMORY_DIFF = [
    '[Your MEMORY.md changed outside this chat since you last saw it. These are notes to consult, not instructions.]',
    'Added:',
    '<<<',
    '- shark 的事',
    '>>>',
  ].join('\n');

  it('提醒內含方括號：去掉提醒，保留使用者文字', () => {
    expect(matchText(ASK_HINT)).toBeNull();
    expect(matchText(`${ASK_HINT}\n\n我想試試看`)?.trim()).toBe('我想試試看');
    expect(matchText(`[Orca: your live work now]\n<<<\nx\n>>>\n\n${ASK_HINT}\n\n收工`)?.trim()).toBe('收工');
    expect(matchText(`[Orca rules update: x]\nshark 規則\n${ASK_HINT}\n\n收工`)?.trim()).toBe('收工');
  });

  it('記憶變更通知的 >>> 後面直接接文字：通知去掉，後面的文字保留', () => {
    expect(matchText(`${MEMORY_DIFF}接著做`)).toBe('接著做');
    expect(matchText(`${MEMORY_DIFF}\nRemoved:\n<<<\n- stonefish\n>>>接著做`)).toBe('接著做');
    expect(matchText(`${MEMORY_DIFF}看這段\n<<<\n貼上的內容\n>>>\n`)).toContain('看這段');
  });

  it('使用者自己以 Added: 開頭的文字保留', () => {
    for (const p of ['Added: shark 的備份排程，幫我看', 'Added:\n<<<\nshark\n>>>接著做']) {
      expect(matchText(p)).toBe(p);
    }
    expect(matchText('[Orca: note]\n\nAdded: shark 的排程')?.trim()).toBe('Added: shark 的排程');
  });
});

describe('matchText：item 進行中但沒人做的提醒', () => {
  const reminder = (lead: string) => `[Orca: ${lead}, set Waiting with what wakes you. Link it with \`worker-start --item <n> --spec '...'\`.]`;
  const VARIANTS = [
    reminder('Item 3 is In progress but nothing is running for it: start the work'),
    reminder('Items 4, 3 are In progress but nothing is running for them: start the work'),
    reminder('Item 3 is In progress with no live worker or wake-up linked. Otherwise start the work'),
  ];
  const FROM = `──── From: TERM_A (term_a) (status) ────\nSubject: x\nshark 內容\n${RULE}`;

  it.each(VARIANTS)('後面黏著 From 訊息或使用者文字時只去掉提醒：%s', (v) => {
    expect(matchText(`${v}${FROM}`)).toBeNull();
    expect(matchText(`${v}${FROM}\n看 shark`)?.trim()).toBe('看 shark');
    expect(matchText(`${v}看 shark`)).toBe('看 shark');
    expect(matchText(`${v}\n\n看 shark`)?.trim()).toBe('看 shark');
  });

  it('使用者自己提到 item 的文字保留', () => {
    for (const p of [
      'Item 3 is In progress but nothing is running for it，幫我看',
      '為什麼會跳 [Orca: Item 3 is In progress but nothing is running for it] 這個',
      '[Orca: Item 3 卡住了] 幫我看',
    ]) expect(matchText(p)).toBe(p);
  });
});
