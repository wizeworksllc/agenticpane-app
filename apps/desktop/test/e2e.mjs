/**
 * Starts the real app and uses it like a person: click, type, drag, kill, start again.
 * Usage: pnpm build && node test/e2e.mjs [path of a packaged app]
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright-core';
import { Client, pipePath, readOrMakeSecret } from '../../../packages/wire/src/index.ts';
import { keepLinks } from './keep-links.mjs';

keepLinks();

const desktop = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const packaged = process.argv[2];
const mac = process.platform === 'darwin';
const shots = path.join(desktop, 'test-results');
fs.rmSync(shots, { recursive: true, force: true });
fs.mkdirSync(shots, { recursive: true });
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ap-e2e-')));
const data = path.join(root, 'data');
const bin = path.join(root, 'bin');
const projects = ['AgenticPane', 'WizeLens', 'SilicaUI'].map((n) => path.join(root, 'WizeWorks', n));
const git = (cwd, ...args) => {
  const who = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.hooksPath=none'];
  const r = spawnSync('git', ['-C', cwd, ...who, ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
for (const [i, p] of projects.entries()) {
  fs.mkdirSync(p, { recursive: true });
  git(p, 'init', '-q', '-b', ['main', 'traces', 'main'][i]);
  if (i === 0) {
    // What a project tells AgenticPane about its copies, and a secret file that git does not keep.
    for (const [k, v] of [
      ['user.name', 'Test'],
      ['user.email', 'test@example.com'],
      ['core.hooksPath', 'none'],
      ['core.autocrlf', 'false'],
      ['commit.gpgsign', 'false'],
    ])
      git(p, 'config', k, v);
    const setup = 'echo setup-ran> setup-ran.txt';
    fs.writeFileSync(path.join(p, 'agenticpane.json'), JSON.stringify({ worktrees: { copy: ['.env'], setup } }));
    fs.writeFileSync(path.join(p, '.gitignore'), '.env\nsetup-ran.txt\n');
    fs.writeFileSync(path.join(p, '.env'), 'TOKEN=only-for-the-test\n');
    fs.mkdirSync(path.join(p, 'src'));
    fs.writeFileSync(path.join(p, 'src', 'app.ts'), "export const app = 'app';\n");
    git(p, 'add', '.');
  }
  git(p, 'commit', '-q', '--allow-empty', '-m', 'first');
}
git(projects[0], 'branch', 'an-old-idea');
git(projects[0], 'worktree', 'add', '-q', '-b', 'usage', `${projects[0]}-usage`);

/** Files as the three tools write them, for the last weeks. */
const home = path.join(root, 'home');
const note = (file, rows) => {
  const at = path.join(home, file);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
};
const daysAgo = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  if (n > 0) d.setHours(12);
  return d.toISOString();
};
const DAYS = 60;
note(
  '.claude/projects/old/one.jsonl',
  Array.from({ length: DAYS }, (_, i) => ({
    type: 'assistant',
    timestamp: daysAgo(i),
    sessionId: 'one',
    message: { id: `m${i}`, usage: { input_tokens: 0, cache_read_input_tokens: 900_000, output_tokens: 100_000 } },
  })),
);
note('.codex/sessions/one.jsonl', [
  { type: 'session_meta', payload: { id: 'two', cwd: 'x' } },
  ...Array.from({ length: DAYS }, (_, i) => ({
    timestamp: daysAgo(DAYS - 1 - i),
    type: 'event_msg',
    payload: {
      type: 'token_count',
      info: {
        total_token_usage: { total_tokens: (i + 1) * 500_000 },
        last_token_usage: {
          input_tokens: 450_000,
          cached_input_tokens: 400_000,
          output_tokens: 50_000,
          total_tokens: 500_000,
        },
      },
      rate_limits: {
        limit_id: 'codex',
        primary: { used_percent: 86, window_minutes: 10_080, resets_at: Math.floor(Date.now() / 1000) + 200_000 },
      },
    },
  })),
]);
note('.copilot/session-state/three/events.jsonl', [
  {
    type: 'session.usage_record',
    timestamp: daysAgo(0),
    data: {
      usage: {
        inputTokens: 200_000,
        cacheReadTokens: 150_000,
        outputTokens: 0,
        copilotUsage: { totalNanoAiu: 12.5e9 },
      },
    },
  },
]);
fs.mkdirSync(bin);
const fake = path.join(desktop, 'test', 'fake-claude.mjs');
fs.copyFileSync(fake, path.join(bin, 'claude.mjs'));
fs.writeFileSync(path.join(bin, 'claude.cmd'), `@"${process.execPath}"  "%~dp0\\claude.mjs" %*\r\n`);
fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${bin}/claude.mjs" "$@"\n`, {
  mode: 0o755,
});

const env = { ...process.env, AGENTICPANE_DATA: data, AGENTICPANE_USAGE_HOME: home, TEST_HOME: home };
for (const k of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'COPILOT_HOME']) delete env[k];
const gitAt = git(root, '--exec-path');
// Claude Code finds the Bash of Git in the same way.
if (process.platform === 'win32') env.TEST_SHELL = path.resolve(gitAt, '..', '..', '..', 'bin', 'bash.exe');
for (const k of Object.keys(env)) if (/^path$/i.test(k)) delete env[k];
env.PATH = [
  bin,
  path.dirname(process.execPath),
  ...(process.platform === 'win32' ? [path.resolve(gitAt, '..', '..', '..', 'cmd')] : []),
  ...(process.platform === 'win32' ? [`${process.env.SystemRoot}\\System32`] : ['/usr/bin', '/bin']),
].join(path.delimiter);
delete env.ELECTRON_RUN_AS_NODE;
// A Mac shell of the test itself: a short prompt that never breaks a line, and nothing from the person's own files.
if (process.platform === 'darwin') {
  env.SHELL = '/bin/zsh';
  env.ZDOTDIR = path.join(root, 'zsh');
  fs.mkdirSync(env.ZDOTDIR);
  fs.writeFileSync(path.join(env.ZDOTDIR, '.zshrc'), "PS1='%1~ %# '\n");
}

// The cloud, for the update box: a newer version is out. Only "Check now" asks, so the box never covers other steps.
const updates = http.createServer((req, res) => {
  const base = `http://127.0.0.1:${updates.address().port}`;
  if (req.url.startsWith('/api/update')) return res.end(JSON.stringify({ ready: true, latest: `${base}/latest.json` }));
  if (req.url === '/latest.json')
    return res.end(
      JSON.stringify({
        version: '9.9.9',
        file: mac ? 'mac-arm64/9.9.9-1/AgenticPane-9.9.9-arm64-mac.zip' : 'windows/9.9.9-1/AgenticPane-Setup-9.9.9.exe',
        size: 140_000_000,
        sha256: 'a'.repeat(64),
        signed: false,
      }),
    );
  res.statusCode = 404;
  res.end();
});
await new Promise((r) => updates.listen(0, '127.0.0.1', r));
env.AGENTICPANE_UPDATE_SERVER = `http://127.0.0.1:${updates.address().port}`;
env.AGENTICPANE_UPDATE_FIRST_CHECK_MS = String(24 * 60 * 60_000);

