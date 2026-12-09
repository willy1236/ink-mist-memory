import { issue, type Issue } from '../../memory/index.js';
import type { LintRule } from '../types.js';

/** AGENTS.md 第 2 節：aliases 上限。 */
export const MAX_ALIASES = 8;
/** `version` 要是寫入當下的 UTC 時間戳；YAML 讀成 Date 再轉回字串時會帶毫秒。 */
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

/** 必填欄位與 aliases 數量。缺 name 與 frontmatter 壞掉由解析器回報，這裡看得到的檔都已有 name。 */
const frontmatter: LintRule = ({ memory }) => {
  const out: Issue[] = [];
  for (const f of memory.files) {
    if (f.description.trim() === '') {
      out.push(issue('description-missing', 'error', f.path, `${f.path} 的 frontmatter 缺 description`));
    }
    if (f.version === null || !ISO_UTC.test(f.version)) {
      const shown = f.version === null ? '缺 version' : `version「${f.version}」不是 ISO 8601 UTC 時間戳`;
      out.push(issue('version-invalid', 'error', f.path, `${f.path} 的 ${shown}，例：2026-08-26T10:15:00Z`));
    }
    if (f.aliases.length > MAX_ALIASES) {
      out.push(
        issue('aliases-too-many', 'error', f.path, `${f.path} 有 ${f.aliases.length} 個 aliases，上限 ${MAX_ALIASES}`),
      );
    }
  }
  return out;
};

export default frontmatter;
