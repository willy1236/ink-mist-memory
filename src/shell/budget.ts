/** 每次 hook 的時間預算，從行程啟動起算；外殼的 watchdog 與 runHook 共用。 */
export const TIMEOUT_MS = 5000;
/** 失敗紀錄與提醒裡描述超過時間預算的文字。 */
export const OVER_BUDGET = `超過 ${TIMEOUT_MS / 1000} 秒`;
/** 送出提示時一次最多注入的條目數；lint 也用它判斷單一檔或資料夾是否大到一次注入不完。 */
export const MAX_ENTRIES = 30;
