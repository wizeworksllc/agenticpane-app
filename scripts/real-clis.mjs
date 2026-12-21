/**
 * Checks the daemon with the real Claude Code, Codex and Copilot, on the logins of the person who runs it.
 * It costs two very small tasks for each. Usage: node scripts/real-clis.mjs <a git folder that they trust> [claude codex copilot]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findProgram } from '../packages/adapters/src/index.ts';
import { runtimeHere } from '../packages/daemon/src/index.ts';
import { Client, connectOrStart, pipePath, readOrMakeSecret } from '../packages/wire/src/index.ts';

const [, , project, ...only] = process.argv;
const which = only.length ? only : ['claude', 'codex', 'copilot'];
if (!project) throw new Error('Give a project folder.');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-real-'));
const data = path.join(root, 'data');
// Its own settings folder, so that this test does not add to the folders that the user trusts.
const env = { ...process.env, COPILOT_HOME: path.join(root, 'copilot') };

// The cheapest models are enough here.
const cheap = {
  claude: ['--model', 'haiku', '--permission-mode', 'default'],
  codex: ['-c', 'model="gpt-6-luna"', '-c', 'model_reasoning_effort="low"', '-c', 'approval_policy="on-request"'],
};
const bin = path.join(root, 'bin');
fs.mkdirSync(bin);
for (const [name, extra] of Object.entries(cheap)) {
  if (!which.includes(name)) continue;
  const p = findProgram(name);
  if (!p) throw new Error(`${name} is not installed`);
  const js = path.join(bin, `${name}.js`);
  fs.writeFileSync(
    js,
    `const { spawnSync } = require('node:child_process');
     const args = process.argv.slice(2);
     // Codex does not take a new approval policy for an old conversation.
     const extra = ${JSON.stringify(extra)}.filter((x) => !(args[0] === 'resume' && x.startsWith('approval_policy')));
     while (extra.at(-1) === '-c') extra.pop();
     const r = spawnSync(${JSON.stringify(p.file)}, [...${JSON.stringify(p.first)}, ...extra, ...args], { stdio: 'inherit', windowsHide: true });
     process.exit(r.status ?? 1);`,
  );
  fs.writeFileSync(path.join(bin, `${name}.cmd`), `@"${process.execPath}"  "%~dp0\\${name}.js" %*\r\n`);
  fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`, { mode: 0o755 });
}
const pathKey = Object.keys(env).find((k) => /^path$/i.test(k));
env[pathKey] = bin + path.delimiter + env[pathKey];
// `claude.exe` later on the path would win over our `.cmd`, so take those folders out.
if (process.platform === 'win32') {
  env[pathKey] = env[pathKey]
    .split(';')
    .filter((d) => d === bin || !['claude', 'codex'].some((n) => fs.existsSync(path.join(d, `${n}.exe`))))
    .join(';');
}

const rt = runtimeHere();
const c = await connectOrStart(pipePath(data, 'daemon'), readOrMakeSecret(data), () =>
  spawn(rt.node, [rt.daemon, data, '0'], { env, detached: true, windowsHide: true, stdio: 'ignore' }).unref(),
);
const t0 = Date.now();
const seen = {};
const track = (s) => {
  for (const a of s.agents) {
    const line = `${a.status}${a.question ? ` [${a.question.title}] ${a.question.detail}` : ''}${a.note ? ` (${a.note})` : ''}`;
    const list = (seen[a.id] ??= []);
    if (list.at(-1)?.line !== line) {
      list.push({ line });
      console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s ${a.cli.padEnd(6)} ${line}   "${a.title}"`);
    }
  }
};
c.on('event', (m) => m.ev === 'state' && track(m.state));
const agent = async (id) => (await c.call('state')).agents.find((a) => a.id === id);
const until = async (id, ok, what, ms = 40_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const a = await agent(id);
    if (ok(a)) return a;
    if (Date.now() > end || a.status === 'failed') throw new Error(`${a.cli}: ${what} never came. Now: ${a.status} ${a.note ?? ''}`);
    await sleep(80);
  }
};
await c.call('state'); // the daemon is ready, so the terminal host runs too
const host = await Client.connect(pipePath(data, 'pty-host'), readOrMakeSecret(data));

let failed = 0;
async function check(cli) {
  let id;
  try {
    const w = await c.call('workspace.add', { path: project });
    const mark = (n) => path.join(project, `ap-${cli}-${n}.txt`);
    for (const n of [1, 2]) fs.rmSync(mark(n), { force: true });
    const script = path.join(project, `ap-${cli}.cjs`);
    fs.writeFileSync(script, `require('fs').writeFileSync(require('path').join(__dirname, 'ap-${cli}-' + process.argv[2] + '.txt'), 'x')`);
    const how = cli === 'codex' ? ' with escalated permissions (sandbox_permissions=require_escalated)' : '';
    const ask = (n) => `Run this command${how}: node ap-${cli}.cjs ${n} -- then say only OK. Do not ask me in text first.`;
    ({ id } = await c.call('agent.start', { workspaceId: w.id, cli, task: ask(1) }));
    const copilot = cli === 'copilot';
    if (copilot) {
      await until(id, (x) => x.question?.title.includes('trust'), 'the question about trust');
      await c.call('term.write', { id, data: '\r' });
    }
    const real = (x) => x.status === 'needs' && (copilot ? x.question.title === 'Run this command?' : x.question.answerable);
    let a = await until(id, real, 'a question');
    await sleep(2500); // the title settles: the question must still be there
    a = await agent(id);
    if (a.status !== 'needs') throw new Error(`${cli}: the question went away by itself`);
    if (copilot) await c.call('term.write', { id, data: '\r' });
    else await c.call('agent.answer', { id, questionId: a.question.id, yes: true });
    await until(id, (x) => x.status === 'done', 'the end of the task');
    if (!fs.existsSync(mark(1))) throw new Error(`${cli}: the command did not run after Yes`);

    // The same again, but answered in the terminal.
    await c.call('term.write', { id, data: ask(2) });
    await sleep(700);
    await c.call('term.write', { id, data: '\r' });
    await until(id, (x) => x.status === 'needs', 'a second question');
    await sleep(1500);
    await c.call('term.write', { id, data: { claude: '1', codex: 'y', copilot: '\r' }[cli] });
    await until(id, (x) => x.status === 'done', 'the second end');
    if (!fs.existsSync(mark(2))) throw new Error(`${cli}: the command did not run after a Yes in the terminal`);

    // The daemon reads all files of this computer for the first time now, the newest first.
    let tokens;
    for (const end = Date.now() + 40_000; !tokens && Date.now() < end; await sleep(300))
      tokens = (await c.call('usage.agents', {}))[id];
    if (!tokens) throw new Error(`${cli}: no tokens were counted`);
    const { limits } = await c.call('usage.read', { from: null, to: null, step: 'week' });
    const mine = limits.filter((l) => l.cli === cli).map((l) => `${l.minutes / 60} hours: ${l.percent}%`);
    console.log(`       ${cli} used ${tokens.fresh} new and ${tokens.cached} old tokens. Plan: ${mine.join(', ') || '-'}`);
    if (process.env.SHOW) console.log(await host.call('screen', { id }));

    // Once in two steps, and once in one.
    await c.call('agent.stop', { id });
    await c.call('agent.resume', { id });
    await until(id, (x) => ['idle', 'done', 'needs'].includes(x.status), 'ready after resume');
    await sleep(1500);
    await c.call('agent.restart', { id });
    a = await until(id, (x) => ['idle', 'done', 'needs'].includes(x.status), 'ready after restart');
    if (copilot && a.question?.title.includes('trust')) {
      await c.call('term.write', { id, data: '\r' });
      await until(id, (x) => x.status === 'idle', 'ready after the question about trust');
    }
    if (a.question?.title.includes('update')) {
      await c.call('term.write', { id, data: '2' }); // "Skip"
      await sleep(400);
      await c.call('term.write', { id, data: '\r' });
      await until(id, (x) => ['idle', 'done'].includes(x.status), 'ready after the update question');
    }
    await sleep(1500);
    const screen = await host.call('screen', { id });
    if (!screen.includes(`ap-${cli}.cjs`)) throw new Error(`${cli}: the old conversation is not on the screen after resume`);
    console.log(`PASS ${cli}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${e.message}\n${id ? await host.call('screen', { id }).catch(() => '') : ''}`);
  } finally {
    for (const f of [`ap-${cli}-1.txt`, `ap-${cli}-2.txt`, `ap-${cli}.cjs`]) fs.rmSync(path.join(project, f), { force: true });
  }
}
await Promise.all(which.map(check));
console.log((await c.call('state')).clis.map((x) => `${x.label} ${x.version} signed in: ${x.signedIn}`).join(' | '));
await c.call('shutdown', { stopAgents: true }).catch(() => {});
host.close();
c.close();
await sleep(800);
for (const f of ['daemon.log', 'pty-host.log']) {
  const p = path.join(data, f);
  if (fs.existsSync(p)) console.log(f, fs.readFileSync(p, 'utf8').slice(0, 2000));
}
fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
process.exit(failed);
