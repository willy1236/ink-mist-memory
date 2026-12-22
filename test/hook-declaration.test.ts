import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';

test('build generates Claude Code plugin hooks from the declaration', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-mist-hooks-'));
  try {
    fs.copyFileSync('hook-declaration.json', path.join(directory, 'hook-declaration.json'));
    execFileSync(process.execPath, [path.resolve('scripts/build-plugin-hooks.mjs')], { cwd: directory });

    const declaration = JSON.parse(fs.readFileSync('hook-declaration.json', 'utf8'));
    const plugin = JSON.parse(fs.readFileSync(path.join(directory, 'hooks/hooks.json'), 'utf8'));
    const { events, handler } = declaration.platforms['claude-code'];
    const args = handler.args.map((arg: string) => arg
      .replace('{{entrypoint}}', '${CLAUDE_PLUGIN_ROOT}/' + declaration.entrypoint)
      .replace('{{memoryRoot}}', '${user_config.memory_root}'));

    expect(plugin).toEqual({
      hooks: Object.fromEntries(Object.entries(events).map(([event, group]) => [
        event, [{ ...Object(group), hooks: [{ ...handler, args }] }],
      ])),
    });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('antigravity declares its native events', () => {
  const { events, handler } = JSON.parse(fs.readFileSync('hook-declaration.json', 'utf8')).platforms.antigravity;
  expect(events).toEqual({ SessionStart: {}, PreInvocation: {} });
  expect(handler.args).toEqual(['{{entrypoint}}', '--platform', 'antigravity', '--memory-root', '{{memoryRoot}}']);
  expect(handler.timeout).toBeGreaterThan(3);
});

test.each(['claude-code', 'codex'])('%s declares both injection events and a runnable entry point', (platform) => {
  const declaration = JSON.parse(fs.readFileSync('hook-declaration.json', 'utf8'));
  const { events, handler } = declaration.platforms[platform];
  expect(Object.keys(events).sort()).toEqual(['SessionStart', 'UserPromptSubmit']);
  expect(new RegExp(events.SessionStart.matcher).test('startup')).toBe(true);
  expect(events.UserPromptSubmit).not.toHaveProperty('matcher');
  expect(handler.command).toBe('node');
  expect(handler.args[0]).toBe('{{entrypoint}}');
  expect(handler.args).toContain('{{memoryRoot}}');
  expect(handler.timeout).toBeGreaterThan(3);
  if (platform === 'codex') expect(handler.additionalContextLimit).toBeGreaterThan(0);
  expect(fs.existsSync(declaration.entrypoint)).toBe(true);
});