/** The keys of the app: Ctrl+Shift, or Command on a Mac. The settings and the text size need no Shift. */
const appKey = (k) => (mac ? `Meta+${k.length === 1 ? k.toLowerCase() : k}` : `Control+Shift+${k}`);
const modKey = (k) => `${mac ? 'Meta' : 'Control'}+${k}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];
let app;
async function start() {
  app = await _electron.launch({
    env,
    ...(packaged
      ? { executablePath: packaged, args: [] }
      : { args: [desktop, ...(process.env.CI ? ['--no-sandbox'] : [])] }),
  });
  app.on('window', listen);
  for (const w of app.windows()) listen(w);
  const main = await windowFor('main');
  main.setDefaultTimeout(10_000);
  await main.locator('header').first().waitFor();
  return main;
}
const heard = new Set();
function listen(w) {
  if (heard.has(w)) return;
  heard.add(w);
  w.on(
    'console',
    // A computer without a real graphics card says that it is slow. That is not our problem.
    (m) =>
      ['error', 'warning'].includes(m.type()) &&
      !m.text().includes('GL Driver Message') &&
      !m.text().startsWith('task queue exceeded') &&
      problems.push(`${m.type()}: ${m.text().slice(0, 300)}`),
  );
  w.on('pageerror', (e) => problems.push(`page: ${e.message}`));
}
async function until(f, what, ms = 12_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve(f()).catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`never happened: ${what}`);
    await sleep(40);
  }
}
/** A window by its id in the layout, or the first second window. */
const windowFor = (id) =>
  until(async () => {
    for (const w of app.windows()) {
      if (w.isClosed() || w.url().endsWith('#ghost')) continue;
      const is = await w.evaluate(() => window.ap?.windowId).catch(() => null);
      if (is && (id === 'other' ? is !== 'main' : is === id)) return w;
    }
  }, `window ${id}`);
const call = (w, op, args = {}) => w.evaluate(([o, a]) => window.ap.call(o, a), [op, args]);
const state = (w) => call(w, 'state');
const usageOf = async (id) => (await call(app.windows()[0], 'usage.agents'))[id]?.fresh ?? 0;
/** A build server without a screen sometimes cannot take a picture just after a window opens, so try a few times. */
const shot = async (w, name) => {
  for (let i = 1; ; i++) {
    try {
      return await w.screenshot({ path: path.join(shots, `${name}.png`) });
    } catch (e) {
      if (i === 5 || !/Unable to capture screenshot/.test(e.message)) throw e;
      await sleep(500);
    }
  }
};
/** What the terminal view really shows, read from its memory. */
const viewText = (w, id) =>
  w.evaluate((i) => {
    const b = document.querySelector(`[data-term="${i}"]`)?.terminal?.buffer.active;
    if (!b) return null;
    let text = '';
    for (let n = 0; n < b.length; n++) {
      const next = b.getLine(n + 1);
      // A long line that goes on below is one line.
      text += b.getLine(n).translateToString(!next?.isWrapped) + (next?.isWrapped ? '' : '\n');
    }
    return text;
  }, id);
const shows = (w, id, text) =>
  until(async () => (await viewText(w, id))?.includes(text), `the terminal shows "${text}"`);
/** The drag code asks the system where the pointer is. A test cannot move the real pointer, so it answers for it. */
const pointer = (x, y) =>
  app.evaluate(
    ({ screen }, p) => {
      screen.getCursorScreenPoint = () => p;
    },
    { x: Math.round(x), y: Math.round(y) },
  );
const content = (w) => app.browserWindow(w).then((b) => b.evaluate((x) => x.getContentBounds()));
/** The main window has the workspaces in its side bar, a second window has them as tabs. */
async function dragWorkspace(w, id, to) {
  const box = await w.locator(`[data-tab="${id}"], [data-open="${id}"]`).boundingBox();
  const c = await content(w);
  const from = { x: box.x + 26, y: box.y + box.height / 2 };
  await pointer(c.x + from.x, c.y + from.y);
  await w.mouse.move(from.x, from.y);
  await w.mouse.down();
  for (const k of [0.3, 0.7, 1]) {
    const p = { x: c.x + from.x + (to.x - c.x - from.x) * k, y: c.y + from.y + (to.y - c.y - from.y) * k };
    await pointer(p.x, p.y);
    await w.mouse.move(p.x - c.x, p.y - c.y);
    await sleep(60);
  }
  return () => w.mouse.up();
}

const passed = [];
const step = async (name, f) => {
  const t = Date.now();
  await f();
  passed.push(name);
  console.log(`ok  ${name} (${Date.now() - t} ms)`);
};

let failed = null;
try {
  let main = await start();
  let ws;
  let ids;

  await step('an empty app says what to do', async () => {
    await main.getByRole('heading', { name: 'AgenticPane' }).waitFor();
    await main.locator('main').getByRole('button', { name: 'Open a project' }).last().waitFor();
    await sleep(400);
    await shot(main, '1-empty');
  });

  await step('open three projects', async () => {
    ws = [];
    for (const p of projects) ws.push(await call(main, 'workspace.add', { path: p }));
    await main.locator('[data-open]').nth(2).waitFor();
    assert.equal(await main.locator('[data-tab]').count(), 0, 'the main window has no tabs');
    assert.equal((await main.locator('header').first().boundingBox()).height, 44, 'one thin row at the top');
    await main.locator(`[data-open="${ws[0].id}"]`).click();
    await main.locator(`[data-workspace="${ws[0].id}"]`).getByText('No agents here yet').waitFor();
  });

  const newPane = async (kind, task) => {
    const before = (await state(main)).agents.length;
    await main.getByRole('button', { name: 'New pane' }).first().click();
    const sheet = main.getByRole('dialog');
    await sheet.waitFor();
    await sheet.getByText(kind, { exact: true }).click();
    if (task) await sheet.getByRole('textbox').fill(task);
    if (task === 'Implement pane persistence, slow') await shot(main, '2-new-pane');
    if (task) await main.keyboard.press('Control+Enter');
    else await sheet.getByRole('button', { name: 'Start' }).click();
    await sheet.waitFor({ state: 'detached' });
    return until(async () => (await state(main)).agents[before], 'the new agent');
  };
  await step('start four panes with the New pane sheet', async () => {
    ids = {};
    ids.slow = (await newPane('Claude Code', 'Implement pane persistence, slow')).id;
    ids.ask = (await newPane('Claude Code', 'Audit keyboard navigation, and ask')).id;
    ids.shell = (await newPane('Terminal', 'echo started-with-a-command')).id;
    ids.done = (await newPane('Claude Code', 'Add workspace tests')).id;
    await main.locator('[data-pane]').nth(3).waitFor();
    await shows(main, ids.done, 'Done.');
    await main.locator(`[data-question="${ids.ask}"]`).waitFor();
    await until(
      async () => ((await viewText(main, ids.shell)) ?? '').split('\n').includes('started-with-a-command'),
      'the command ran',
    );
  });

  await step('type in a terminal, and nothing is typed by itself', async () => {
    await main.locator(`[data-term="${ids.shell}"]`).click();
    await until(
      async () => (await state(main)).agents.find((a) => a.id === ids.shell).status === 'idle',
      'the shell is quiet',
    );
    await main.keyboard.type('echo hello-from-the-shell');
    await main.keyboard.press('Enter');
    await until(
      async () => (await viewText(main, ids.shell))?.split('hello-from-the-shell').length === 3,
      'the shell answers',
    );
    assert.doesNotMatch(await viewText(main, ids.shell), /\d+;\d+R|\?1;2c/);
    await sleep(600);
    await shot(main, '3-four-panes');
  });

  await step('answer a question with the Yes button', async () => {
    const bar = main.locator(`[data-question="${ids.ask}"]`);
    assert.match(await bar.textContent(), /Run this command\?.*pnpm add ws/);
    await bar.getByRole('button', { name: 'Yes' }).click();
    await bar.waitFor({ state: 'detached' });
    await shows(main, ids.ask, 'You said: allow');
  });

  await step('move a line between panes, swap two panes, make one big', async () => {
    const box = (id) => main.locator(`[data-pane="${id}"]`).boundingBox();
    const before = await box(ids.slow);
    const bar = await main.locator('[data-bar="row"]').first().boundingBox();
    await main.mouse.move(bar.x + 2, bar.y + 40);
    await main.mouse.down();
    await main.mouse.move(bar.x + 60, bar.y + 40, { steps: 4 });
    await main.mouse.move(bar.x + 102, bar.y + 40, { steps: 4 });
    await main.mouse.up();
    const wider = await until(async () => {
      const b = await box(ids.slow);
      return b.width > before.width + 80 && b;
    }, 'the pane is wider');
    await sleep(300);
    assert.ok(Math.abs((await box(ids.slow)).width - wider.width) < 3, 'the width stays');

    const other = await box(ids.done);
    await main.mouse.move(wider.x + 150, wider.y + 20);
    await main.mouse.down();
    await main.mouse.move(other.x + other.width / 2, other.y + other.height / 2, { steps: 6 });
    await sleep(100);
    await shot(main, '4-move-a-pane');
    await main.mouse.up();
    await until(async () => Math.abs((await box(ids.slow)).x - other.x) < 3, 'the panes changed places');

    await main.locator(`[data-pane="${ids.shell}"] button[aria-label="Make it big"]`).click();
    await until(async () => (await box(ids.shell)).width > before.width * 1.7, 'the pane is big');
    await main.locator(`[data-pane="${ids.shell}"] button[aria-label="Make it small again"]`).click();
    await main.getByRole('button', { name: 'Grid' }).click();
    await until(
      async () => Math.abs((await box(ids.slow)).width - (await box(ids.done)).width) < 3,
      'the grid is even',
    );
  });

  let pids;
  const hostList = async () => {
    const c = await Client.connect(pipePath(data, 'pty-host'), readOrMakeSecret(data));
    const list = await c.call('list');
    c.close();
    return Object.fromEntries(list.map((t) => [t.id, t.pid]));
  };
  let second;
  await step('drag a workspace out of the side bar into its own window', async () => {
    pids = await hostList();
    const c = await content(main);
    const drop = await dragWorkspace(main, ws[0].id, { x: c.x + 300, y: c.y + c.height + 60 });
    await until(() => app.windows().some((w) => w.url().endsWith('#ghost')), 'the sign follows the pointer');
    const t = Date.now();
    await drop();
    second = await windowFor('other').catch(async (e) => {
      // Once on a build server this window never came. This says whether the drop was lost, or the window.
      const { layout } = await state(main);
      const urls = app.windows().map((w) => w.url().replace(/^.*\//, ''));
      throw new Error(`${e.message}. Layout: ${JSON.stringify(layout.windows)}. Windows: ${urls}`);
    });
    await second.locator('[data-pane]').nth(3).waitFor();
    await shows(second, ids.shell, 'hello-from-the-shell');
    console.log(`    the new window was ready after ${Date.now() - t} ms`);
    assert.equal(await main.locator('[data-open]').count(), 3, 'the side bar still lists it');
    await main.locator(`[data-open="${ws[0].id}"]`).getByLabel('In another window').waitFor();
    await main.locator(`[data-workspace="${ws[0].id}"]`).waitFor({ state: 'detached' });
    await second.locator(`[data-term="${ids.shell}"]`).click();
    await second.keyboard.type('echo typed-in-window-two');
    await second.keyboard.press('Enter');
    await until(
      async () => (await viewText(second, ids.shell))?.split('typed-in-window-two').length === 3,
      'it works there',
    );
    const typed = (await viewText(second, ids.shell)).split('\n').find((l) => l.endsWith('echo typed-in-window-two'));
    // Only the Windows prompt is long enough to break over two lines.
    if (process.platform === 'win32')
      assert.match(typed, /AgenticPane[>$#%] ?echo/, 'the line before the cursor stays whole when the pane gets wider');
    await sleep(500);
    await shot(second, '5-own-window');
  });

  await step('kill the app the hard way: the agents go on, and all windows come back', async () => {
    const p = app.process();
    await sleep(700); // the place of the window is saved a moment after it moved
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true });
    else p.kill('SIGKILL');
    await sleep(1200);
    assert.deepEqual(await hostList(), pids);
    main = await start();
    second = await windowFor('other');
    await shows(second, ids.shell, 'typed-in-window-two');
    await shows(second, ids.ask, 'You said: allow');
    assert.equal((await state(main)).agents.find((a) => a.id === ids.slow).status, 'working');
  });

  await step('drag the tab back, next to another workspace', async () => {
    const c = await content(main);
    const front = await app.browserWindow(main);
    await front.evaluate((w) => w.focus());
    await sleep(200);
    const drop = await dragWorkspace(second, ws[0].id, { x: c.x + c.width - 80, y: c.y + 400 });
    await main.getByText('Side by side').waitFor();
    await shot(main, '6-side-by-side');
    await drop();
    await main.locator(`[data-pane="${ids.shell}"]`).waitFor();
    await main.locator('[data-workspace]').nth(1).waitFor();
    await shows(main, ids.shell, 'typed-in-window-two');
    await until(
      async () => app.windows().filter((w) => !w.url().endsWith('#ghost')).length === 1,
      'the empty window closed',
    );
    assert.deepEqual(await hostList(), pids);
  });

  await step('light theme, search, and the next agent', async () => {
    await main.getByRole('button', { name: 'Side by side' }).click();
    await main.locator(`[data-open="${ws[0].id}"]`).click();
    await main.getByRole('button', { name: 'Settings' }).click();
    const set = main.locator('[data-settings]');
    await set.getByRole('button', { name: 'Light', exact: true }).click();
    await until(() => main.evaluate(() => document.documentElement.dataset.theme === 'light'), 'light');
    await set.getByRole('button', { name: 'Terminals' }).click();
    await set.getByRole('button', { name: 'White', exact: true }).click();
    await set.getByRole('button', { name: 'Bigger text' }).click();
    assert.equal(await set.getByLabel('Text size').innerText(), '14');
    await sleep(400);
    await shot(main, '7-settings');
    await set.getByRole('button', { name: 'Smaller text' }).click();
    await set.getByRole('button', { name: 'Close' }).click();
    await set.waitFor({ state: 'detached' });
    await sleep(300);
    await shot(main, '7-light');
    // The key opens it too. It opens at the first page.
    await main.keyboard.press(modKey(','));
    await set.getByRole('button', { name: 'Terminals' }).click();
    await set.getByRole('button', { name: 'Dark', exact: true }).click();
    await main.keyboard.press('Escape');
    await set.waitFor({ state: 'detached' });
    await main.keyboard.press(appKey('K'));
    await main.getByPlaceholder(/Find a session/).fill('Wize');
    await sleep(300);
    await shot(main, '8-search');
    await main.keyboard.press('Escape');
  });

  await step('a system alert for an agent that you do not see', async () => {
    await app.evaluate(({ Notification }) => {
      const show = Notification.prototype.show;
      globalThis.alerts = [];
      Notification.prototype.show = function () {
        const a = { title: this.title, note: this, state: 'asked' };
        globalThis.alerts.push(a);
        this.on('show', () => {
          a.state = 'shown';
        });
        this.on('failed', (_e, why) => {
          a.state = `failed: ${why}`;
        });
        show.call(this);
      };
    });
    const far = await call(main, 'agent.start', {
      workspaceId: ws[1].id,
      cli: 'claude',
      task: 'Far away, and ask wait-for far-go',
    });
    await call(main, 'layout.apply', { change: { kind: 'show', workspaceId: ws[0].id } });
    // The agent asks only when its pane is away. On a slow computer it could ask while a person still sees it.
    await main.locator(`[data-pane="${ids.shell}"]`).waitFor();
    await main.locator(`[data-pane="${far.id}"]`).waitFor({ state: 'detached' });
    await sleep(300);
    fs.writeFileSync(path.join(home, 'far-go'), '');
    const read = () => app.evaluate(() => globalThis.alerts.map((a) => ({ title: a.title, state: a.state })));
    await until(async () => (await read()).some((a) => a.title.startsWith('Needs input: Far away')), 'the alert');
    // A computer without a desktop, such as a build server, cannot show it. So this is only told, not checked.
    await sleep(1000);
    console.log(`    the system says: ${(await read()).map((a) => `${a.title} (${a.state})`).join(', ')}`);
    await app.evaluate(() => globalThis.alerts.find((a) => a.title.startsWith('Needs input')).note.emit('click'));
    await main.locator(`[data-workspace="${ws[1].id}"] [data-question="${far.id}"]`).waitFor();
    await call(main, 'agent.remove', { id: far.id });
    await main.locator(`[data-open="${ws[0].id}"]`).click();
  });

  await step('the bar at the bottom: this computer, and the branches of the project in front', async () => {
    const bar = main.locator('footer');
    await until(async () => (await bar.boundingBox()).height <= 30, 'a thin bar');
    assert.equal(await main.getByText('Local machine').count(), 0);
    await bar.locator('[data-machines]').click();
    await main.getByText('Computers').waitFor();
    assert.match(await main.locator('body').innerText(), new RegExp(`${os.hostname()}\\s+This computer`));
    await main.keyboard.press('Escape');

    assert.match(await bar.innerText(), /AgenticPane\s+main/);
    await main.locator(`[data-open="${ws[1].id}"]`).click();
    await until(async () => /WizeLens\s+traces/.test(await bar.innerText()), 'the branch of the other project');
    await main.locator(`[data-open="${ws[0].id}"]`).click();
    await until(async () => /AgenticPane\s+main/.test(await bar.innerText()), 'the first project again');
    await bar.locator('[data-branch]').click();
    const list = main.locator('[data-branches]');
    await list.getByText('an-old-idea').waitFor();
    assert.match(await list.innerText(), /usage\s+in AgenticPane-usage/);
    assert.match(await list.locator('li', { has: main.locator('svg') }).innerText(), /^main\b/);
    await sleep(300);
    await shot(main, '10-branches');
    await main.keyboard.press('Escape');
  });

  await step('the bar follows the pane: its worktree, live changes, and what its agent does', async () => {
    const bar = main.locator('footer');
    const t = await call(main, 'agent.start', {
      workspaceId: ws[0].id,
      cli: 'claude',
      task: 'Fix it in a worktree, slow',
    });
    await main.locator(`[data-session="${t.id}"]`).click();
    await until(
      async () => /AgenticPane\s*›\s*AgenticPane-usage/.test(await bar.innerText()),
      'the worktree of the agent',
    );
    await until(async () => (await bar.locator('[data-branch]').innerText()).startsWith('usage'), 'its branch');
    await bar.locator('[data-changes]').waitFor();
    assert.match(await bar.locator('[data-changes]').innerText(), /1/);
    await until(async () => /Runs pnpm test --watch/.test(await bar.innerText()), 'what the agent does now');
    await sleep(300);
    await shot(main, '10-worktree');

    // Another pane of the same workspace: its own folder and branch.
    await main.locator(`[data-session="${ids.slow}"]`).click();
    await until(
      async () => (await bar.locator('[data-branch]').innerText()).startsWith('main'),
      'the branch of the other pane',
    );
    assert.equal(await bar.locator('[data-worktree]').count(), 0);

    // The branch tells more, and a state shows its agents.
    await main.locator(`[data-session="${t.id}"]`).click();
    await bar.locator('[data-branch]').click();
    await until(async () => /1 new file/.test(await main.locator('[data-git]').innerText()), 'the new file');
    await main.keyboard.press('Escape');
    await bar.locator('[data-state="working"]').click();
    await main.getByRole('dialog').getByText('Fix it in a worktree, slow').click();
    await until(
      () => main.evaluate(() => !document.querySelector('[data-state="working"][aria-expanded="true"]')),
      'closed',
    );
    await call(main, 'agent.remove', { id: t.id });
    await main.locator(`[data-pane="${t.id}"]`).waitFor({ state: 'detached' });
  });

  await step('two workspaces side by side: the sidebar marks the one of the pane that you click', async () => {
    const other = await call(main, 'agent.start', { workspaceId: ws[1].id, cli: 'shell', task: '' });
    await call(main, 'layout.apply', { change: { kind: 'show', workspaceId: ws[0].id } });
    await call(main, 'layout.apply', {
      change: { kind: 'split', workspaceId: ws[1].id, windowId: 'main', side: 'right' },
    });
    const current = () => main.locator('[data-open][aria-current="true"]').getAttribute('data-open');
    await main.locator(`[data-pane="${other.id}"] .xterm`).click();
    await until(async () => (await current()) === ws[1].id, 'the right workspace is marked');
    await main.locator(`[data-pane="${ids.slow}"] .xterm`).click();
    await until(async () => (await current()) === ws[0].id, 'the left workspace is marked again');
    await call(main, 'agent.remove', { id: other.id });
    await call(main, 'layout.apply', { change: { kind: 'unsplit', windowId: 'main' } });
  });

  await step(
    'a pane carries its workspace by its bar, and a picture pasted on a terminal arrives as a file',
    async () => {
      const other = await call(main, 'agent.start', { workspaceId: ws[1].id, cli: 'shell', task: '' });
      await call(main, 'layout.apply', { change: { kind: 'show', workspaceId: ws[0].id } });
      await call(main, 'layout.apply', {
        change: { kind: 'split', workspaceId: ws[1].id, windowId: 'main', side: 'right' },
      });
      const bar = main.locator(`[data-pane="${other.id}"] [data-title]`);
      const b = await bar.boundingBox();
      const body = await main.locator('main').boundingBox();
      const c = await content(main);
      const from = { x: b.x + 20, y: b.y + b.height / 2 };
      const to = { x: body.x + body.width * 0.1, y: body.y + body.height / 2 };
      await pointer(c.x + from.x, c.y + from.y);
      await main.mouse.move(from.x, from.y);
      await main.mouse.down();
      for (const k of [0.1, 0.4, 0.8, 1]) {
        const p = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
        await pointer(c.x + p.x, c.y + p.y);
        await main.mouse.move(p.x, p.y);
        await sleep(60);
      }
      await main.getByText('Side by side').waitFor();
      await main.mouse.up();
      const win = async () => (await state(main)).layout.windows.find((w) => w.id === 'main');
      await until(async () => (await win()).split?.side === 'left', 'the workspace of the pane moved to the left');
      assert.equal((await win()).split.workspaceId, ws[1].id);
      assert.equal((await win()).active, ws[0].id, 'the other workspace stays on screen');
      await until(async () => {
        const left = await main.locator(`[data-pane="${other.id}"]`).boundingBox();
        const right = await main.locator(`[data-pane="${ids.slow}"]`).boundingBox();
        return left && right && left.x < right.x;
      }, 'the pane is on the left now');

      // A picture without text on the clipboard. The test makes the paste itself: the real clipboard stays as it is.
      const png = fs
        .readFileSync(
          path.join(desktop, '..', '..', 'images', 'AgenticPane-Logo-Pack', 'app-icons', 'png', 'app-dark-1024.png'),
        )
        .toString('base64');
      await main.locator(`[data-term="${other.id}"]`).evaluate((el, data) => {
        const bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
        const clip = new DataTransfer();
        clip.items.add(new File([bytes], 'shot.png', { type: 'image/png' }));
        el.querySelector('textarea').dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: clip, bubbles: true, cancelable: true }),
        );
      }, png);
      const dir = path.join(data, 'pastes');
      const file = await until(
        () => fs.existsSync(dir) && fs.readdirSync(dir).find((f) => /^pasted-.*\.png$/.test(f)),
        'the picture is a file',
      );
      assert.ok(fs.readFileSync(path.join(dir, file)).equals(Buffer.from(png, 'base64')), 'the same bytes');
      await shows(main, other.id, file);
      await shot(main, '15-pane-moved-picture-pasted');
      await call(main, 'agent.remove', { id: other.id });
      await call(main, 'layout.apply', { change: { kind: 'unsplit', windowId: 'main' } });
    },
  );

  await step('open the project in the code editor of the user', async () => {
    // A stand-in for the editor: it writes down what it got. The real editors of this computer stay closed.
    const out = path.join(root, 'editor-got.txt');
    const fake = path.join(bin, process.platform === 'win32' ? 'my-editor.cmd' : 'my-editor');
    fs.writeFileSync(
      fake,
      process.platform === 'win32' ? `@echo %*> "${out}"\r\n` : `#!/bin/sh\necho "$@" > "${out}"\n`,
      {
        mode: 0o755,
      },
    );
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, fake);
    await main.getByRole('button', { name: 'Settings' }).click();
    const set = main.locator('[data-settings]');
    await set.getByRole('button', { name: 'Code editor' }).click();
    await set.getByRole('button', { name: 'Choose another program…' }).click();
    await set.getByText('my-editor', { exact: true }).waitFor();
    await sleep(300);
    await shot(main, '23-editor');
    await set.getByRole('button', { name: 'Close' }).click();
    await set.waitFor({ state: 'detached' });

    await main.locator(`[data-session="${ids.slow}"]`).click();
    await main.getByRole('button', { name: 'Open in my-editor' }).click();
    await until(
      () => fs.existsSync(out) && fs.readFileSync(out, 'utf8').includes(projects[0]),
      'the editor got the project',
    );
    fs.rmSync(out);
    await main.keyboard.press(appKey('E'));
    await until(() => fs.existsSync(out), 'the key opens it too');
  });

  await step('a small sidebar: more room, the state of each agent, details and answers on hover', async () => {
    const wide = await main.locator('main').boundingBox();
    await main.locator(`[data-term="${ids.shell}"]`).click();
    await main.keyboard.press(appKey('B'));
    const strip = main.locator('aside[data-small]');
    await strip.waitFor();
    const room = await main.locator('main').boundingBox();
    assert.ok(room.width - wide.width > 200, `only ${room.width - wide.width} wider`);
    const far = await call(main, 'agent.start', {
      workspaceId: ws[1].id,
      cli: 'claude',
      task: 'Look at traces, and ask',
    });
    await call(main, 'layout.apply', { change: { kind: 'show', workspaceId: ws[0].id } });
    const project = strip.locator(`[data-open="${ws[1].id}"]`);
    await project.locator('[data-mark="needs"]').waitFor();
    assert.match(await project.innerText(), /^WL\s*1/);
    await strip.locator(`[data-session="${ids.slow}"] [data-mark="working"]`).waitFor();

    await strip.locator(`[data-open="${ws[0].id}"]`).hover();
    await main.locator(`[data-details="${ws[0].id}"]`).getByText('Implement pane persistence, slow').waitFor();
    await sleep(300);
    await shot(main, '16-small-project');
    await strip.locator(`[data-session="${far.id}"]`).hover();
    const card = main.locator(`[data-details="${far.id}"]`);
    await card.getByText('pnpm add ws').waitFor();
    await sleep(300);
    await shot(main, '17-small-question');
    await card.getByRole('button', { name: 'Yes' }).click();
    await until(async () => (await state(main)).agents.find((a) => a.id === far.id).status === 'done', 'the answer');
    await strip.locator(`[data-session="${far.id}"] [data-mark="done"]`).waitFor();
    assert.equal(await main.locator(`[data-workspace="${ws[0].id}"]`).count(), 1, 'nothing moved');
    await main.mouse.move(700, 400);
    await card.waitFor({ state: 'detached' });
    await strip.locator(`[data-session="${far.id}"]`).click();
    await main.locator(`[data-pane="${far.id}"]`).waitFor();
    await until(async () => (await usageOf(far.id)) > 0, 'the tokens of this agent');
    await call(main, 'agent.remove', { id: far.id });
    await strip.locator(`[data-open="${ws[0].id}"]`).click();
    await main.locator(`[data-pane="${ids.shell}"]`).waitFor();
    await main.getByRole('button', { name: 'Make the sidebar wide' }).click();
    await strip.waitFor({ state: 'detached' });
  });

  const inMenu = async (w, name) => {
    await main.locator(`[data-open="${w.id}"]`).click({ button: 'right' });
    const item = main.getByRole('menuitem', { name });
    await item.waitFor();
    return item;
  };
  const menuGone = () => main.getByRole('menuitem').first().waitFor({ state: 'detached' });
  await step('the order of the workspaces, by hand', async () => {
    const order = async () => (await state(main)).workspaces.map((w) => ws.findIndex((x) => x.id === w.id)).join('');
    const onScreen = () =>
      main.locator('[data-open]').evaluateAll(
        (l, all) => l.map((x) => all.indexOf(x.dataset.open)).join(''),
        ws.map((w) => w.id),
      );
    const c = await content(main);
    const last = await main.locator(`[data-open="${ws[2].id}"]`).boundingBox();
    const drop = await dragWorkspace(main, ws[0].id, { x: c.x + 60, y: c.y + last.y + last.height - 4 });
    await main.locator('[data-line]').waitFor();
    await sleep(200);
    await shot(main, '18-order');
    await drop();
    await until(async () => (await onScreen()) === '120', 'the first one is the last one');
    assert.equal(await order(), '120');
    await main.locator('[data-line]').waitFor({ state: 'detached' });
    assert.equal(await main.locator(`[data-workspace="${ws[0].id}"]`).count(), 1, 'the panes stay');

    const first = await main.locator(`[data-open="${ws[1].id}"]`).boundingBox();
    await (await dragWorkspace(main, ws[0].id, { x: c.x + 60, y: c.y + first.y + 3 }))();
    await until(async () => (await onScreen()) === '012', 'the old order');
  });

  await step('right-click a workspace: its own window, side by side, folder, stop, remove', async () => {
    const [a, b] = [ws[0], ws[2]];
    await inMenu(b, 'New pane');
    await sleep(300);
    await shot(main, '19-workspace-menu');
    await main.keyboard.press('Escape');
    await menuGone();
    await (await inMenu(b, 'Move to a new window')).click();
    const own = await windowFor('other');
    await own.locator(`[data-tab="${b.id}"]`).waitFor();
    await sleep(400);
    await shot(own, '20-second-window');

    // A click in the side bar brings the other window to the front, and changes nothing here.
    await (await app.browserWindow(main)).evaluate((w) => w.focus());
    const ownWindow = await app.browserWindow(own);
    await ownWindow.evaluate((w) => {
      w.wasShown = 0;
      const { focus } = w;
      w.focus = () => {
        w.wasShown++;
        focus.call(w);
      };
    });
    await main.locator(`[data-open="${b.id}"]`).click();
    await until(() => ownWindow.evaluate((w) => w.wasShown > 0), 'the other window comes to the front');
    await main.locator(`[data-workspace="${a.id}"]`).waitFor();

    await (await inMenu(b, 'Bring back to this window')).click();
    await main.locator(`[data-workspace="${b.id}"]`).waitFor();
    await until(() => app.windows().filter((w) => !w.url().endsWith('#ghost')).length === 1, 'its window is closed');
    await (await inMenu(a, 'Show side by side')).click();
    await main.locator('[data-workspace]').nth(1).waitFor();
    assert.match(await main.getByRole('heading', { level: 1 }).innerText(), /SilicaUI\s+AgenticPane/);
    await (await inMenu(a, 'Show only this one')).click();
    await main.locator(`[data-workspace="${b.id}"]`).waitFor({ state: 'detached' });
    await main.locator(`[data-workspace="${a.id}"]`).waitFor();

    await app.evaluate(({ shell }) => {
      shell.openPath = async (p) => {
        globalThis.opened = p;
        return '';
      };
    });
    await (await inMenu(b, 'Open the folder')).click();
    assert.equal(await until(() => app.evaluate(() => globalThis.opened), 'the folder opens'), b.path);
    // The clipboard belongs to the person at this computer, so the test does not touch the real one.
    await main.evaluate(() => {
      navigator.clipboard.writeText = async (text) => {
        window.copied = text;
      };
    });
    await (await inMenu(b, 'Copy the path')).click();
    assert.equal(await until(() => main.evaluate(() => window.copied), 'the path is copied'), b.path);

    const extra = path.join(root, 'WizeWorks', 'Extra');
    fs.mkdirSync(extra);
    const x = await call(main, 'workspace.add', { path: extra });
    const t = await call(main, 'agent.start', { workspaceId: x.id, cli: 'shell' });
    await (await inMenu(x, 'Remove from the list')).click();
    await main.getByText('Stop the agents in this workspace first.').first().waitFor();
    await menuGone();
    await (await inMenu(x, 'Stop all agents here')).click();
    await main.getByText('Stop the agent in Extra?').waitFor();
    await sleep(300);
    await shot(main, '21-stop-all');
    await main.getByRole('button', { name: 'Stop', exact: true }).click();
    await until(async () => (await state(main)).agents.find((y) => y.id === t.id).status === 'stopped', 'it stopped');
    await main.getByRole('alertdialog').waitFor({ state: 'detached' });
    await (await inMenu(x, 'Remove from the list')).click();
    await main.locator(`[data-open="${x.id}"]`).waitFor({ state: 'detached' });
    await main.locator(`[data-open="${a.id}"]`).click();
    await main.locator(`[data-pane="${ids.shell}"]`).waitFor();
  });

  await step('the row at the top fits in a narrow window', async () => {
    const w = await app.browserWindow(main);
    const old = await w.evaluate((x) => x.getBounds());
    for (const width of [700, 480]) {
      await w.evaluate((x, to) => x.setBounds({ width: to }), width);
      await main.getByRole('button', { name: 'More tools' }).waitFor();
      await until(() => main.evaluate((to) => innerWidth <= to, width), 'the window is narrow');
      await sleep(200);
      await shot(main, `22-narrow-${width}`);
      const over = await main.evaluate(() => {
        const row = document.querySelector('header > div');
        return row.scrollWidth - row.clientWidth;
      });
      assert.equal(over, 0, `the row is ${over} too wide at ${width}`);
    }
    await main.getByRole('button', { name: 'More tools' }).click();
    await main.getByRole('menuitem', { name: 'Make all panes the same size' }).click();
    await w.evaluate((x, b) => x.setBounds(b), old);
    await main.getByRole('button', { name: 'Grid' }).waitFor();
  });

  await step('token usage: the right numbers, my own periods, new tokens only', async () => {
    const button = main.locator('[data-usage]');
    assert.match(await main.locator(`[data-pane="${ids.ask}"] header`).textContent(), /48K/);
    await button.click();
    const total = async (is, what) => {
      const read = () => main.locator('[data-total]').getAttribute('data-total', { timeout: 500 });
      await until(async () => Number(await read()) === is, `${what} is ${is}, not ${await read().catch(() => '-')}`);
    };
    const days = (n) => n * 1_500_000 + 200_000;
    const extra = Number(await main.locator('[data-total]').getAttribute('data-total')) - days(5);
    assert.ok(extra % 48_200 === 0 && extra > 0, `the agents of this test used ${extra}`);
    const window = main.locator('[data-usage-window]');
    const set = main.locator('[data-settings]');
    const settings = async () => {
      await window.getByRole('button', { name: 'Usage settings' }).click();
      await set.waitFor();
    };
    const back = async () => {
      await set.getByRole('button', { name: 'Close' }).click();
      await set.waitFor({ state: 'detached' });
      await button.click();
      await window.waitFor();
    };
    const text = await window.innerText();
    for (const t of [/5-hour limit\s+x?\s*62%/, /7-day limit\s+x?\s*41%/, /7-day limit\s+x?\s*86%/, /12\.5 AI credits/])
      assert.match(text, t);
    await window.locator('g[role="img"]').nth(3).hover();
    await sleep(300);
    await shot(main, '11-usage');
    await window.getByRole('button', { name: 'Total' }).click();
    await total(days(DAYS) + extra, 'the total');
    await sleep(200);
    await shot(main, '12-usage-total');
    await window.getByRole('button', { name: 'Show a table' }).click();
    await window.getByRole('columnheader', { name: 'Week' }).waitFor();
    await window.getByRole('button', { name: 'Show the chart' }).click();

    await settings();
    await set.getByRole('button', { name: 'Add' }).click(); // the last 14 days
    await set.getByText('14 days', { exact: true }).waitFor();
    await set.getByText('New tokens only', { exact: true }).click();
    await sleep(300);
    await shot(main, '13-usage-settings');
    await back();
    await total(14 * 200_000 + 50_000 + (extra / 48_200) * 101, 'the new tokens of 14 days');
    await settings();
    await set.getByText('All tokens', { exact: true }).click();
    await set.getByText('Codex', { exact: true }).click();
    await back();
    await total(14 * 1_000_000 + 200_000 + extra, '14 days without Codex');

    await settings();
    await main.getByRole('button', { name: 'From and to' }).click();
    const day = main.locator('button[data-today]');
    await day.waitFor();
    await sleep(300);
    await shot(main, '14-usage-dates');
    await day.click();
    await day.click();
    await set.getByRole('button', { name: /^Remove (?!14 days)/ }).waitFor();
    await back();
    await total(1_000_000 + 200_000 + extra, 'only today, picked in the calendar');
    await main.keyboard.press('Escape');
  });

  const fromMenu = async (id, item) => {
    await main.locator(`[data-pane="${id}"]`).getByRole('button', { name: 'More' }).click();
    await main.getByRole('menuitem', { name: item }).click();
  };
  await step('a window that joins a busy terminal again and again shows each line once', async () => {
    const count =
      'let n=0;const t=setInterval(()=>{for(let i=0;i<8;i++)console.log("row "+ ++n+".");if(n>=2400)clearInterval(t)},2)';
    fs.writeFileSync(path.join(projects[0], 'count.cjs'), count);
    const t = await call(main, 'agent.start', { workspaceId: ws[0].id, cli: 'shell', task: 'node count.cjs' });
    await shows(main, t.id, 'row 40.');
    for (let i = 0; i < 40; i++) {
      await call(main, 'term.attach', { id: t.id });
      await sleep(i % 7);
    }
    await shows(main, t.id, 'row 2400.');
    const n = [...(await viewText(main, t.id)).matchAll(/^row (\d+)\.$/gm)].map((m) => Number(m[1]));
    assert.ok(n.length > 1000, `only ${n.length} rows`);
    const wrong = n.findIndex((x, i) => x !== n[0] + i);
    assert.equal(wrong, -1, `after row ${n[wrong - 1]} comes row ${n[wrong]}`);
    await call(main, 'agent.remove', { id: t.id });
    await main.locator(`[data-pane="${t.id}"]`).waitFor({ state: 'detached' });
  });

  // ---------- a copy of the project for each agent
  const copies = `${projects[0]}.worktrees`;
  let first;
  let other;
  await step(
    'a new pane in its own copy: a new branch, a folder next to the project, the files and the setup',
    async () => {
      await main.locator(`[data-open="${ws[0].id}"]`).click();
      await main.getByRole('button', { name: 'New pane' }).first().click();
      const sheet = main.getByRole('dialog');
      await sheet.getByText('Claude Code', { exact: true }).click();
      await sheet.getByRole('textbox').first().fill('First, in its own copy');
      await sheet.getByText('In its own copy', { exact: true }).click();
      await until(
        async () => (await sheet.locator('#branch').inputValue()) === 'ap/first-in-its-own-copy',
        'the branch',
      );
      await sleep(300);
      await shot(main, '24-new-pane-copy');
      await main.keyboard.press('Control+Enter');
      await sheet.waitFor({ state: 'detached' });
      first = await until(
        async () => (await state(main)).agents.find((a) => a.worktree?.branch === 'ap/first-in-its-own-copy'),
        'the agent in its copy',
      );
      const folder = path.join(copies, 'first-in-its-own-copy');
      assert.equal(first.worktree.folder.toLowerCase(), folder.toLowerCase());
      assert.equal(first.worktree.base, 'main');
      await shows(main, first.id, 'Done.');
      assert.equal(fs.readFileSync(path.join(folder, '.env'), 'utf8'), 'TOKEN=only-for-the-test\n');
      assert.ok(fs.existsSync(path.join(folder, 'setup-ran.txt')), 'the setup ran in the copy');
      // At once in the side bar and in the bar at the bottom, without waiting for the agent.
      await main.locator(`[data-session="${first.id}"] [data-copy]`).getByText('ap/first-in-its-own-copy').waitFor();
      await main.locator(`[data-session="${first.id}"]`).click();
      await until(
        async () => /AgenticPane\s*›\s*first-in-its-own-copy/.test(await main.locator('footer').innerText()),
        'the copy in the bar',
      );
      other = await call(main, 'agent.start', {
        workspaceId: ws[0].id,
        cli: 'claude',
        task: 'Second, in its own copy',
        place: 'worktree',
      });
      assert.equal(other.worktree.branch, 'ap/second-in-its-own-copy');
      await shows(main, other.id, 'Done.');
    },
  );

  await step('review: the changed files, the lines, the overlap with another copy, and the editor', async () => {
    await fromMenu(first.id, 'Review changes');
    const view = main.locator(`[data-review="${first.id}"]`);
    await view.locator('[data-changed="src/first.ts"]').waitFor();
    const files = await view.locator('[data-changed]').evaluateAll((l) => l.map((x) => x.dataset.changed));
    // The copied secret and the result of the setup are not the agent's work.
    assert.deepEqual(files, ['src/app.ts', 'src/first.ts']);
    assert.match(await view.locator('[data-review-sum]').innerText(), /compared with main.*2 files/s);
    await view.locator('[data-overlaps]').getByText('Second, in its own copy', { exact: false }).waitFor();
    await view.locator('[data-changed="src/app.ts"]').click();
    await view.locator('[data-line="add"]', { hasText: 'First, in its own copy' }).waitFor();
    assert.equal(await view.locator('[data-line="del"]').count(), 0);
    await sleep(300);
    await shot(main, '25-review');
    await view.getByRole('button', { name: 'Side by side' }).click();
    await view.locator('[data-diff]').getByText('First, in its own copy', { exact: false }).waitFor();
    await sleep(200);
    await shot(main, '25-review-side-by-side');
    await view.getByRole('button', { name: 'One column' }).click();
    const out = path.join(root, 'editor-got.txt');
    fs.rmSync(out, { force: true });
    await view.getByRole('button', { name: 'Open in my-editor' }).click();
    await until(
      () => fs.existsSync(out) && /first-in-its-own-copy[\\/]src[\\/]app\.ts/.test(fs.readFileSync(out, 'utf8')),
      'the editor got the file',
    );
    await main.keyboard.press('Escape');
    await view.waitFor({ state: 'detached' });
  });

  await step('land: commit what is left, main moves forward, then the copy and its branch go', async () => {
    const bar = main.locator('footer');
    await main.locator(`[data-session="${first.id}"]`).click();
    await until(async () => (await bar.locator('[data-branch]').innerText()).startsWith('ap/first'), 'its branch');
    await bar.locator('[data-branch]').click();
    await main.getByRole('button', { name: 'Land on main…' }).click();
    const dlg = main.locator('[data-land]');
    await dlg.getByText('2 files in the copy are not committed.').waitFor();
    assert.equal(await dlg.locator('[data-refusal]').count(), 0);
    await sleep(300);
    await shot(main, '26-land');
    await dlg.getByRole('button', { name: 'Land on main' }).click();
    const clean = main.locator('[data-remove-copy="ask"]');
    await clean.getByText('Landed on main.').waitFor();
    await clean.getByText('Nothing is lost.', { exact: false }).waitFor();
    assert.equal(fs.readFileSync(path.join(projects[0], 'src', 'first.ts'), 'utf8'), 'export const done = true;\n');
    assert.equal(git(projects[0], 'log', '-1', '--format=%s'), 'First, in its own copy');
    assert.equal(git(projects[0], 'ls-files', '.env', 'setup-ran.txt'), '', 'no copied file was committed');
    await sleep(300);
    await shot(main, '26-clean-up');
    await clean.getByRole('button', { name: 'Remove the copy and the branch' }).click();
    await main.locator(`[data-pane="${first.id}"]`).waitFor({ state: 'detached' });
    await until(() => !fs.existsSync(first.worktree.folder), 'the folder is gone');
    // The branch goes a moment after the folder.
    await until(() => git(projects[0], 'branch', '--list', first.worktree.branch) === '', 'the branch is gone');
  });

  await step('discard a copy with work: a second, red question says what is lost', async () => {
    await fromMenu(other.id, 'Discard this copy…');
    const ask1 = main.locator('[data-remove-copy="ask"]');
    await ask1.locator('[data-loss]').getByText('src/app.ts', { exact: false }).waitFor();
    await ask1.getByRole('button', { name: 'Remove the copy and the branch…' }).click();
    const sure = main.locator('[data-remove-copy="sure"]');
    await sure.getByText('Delete work that is not saved anywhere?').waitFor();
    await sleep(300);
    await shot(main, '27-lose-work');
    await sure.getByRole('button', { name: 'Delete the copy and its work' }).click();
    await main.locator(`[data-pane="${other.id}"]`).waitFor({ state: 'detached' });
    await until(() => !fs.existsSync(other.worktree.folder), 'the folder is gone');
    // The branch goes a moment after the folder.
    await until(() => git(projects[0], 'branch', '--list', other.worktree.branch) === '', 'the branch is gone');
  });

  await step('a copy whose pane was closed is left over, and the next start offers to remove it', async () => {
    const t = await call(main, 'agent.start', { workspaceId: ws[0].id, cli: 'shell', task: '', place: 'worktree' });
    assert.match(t.worktree.branch, /^ap\/shell-/);
    await until(() => fs.existsSync(path.join(t.worktree.folder, 'setup-ran.txt')), 'the setup ran');
    await call(main, 'agent.remove', { id: t.id });
    await main.locator(`[data-pane="${t.id}"]`).waitFor({ state: 'detached' });
    assert.ok(fs.existsSync(t.worktree.folder), 'closing a pane keeps its copy');
    // On the next start of the main window the question comes by itself. Here the user asks for it.
    await main.keyboard.press(appKey('K'));
    await main.getByPlaceholder(/Find a session/).fill('left over');
    await main.keyboard.press('Enter');
    const left = main.locator('[data-leftovers]');
    await left.locator(`[data-leftover="${t.worktree.branch}"]`).getByText('nothing is lost').waitFor();
    await sleep(300);
    await shot(main, '28-left-over');
    await left.getByRole('button', { name: 'Remove it' }).click();
    await left.waitFor({ state: 'detached' });
    await until(() => !fs.existsSync(t.worktree.folder), 'the folder is gone');
    assert.deepEqual(await call(main, 'worktree.leftovers'), []);
  });

  await step('stop and resume an agent, then close a pane', async () => {
    await fromMenu(ids.done, 'Rename');
    await main.getByRole('textbox', { name: 'Name' }).fill('My own name');
    await main.keyboard.press('Enter');
    await main.locator(`[data-session="${ids.done}"]`).getByText('My own name').waitFor();
    await fromMenu(ids.done, 'Stop');
    await main.locator(`[data-pane="${ids.done}"]`).getByRole('button', { name: 'Resume' }).click();
    await shows(main, ids.done, '(resumed)');
    await sleep(1500);
    await fromMenu(ids.done, 'Close pane');
    await main.getByRole('button', { name: 'Stop and close' }).click();
    await main.locator(`[data-pane="${ids.done}"]`).waitFor({ state: 'detached' });
  });

  await step('restart one agent: the same conversation, and the others do not notice', async () => {
    const before = await hostList();
    await fromMenu(ids.ask, 'Restart');
    await shows(main, ids.ask, '(resumed)');
    const after = await hostList();
    assert.notEqual(after[ids.ask], before[ids.ask]);
    assert.equal(after[ids.shell], before[ids.shell]);
    assert.equal(after[ids.slow], before[ids.slow]);
  });

  await step('a new version: Check now, the box in the corner that never takes the keyboard, and Skip', async () => {
    await main.keyboard.press(modKey(','));
    const set = main.locator('[data-settings]');
    await set.getByRole('button', { name: 'Updates', exact: true }).click();
    // We make no builds for Linux yet, so there the page only says where to get a new version.
    if (process.platform === 'linux') {
      await set.locator('[data-update-state]').getByText('This build does not update itself.').waitFor();
      assert.equal(await set.getByRole('button', { name: 'Check now' }).count(), 0);
      await main.keyboard.press('Escape');
      return;
    }
    await set.getByRole('button', { name: 'Check now' }).click();
    await set.locator('[data-update-state]').getByText('Version 9.9.9 is ready.').waitFor();
    await set.getByRole('button', { name: 'Update to 9.9.9' }).waitFor();
    await main.keyboard.press('Escape');
    const box = main.locator('[data-update-box]');
    await box.getByText('AgenticPane 9.9.9 is ready').waitFor();
    await box.getByText('An early test build, not signed yet.').waitFor();
    assert.equal(
      await main.evaluate(() => !!document.activeElement?.closest('[data-update-box]')),
      false,
      'the box took the keyboard',
    );
    await sleep(300);
    await shot(main, '30-update-box');
    await box.getByRole('button', { name: 'Skip this version' }).click();
    await box.waitFor({ state: 'detached' });
    const saved = JSON.parse(fs.readFileSync(path.join(data, 'app', 'updates.json'), 'utf8'));
    assert.equal(saved.skipped, '9.9.9');
    await main.keyboard.press(modKey(','));
    await set.getByRole('button', { name: 'Updates', exact: true }).click();
    await set.locator('[data-update-state]').getByText('(you skipped it)').waitFor();
    await sleep(300);
    await shot(main, '30-update-settings');
    await main.keyboard.press('Escape');
  });

  await step('terminals that come and go give their graphics back', async () => {
    // More times than the browser allows contexts. It warns when one is lost, and that fails the test at the end.
    for (let i = 0; i < 12; i++) {
      for (const w of [ws[1], ws[0]]) {
        await main.locator(`[data-open="${w.id}"]`).click();
        await main.locator(`[data-workspace="${w.id}"]`).waitFor();
      }
      await main.locator('[data-term] canvas').first().waitFor();
    }
  });

  await step('dark theme', async () => {
    await main.keyboard.press(appKey('K'));
    await main.getByPlaceholder(/Find a session/).fill('dark');
    await main.keyboard.press('Enter');
    await until(() => main.evaluate(() => document.documentElement.dataset.theme === 'dark'), 'dark');
    await sleep(500);
    await shot(main, '9-dark');
    await main.locator('[data-usage]').click();
    await sleep(400);
    await shot(main, '15-usage-dark');
    await main.keyboard.press('Escape');
    const t = await call(main, 'agent.start', {
      workspaceId: ws[0].id,
      cli: 'claude',
      task: 'Third, in its own copy',
      place: 'worktree',
    });
    await shows(main, t.id, 'Done.');
    await fromMenu(t.id, 'Review changes');
    await main.locator(`[data-review="${t.id}"] [data-line="add"]`).first().waitFor();
    await sleep(300);
    await shot(main, '29-review-dark');
    await main.locator(`[data-review="${t.id}"]`).getByRole('button', { name: 'Land on main…' }).click();
    await main.locator('[data-land]').getByText('2 files in the copy are not committed.').waitFor();
    await sleep(300);
    await shot(main, '29-land-dark');
  });

  updates.close();
  assert.deepEqual(problems, [], 'the windows reported problems');
} catch (e) {
  failed = e;
  let i = 0;
  for (const w of app?.windows() ?? []) await shot(w, `failed-${i++}`).catch(() => {});
} finally {
  const c = await Client.connect(pipePath(data, 'daemon'), readOrMakeSecret(data)).catch(() => null);
  await c?.call('shutdown', { stopAgents: true }).catch(() => {});
  c?.close();
  await Promise.race([app?.close().catch(() => {}), sleep(4000)]);
  await sleep(500);
  for (const f of ['daemon.log', 'pty-host.log']) {
    const p = path.join(data, f);
    if (fs.existsSync(p)) console.log(`--- ${f}\n${fs.readFileSync(p, 'utf8').slice(0, 3000)}`);
  }
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (e) {
    console.log(`could not clean up: ${e.message}`);
  }
}
if (failed) {
  console.log(`FAILED after "${passed.at(-1)}"\n${failed.stack}\n${problems.join('\n')}`);
  process.exit(1);
}
console.log(`All ${passed.length} steps passed.`);
process.exit(0);
