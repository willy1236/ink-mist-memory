#!/usr/bin/env node
/**
 * 記憶庫 lint：`node dist/lint.js --memory-root <路徑> [--json]`。
 * exit code：有 error 為 1，只有 warning 或沒有問題為 0，參數錯誤或記憶庫不存在為 2。
 */
import fs from 'node:fs';
import { lintMemory } from './lint/index.js';
import { parseMemoryRoot } from './shell/cli.js';

const argv = process.argv.slice(2);
const root = parseMemoryRoot(argv);
if (root === undefined || !fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
  process.stderr.write(`用法：node dist/lint.js --memory-root <記憶庫路徑> [--json]${root === undefined ? '' : `\n記憶庫不存在：${root}`}\n`);
  process.exit(2);
}

const issues = lintMemory(root);
if (argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(issues, null, 2)}\n`);
} else {
  for (const i of issues) process.stdout.write(`${i.level.padEnd(7)} ${i.rule.padEnd(22)} ${i.file ?? '-'}  ${i.message}\n`);
  const errors = issues.filter((i) => i.level === 'error').length;
  process.stdout.write(`\n${errors} 個 error，${issues.length - errors} 個 warning\n`);
}
process.exit(issues.some((i) => i.level === 'error') ? 1 : 0);
