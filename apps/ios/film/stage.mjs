/**
 * The set of the video: a cloud, two made-up computers (the real desktop app, twice) and agents that only pretend.
 * All of it is in a new folder and on this computer. It never touches the AgenticPane that you use.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, pipePath, readOrMakeSecret } from '../../../packages/wire/src/index.ts';
import { startCloud } from '../../cloud/src/server.ts';
import { fakeApple } from '../../cloud/test/fake-apple.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.join(here, '..', '..', 'desktop');
const { _electron } = createRequire(path.join(desktop, 'package.json'))('playwright-core');
const windows = process.platform === 'win32';

export async function until(f, what, ms = 90_000) {
  for (const end = Date.now() + ms; ; ) {
    const v = await Promise.resolve(f()).catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`never happened: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
const freePort = () =>
  new Promise((ok) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

const PROJECTS = {
  checkout: {
    'src/invoice.ts': `import { format } from './format';

export function dueDate(invoice: Invoice) {
  const due = invoice.createdAt;
  return format(due);
}
`,
    'src/invoice.test.ts': 'test("due date", () => {});\n',
    'src/search.ts': 'export const search = (words: string) => db.products.find(words);\n',
    'src/cart.ts': 'export const total = (items: Item[]) => items.reduce((n, i) => n + i.price, 0);\n',
    'src/cart.test.ts': 'test("total", () => {});\n',
  },
  'mobile-app': { 'icons.json': '{}\n', 'src/settings.ts': 'export const settings = { theme: "light" };\n' },
  docs: { 'guide/start.md': '# Start here\n' },
};
/** In this order on the grid: the last one that starts is the first of its state. */
const COMPUTERS = [
  {
    name: 'MacBook-Pro',
    projects: ['checkout', 'mobile-app'],
    agents: [
      ['mobile-app', 'Add a dark splash screen'],
      ['checkout', 'Remove the old coupon code'],
      ['mobile-app', 'Update the app icons'],
      ['checkout', 'Write tests for the cart'],
      ['checkout', 'Make the search faster'],
      ['checkout', 'Fix the due date on invoices'],
    ],
  },
  {
    name: 'Mac-mini',
    projects: ['docs', 'mobile-app'],
    agents: [
      ['docs', 'Fix the broken links'],
      ['mobile-app', 'Find the slow test'],
      ['mobile-app', 'Translate the app to Spanish'],
      ['docs', 'Move the docs to the new layout'],
    ],
  },
];
export const person = { email: 'ada@example.com', password: 'a long test password 1' };

