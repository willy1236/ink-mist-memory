import { loadMemory, type Issue } from '../memory/index.js';
import entries from './rules/entries.js';
import folders from './rules/folders.js';
import frontmatter from './rules/frontmatter.js';
import mustLoad from './rules/must-load.js';
import names from './rules/names.js';
import repos from './rules/repos.js';
import type { LintRule } from './types.js';

/** lint 規則；新規則加一個檔並列在這裡。 */
const RULES: readonly LintRule[] = [frontmatter, names, repos, folders, entries, mustLoad];

/**
 * 以注入器的解析器讀記憶庫，回傳解析時發現的問題加上各 lint 規則的結果。
 * 記憶庫路徑不存在時丟例外。
 */
export function lintMemory(root: string): Issue[] {
  const memory = loadMemory(root);
  return [...memory.issues, ...RULES.flatMap((rule) => rule({ root, memory }))];
}
