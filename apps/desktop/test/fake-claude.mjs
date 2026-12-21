/** Acts like Claude Code for our tests: same hooks, same window title signs. It costs nothing. */
import fs from 'node:fs';

const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('9.9.9 (Claude Code)');
  process.exit(0);
}
if (args[0] === 'auth') {
  console.log('{"loggedIn": true}');
  process.exit(0);
}
const settings = JSON.parse(fs.readFileSync(args[args.indexOf('--settings') + 1], 'utf8'));
const { url } = settings.hooks.PermissionRequest[0].hooks[0];
const hook = (hook_event_name, extra = {}) =>
  fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.AGENTICPANE_HOOK_TOKEN}` },
    body: JSON.stringify({ hook_event_name, ...extra }),
  })
    .then((r) => r.json())
    .catch(() => ({}));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const title = (t) => process.stdout.write(`\x1b]0;${t}\x07`);
const blue = (t) => `\x1b[94m${t}\x1b[0m`;
const ok = (t) => `\x1b[32m✓\x1b[0m ${t}`;
const prompt = () => process.stdout.write('\r\n\x1b[90m❯\x1b[0m ');

process.stdin.setRawMode(true);
process.stdin.on('data', (d) => {
  if (d.includes(3)) process.exit(0);
  process.stdout.write(d.toString().replace('\r', '\r\n'));
});

const task = args.includes('--') ? args.at(-1) : '';
console.log(`\x1b[1mClaude Code\x1b[0m \x1b[90mv9.9.9${args.includes('--resume') ? ' (resumed)' : ''}\x1b[0m\r\n`);
title('✳ Claude Code');
if (task) {
  await sleep(300);
  console.log(`\x1b[90m❯\x1b[0m ${task}\r\n`);
  await hook('UserPromptSubmit');
  title(`◐ ${task}`);
  console.log(blue('Reading the workspace state ...'));
  console.log(ok('Updated src/workspace/store.ts'));
  if (/ask/.test(task)) {
    console.log(blue('\r\nI need the ws package for this.'));
    title(`✳ ${task}`);
    const r = await hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'pnpm add ws' } });
    title(`◐ ${task}`);
    console.log(ok(`You said: ${r.hookSpecificOutput?.decision.behavior ?? 'nothing'}`));
  }
  if (/slow/.test(task)) await sleep(600_000);
  console.log('\r\nDone.');
  await hook('Stop');
  title(`✳ ${task}`);
}
prompt();