export async function stage({ webDir, sharp = false } = {}) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ap-film-')));
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  fs.copyFileSync(path.join(here, 'agent.mjs'), path.join(bin, 'claude.mjs'));
  // Codex and Copilot only say that they are there. No agent of them starts.
  for (const cli of ['claude', 'codex', 'copilot']) {
    fs.writeFileSync(path.join(bin, `${cli}.cmd`), `@"${process.execPath}"  "%~dp0\\claude.mjs" %*\r\n`);
    fs.writeFileSync(path.join(bin, cli), `#!/bin/sh\nexec "${process.execPath}" "${bin}/claude.mjs" "$@"\n`, {
      mode: 0o755,
    });
  }
  const git = (cwd, ...args) => {
    const who = ['-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', '-c', 'core.hooksPath=none'];
    const r = spawnSync('git', ['-C', cwd, ...who, ...args], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const gitAt = windows && path.resolve(git(root, '--exec-path'), '..', '..', '..');

  const port = await freePort();
  const server = `http://localhost:${port}`;
  const apple = await fakeApple();
  const cloud = await startCloud({
    push: apple.push,
    database: 'memory',
    publicUrl: server,
    secret: 'film-only-'.repeat(5),
    port,
    ...(webDir && { webDir }),
    rateLimit: false,
    log: () => {},
  });
  const open = [];
  const close = async () => {
    for (const c of open) {
      // The background programs stay alive when the app ends. Here they must end too. Only the ones of this folder.
      const line = await Client.connect(pipePath(c.data, 'daemon'), readOrMakeSecret(c.data)).catch(() => null);
      await line?.call('shutdown', { stopAgents: true }).catch(() => {});
      line?.close();
      await Promise.race([c.app.close().catch(() => {}), new Promise((ok) => setTimeout(ok, 4000))]);
    }
    await cloud.close();
    apple.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  try {
    const post = async (where, body, cookie = '') => {
      const r = await fetch(server + where, {
        method: body ? 'POST' : 'GET',
        headers: { origin: server, cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body && JSON.stringify(body),
      });
      assert.ok(r.ok, `${where}: ${r.status} ${await r.clone().text()}`);
      return r;
    };
    const up = await post('/api/auth/sign-up/email', { name: 'Ada', ...person });
    const cookie = up.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');

    // The name of this computer must not show. The cloud gives each made-up computer its name when it signs in.
    await cloud.db.exec(`
      CREATE TABLE film (name text);
      INSERT INTO film VALUES ('');
      CREATE FUNCTION film_name() RETURNS trigger LANGUAGE plpgsql AS
        'BEGIN SELECT name INTO NEW.name FROM film; RETURN NEW; END';
      CREATE TRIGGER film_name BEFORE INSERT ON computer FOR EACH ROW EXECUTE FUNCTION film_name();`);
    for (const c of COMPUTERS) {
      await cloud.db.query('UPDATE film SET name = $1', [c.name]);
      const at = path.join(root, c.name);
      const data = path.join(at, 'data');
      const home = path.join(at, 'home');
      fs.mkdirSync(home, { recursive: true });
      const env = {
        ...process.env,
        AGENTICPANE_DATA: data,
        AGENTICPANE_USAGE_HOME: home,
        AGENTICPANE_LOGIN_DIR: path.join(at, 'LaunchAgents'),
        TEST_HOME: home,
      };
      for (const k of Object.keys(env))
        if (
          /^(path|CLAUDE.*|CODEX_HOME|COPILOT_HOME|ELECTRON_RUN_AS_NODE|AGENTICPANE|AGENTICPANE_HOOK_TOKEN)$/i.test(k)
        )
          delete env[k];
      env.PATH = [
        bin,
        path.dirname(process.execPath),
        ...(windows ? [path.join(gitAt, 'cmd'), `${process.env.SystemRoot}\\System32`] : ['/usr/bin', '/bin']),
      ].join(path.delimiter);

      const app = await _electron.launch({
        env,
        args: [...(sharp ? ['--force-device-scale-factor=2'] : []), desktop],
        timeout: 180_000,
      });
      const me = { name: c.name, app, data, home, agents: {} };
      open.push(me);
      const main = await app.firstWindow({ timeout: 180_000 });
      me.page = main;
      await main.locator('header').first().waitFor({ timeout: 180_000 });
      me.call = (op, args = {}) => main.evaluate(([o, a]) => window.ap.call(o, a), [op, args]);
      const { userCode } = (await me.call('remote.signIn', { server })).signIn;
      await post(`/api/auth/device?user_code=${userCode}`, null, cookie);
      await post('/api/auth/device/approve', { userCode }, cookie);
      me.status = () => me.call('remote.status');
      await until(async () => (await me.status()).link === 'online', `${c.name} is online`);

      const spaces = {};
      for (const p of c.projects) {
        const folder = path.join(at, 'code', p);
        for (const [file, text] of Object.entries(PROJECTS[p])) {
          fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
          fs.writeFileSync(path.join(folder, file), text);
        }
        git(folder, 'init', '-q', '-b', 'main');
        git(folder, 'config', 'core.autocrlf', 'false');
        git(folder, 'add', '.');
        git(folder, 'commit', '-qm', 'first');
        spaces[p] = (await me.call('workspace.add', { path: folder })).id;
      }
      for (const [p, task] of c.agents)
        me.agents[task] = (
          await me.call('agent.start', { workspaceId: spaces[p], cli: 'claude', task, title: task })
        ).id;
    }
    const agents = async () => (await Promise.all(open.map((c) => c.call('state')))).flatMap((s) => s.agents);
    const is = (task, status) =>
      until(async () => (await agents()).find((a) => a.title === task)?.status === status, `${task}: ${status}`);
    await is('Fix the due date on invoices', 'needs');
    await is('Move the docs to the new layout', 'working');
    await is('Update the app icons', 'done');
    await is('Find the slow test', 'done');

    return {
      computers: open,
      server,
      person,
      agents,
      is,
      /** The person at each computer: the same code on both screens, then Allow. */
      allow: async (code) => {
        const { c, r } = await until(async () => {
          for (const c of open) {
            const r = (await c.status()).requests.find((x) => x.code === code);
            if (r) return { c, r };
          }
        }, 'the same code on both screens');
        const rights = { see: true, answer: true, type: true, start: true, stop: true, manage: false };
        await c.call('remote.allow', { id: r.id, rights });
      },
      cue: (name) => {
        for (const c of open) fs.writeFileSync(path.join(c.home, name), '');
      },
      close,
    };
  } catch (e) {
    await close();
    throw e;
  }
}
