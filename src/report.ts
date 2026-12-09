#!/usr/bin/env node
/**
 * 注入紀錄健康報告：`node dist/report.js --memory-root <路徑> [--days N]`，預設 7 天，markdown 輸出到 stdout。
 * 參數錯誤或記憶庫不存在時 exit 2。
 */
import fs from 'node:fs';
import { buildReport } from './report/index.js';
import { parseMemoryRoot } from './shell/cli.js';

const DEFAULT_DAYS = 7;
const argv = process.argv.slice(2);
const root = parseMemoryRoot(argv);
const i = argv.indexOf('--days');
const days = i >= 0 ? Number(argv[i + 1] === '' ? NaN : argv[i + 1]) : DEFAULT_DAYS;
const rootExists = root !== undefined && fs.statSync(root, { throwIfNoEntry: false })?.isDirectory() === true;
if (!rootExists || !Number.isInteger(days) || days < 1) {
  process.stderr.write('用法：node dist/report.js --memory-root <記憶庫路徑> [--days <正整數>]\n');
  process.exit(2);
}
process.stdout.write(buildReport(root, days));
