// 找出可能漏網的機器訊息：用目前 dist 的 matchText 與名稱訊號，重新比對注入紀錄裡的提示，
// 現在仍會靠名稱命中的依開頭分組，只列出現至少兩次的開頭（使用者手打的話很少重複，機器訊息的開頭固定）。
// 新格式出現時看這份清單補規則。用法：node scripts/find-leaks.mjs <記憶庫路徑> [天數，預設 7]；需先 pnpm build。
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import nameSignal from '../dist/match/signals/name.js';
import { matchText } from '../dist/match/user-input.js';
import { loadMemory } from '../dist/memory/index.js';

const [root, daysArg = '7'] = process.argv.slice(2);
if (!root) {
  process.stderr.write('用法：node scripts/find-leaks.mjs <記憶庫路徑> [天數]\n');
  process.exit(2);
}
const logDir = path.join(root, '_injection-log');
const memory = loadMemory(root);
const files = fs.readdirSync(logDir).filter((f) => f.endsWith('.jsonl')).sort().slice(-Number(daysArg));

/** 開頭第一行去掉數字、id 與引號內容後取前 60 字，同一種訊息歸到同一組。 */
function shape(text) {
  const line = text.trimStart().split('\n', 1)[0] ?? '';
  return line
    .replace(/"[^"]*"/g, '"…"')
    .replace(/[0-9a-f]{8,}|\d+/gi, 'N')
    .slice(0, 60);
}

const groups = new Map();
for (const f of files) {
  for (const line of fs.readFileSync(path.join(logDir, f), 'utf8').split('\n')) {
    if (line.trim() === '') continue;
    const rec = JSON.parse(line);
    if (rec.event !== 'UserPromptSubmit' || typeof rec.prompt !== 'string') continue;
    const rest = matchText(rec.prompt);
    if (rest === null || rest.trim() === '') continue;
    const result = nameSignal.match({ sessionId: '', cwd: '', memoryRoot: root, prompt: rest, state: { injectedIds: [], indexInjected: false } }, memory);
    const named = (Array.isArray(result) ? result : result.entries).length;
    if (named === 0) continue;
    const key = shape(rest);
    const g = groups.get(key) ?? { count: 0, entries: 0, sample: rest };
    g.count += 1;
    g.entries += named;
    groups.set(key, g);
  }
}

const rows = [...groups.entries()].filter(([, g]) => g.count >= 2).sort((a, b) => b[1].count - a[1].count);
process.stdout.write(`掃描 ${files.length} 天，${rows.length} 種開頭重複出現且現在仍會靠名稱命中：\n\n`);
for (const [key, g] of rows) {
  process.stdout.write(`${String(g.count).padStart(4)} 次  ${String(g.entries).padStart(4)} 條  ${key}\n`);
}
