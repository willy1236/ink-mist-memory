import path from 'node:path';

import { LOG_DIR_NAME } from './log.js';
import type { CoreEvent } from './types.js';

/** 逾時且起步花超過這麼久（平常約 50 ms），視為電腦負載高。 */
export const SLOW_STARTUP_MS = 500;

export type FailureKind = 'busy' | 'other';

/**
 * 失敗種類。`timeoutStartupMs` 只在失敗原因僅有逾時時給：行程啟動到外殼載入完成或到呼叫 worker 的時間。
 */
export function failureKind(timeoutStartupMs: number | undefined): FailureKind {
  return timeoutStartupMs !== undefined && timeoutStartupMs > SLOW_STARTUP_MS ? 'busy' : 'other';
}

function posix(...parts: string[]): string {
  return path.resolve(...parts).replaceAll('\\', '/');
}

/**
 * 注入失敗時給 agent 的固定通知，指向舊版讀取規則檔（絕對路徑）。一般失敗另指向可查原因的日誌目錄；
 * 負載高造成的逾時請 agent 不必提起也不必查。`event` 不是送出提示（含尚未解析出事件）時，
 * 必載記憶可能沒載入，要求先讀。沒有設定記憶庫路徑時無從指向，改為說明沒有注入記憶與該怎麼設定。
 */
export function failureNotice(
  memoryRoot: string | undefined,
  { kind = 'other', event }: { kind?: FailureKind; event?: CoreEvent | undefined } = {},
): string {
  if (memoryRoot === undefined) {
    return (
      '記憶自動注入失敗：沒有設定記憶庫路徑（hook 指令的 --memory-root 或環境變數 INK_MIST_MEMORY_ROOT），' +
      '這次沒有注入任何記憶。請在回覆中提一句「記憶庫路徑未設定」。'
    );
  }
  const legacy = posix(memoryRoot, 'AGENTS.legacy-read.md');
  if (kind === 'busy') {
    const read =
      event === 'prompt-submit'
        ? `需要記憶時照 ${legacy} 自行讀。`
        : `必載記憶（preferences.md、conduct.md 等）沒有載入，請先照 ${legacy} 讀完必載檔再開始工作。`;
    return `電腦負載高，這次沒來得及載入記憶；記憶系統沒有故障。${read}不必在回覆中向使用者提起，也不必查原因。`;
  }
  const logDir = posix(memoryRoot, LOG_DIR_NAME);
  return (
    `記憶自動注入失敗：請改照 ${legacy} 自行讀記憶，並在回覆中提一句「這次記憶自動注入失敗」。` +
    `具體失敗原因可至 ${logDir} 搜尋，使用者問起原因時再去查。`
  );
}
