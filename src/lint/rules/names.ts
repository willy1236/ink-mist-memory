import { issue, normalize, type Issue, type MemoryFile } from '../../memory/index.js';
import type { LintRule } from '../types.js';

/**
 * 會誤中的常見英文字。名稱訊號對純英數的詞要求單字邊界，但這些詞本身就常出現在一般句子裡。
 * 發現新的誤中來源就加進來。
 */
export const COMMON_WORDS = new Set([
  'app', 'cup', 'api', 'bot', 'web', 'dev', 'test', 'data', 'code', 'server',
  'home', 'main', 'game', 'tool', 'note', 'plan', 'task', 'work', 'user', 'food',
]);
const ASCII = /^[ -~]*$/;
const MAX_SHORT = 3;

/** 參與名稱比對的單位：一般檔，或以 `_index.md` 代表的資料夾。 */
function unitLabel(f: MemoryFile): string {
  return f.isFolderIndex ? `areas/${f.folder}/` : f.path;
}

/** 名稱與 alias：跨單位撞名（error）、純英數又太短或太常見的 alias（warning）。 */
const names: LintRule = ({ memory }) => {
  const out: Issue[] = [];
  const units = memory.files.filter((f) => f.folder === null || f.isFolderIndex);
  const owner = new Map<string, MemoryFile>();
  for (const f of units) {
    const terms = new Set([f.displayName, ...f.aliases].map(normalize).filter((t) => t !== ''));
    for (const t of terms) {
      const prev = owner.get(t);
      if (prev === undefined) {
        owner.set(t, f);
        continue;
      }
      out.push(
        issue('name-collision', 'error', f.path, `「${t}」同時是 ${unitLabel(prev)} 與 ${unitLabel(f)} 的名稱或 alias，提到時兩邊都會注入`),
      );
    }
    for (const alias of f.aliases) {
      const t = normalize(alias);
      if (!ASCII.test(t) || (t.length > MAX_SHORT && !COMMON_WORDS.has(t))) continue;
      const why = COMMON_WORDS.has(t) ? '是常見英文字' : `只有 ${t.length} 個字元`;
      out.push(issue('alias-weak', 'warning', f.path, `${f.path} 的 alias「${alias}」${why}，容易誤中無關的提示`));
    }
  }
  return out;
};

export default names;
