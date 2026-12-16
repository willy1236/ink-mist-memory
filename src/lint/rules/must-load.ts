import fs from 'node:fs';
import path from 'node:path';
import { cleanSource, extractEntries, splitFrontmatter } from '../../memory/markdown.js';
import type { Issue } from '../../memory/index.js';
import type { LintRule } from '../types.js';

const MUST_LOAD = ['preferences.md', 'conduct.md'];

/** 必載檔整份注入、不經記憶庫解析；這裡用同一個條目解析器找放錯層的 [why]。 */
const mustLoad: LintRule = ({ root }) =>
  MUST_LOAD.flatMap((file) => {
    let src: string;
    try {
      src = cleanSource(fs.readFileSync(path.join(root, file), 'utf8'));
    } catch {
      return []; // 必載檔不存在或讀不到由 session 開始時回報
    }
    const fm = splitFrontmatter(src);
    const body = fm.ok ? fm.body : src;
    const issues: Issue[] = [];
    extractEntries(file, body, () => null, issues, src.slice(0, src.length - body.length).split('\n').length - 1);
    return issues.filter((i) => i.rule === 'why-top-level');
  });

export default mustLoad;
