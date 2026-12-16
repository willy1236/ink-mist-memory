import { issue, type Issue } from '../../memory/index.js';
import { MAX_ENTRIES } from '../../shell/budget.js';
import type { LintRule } from '../types.js';

/**
 * AGENTS.md「只記現況」：現況檔不寫時間經過。用字面模式抓，會有誤判，所以只給 warning。
 * - 曾經
 * - 自…起：「自」後 12 字內接「起」，中間不跨標點；「自己」「自動」開頭的詞不算
 * - 原本…現在／現已／現改／後來／改為／改成／改用：同一行內。只寫「現」「改」會把「現實」「改版」也算進去
 */
const TIME_NARRATION = [/曾經/, /自(?![己動])[^，。；、！？\n]{0,12}起/, /原本[^\n]*?(?:現在|現已|現改|後來|改為|改成|改用)/];

/** [why] 子項連同折行的續行：描述的是模型傾向，不是記憶的現況。 */
const WHY_ITEM = /^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+\[why\].*(?:\n\1[ \t]+(?![ \t]*(?:[-*+]|\d+[.)])[ \t]).*)*/gm;

/** 份量（一次注入不完的檔或資料夾）與現況檔裡的時間敘述。 */
const entries: LintRule = ({ memory }) => {
  const out: Issue[] = [];
  const folderTotals = new Map<string, number>();
  for (const f of memory.files) {
    if (f.folder !== null) {
      folderTotals.set(f.folder, (folderTotals.get(f.folder) ?? 0) + f.entries.length);
    } else if (f.entries.length > MAX_ENTRIES) {
      out.push(
        issue('entries-over-limit', 'warning', f.path, `${f.path} 有 ${f.entries.length} 條，超過單次注入上限 ${MAX_ENTRIES}，命中時要分批才注入得完`),
      );
    }
    for (const e of f.entries) {
      if (!TIME_NARRATION.some((re) => re.test(e.text.replace(WHY_ITEM, '')))) continue;
      const first = e.text.split('\n', 1)[0]!.slice(0, 60);
      out.push(issue('time-narration', 'warning', f.path, `${f.path} 的條目像在寫時間經過，現況檔只記現況：${first}`));
    }
  }
  for (const [folder, total] of folderTotals) {
    if (total <= MAX_ENTRIES) continue;
    const dir = `areas/${folder}/`;
    out.push(issue('entries-over-limit', 'warning', dir, `${dir} 共 ${total} 條，超過單次注入上限 ${MAX_ENTRIES}，命中時要分批才注入得完`));
  }
  return out;
};

export default entries;
