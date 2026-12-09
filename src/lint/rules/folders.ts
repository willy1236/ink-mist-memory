import fs from 'node:fs';
import path from 'node:path';
import { issue, listMemoryFiles, type Issue } from '../../memory/index.js';
import type { LintRule } from '../types.js';

const LINK = /\[\[(areas\/[^\]|#]+)\]\]/g;

/**
 * 資料夾型 areas 的 `_index.md` 子檔清單要與實際子檔一致：agent 靠這份清單決定開哪個子檔。
 * 實際子檔以磁碟為準，解析失敗被跳過的子檔也算。
 */
const folders: LintRule = ({ root, memory }) => {
  const out: Issue[] = [];
  const all = listMemoryFiles(root);
  for (const index of memory.files.filter((f) => f.isFolderIndex)) {
    const dir = `areas/${index.folder}/`;
    const children = new Set(all.filter((rel) => rel.startsWith(dir) && rel !== index.path).map((rel) => rel.replace(/\.md$/, '')));
    let body: string;
    try {
      body = fs.readFileSync(path.join(root, index.path), 'utf8');
    } catch {
      continue; // 讀不到已由解析器回報
    }
    const linked = new Set([...body.matchAll(LINK)].map((m) => m[1]!.trim().replace(/\.md$/, '')).filter((l) => l.startsWith(dir)));
    for (const child of children) {
      if (!linked.has(child)) {
        out.push(issue('index-sync', 'error', index.path, `${index.path} 的子檔清單漏了 ${child}.md`));
      }
    }
    for (const link of linked) {
      if (!children.has(link)) {
        out.push(issue('index-sync', 'error', index.path, `${index.path} 列了不存在的子檔 ${link}.md`));
      }
    }
  }
  return out;
};

export default folders;
