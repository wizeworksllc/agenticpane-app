/** Acts like Claude Code for the App Store video: the same hooks, made-up work, no account and no cost. */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('9.9.9 (Claude Code)');
  process.exit(0);
}
if (args[0] === 'auth') {
  console.log('{"loggedIn": true}');
  process.exit(0);
}
if (args[0] === 'login') {
  console.log('Logged in');
  process.exit(0);
}
const settings = JSON.parse(fs.readFileSync(args[args.indexOf('--settings') + 1], 'utf8'));
const { url } = settings.hooks.PermissionRequest[0].hooks[0];
const cwd = process.cwd();
const hook = (hook_event_name, extra = {}) =>
  fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.AGENTICPANE_HOOK_TOKEN}` },
    body: JSON.stringify({ hook_event_name, cwd, ...extra }),
  })
    .then((r) => r.json())
    .catch(() => ({}));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const color = (n, t) => `\x1b[${n}m${t}\x1b[0m`;
/** The sign in the title of the window is how AgenticPane knows that a quiet agent still works. */
const sign = (works) => process.stdout.write(`\x1b]0;${works ? '◐' : '✳'} Claude Code\x07`);
const say = (t) => console.log(`${color(97, '●')} ${t}\r`);
const note = (t) => console.log(`  ${color(90, `└ ${t}`)}\r`);

const run = async (command, seconds, result) => {
  await hook('PreToolUse', { tool_name: 'Bash', tool_input: { command } });
  say(`${color(1, 'Run')} ${command}`);
  await sleep(seconds * 1000);
  note(result);
  await hook('PostToolUse', { tool_name: 'Bash', tool_input: { command } });
};
const read = async (file, seconds) => {
  await hook('PreToolUse', { tool_name: 'Read', tool_input: { file_path: path.join(cwd, file) } });
  say(`${color(1, 'Read')} ${file}`);
  await sleep(seconds * 1000);
};
const edit = async (file, seconds, change) => {
  await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: path.join(cwd, file) } });
  say(`${color(1, 'Edit')} ${file}`);
  if (change) fs.writeFileSync(path.join(cwd, file), change(fs.readFileSync(path.join(cwd, file), 'utf8')));
  await sleep(seconds * 1000);
  note('Saved');
  await hook('PostToolUse', { tool_name: 'Edit', tool_input: { file_path: path.join(cwd, file) } });
};
const ask = async (command) => {
  say(`I need to run ${color(96, command)}.`);
  sign(false);
  // Not with fetch: it stops to wait after 5 minutes, and a slow Mac needs longer before the camera runs.
  const r = await new Promise((ok) => {
    const headers = { authorization: `Bearer ${process.env.AGENTICPANE_HOOK_TOKEN}` };
    const q = http.request(url, { method: 'POST', headers }, async (res) => {
      let body = '';
      for await (const c of res) body += c;
      ok(JSON.parse(body || '{}'));
    });
    q.on('error', () => ok({}));
    q.end(JSON.stringify({ hook_event_name: 'PermissionRequest', cwd, tool_name: 'Bash', tool_input: { command } }));
  });
  sign(true);
  return r.hookSpecificOutput?.decision.behavior === 'allow';
};
/** The film decides when the next thing happens. */
const cue = async (name) => {
  while (!fs.existsSync(path.join(process.env.TEST_HOME, name))) await sleep(50);
};
const end = async (words) => {
  console.log(`\r\n${words}\r`);
  await hook('Stop', { last_assistant_message: words });
  sign(false);
};

const invoice = (t) =>
  t
    .replace('const due = invoice.createdAt;', 'const due = addDays(invoice.sentAt, 30);')
    .replace(
      "import { format } from './format';",
      "import { addDays } from 'date-fns';\nimport { format } from './format';",
    );

const busy =
  (...steps) =>
  async () => {
    for (let n = 0; ; n++) await steps[n % steps.length]();
  };

const work = {
  'Fix the due date on invoices': async () => {
    await read('src/invoice.ts', 1);
    if (!(await ask('pnpm add date-fns'))) return end('I stopped. Nothing changed.');
    await run('pnpm add date-fns', 2, 'Added 1 package');
    await edit('src/invoice.ts', 2, invoice);
    await run('pnpm test invoice', 3, color(32, '24 tests passed'));
    await read('src/invoice.test.ts', 2);
    await run('pnpm test', 14, color(32, '212 tests passed'));
    await end('The due date is now 30 days after the invoice is sent. All tests pass.');
  },
  'Make the search faster': async () => {
    await read('src/search.ts', 1);
    await run('pnpm bench search', 1, 'Search takes 840 ms');
    await hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'pnpm bench search' } });
    await cue('search-asks');
    if (!(await ask('pnpm db:index products'))) return end('I did not add the index.');
    await run('pnpm db:index products', 4, 'Index is ready');
    await run('pnpm bench search', 60, color(32, 'Search takes 60 ms'));
    await end('Search is 14 times faster.');
  },
  'Write tests for the cart': busy(
    () => edit('src/cart.test.ts', 4),
    () => run('pnpm test cart', 5, color(32, '18 tests passed')),
    () => read('src/cart.ts', 3),
  ),
  'Move the docs to the new layout': busy(
    () => read('guide/start.md', 3),
    () => edit('guide/start.md', 5),
    () => run('pnpm build', 5, 'Built 46 pages'),
  ),
  'Update the app icons': async () => {
    await edit('icons.json', 0.2);
    await end('All 12 icons are new, in light and dark.');
  },
  'Add a dark splash screen': () => end('The splash screen now follows the theme of the phone.'),
  'Remove the old coupon code': () => end('I removed 340 lines that nothing used. All tests pass.'),
  'Fix the broken links': () => end('I fixed 8 links in 5 pages.'),
  'Translate the app to Spanish': busy(
    () => edit('icons.json', 6),
    () => run('pnpm test i18n', 5, color(32, '31 tests passed')),
  ),
  'Find the slow test': async () => {
    await run('pnpm test --slow', 0.2, 'login.test.ts took 9.2 s');
    await end('It waited for a real timer. It now takes 0.3 s.');
  },
};
const other = busy(
  () => read('src/settings.ts', 2),
  () => edit('src/settings.ts', 4),
  () => run('pnpm test settings', 4, color(32, '9 tests passed')),
);

process.stdin.setRawMode(true);
process.stdin.on('data', (d) => {
  if (d.includes(3)) process.exit(0);
});
const task = args.includes('--') ? args.at(-1) : '';
console.log(`${color(1, 'Claude Code')}\r\n\r`);
sign(false);
if (task) {
  await sleep(300);
  console.log(`${color(90, '❯')} ${task}\r\n\r`);
  await hook('UserPromptSubmit', { prompt: task });
  sign(true);
  await (work[task] ?? other)();
}
process.stdout.write(`\r\n${color(90, '❯')} `);
