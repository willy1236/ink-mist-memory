/**
 * Orca 的通用機器訊息標頭與它帶的內容。逐行掃描，整段提示的處理時間與長度成正比。
 *
 * 標頭是 `[Xxx…]`：`]` 在行尾，`[Image #1] 是這個嗎` 這種後面接著字的不算。
 * 標頭內的 `]` 只容許後接 `]`、`}`、`,`、`"`（JSON 結構裡的樣子），否則 `[A] 文字 [B]` 整行會被當成標頭。
 * Claude Code 的佔位符 `[Image #N]`、`[Pasted text #N]` 是使用者輸入的一部分，不算標頭。
 * 可跨行（內含 `<<<…>>>` 的說明），但不跨空行，免得一路吃到使用者文字。
 * 以通用慣例辨認，不逐一列舉 Orca 的每種訊息。
 */

const HEADER_OPEN = /\[(?!Image #|Pasted text #)[A-Z]/y;
/** 標頭最早可能結束的地方：不屬於 JSON 結構的 `]`，或空行。 */
const HEADER_STOP = /\](?![\]},"])|\n\n/g;
const HEADER_TAIL = /[ \t]*(?=\n|$)/y;

const SPACE = /\s*/y;
/** 區塊前的標籤行：`Changed: …`、`Added:` 這類。只收標籤行，免得吃到緊接的使用者文字。 */
const LABELS = /(?:[A-Z][A-Za-z ]*:[^\n]*\n)*/y;
/** `<<<…>>>` 包起來的資料區塊：開頭行，與收尾行（內文至少一行）。 */
const BLOCK_OPEN = /<<<[ \t]*\n/y;
const BLOCK_CLOSE = /\n>>>[ \t]*(?:\n|$)/g;

const OPEN_LINE = /^<<<[ \t]*$/;
const CLOSE_LINE = /^>>>[ \t]*$/;
const FROM = '──── From: ';

/** 從 `at` 起比對，符合時回傳結束位置。`pattern` 帶 `y` 或 `g`。 */
function endOf(pattern: RegExp, text: string, at: number): number | null {
  pattern.lastIndex = at;
  return pattern.test(text) ? pattern.lastIndex : null;
}

/** 回傳「`at` 是否為標頭開頭，是的話結束在哪」。`at` 須遞增呼叫，停止點才能沿用。 */
function headerScanner(text: string): (at: number) => number | null {
  /** 目前沿用的停止點，與停在那裡的標頭結束位置；多個開頭共用時只算一次。 */
  let stop = -1;
  let end: number | null = null;
  return (at) => {
    if (endOf(HEADER_OPEN, text, at) === null) return null;
    if (stop < at + 2) {
      HEADER_STOP.lastIndex = at + 2;
      const found = HEADER_STOP.exec(text);
      stop = found?.index ?? text.length;
      end = found?.[0] === ']' ? endOf(HEADER_TAIL, text, stop + 1) : null;
    }
    return end;
  };
}

/** 標頭加一個以上的區塊，區塊前可夾標籤行與空白：其他 chat 清單、live work、MEMORY.md 全文等。 */
function blocksEnd(text: string, body: number): number | null {
  let end: number | null = null;
  for (let pos = body; ; ) {
    const open = endOf(BLOCK_OPEN, text, endOf(SPACE, text, endOf(LABELS, text, pos)!)!);
    const close = open === null ? null : endOf(BLOCK_CLOSE, text, open);
    if (close === null) return end;
    end = pos = close;
  }
}

/**
 * 每個行首往後走，第一個遇到標頭或 `──── From:` 的位置。一般行往下一行走；`<<<` 區塊整個跳過，
 * 收尾有多個可能時取最早走得到的。由後往前算一次，全部行首都有答案。
 */
function nextMessages(text: string): Map<number, number> {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const lineAt = (i: number) => text.slice(starts[i], i + 1 < starts.length ? starts[i + 1]! - 1 : text.length);

  const header = headerScanner(text);
  const here = starts.map((at) => text.startsWith(FROM, at) || header(at) !== null);

  const found = new Array<number | undefined>(starts.length);
  /** 目前這行的區塊若在某個收尾結束，最早的那個可行收尾走到哪。 */
  let afterClose: number | undefined;
  for (let i = starts.length - 1; i >= 0; i--) {
    const close = i + 2;
    if (close + 1 < starts.length && CLOSE_LINE.test(lineAt(close))) afterClose = found[close + 1] ?? afterClose;
    const hasNext = i + 1 < starts.length;
    if (here[i]) found[i] = starts[i];
    else if (text.startsWith('<<<', starts[i])) found[i] = hasNext && OPEN_LINE.test(lineAt(i)) ? afterClose : undefined;
    else found[i] = hasNext ? found[i + 1] : undefined;
  }
  return new Map(starts.flatMap((at, i) => (found[i] === undefined ? [] : [[at, found[i]!] as const])));
}

/**
 * 回傳一個函式：`prompt` 從 `at` 起若是標頭開頭的機器訊息，回傳它結束的位置，否則 null。依序嘗試：
 * - 標頭加區塊
 * - 標頭加內文，內文之後還有另一個標頭或 `──── From:`（SOUL.md、rules update 的整段指示）。
 *   使用者文字一律在最後，所以後面沒有機器訊息的內文算使用者輸入
 * - 單獨的標頭
 */
export function headerMessages(prompt: string): (at: number) => number | null {
  let next: Map<number, number> | undefined;
  return (at) => {
    const start = endOf(SPACE, prompt, at)!;
    const end = headerScanner(prompt)(start);
    if (end === null) return null;
    if (end === prompt.length) return end;
    const body = end + 1;
    return blocksEnd(prompt, body) ?? (next ??= nextMessages(prompt)).get(body) ?? body;
  };
}
