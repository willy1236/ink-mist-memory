import fs from 'node:fs';
import path from 'node:path';
import nameSignal, { NAME_NOISE_NOTE } from '../match/signals/name.js';
import { matchText } from '../match/user-input.js';
import { loadMemory, type Memory } from '../memory/index.js';
import { LOG_DIR_NAME } from '../shell/log.js';

/** 列進「異常」的門檻。 */
export const MAX_FAILURE_RATE = 0.01;
export const MAX_P95_MS = 1500;
/** 同一開頭至少出現這麼多次才算漏網格式：使用者手打的話很少重複，機器訊息的開頭固定。 */
const MIN_LEAK_COUNT = 2;
const TOP_FILES = 10;

interface LogRecord {
  event?: string;
  prompt?: string;
  entries?: { file: string }[];
  index?: boolean;
  notes?: string[];
  failure?: string;
  duration_ms?: number;
  timing?: { worker_called_ms?: number };
}

/** 依檔名排序的最近 `days` 個紀錄檔；壞掉的行（hook 正在寫的最後一行）略過。 */
function readRecords(root: string, days: number): LogRecord[] {
  const dir = path.join(root, LOG_DIR_NAME);
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort().slice(-days);
  const out: LogRecord[] = [];
  for (const f of files) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      if (line.trim() === '') continue;
      try {
        const rec: unknown = JSON.parse(line);
        if (typeof rec === 'object' && rec !== null) out.push(rec as LogRecord);
      } catch {
        // 不完整的行
      }
    }
  }
  return out;
}

/** nearest-rank 百分位數；沒有資料時 null。 */
function percentile(values: number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)]!);
}

const ms = (v: number | null) => (v === null ? '無資料' : `${v} ms`);
const pct = (n: number, total: number) => `${total === 0 ? '0.0' : ((n / total) * 100).toFixed(1)}%`;

/** 失敗原因的分類鍵：第一行在第一個「（」或冒號之前的文字（`SyntaxError: …` 這類例外訊息取錯誤名稱）。 */
const failureKind = (failure: string) => failure.split('\n', 1)[0]!.split(/[（：:]/, 1)[0]!.trim();

/** 開頭的分組鍵：第一行的引號內容換成「…」、去掉數字與長 id，取前 60 字；檔名、標題這類每次不同的部分不影響分組。 */
const leadKey = (text: string) =>
  (text.trimStart().split('\n', 1)[0] ?? '')
    .replace(/"[^"]*"/g, '"…"')
    .replace(/[0-9a-f]{8,}|\d+/gi, '')
    .trim()
    .slice(0, 60);

interface Leak {
  key: string;
  count: number;
  entries: number;
}

/** 用目前的 matchText 與名稱訊號重新比對，仍會靠名稱命中且開頭重複出現的提示。 */
function findLeaks(root: string, records: LogRecord[]): Leak[] {
  let memory: Memory;
  try {
    memory = loadMemory(root);
  } catch {
    return [];
  }
  const groups = new Map<string, Leak>();
  for (const r of records) {
    if (r.event !== 'UserPromptSubmit' || typeof r.prompt !== 'string') continue;
    const rest = matchText(r.prompt);
    if (rest === null || rest.trim() === '') continue;
    const ctx = { sessionId: '', cwd: '', memoryRoot: root, prompt: rest, state: { injectedIds: [], indexInjected: false } };
    const result = nameSignal.match(ctx, memory);
    const hit = (Array.isArray(result) ? result : result.entries).length;
    if (hit === 0) continue;
    const key = leadKey(rest);
    const g = groups.get(key) ?? { key, count: 0, entries: 0 };
    g.count += 1;
    g.entries += hit;
    groups.set(key, g);
  }
  return [...groups.values()].filter((g) => g.count >= MIN_LEAK_COUNT).sort((a, b) => b.count - a.count);
}

/**
 * 注入紀錄的健康報告（markdown）：異常、注入健康、注入量、漏網格式。
 * 只看依檔名排序的最近 `days` 個紀錄檔；「異常」只列超過門檻的項目，都沒有時寫「無」。
 */
export function buildReport(root: string, days: number): string {
  const records = readRecords(root, days);
  const failed = records.filter((r) => typeof r.failure === 'string');
  const ok = records.filter((r) => typeof r.failure !== 'string');
  const durations = ok.map((r) => r.duration_ms).filter((d): d is number => typeof d === 'number');
  const startup = ok.map((r) => r.timing?.worker_called_ms).filter((d): d is number => typeof d === 'number');
  const p50 = percentile(durations, 0.5);
  const p95 = percentile(durations, 0.95);

  const kinds = new Map<string, number>();
  for (const r of failed) kinds.set(failureKind(r.failure!), (kinds.get(failureKind(r.failure!)) ?? 0) + 1);

  const prompts = records.filter((r) => r.event === 'UserPromptSubmit');
  const injected = prompts.filter((r) => (r.entries?.length ?? 0) > 0).length;
  const indexed = prompts.filter((r) => r.index === true).length;
  const noise = prompts.filter((r) => r.notes?.some((n) => n.includes(NAME_NOISE_NOTE))).length;
  const perFile = new Map<string, number>();
  for (const r of records) for (const e of r.entries ?? []) perFile.set(e.file, (perFile.get(e.file) ?? 0) + 1);
  const topFiles = [...perFile].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, TOP_FILES);

  const leaks = findLeaks(root, records);

  const abnormal: string[] = [];
  if (records.length === 0) abnormal.push('- 無注入紀錄：期間內沒有任何呼叫，確認 hook 是否在運作、記憶庫路徑是否正確');
  if (records.length > 0 && failed.length / records.length > MAX_FAILURE_RATE) {
    abnormal.push(`- 失敗率 ${pct(failed.length, records.length)}，超過 ${MAX_FAILURE_RATE * 100}%`);
  }
  if (p95 !== null && p95 > MAX_P95_MS) abnormal.push(`- 成功呼叫的 p95 ${p95} ms，超過 ${MAX_P95_MS} ms`);
  if (leaks.length > 0) abnormal.push(`- 漏網格式 ${leaks.length} 種，見「漏網格式」`);

  const lines = [
    '## 異常',
    '',
    ...(abnormal.length > 0 ? abnormal : ['無']),
    '',
    '## 注入健康',
    '',
    `- 呼叫 ${records.length} 筆，失敗 ${failed.length} 筆（${pct(failed.length, records.length)}）`,
    ...[...kinds].sort((a, b) => b[1] - a[1]).map(([k, n]) => `  - ${k}：${n}`),
    `- 成功呼叫耗時：p50 ${ms(p50)}、p95 ${ms(p95)}`,
    `- 行程啟動到呼叫 worker：p95 ${ms(percentile(startup, 0.95))}`,
    '',
    '## 注入量',
    '',
    `- UserPromptSubmit ${prompts.length} 筆，有注入條目 ${injected} 筆，注入精簡索引 ${indexed} 筆`,
    `- 名稱命中過多、視為雜訊整批不注入：${noise} 筆`,
    '- 注入條目最多的檔案：',
    ...(topFiles.length > 0 ? topFiles.map(([f, n]) => `  - ${f}：${n} 條`) : ['  - 無']),
    '',
    '## 漏網格式',
    '',
    ...(leaks.length > 0
      ? leaks.map((g) => `- ${g.key}：${g.count} 次，名稱命中 ${g.entries} 條`)
      : ['無']),
    '',
  ];
  return lines.join('\n');
}
