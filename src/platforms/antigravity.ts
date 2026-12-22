import type { CoreEvent } from '../shell/types.js';
import type { Platform } from './types.js';

const EVENTS = new Map<string, CoreEvent>([
  ['SessionStart', 'session-start'],
  ['PreInvocation', 'prompt-submit'],
]);

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * Antigravity CLI（agy）：輸入欄位為 camelCase，沒有「送出提示」事件，改用每次呼叫模型前的 `PreInvocation`，
 * 只處理每回合第一次（`invocationNum` 為 0；protojson 可能省略值為 0 的欄位）。
 * 輸出以嚴格的 protojson 解析，不能有多餘欄位，沒有內容時也要是 JSON 物件。
 */
export const antigravity: Platform = {
  name: 'antigravity',
  maxChars: 10000,
  emptyOutput: '{}',
  readInput(raw) {
    const nativeEvent = str(raw.hookEventName);
    const event = nativeEvent === undefined ? undefined : EVENTS.get(nativeEvent);
    const prompt = event === 'prompt-submit' ? str(raw.lastUserInput) : undefined;
    const workspace: unknown = Array.isArray(raw.workspacePaths) ? raw.workspacePaths[0] : undefined;
    const followUp = event === 'prompt-submit' && Number(raw.invocationNum ?? 0) > 0;
    return {
      ...(event !== undefined && { event }),
      ...(nativeEvent !== undefined && { nativeEvent }),
      sessionId: str(raw.conversationId) ?? '',
      cwd: str(raw.cwd) || str(workspace) || '',
      ...(prompt !== undefined && { prompt }),
      ...(followUp && { ignore: true }),
    };
  },
  formatOutput(_input, context) {
    return JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: context } }] });
  },
};
