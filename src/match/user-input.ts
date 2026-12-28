import { headerMessages } from './header.js';
import { stripNotice } from './notices.js';

/**
 * 開頭的機器訊息區塊，依序嘗試（先列的優先），之後才是 `headerMessages` 認的 `[…]` 標頭訊息：
 * - harness 的 XML 標籤（system-reminder、agent-message、task-notification）
 * - Orca 的 `──── From:` 訊息：內文可能夾帶終端畫面的橫線，所以貪婪比對到最後一條整行橫線
 * - Orca bot 首次執行的說明：`[Orca: you are in your first run…]` 加其後的 `## First run` 列表，
 *   它後面直接接使用者文字，不能套標頭訊息「內文到下一個標頭」的規則
 * - Orca bot 的建議產生任務（`Look around: find what is waiting on your owner…`）整段
 * - Orca 自動送出、不帶 `[]` 的單行事件（重啟續作、首次執行開始、卡片回覆、Google 設定）
 * - 整段都是機器產生、不必比對的內容：Claude Code 的 hook 失敗回報、Codex 記憶整理 agent
 *   （`## Memory Writing Agent: Phase N`）與建議產生 agent、Orca 幫 chat 命名的 agent
 */
const MACHINE_BLOCK = new RegExp(
  String.raw`^\s*(?:` +
    [
      String.raw`<(system-reminder|agent-message|task-notification)\b[^>]*>[\s\S]*?<\/\1>`,
      String.raw`─{4} From: [^\n]*\n[\s\S]*\n─{20,}[ \t]*(?:\n|$)`,
      String.raw`\[Orca: you are in your first run[^\n]*\]\s*## First run\n(?:- [^\n]*(?:\n|$))+`,
      String.raw`Look around: find what is waiting on your owner[\s\S]*`,
      String.raw`(?:Orca restarted\. Resume the original unfinished user task|Orca: you were just created\.|Card \S+ answered:|Google setup started by your owner)[^\n]*(?:\n|$)`,
      String.raw`Claude \w+(?::\w+)? hook failed \(exit code \d+\)[\s\S]*`,
      String.raw`## Memory Writing Agent: Phase \d+\b[\s\S]*`,
      String.raw`# Overview\s+Generate \d+ to \d+ hyperpersonalized suggestions[\s\S]*`,
      String.raw`Name this chat from the user's first request\.[\s\S]*`,
    ].join('|') +
    ')',
);

/**
 * Orca 派工與續作的開場：派工說明到 `=== TASK ===` 為止，之後是 coordinator 寫的任務內容；
 * 轉貼派工 brief 與接續前一個 session 的開場句之後，整段都是 Orca 組出來的。
 */
const DISPATCH = new RegExp(
  String.raw`^\s*(?:` +
    [
      String.raw`You are working inside Orca, a multi-agent IDE\.[\s\S]*?\n=== TASK ===[ \t]*(?:\n|$)`,
      String.raw`Please carry out this task from my Orca coordinator[^\n]*(?:\n|$)`,
      String.raw`Continue work from the prior Orca session using the context below\.[^\n]*(?:\n|$)`,
    ].join('|') +
    ')',
);

/** 網址裡的路徑與參數（如 `scope=profile`）不是使用者在講的東西。 */
const URL_RUN = /(?<![a-z0-9+.-])[a-z0-9+.-]+(?=:\/\/\S)/gi;
const SCHEME_START = /\b[a-z]/gi;
const NON_SPACE = /\S*/y;

/**
 * 網址換成空白。整串協定字元一次取走，才不會從每個字元重掃一次；
 * 協定從串裡第一個位於詞首的字母起算，前面的部分保留。
 */
function removeUrls(text: string): string {
  let kept = '';
  let from = 0;
  URL_RUN.lastIndex = 0;
  for (let run = URL_RUN.exec(text); run; run = URL_RUN.exec(text)) {
    // 多帶前一個字元，詞首才判得出來。
    const context = Math.max(run.index - 1, 0);
    SCHEME_START.lastIndex = run.index - context;
    const scheme = SCHEME_START.exec(text.slice(context, URL_RUN.lastIndex));
    if (!scheme) continue;
    kept += `${text.slice(from, context + scheme.index)} `;
    NON_SPACE.lastIndex = URL_RUN.lastIndex;
    NON_SPACE.exec(text);
    from = URL_RUN.lastIndex = NON_SPACE.lastIndex;
  }
  return kept + text.slice(from);
}

/**
 * 檔案路徑：貼上的指令與路徑裡的專案名不是使用者在講那個專案。路徑可含中文，到空白、引號或全形標點為止；
 * 中文句子常不空格，不在全形標點停下會一路吃掉後面的使用者文字。路徑段後直接接中文時分不出界線，一併去掉。
 * 以 `/` 開頭的要至少兩段，且前面不能緊接英數字，`11/25`、`A/B` 不算。
 */
const PATH_CHARS = String.raw`[^\s"'\`<>|，。、；：！？（）「」『』【】《》〈〉—…～]`;
const PATH = new RegExp(
  [
    String.raw`(?<![A-Za-z0-9])[A-Za-z]:[\\/]${PATH_CHARS}*`,
    String.raw`\\\\[^\s"'\`<>|\\]+\\${PATH_CHARS}*`,
    String.raw`(?<![A-Za-z0-9_.~-])(?:~|\.{1,2})[\\/]${PATH_CHARS}*`,
    String.raw`(?<![A-Za-z0-9_.~/-])\/[^\s"'\`<>|/]+\/${PATH_CHARS}*`,
  ].join('|'),
  'g',
);

/**
 * 提示中要拿來比對名稱與任務類型的文字：
 * - 去掉開頭連續的機器訊息；整段都是機器訊息時回傳 null，整次不比對、不注入。
 * - Orca 派工與續作的內容由 coordinator 或 Orca 組成，充滿專案名與關鍵字，只靠工作目錄比對，回傳空字串。
 * - 去掉網址與檔案路徑。
 * 貼上的內容算使用者輸入，不去除。
 */
export function matchText(prompt: string): string | null {
  let rest = prompt;
  let dispatched = false;
  const headerEnd = headerMessages(prompt);
  for (;;) {
    const afterNotice = stripNotice(rest);
    if (afterNotice !== null) {
      rest = afterNotice;
      continue;
    }
    const at = prompt.length - rest.length;
    const machine = MACHINE_BLOCK.exec(rest)?.[0].length;
    const header = machine === undefined ? headerEnd(at) : null;
    if (header !== null) {
      rest = prompt.slice(header);
      continue;
    }
    const dispatch = machine === undefined ? DISPATCH.exec(rest)?.[0].length : undefined;
    const length = machine ?? dispatch;
    if (length === undefined) break;
    dispatched ||= dispatch !== undefined;
    rest = rest.slice(length);
  }
  if (rest !== prompt && rest.trim() === '') return null;
  return dispatched ? '' : removeUrls(rest).replace(PATH, ' ');
}
