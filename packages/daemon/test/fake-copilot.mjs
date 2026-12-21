/** Acts like GitHub Copilot for our tests: the same hooks, and the same signs at the bottom of the screen. */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log("GitHub Copilot CLI 9.9.8.\nRun 'copilot update' to check for updates.");
  process.exit(0);
}
const after = (name) => args[args.indexOf(name) + 1];
const dir = after('--plugin-dir');
const { hooks } = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'));
const { url, headers } = JSON.parse(fs.readFileSync(path.join(dir, hooks), 'utf8')).hooks.Stop[0];
const hook = (hook_event_name, extra = {}) =>
  fetch(url, { method: 'POST', headers, body: JSON.stringify({ hook_event_name, ...extra }) }).catch(() => {});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rule = '─'.repeat(40);
const draw = (body, foot) => process.stdout.write(`\x1b[2J\x1b[H${body}\r\n${rule}\r\n❯ \r\n${rule}\r\n ${foot}\r\n`);
const ready = (body) => draw(body, 'Interactive · Manual Approval · / commands');
const works = (body) => draw(body, '◎ Working · 1 KiB ctrl+c interrupt');

let onKey = () => {};
process.stdin.setRawMode(true);
process.stdin.on('data', (d) => (d.includes(3) ? process.exit(0) : onKey(d.toString())));
const task = args.find((a) => a.startsWith('--interactive='))?.slice(14);
const first = `Copilot session ${after('--session-id')}`;
process.stdout.write('\x1b]0;GitHub Copilot\x07');
if (!task) ready(first);
else {
  works(`${first} TASK ${task}`);
  await hook('UserPromptSubmit', { session_id: after('--session-id') });
  process.stdout.write('\x1b]0;Adding a package - GitHub Copilot\x07');
  await sleep(300);
  process.stdout.write(
    '\x1b[2J\x1b[HDo you want to run this command?\r\n❯ 1. Yes\r\n↑/↓ · enter to select · esc to cancel\r\n',
  );
  await hook('Notification', {
    sessionId: after('--session-id'),
    notification_type: 'permission_prompt',
    message: 'Run command: pnpm add ws',
  });
  onKey = async (k) => {
    onKey = () => {};
    if (k === '\x1b') return ready('Operation cancelled by user');
    works('Running it');
    await sleep(4000);
    await hook('PostToolUse');
    await hook('Stop');
    ready('Done.');
  };
}
