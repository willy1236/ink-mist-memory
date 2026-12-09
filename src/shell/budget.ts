/** 每次 hook 的時間預算，從行程啟動起算；外殼的 watchdog 與 runHook 共用。 */
export const TIMEOUT_MS = 3000;
/** 送出提示時一次最多注入的條目數；lint 也用它判斷單一檔或資料夾是否大到一次注入不完。 */
export const MAX_ENTRIES = 30;
