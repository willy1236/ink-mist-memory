/**
 * Orca 的機器訊息標頭 `[Xxx…]`：`]` 在行尾，`[Image #1] 是這個嗎` 這種後面接著字的不算。
 * 標頭內的 `]` 只容許後接 `]`、`}`、`,`、`"`（JSON 結構裡的樣子），否則 `[A] 文字 [B]` 整行會被當成標頭。
 * Claude Code 的佔位符 `[Image #N]`、`[Pasted text #N]` 是使用者輸入的一部分，不算標頭。
 * 可跨行（內含 `<<<…>>>` 的說明），但不跨空行，免得一路吃到使用者文字。
 * 以通用慣例辨認，不逐一列舉 Orca 的每種訊息。
 */
const BRACKET_HEADER = String.raw`\[(?!Image #|Pasted text #)[A-Z](?:[^\]\n]|\](?=[\]},"])|\n(?!\n))*?\][ \t]*(?=\n|$)`;
/** 「問過的問題還沒人回」提醒：指令說明裡有 `[--ask …]` 這類方括號，不符合通用標頭，以固定開頭辨認。 */
const ASK_REMINDER = String.raw`\[Orca: if you asked your owner a question in this chat that[^\n]*\](?=[ \t]*(?:\n|$))`;
const HEADER = String.raw`(?:${ASK_REMINDER}|${BRACKET_HEADER})`;
/**
 * item 進行中但沒人做的提醒：Orca 會把下一則訊息直接接在 `]` 後面，不符合標頭的行尾條件，
 * 以固定開頭辨認，到第一個 `]` 為止。
 */
const ITEM_REMINDER = String.raw`\[Orca: Items? \d+(?:, \d+)* (?:is|are) In progress (?:but nothing is running|with no live worker)[^\]\n]*\]`;
/** `<<<…>>>` 包起來的資料區塊。 */
const BLOCK = String.raw`<<<[ \t]*\n[\s\S]*?\n>>>[ \t]*(?:\n|$)`;

/**
 * 記憶變更通知的 `Added:`／`Removed:` 區塊：Orca 會把後續文字直接接在收尾的 `>>>` 後面，所以不要求換行。
 * 只用在標頭之後，使用者自己打的 `Added:` 不受影響。
 */
const DIFF_BLOCK = String.raw`(?:Added|Removed):[ \t]*\n<<<[ \t]*\n[\s\S]*?\n>>>[ \t]*\n?`;
/** 區塊前的標籤行；後面緊接 `<<<` 的 `Added:`／`Removed:` 留給 DIFF_BLOCK，免得往後找到使用者貼的 `>>>`。 */
const LABEL = String.raw`(?!(?:Added|Removed):[ \t]*\n<<<)[A-Z][A-Za-z ]*:[^\n]*\n`;

/**
 * 開頭的機器訊息區塊，依序嘗試（先列的優先）：
 * - harness 的 XML 標籤（system-reminder、agent-message、task-notification）
 * - Orca 的 `──── From:` 訊息：內文可能夾帶終端畫面的橫線，所以貪婪比對到最後一條整行橫線
 * - Orca bot 首次執行的說明：`[Orca: you are in your first run…]` 加其後的 `## First run` 列表，
 *   它後面直接接使用者文字，不能套下面「內文到下一個標頭」的規則
 * - 標頭加 `<<<…>>>` 區塊，可帶多個區塊，區塊前可夾 `Changed: …`、`Added:` 這類標籤行（只收標籤行，免得吃到緊接的使用者文字）：其他 chat 清單、live work、MEMORY.md 全文等
 * - 標頭加內文，內文之後還有另一個標頭或 `──── From:`（SOUL.md、rules update 的整段指示）。
 *   使用者文字一律在最後，所以後面沒有機器訊息的內文算使用者輸入
 * - 單獨的標頭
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
      String.raw`${HEADER}\n(?:(?:${LABEL})*\s*(?:${DIFF_BLOCK}|${BLOCK}))+`,
      String.raw`${HEADER}\n(?:${BLOCK}|(?!<<<)[^\n]*\n)*?(?=${HEADER}|─{4} From: )`,
      String.raw`${HEADER}(?:\n|$)`,
      ITEM_REMINDER,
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
const URL = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;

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
  for (;;) {
    const machine = MACHINE_BLOCK.exec(rest);
    const dispatch = machine ? null : DISPATCH.exec(rest);
    const m = machine ?? dispatch;
    if (!m) break;
    dispatched ||= dispatch !== null;
    rest = rest.slice(m[0].length);
  }
  if (rest !== prompt && rest.trim() === '') return null;
  return dispatched ? '' : rest.replace(URL, ' ').replace(PATH, ' ');
}
