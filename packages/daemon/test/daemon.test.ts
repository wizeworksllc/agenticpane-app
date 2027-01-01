/** Runs the real daemon and the real terminal host as separate programs, with shells and a fake Claude Code. */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Agent, AppState, RoomItem } from '@agenticpane/protocol';
import { Client, pipePath, readOrMakeSecret } from '@agenticpane/wire';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runtimeHere } from '../src/runtime.ts';

let root = '';
let data = '';
let project = '';
let env: NodeJS.ProcessEnv;
const clients: Client[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const FAKE_CLAUDE = `
const fs = require('node:fs'), args = process.argv.slice(2);
if (args[0] === '--version') { console.log('9.9.9 (Claude Code)'); process.exit(0); }
if (args[0] === 'auth') { console.log('{"loggedIn": true}'); process.exit(0); }
const h = JSON.parse(fs.readFileSync(args[args.indexOf('--settings') + 1], 'utf8')).hooks.PermissionRequest[0].hooks[0];
const call = (e) => fetch(h.url, { method: 'POST', headers: { authorization: 'Bearer ' + process.env.AGENTICPANE_HOOK_TOKEN }, body: JSON.stringify(e) }).then((r) => r.json());
const title = (t) => process.stdout.write('\\x1b]0;' + t + '\\x07');
process.stdin.setRawMode(true);
let menu = null;
process.stdin.on('data', (d) => {
  if (d.includes(3)) process.exit(0);
  if (!menu) return;
  if (String(d) === '\\x1b[B') menu.draw(1);
  if (String(d) === '\\r') menu.done();
});
const trust = () => new Promise((ok) => {
  let at = 0;
  menu = {
    draw(n) { at = n; process.stdout.write('\\x1b[2J\\x1b[HTrust this repository?\\r\\n' + ['No, exit', 'Yes, I trust this repository'].map((t, i) => (i === at ? '❯ ' : '  ') + t + '\\r\\n').join('')); },
    done() { menu = null; process.stdout.write('\\x1b[2J\\x1b[H'); if (at === 1) ok(); else process.exit(1); },
  };
  menu.draw(0);
});
console.log('ARGS ' + args.filter((a) => /^--(resume|session-id)$/.test(a)).join() + ' TASK ' + args.at(-1));
(async () => {
  if (/^trust/.test(args.at(-1))) await trust();
  title('✳ Claude Code'); await new Promise((r) => setTimeout(r, 1000));
  if (!args.includes('--')) return;
  await call({ hook_event_name: 'UserPromptSubmit', prompt: args.at(-1) }); title('◐ Adding a package');
  const r = await call({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'pnpm add ws' } }).catch(() => ({}));
  console.log('ANSWER ' + (r.hookSpecificOutput?.decision.behavior ?? 'none'));
  await call({ hook_event_name: 'SubagentStop', agent_id: 'helper', last_assistant_message: 'not for the person' }).catch(() => {});
  await call({ hook_event_name: 'Stop', last_assistant_message: 'I added **ws**.' }).catch(() => {}); title('✳ Adding a package');
})();
`;

/** The folder of git on Windows. It holds only git. Elsewhere git is in a folder of the system. */
const GIT_CMD =
  process.platform === 'win32'
    ? path.resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '..', '..', '..', 'cmd')
    : '';

function startDaemon() {
  const rt = runtimeHere();
  spawn(rt.node, [rt.daemon, data, '1.0.0'], { env, stdio: 'ignore', detached: true, windowsHide: true }).unref();
}
async function connect(): Promise<Client> {
  const secret = readOrMakeSecret(data);
  for (let i = 0; ; i++) {
    try {
      const c = await Client.connect(pipePath(data, 'daemon'), secret);
      clients.push(c);
      return c;
    } catch (e) {
      if (i > 150) throw e;
      await sleep(60);
    }
  }
}
async function until<T>(f: () => Promise<T | undefined | false>, what: string, ms = 12_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) throw new Error(`never happened: ${what}`);
    await sleep(40);
  }
}
const agentIn = async (c: Client, id: string) => (await c.call<AppState>('state')).agents.find((a) => a.id === id)!;
const reach = (c: Client, id: string, status: string) =>
  until(async () => {
    const a = await agentIn(c, id);
    return a.status === status && a;
  }, status);

