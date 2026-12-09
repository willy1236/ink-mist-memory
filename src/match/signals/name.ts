import { normalize } from '../../memory/normalize.js';
import { expandFolders } from '../files.js';
import type { Signal } from '../types.js';

/** 一次提示命中超過這麼多個檔案或資料夾時，多半是貼上的內容或機器訊息，整批不注入。 */
export const MAX_NAME_HITS = 2;
/** 命中過多、整批不注入時 note 裡的字樣；注入報告靠它計數。 */
export const NAME_NOISE_NOTE = '視為雜訊不注入';

const ASCII_ONLY = /^[ -~]*$/;
const ALNUM = /[a-z0-9]/;

/**
 * `prompt` 是否提到 `term`（兩者皆已正規化）。純 ASCII 的詞前後不能緊接英數字，
 * 否則 `sso` 會命中 `accessories`；含中文等字元的詞照子字串比對，中文沒有單字邊界。
 */
function mentions(prompt: string, term: string): boolean {
  if (!ASCII_ONLY.test(term)) return prompt.includes(term);
  for (let i = prompt.indexOf(term); i >= 0; i = prompt.indexOf(term, i + 1)) {
    const before = prompt[i - 1] ?? '';
    const after = prompt[i + term.length] ?? '';
    if (!ALNUM.test(before) && !ALNUM.test(after)) return true;
  }
  return false;
}

/**
 * 名稱與 aliases 訊號：提示中提到某檔的名稱（資料夾型為資料夾名）或任一 alias 時，
 * 命中該檔（資料夾型為整個資料夾）全部條目。不分大小寫與全半形。
 * 資料夾型子檔的 name 不參與比對；其 aliases 已由解析層清空。
 */
const name: Signal = {
  name: 'name',
  level: 2,
  match(ctx, memory) {
    const prompt = normalize(ctx.prompt ?? '');
    if (prompt === '') return [];
    const hits = memory.files.filter((f) => {
      if (f.folder !== null && !f.isFolderIndex) return false;
      return [f.displayName, ...f.aliases].some((term) => {
        const t = normalize(term);
        return t !== '' && mentions(prompt, t);
      });
    });
    if (hits.length > MAX_NAME_HITS) {
      const names = hits.map((f) => (f.isFolderIndex ? `areas/${f.folder}/` : f.path)).join('、');
      return {
        entries: [],
        notes: [`命中 ${hits.length} 個檔案或資料夾，超過 ${MAX_NAME_HITS} 個，${NAME_NOISE_NOTE}：${names}`],
      };
    }
    return expandFolders(memory, hits).flatMap((f) => f.entries);
  },
};

export default name;
