import fs from 'node:fs';
import { issue, type Issue } from '../../memory/index.js';
import type { LintRule } from '../types.js';

/** repos 路徑要用 `/`、且確實存在；路徑錯了工作目錄訊號就永遠不會命中。 */
const repos: LintRule = ({ memory }) => {
  const out: Issue[] = [];
  for (const f of memory.files) {
    for (const repo of f.repos) {
      if (repo.includes('\\')) {
        out.push(issue('repos-backslash', 'error', f.path, `${f.path} 的 repos「${repo}」用了 \\，路徑一律用 /`));
      }
      if (!fs.existsSync(repo)) {
        out.push(issue('repos-missing', 'error', f.path, `${f.path} 的 repos「${repo}」在這台電腦上不存在`));
      }
    }
  }
  return out;
};

export default repos;
