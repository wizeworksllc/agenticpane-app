/** Acts like Claude Code for our tests: same hooks, same window title signs. It costs nothing. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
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

const ANSWER = `I read your message. **Two things** changed:

- \`src/app.ts\` has the new date
- the tests pass, see [the notes](https://example.com/notes)

| File | Lines |
|---|---|
| src/app.ts | 12 |

\`\`\`ts
export const due = addDays(today, 30);
\`\`\`

![a picture](https://example.com/spy.png) <img src=x onerror="window.hacked = true"> [bad](javascript:window.hacked=true)`;

/** After an answer: a line in the file of the conversation, and the status line gets the plan limits. */
async function count(tokens) {
  const home = process.env.TEST_HOME;
  if (!home) return;
  const session = args[args.findIndex((a) => a === '--session-id' || a === '--resume') + 1];
  const file = path.join(home, '.claude', 'projects', 'test', `${session}.jsonl`);
  const usage = { input_tokens: 1, cache_read_input_tokens: tokens - 101, output_tokens: 100 };
  const message = { id: `${session}-${Date.now()}`, model: 'claude-test', usage };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const o = { type: 'assistant', timestamp: new Date().toISOString(), sessionId: session, cwd: process.cwd(), message };
  fs.appendFileSync(file, `${JSON.stringify(o)}\n`);
  const at = Math.floor(Date.now() / 1000);
  const rate_limits = {
    five_hour: { used_percentage: 62, resets_at: at + 7000 },
    seven_day: { used_percentage: 41.4, resets_at: at + 300_000 },
  };
  const p = spawn(process.env.TEST_SHELL ?? 'sh', ['-c', settings.statusLine.command], { windowsHide: true });
  p.stdin.end(JSON.stringify({ rate_limits }));
  let out = '';
  for await (const d of p.stdout) out += d;
  if (out) console.log(out.trim());
}

process.stdin.setRawMode(true);
// A test can see every byte that reaches the agent, and every size change.
const log = process.env.FAKE_STDIN_LOG;
if (log)
  process.stdout.on('resize', () =>
    fs.appendFileSync(log, `${JSON.stringify(`resize ${process.stdout.columns}x${process.stdout.rows}`)}\n`),
  );
let typed = '';
process.stdin.on('data', (d) => {
  if (String(d) === '\r' && typed) {
    const prompt = typed.replaceAll('\x1b[200~', '').replaceAll('\x1b[201~', '');
    typed = '';
    void hook('UserPromptSubmit', { prompt }).then(() => hook('Stop', { last_assistant_message: ANSWER }));
  } else typed += d;
  if (log) fs.appendFileSync(log, `${JSON.stringify(d.toString('latin1'))}\n`);
  if (d.includes(3)) process.exit(0);
  process.stdout.write(d.toString().replace('\r', '\r\n'));
});

const task = args.includes('--') ? args.at(-1) : '';
console.log(`\x1b[1mClaude Code\x1b[0m \x1b[90mv9.9.9${args.includes('--resume') ? ' (resumed)' : ''}\x1b[0m\r\n`);
title('✳ Claude Code');
if (/fullscreen/.test(task)) {
  // Like Claude Code in its full-screen mode: the alternate screen, and it reads the mouse (SGR).
  process.stdout.write('\x1b[?1049h\x1b[?1000h\x1b[?1002h\x1b[?1003h\x1b[?1006h');
  for (let i = 0; i < 10; i++) process.stdout.write(`agent ${i} works\r\n`);
}
if (task) {
  await sleep(300);
  // A test can hold the agent until its window is ready.
  const wait = /\bwait-for (\S+)/.exec(task)?.[1];
  while (wait && !fs.existsSync(path.join(process.env.TEST_HOME, wait))) await sleep(50);
  console.log(`\x1b[90m❯\x1b[0m ${task}\r\n`);
  await hook('UserPromptSubmit', { prompt: task });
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
  if (/helpers/.test(task)) {
    // Two subagents, as Claude Code 2.1.358 tells it. One goes on in the background after the turn.
    const held = async (file) => {
      while (!fs.existsSync(path.join(process.env.TEST_HOME, file))) await sleep(50);
    };
    await hook('SubagentStart', { agent_id: 'h1', agent_type: 'general-purpose' });
    await hook('SubagentStart', { agent_id: 'h2', agent_type: 'general-purpose' });
    await held('helpers-1');
    await hook('SubagentStop', { agent_id: 'h1' });
    const background_tasks = [{ id: 'h2', type: 'subagent', status: 'running' }];
    await hook('Stop', { last_assistant_message: 'One goes on.', background_tasks });
    title(`✳ ${task}`);
    await held('helpers-2');
    await hook('SubagentStop', { agent_id: 'h2', background_tasks });
  }
  if (/worktree/.test(task)) {
    // It works in a worktree next to the project, as people do with many agents.
    const file = path.join(`${process.cwd()}-usage`, 'src', 'from-the-agent.ts');
    await hook('PreToolUse', { tool_name: 'Write', tool_input: { file_path: file }, cwd: process.cwd() });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'export {};\n');
    await hook('PostToolUse', { tool_name: 'Write', tool_input: { file_path: file }, cwd: process.cwd() });
  }
  if (/own copy/.test(task)) {
    // It works in the folder where it started: its own copy. Two agents change the same file, as happens.
    const shared = path.join(process.cwd(), 'src', 'app.ts');
    const own = path.join(process.cwd(), 'src', `${task.split(/\W/)[0].toLowerCase()}.ts`);
    await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: shared }, cwd: process.cwd() });
    fs.writeFileSync(shared, `export const app = 'app';\nexport const by = ${JSON.stringify(task)};\n`);
    fs.writeFileSync(own, `export const done = true;\n`);
    await hook('PostToolUse', { tool_name: 'Edit', tool_input: { file_path: shared }, cwd: process.cwd() });
    console.log(ok(`Updated src/app.ts and ${path.basename(own)}`));
  }
  if (/slow/.test(task)) {
    await hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'pnpm test --watch' }, cwd: process.cwd() });
    await sleep(600_000);
  }
  await count(48_200);
  console.log('\r\nDone.');
  await hook('Stop', { last_assistant_message: 'Done.' });
  title(`✳ ${task}`);
}
prompt();
