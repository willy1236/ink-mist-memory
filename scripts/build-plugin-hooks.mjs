import fs from 'node:fs';

const { entrypoint, platforms } = JSON.parse(fs.readFileSync('hook-declaration.json', 'utf8'));
const { events, handler } = platforms['claude-code'];
const substitutions = new Map([
  ['{{entrypoint}}', '${CLAUDE_PLUGIN_ROOT}/' + entrypoint],
  ['{{memoryRoot}}', '${user_config.memory_root}'],
]);
const args = handler.args.map((arg) => arg.replace(/\{\{\w+\}\}/g, (placeholder) => {
  if (!substitutions.has(placeholder)) throw new Error(`Unknown hook placeholder: ${placeholder}`);
  return substitutions.get(placeholder);
}));
const hooks = Object.fromEntries(Object.entries(events).map(([event, group]) => [
  event, [{ ...group, hooks: [{ ...handler, args }] }],
]));

fs.mkdirSync('hooks', { recursive: true });
fs.writeFileSync('hooks/hooks.json', JSON.stringify({ hooks }, null, 2) + '\n');