/** Collects what a view would show. */
function screenOf(c: Client, id: string) {
  const s = { text: '', seq: -1, gaps: 0 };
  c.on('event', (m) => {
    if (m.id !== id) return;
    if (m.ev === 'term.snapshot') {
      s.text = m.data;
      s.seq = m.seq;
    }
    if (m.ev === 'term.data') {
      if (s.seq + m.data.length !== m.seq) s.gaps++;
      s.seq = m.seq;
      s.text += m.data;
    }
  });
  return s;
}

beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ap-daemon-')));
  data = path.join(root, 'data');
  project = path.join(root, 'My Project');
  const bin = path.join(root, 'bin');
  for (const d of [project, bin]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(bin, 'claude.js'), FAKE_CLAUDE);
  fs.copyFileSync(path.join(import.meta.dirname, 'fake-copilot.mjs'), path.join(bin, 'copilot.mjs'));
  for (const [name, file] of Object.entries({ claude: 'claude.js', copilot: 'copilot.mjs' })) {
    fs.writeFileSync(path.join(bin, `${name}.cmd`), `@"${process.execPath}"  "%~dp0\\${file}" %*\r\n`);
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${bin}/${file}" "$@"\n`, {
      mode: 0o755,
    });
  }
  // Only our own folder and the system: the real CLIs of the person who runs this test must not be used.
  const system =
    process.platform === 'win32'
      ? [path.dirname(process.execPath), GIT_CMD, `${process.env.SystemRoot}\\System32`]
      : ['/usr/local/bin', '/usr/bin', '/bin'];
  env = { ...process.env, AGENTICPANE_USAGE_HOME: root, PATH: [bin, ...system].join(path.delimiter) };
  if (process.platform === 'win32')
    for (const k of Object.keys(env)) if (/^path$/i.test(k) && k !== 'PATH') delete env[k];
});
afterEach(async () => {
  const c = await Client.connect(pipePath(data, 'daemon'), readOrMakeSecret(data)).catch(() => null);
  await c?.call('shutdown', { stopAgents: true }).catch(() => {});
  for (const x of clients.splice(0)) x.close();
  await sleep(500);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('daemon', () => {
  it('refuses a program that does not know the secret', async () => {
    startDaemon();
    await connect();
    await expect(Client.connect(pipePath(data, 'daemon'), 'wrong')).rejects.toThrow();
  });

  it('opens a project once, also when the path is written in another way', async () => {
    startDaemon();
    const c = await connect();
    const a = await c.call('workspace.add', { path: project });
    const b = await c.call('workspace.add', { path: `${project}${path.sep}.` });
    expect(b.id).toBe(a.id);
    expect(a).toMatchObject({ name: 'My Project', branch: null });
    fs.mkdirSync(path.join(project, '.git'));
    fs.writeFileSync(path.join(project, '.git', 'HEAD'), 'ref: refs/heads/feat/x\n');
    await until(async () => (await c.call<AppState>('state')).workspaces[0]!.branch === 'feat/x', 'the branch shows');
    expect((await c.call<AppState>('state')).layout.windows[0]!.active).toBe(a.id);
    await expect(c.call('workspace.add', { path: path.join(root, 'nope') })).rejects.toThrow('not a folder');
    await expect(c.call('agent.start', { workspaceId: a.id, cli: 'rm' })).rejects.toThrow('not right');
  });

  it('keeps the order of the projects that the user made, also after a new start', async () => {
    startDaemon();
    let c = await connect();
    const ids: string[] = [];
    for (const n of ['a', 'b', 'c']) {
      const p = path.join(root, n);
      fs.mkdirSync(p, { recursive: true });
      ids.push((await c.call('workspace.add', { path: p })).id);
    }
    const names = async () => (await c.call<AppState>('state')).workspaces.map((w) => w.name).join('');
    await c.call('workspace.move', { id: ids[0], index: 3 });
    expect(await names()).toBe('bca');
    await c.call('workspace.move', { id: ids[2], index: 0 });
    expect(await names()).toBe('cba');
    await c.call('workspace.move', { id: ids[1], index: 1 });
    expect(await names()).toBe('cba');
    await expect(c.call('workspace.move', { id: 'nope', index: 0 })).rejects.toThrow('gone');
    await c.call('shutdown', {});
    await sleep(400);
    startDaemon();
    c = await connect();
    expect(await names()).toBe('cba');
    fs.mkdirSync(path.join(root, 'd'));
    await c.call('workspace.add', { path: path.join(root, 'd') });
    expect(await names()).toBe('cbad');
  });

  it('starts Claude Code with a task, shows its question, and takes the answer from outside', async () => {
    startDaemon();
    const c = await connect();
    const w = await c.call('workspace.add', { path: project });
    const task = 'Add "ws" & test it\nsecond line';
    const { id } = await c.call<Agent>('agent.start', { workspaceId: w.id, cli: 'claude', task });
    await expect(c.call('agent.say', { id, text: 'too early' })).rejects.toThrow('not ready yet');
    const s = screenOf(c, id);
    await c.call('term.attach', { id });
    const asked = await reach(c, id, 'needs');
    expect(asked.question).toMatchObject({ title: 'Run this command?', detail: 'pnpm add ws', answerable: true });
    // The new title and the question come at about the same time, in either order.
    await until(
      async () => (await c.call<AppState>('state')).agents.find((x) => x.id === id)?.title === 'Adding a package',
      'the title of the terminal names the work',
    );
    await expect(c.call('agent.answer', { id, questionId: 'q99', yes: true })).rejects.toThrow('already closed');
    await c.call('agent.answer', { id, questionId: asked.question!.id, yes: true });
    expect((await reach(c, id, 'done')).turnMs).toBeGreaterThan(0);
    await until(async () => s.text.includes('ANSWER allow'), 'the answer reaches the CLI');
    expect(s.text).toContain('Add "ws" & test it');
    expect(s.text).toContain('ARGS --session-id');
    expect(s.gaps).toBe(0);

    await c.call('agent.stop', { id });
    expect(await agentIn(c, id)).toMatchObject({ status: 'stopped', note: null });
    await c.call('agent.resume', { id });
    await until(async () => s.text.includes('ARGS --resume'), 'the same conversation goes on');
    await reach(c, id, 'idle');

    // Stop, and resume before the stop is fully done.
    const stopping = c.call('agent.stop', { id });
    await reach(c, id, 'stopped');
    await c.call('agent.resume', { id });
    await stopping;
    await reach(c, id, 'idle');
    await sleep(1500);
    expect((await agentIn(c, id)).status).toBe('idle');

    // Restart does both, and two quick presses do it once.
    const seen: string[] = [];
    c.on('event', (m) => {
      const now = m.ev === 'state' && (m.state as AppState).agents.find((a) => a.id === id)!.status;
      if (now && now !== seen.at(-1)) seen.push(now);
    });
    await Promise.all([c.call('agent.restart', { id }), c.call('agent.restart', { id })]);
    await reach(c, id, 'idle');
    await sleep(800);
    expect(seen.filter((x) => x === 'starting')).toHaveLength(1);
    expect(s.text).toContain('ARGS --resume');
  });

  it('makes a project, trusts its folder from outside, and writes down what was said', async () => {
    startDaemon();
    const c = await connect();
    await c.call('workspace.add', { path: project });
    const { places } = await c.call('project.places');
    expect(places).toEqual([root]);
    const elsewhere = path.dirname(root);
    await expect(c.call('project.add', { how: 'new', place: elsewhere, name: 'x' })).rejects.toThrow('not offer');
    await expect(c.call('project.add', { how: 'folder', folder: elsewhere })).rejects.toThrow('not offer');
    const w = await c.call('project.add', { how: 'new', place: root, name: 'lab' });
    expect(w).toMatchObject({ name: 'lab', path: path.join(root, 'lab'), branch: 'main' });

    const said: RoomItem[] = [];
    c.on('event', (m) => m.ev === 'said' && said.push(m.item as RoomItem));
    const task = 'trust and add ws';
    const { id } = await c.call<Agent>('agent.start', { workspaceId: w.id, cli: 'claude', task, place: 'worktree' });
    const asks = await reach(c, id, 'needs');
    expect(asks.question).toMatchObject({ id: 'trust', title: 'Do you trust this folder?', answerable: true });
    expect(asks.question!.detail).toBe(w.path);
    await c.call('agent.answer', { id, questionId: 'trust', yes: true });
    const next = await until(async () => {
      const a = await agentIn(c, id);
      return a.question?.detail === 'pnpm add ws' && a;
    }, 'it goes on after the trust');
    await c.call('agent.answer', { id, questionId: next.question!.id, yes: true });
    await reach(c, id, 'done');
    const page = await c.call('room.read', {});
    expect(page.items.map((i: RoomItem) => [i.kind, i.text])).toEqual([
      ['you', task],
      ['answer', `Yes: Do you trust this folder?\n${w.path}`],
      ['answer', 'Yes: Run this command?\npnpm add ws'],
      ['agent', 'I added **ws**.'],
    ]);
    expect(said).toEqual(page.items);
    await c.call('agent.remove', { id });
    expect((await c.call('room.read', {})).items).toEqual([]);
  });

  it('changes the name, the look and the folder of a project, and the copies of agents go with it', async () => {
    startDaemon();
    const c = await connect();
    // The computer offers the folder around a project that it knows.
    await c.call('workspace.add', { path: project });
    const made = await c.call('project.add', { how: 'new', place: root, name: 'profiler' });
    const other = await c.call('project.add', { how: 'new', place: root, name: 'other' });
    const { id } = await c.call<Agent>('agent.start', {
      workspaceId: made.id,
      cli: 'claude',
      task: 'add ws',
      place: 'worktree',
    });
    const look = { color: '#1864ab', pattern: 3, kind: 'image' as const, text: 'WL', icon: 'lens' };
    const image = { type: 'image/png' as const, data: 'iVBORw0KGgo=' };
    const named = await c.call('project.edit', { id: made.id, name: ' WizeLens ', look, image });
    expect(named).toMatchObject({ name: 'WizeLens', path: made.path, look });
    expect(named.look!.image).toMatch(/^[0-9a-f]{16}$/);
    // Without a new picture the old one stays.
    const again = await c.call('project.edit', { id: made.id, name: 'WizeLens', look: { ...look, kind: 'icon' } });
    expect(again.look!.image).toBe(named.look!.image);
    expect(await c.call('project.image', { id: made.id })).toEqual(image);
    await expect(c.call('project.edit', { id: made.id, name: 'x', look: { ...look, color: 'red' } })).rejects.toThrow();

    const next = path.join(path.dirname(made.path), 'wizelens');
    await expect(c.call('project.folder', { id: made.id, folder: next })).rejects.toThrow('Move or rename the folder');
    await expect(c.call('project.folder', { id: made.id, folder: 'wizelens' })).rejects.toThrow('whole path');
    await expect(c.call('project.folder', { id: made.id, folder: other.path })).rejects.toThrow('already uses');
    await c.call('workspace.remove', { id: other.id });
    await expect(c.call('project.folder', { id: made.id, folder: other.path })).rejects.toThrow('another project');
    // Windows does not let anybody rename a folder while a program works in it. The copy is another folder.
    const copy = (await agentIn(c, id)).worktree!;
    const link = () => fs.readFileSync(path.join(copy.folder, '.git'), 'utf8');
    const before = link();
    fs.cpSync(made.path, next, { recursive: true });
    await expect(c.call('project.folder', { id: made.id, folder: next })).rejects.toThrow('do not copy it');
    expect(link()).toBe(before);
    fs.rmSync(next, { recursive: true });
    fs.renameSync(made.path, next);
    const moved = await c.call('project.folder', { id: made.id, folder: next });
    expect(moved).toMatchObject({ name: 'WizeLens', path: next, branch: 'main', look: again.look });
    const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    expect(git(copy.folder, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(copy.branch);
    expect((await c.call('worktree.plan', { id })).project).toBe(next);

    // It is all still there after the service starts again.
    await c.call('shutdown', { stopAgents: true });
    await sleep(400);
    startDaemon();
    const later = await connect();
    const saved = (await later.call<AppState>('state')).workspaces.find((x) => x.id === made.id);
    expect(saved).toMatchObject({ name: 'WizeLens', path: next, look: again.look });
    expect(await later.call('project.image', { id: made.id })).toEqual(image);

    // The project and its copies move together, as when the folder around them gets another name.
    const far = path.join(root, 'far', 'wizelens');
    fs.mkdirSync(path.dirname(far));
    fs.renameSync(next, far);
    fs.renameSync(path.dirname(copy.folder), `${far}.worktrees`);
    await later.call('project.folder', { id: made.id, folder: far });
    const there = path.join(`${far}.worktrees`, path.basename(copy.folder));
    expect((await agentIn(later, id)).worktree!.folder).toBe(there);
    expect(git(there, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(copy.branch);
    expect((await later.call('worktree.plan', { id })).project).toBe(far);
  });

  it('follows Copilot: a question, a yes in the terminal, the end, a restart, and Escape', async () => {
    startDaemon();
    const c = await connect();
    const w = await c.call('workspace.add', { path: project });
    const info = await until(
      async () => (await c.call<AppState>('state')).clis.find((x) => x.id === 'copilot'),
      'the tools are checked',
    );
    expect(info).toMatchObject({ label: 'Copilot', found: true, version: '9.9.8', signedIn: null });
    const task = '- add "ws" & test it';
    const { id } = await c.call<Agent>('agent.start', { workspaceId: w.id, cli: 'copilot', task });
    const s = screenOf(c, id);
    await c.call('term.attach', { id });
    const asked = await reach(c, id, 'needs');
    expect(asked.question).toMatchObject({ title: 'Run this command?', detail: 'pnpm add ws', answerable: false });
    await until(
      async () => (await c.call<AppState>('state')).agents.find((x) => x.id === id)?.title === 'Adding a package',
      'the title names the work',
    );
    expect(s.text).toContain(`TASK ${task}`);
    const session = /session ([\w-]{36})/.exec(s.text)![1]!;
    await c.call('term.write', { id, data: '\r' });
    await reach(c, id, 'working'); // no hook says this: it comes from the screen
    await reach(c, id, 'done');

    s.text = '';
    await c.call('agent.restart', { id });
    await reach(c, id, 'idle');
    expect(s.text).toContain(`session ${session}`);

    const two = await c.call<Agent>('agent.start', { workspaceId: w.id, cli: 'copilot', task: 'x' });
    await reach(c, two.id, 'needs');
    await c.call('term.write', { id: two.id, data: '\x1b' });
    expect((await reach(c, two.id, 'idle')).question).toBeNull();
  });

  it('keeps agents and screens when the daemon dies', async () => {
    startDaemon();
    let c = await connect();
    const w = await c.call('workspace.add', { path: project });
    const shell = await c.call<Agent>('agent.start', { workspaceId: w.id, cli: 'shell' });
    const fake = await c.call<Agent>('agent.start', { workspaceId: w.id, cli: 'claude', task: 'go' });
    await reach(c, fake.id, 'needs');
    await c.call('term.write', { id: shell.id, data: 'echo still-$(1+1)-here\r'.replace('$(1+1)', '2') });
    await c.call('shutdown', {});
    // A new daemon that starts while the old one still answers leaves at once.
    const answers = () =>
      Client.connect(pipePath(data, 'daemon'), readOrMakeSecret(data)).then(
        (x) => {
          x.close();
          return true;
        },
        () => false,
      );
    await until(async () => !(await answers()), 'the old daemon is gone');

    startDaemon();
    c = await connect();
    const s = screenOf(c, shell.id);
    await c.call('term.attach', { id: shell.id });
    await until(async () => s.text.includes('still-2-here'), 'the old screen comes back');
    expect((await agentIn(c, shell.id)).status).not.toBe('stopped');
    // The old daemon held the question. The CLI goes on by itself, and we follow it again.
    await reach(c, fake.id, 'idle');
  });

  it('says what went wrong when a CLI is not installed or ends badly', async () => {
    startDaemon();
    const c = await connect();
    const w = await c.call('workspace.add', { path: project });
    const codex = await c.call<Agent>('agent.start', { workspaceId: w.id, cli: 'codex' });
    expect(await agentIn(c, codex.id)).toMatchObject({
      status: 'failed',
      note: 'Codex is not installed on this computer.',
    });
    const quick = await c.call<Agent>('agent.start', { workspaceId: w.id, cli: 'shell', task: 'exit 4' });
    expect(await reach(c, quick.id, 'failed')).toMatchObject({ title: 'exit 4', note: 'It ended with code 4.' });
    const shell = await c.call<Agent>('agent.start', { workspaceId: w.id, cli: 'shell' });
    await reach(c, shell.id, 'idle');
    await c.call('term.write', { id: shell.id, data: 'exit 3\r' });
    expect(await reach(c, shell.id, 'failed')).toMatchObject({ note: 'It ended with code 3.' });
    await expect(c.call('workspace.remove', { id: w.id })).resolves.toBeNull();
    expect((await c.call<AppState>('state')).agents).toEqual([]);
  });

  it.each(['an old terminal host', 'this terminal host'])('tells every view the new size, with %s', async (host) => {
    const old = host.startsWith('an old');
    if (old)
      spawn(process.execPath, [path.join(import.meta.dirname, 'old-host.ts'), data], {
        env,
        stdio: 'ignore',
        detached: true,
        windowsHide: true,
      }).unref();
    if (old) await until(async () => fs.existsSync(path.join(data, 'pty-host.from')), 'the old host runs');
    startDaemon();
    const [a, b] = [await connect(), await connect()];
    const w = await a.call('workspace.add', { path: project });
    const { id } = await a.call<Agent>('agent.start', { workspaceId: w.id, cli: 'shell' });
    await reach(a, id, 'idle');
    const got: Record<'a' | 'b', string[]> = { a: [], b: [] };
    for (const [name, c] of Object.entries({ a, b }) as ['a' | 'b', Client][]) {
      c.on('event', (m) => {
        if (m.id === id && (m.ev === 'term.size' || m.ev === 'term.snapshot'))
          got[name].push(`${m.ev} ${m.cols}x${m.rows}`);
      });
      await c.call('term.attach', { id });
    }
    await until(async () => got.a.length === 1 && got.b.length === 1, 'the first screens');
    await a.call('term.resize', { id, cols: 139, rows: 36 });
    await until(async () => got.b.at(-1)?.endsWith(' 139x36'), 'the other view has the new size');
    // Two sizes right after each other: only the last one counts.
    await a.call('term.resize', { id, cols: 90, rows: 20 });
    await a.call('term.resize', { id, cols: 56, rows: 50 });
    await until(async () => got.b.at(-1)?.endsWith(' 56x50'), 'and the one after it');
    await sleep(500);
    const pictures = (x: string[]) => x.filter((m) => m.startsWith('term.snapshot')).length;
    expect(pictures(got.a), 'the view that asked draws its own size').toBe(1);
    expect(pictures(got.b), 'a new picture only when it heard nothing').toBe(old ? 3 : 1);
  });

  it('gives two views the same text, with no gaps, while an agent is busy', async () => {
    startDaemon();
    const [a, b] = [await connect(), await connect()];
    const w = await a.call('workspace.add', { path: project });
    const { id } = await a.call<Agent>('agent.start', { workspaceId: w.id, cli: 'shell' });
    const [x, y] = [screenOf(a, id), screenOf(b, id)];
    await a.call('term.attach', { id });
    await reach(a, id, 'idle');
    const js =
      'let n=0;const t=setInterval(()=>{for(let i=0;i<40;i++)console.log(++n);if(n>=4000){clearInterval(t);console.log(`E`+`ND`)}},2)';
    fs.writeFileSync(path.join(project, 'n.js'), js);
    await a.call('term.write', { id, data: 'node n.js\r' });
    await sleep(120);
    await b.call('term.attach', { id });
    await until(async () => x.text.includes('END') && y.text.includes('END'), 'both saw the end');
    await until(async () => x.seq === y.seq, 'both are at the same place');
    expect([x.gaps, y.gaps]).toEqual([0, 0]);
  });
});
