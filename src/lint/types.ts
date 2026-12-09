import type { Issue, Memory } from '../memory/index.js';

export interface LintContext {
  /** 記憶庫根目錄。 */
  root: string;
  /** 注入器同一套解析器的結果；規則只看它與磁碟，不自己解析 Markdown。 */
  memory: Memory;
}

/** 一條 lint 規則；回傳的 Issue 以 `rule` 標示規則代號，一個規則檔可以產出多種代號。 */
export type LintRule = (ctx: LintContext) => Issue[];
