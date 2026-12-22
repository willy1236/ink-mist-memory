import { jsonContextHook } from './json-context-hook.js';
import type { Platform } from './types.js';

/** opencode：由 `src/opencode/server.ts` 的插件呼叫，輸入輸出沿用 Claude Code 的 JSON 格式。 */
export const opencode: Platform = {
  name: 'opencode',
  maxChars: 10000,
  ...jsonContextHook,
};
