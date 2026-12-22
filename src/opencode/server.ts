/**
 * opencode v2 插件：在 opencode 行程內接 session hook，另開 node 執行 `dist/hook.js` 取得注入內容。
 *
 * - `prompt`：送出提示時比對記憶，結果存進該則訊息的 metadata，不改動使用者看到的文字
 * - `context`：每次呼叫模型前，把必載內容放進 system，把 metadata 裡的記憶接回所屬訊息；
 *   兩者每次都放在相同位置，不影響 prompt cache
 * - `compaction`：壓縮後舊訊息連同記憶一起消失，重置去重
 *
 * 子 agent 的 session（有 parentID）不注入。`prompt` hook 丟例外會讓提示送不出去，所以任何錯誤都不外拋。
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const METADATA_KEY = 'inkMistMemory';
/** 大於 hook.js 自己的 3 秒時限，讓它先輸出失敗通知。 */
const HOOK_TIMEOUT_MS = 10_000;
const HOOK = fileURLToPath(new URL('../hook.js', import.meta.url));
const FALLBACK = '記憶自動注入失敗：無法執行記憶 hook。請在回覆中提一句「這次記憶自動注入失敗」。';

interface TextPart { type: 'text'; text: string }
interface PromptEvent {
  readonly sessionID: string;
  prompt: { text: string };
  metadata?: Record<string, unknown>;
}
interface ContextEvent {
  readonly sessionID: string;
  system: TextPart[];
  messages: { role: string; content: unknown; metadata?: Record<string, unknown> }[];
}
interface SessionInfo { parentID?: string; location?: { directory?: string } }
export interface PluginContext {
  options?: Record<string, unknown>;
  location: { directory: string };
  session: {
    get(input: { sessionID: string }): Promise<SessionInfo>;
    hook(name: 'prompt', callback: (event: PromptEvent) => Promise<void>): Promise<unknown>;
    hook(name: 'context' | 'compaction', callback: (event: ContextEvent) => Promise<void>): Promise<unknown>;
  };
}

/** 執行 hook.js 並取出注入文字；沒有內容時為空字串，不丟例外。 */
function runHook(memoryRoot: string | undefined, input: Record<string, unknown>): Promise<string> {
  return new Promise((resolve) => {
    const args = [HOOK, '--platform', 'opencode', ...(memoryRoot ? ['--memory-root', memoryRoot] : [])];
    // opencode 是打包過的執行檔，process.execPath 不是 node
    const child = spawn('node', args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, timeout: HOOK_TIMEOUT_MS });
    const chunks: Buffer[] = [];
    child.on('error', () => resolve(FALLBACK));
    child.stdin.on('error', () => undefined);
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('close', (code) => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (code === 0 && text === '') return resolve('');
      try {
        const output = JSON.parse(text) as { hookSpecificOutput: { additionalContext: string } };
        resolve(output.hookSpecificOutput.additionalContext);
      } catch {
        resolve(FALLBACK);
      }
    });
    child.stdin.end(JSON.stringify(input));
  });
}

function appendText(message: ContextEvent['messages'][number], text: string): void {
  if (typeof message.content === 'string') message.content = `${message.content}\n\n${text}`;
  else if (Array.isArray(message.content)) message.content = [...(message.content as unknown[]), { type: 'text', text }];
}

export default {
  id: 'ink-mist-memory',
  async setup(ctx: PluginContext): Promise<void> {
    const option = ctx.options?.memoryRoot;
    const memoryRoot = typeof option === 'string' ? option : undefined;
    /** 各 session 的工作目錄；子 agent 為 null。 */
    const sessions = new Map<string, Promise<string | null>>();
    /** 各 session 的必載內容。 */
    const required = new Map<string, Promise<string>>();

    const cwdOf = (sessionID: string): Promise<string | null> => {
      let found = sessions.get(sessionID);
      if (!found) {
        found = ctx.session.get({ sessionID }).then(
          (info) => (info.parentID ? null : info.location?.directory ?? ctx.location.directory),
          () => {
            sessions.delete(sessionID);
            return ctx.location.directory;
          },
        );
        sessions.set(sessionID, found);
      }
      return found;
    };
    const start = (sessionID: string, cwd: string, source: 'resume' | 'compact'): Promise<string> => {
      const text = runHook(memoryRoot, { hook_event_name: 'SessionStart', session_id: sessionID, cwd, source });
      required.set(sessionID, text);
      return text;
    };

    await ctx.session.hook('prompt', async (event) => {
      const cwd = await cwdOf(event.sessionID);
      if (cwd === null) return;
      const text = await runHook(memoryRoot, {
        hook_event_name: 'UserPromptSubmit', session_id: event.sessionID, cwd, prompt: event.prompt.text,
      });
      if (text !== '') event.metadata = { ...event.metadata, [METADATA_KEY]: text };
    });

    await ctx.session.hook('context', async (event) => {
      const cwd = await cwdOf(event.sessionID);
      if (cwd === null) return;
      // 一律用 resume：插件重新載入後第一次呼叫時，之前注入的記憶仍在對話裡，去重要延續
      const text = await (required.get(event.sessionID) ?? start(event.sessionID, cwd, 'resume'));
      if (text !== '') event.system.push({ type: 'text', text });
      for (const message of event.messages) {
        const memory = message.metadata?.[METADATA_KEY];
        if (message.role === 'user' && typeof memory === 'string') appendText(message, memory);
      }
    });

    await ctx.session.hook('compaction', async (event) => {
      const cwd = await cwdOf(event.sessionID);
      if (cwd !== null) await start(event.sessionID, cwd, 'compact');
    });
  },
};
