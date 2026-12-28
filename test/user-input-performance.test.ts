import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { matchText } from '../src/match/user-input.js';

/** 回傳耗時毫秒；超過上限就中斷（指數回溯中的正規表示式也中斷得了），不讓測試卡住。 */
function time(prompt: string): number {
  const start = performance.now();
  runInNewContext('run()', { run: () => matchText(prompt) }, { timeout: 8000 });
  return performance.now() - start;
}

describe('matchText：通用規則的處理時間隨長度線性增加', () => {
  const block = '<<<\nshark\n>>>\n';
  it.each<[string, (length: number) => string]>([
    ['標頭、文字、多個區塊', (n) => `[Orca: note]\ncompare\n${block.repeat(n / block.length)}keep`],
    ['標頭後接一長串沒收尾的標頭開頭', (n) => `[A]\n${'[B\n'.repeat(n / 3)}`],
    ['連續的標頭、文字、區塊', (n) => `[A]\nfoo\n${block}`.repeat(n / 22)],
    ['點號分隔的長字串', (n) => 'a.'.repeat(n / 2)],
    ['減號分隔的長字串', (n) => 'a-'.repeat(n / 2)],
  ])('%s', (_name, prompt) => {
    const best = (length: number) => {
      const p = prompt(length);
      return Math.min(time(p), time(p), time(p));
    };
    const short = best(100_000);
    // 長度 4 倍：線性約 4 倍、平方約 16 倍；50 ms 底數吸收計時雜訊。
    expect(best(400_000)).toBeLessThan(Math.max(short, 50) * 10);
  }, 90_000);
});
