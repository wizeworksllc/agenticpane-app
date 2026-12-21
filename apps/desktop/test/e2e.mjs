/**
 * Starts the real app and uses it like a person: click, type, drag, kill, start again.
 * Usage: pnpm build && node test/e2e.mjs [path of a packaged app]
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright-core';
import { Client, pipePath, readOrMakeSecret } from '../../../packages/wire/src/index.ts';

const desktop = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const packaged = process.argv[2];
const shots = path.join(desktop, 'test-results');
fs.rmSync(shots, { recursive: true, force: true });
fs.mkdirSync(shots, { recursive: true });
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ap-e2e-')));
const data = path.join(root, 'data');
const bin = path.join(root, 'bin');
const projects = ['AgenticPane', 'WizeLens', 'SilicaUI'].map((n) => path.join(root, 'WizeWorks', n));
for (const p of projects) {
  fs.mkdirSync(path.join(p, '.git'), { recursive: true });
  fs.writeFileSync(path.join(p, '.git', 'HEAD'), 'ref: refs/heads/main\n');
}
fs.mkdirSync(bin);
const fake = path.join(desktop, 'test', 'fake-claude.mjs');
fs.copyFileSync(fake, path.join(bin, 'claude.mjs'));
fs.writeFileSync(path.join(bin, 'claude.cmd'), `@"${process.execPath}"  "%~dp0\\claude.mjs" %*\r\n`);
fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${bin}/claude.mjs" "$@"\n`, {
  mode: 0o755,
});

const env = { ...process.env, AGENTICPANE_DATA: data };
for (const k of Object.keys(env)) if (/^path$/i.test(k)) delete env[k];
env.PATH = [
  bin,
  path.dirname(process.execPath),
  ...(process.platform === 'win32' ? [`${process.env.SystemRoot}\\System32`] : ['/usr/bin', '/bin']),
].join(path.delimiter);
delete env.ELECTRON_RUN_AS_NODE;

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
const shot = (w, name) => w.screenshot({ path: path.join(shots, `${name}.png`) });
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
async function dragTab(w, tab, to) {
  const box = await w.locator(`[data-tab="${tab}"]`).boundingBox();
  const c = await content(w);
  const from = { x: box.x + 30, y: box.y + box.height / 2 };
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
    await main.locator('[data-tab]').nth(2).waitFor();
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
    await until(async () => (await box(ids.shell)).width > 900, 'the pane is big');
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
  await step('drag a tab out into its own window', async () => {
    pids = await hostList();
    const c = await content(main);
    const drop = await dragTab(main, ws[0].id, { x: c.x + 300, y: c.y + c.height + 60 });
    await until(() => app.windows().some((w) => w.url().endsWith('#ghost')), 'the sign follows the pointer');
    const t = Date.now();
    await drop();
    second = await windowFor('other');
    await second.locator('[data-pane]').nth(3).waitFor();
    await shows(second, ids.shell, 'hello-from-the-shell');
    console.log(`    the new window was ready after ${Date.now() - t} ms`);
    assert.equal(await main.locator('[data-tab]').count(), 2);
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
    const drop = await dragTab(second, ws[0].id, { x: c.x + c.width - 80, y: c.y + 400 });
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
    await main.getByRole('menuitem', { name: /Light/ }).click();
    await until(() => main.evaluate(() => document.documentElement.dataset.theme === 'light'), 'light');
    await sleep(500);
    await main.getByRole('button', { name: 'Settings' }).click();
    await main.getByRole('menuitem', { name: /White terminals/ }).click();
    await sleep(400);
    await shot(main, '7-light');
    await main.getByRole('button', { name: 'Settings' }).click();
    await main.getByRole('menuitem', { name: /White terminals/ }).click();
    await main.keyboard.press('Control+Shift+K');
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
    const far = await call(main, 'agent.start', { workspaceId: ws[1].id, cli: 'claude', task: 'Far away, and ask' });
    await call(main, 'layout.apply', { change: { kind: 'show', workspaceId: ws[0].id } });
    const read = () => app.evaluate(() => globalThis.alerts.map((a) => ({ title: a.title, state: a.state })));
    await until(async () => (await read()).some((a) => a.title === 'Needs input: Far away, and ask'), 'the alert');
    // A computer without a desktop, such as a build server, cannot show it. So this is only told, not checked.
    await sleep(1000);
    console.log(`    the system says: ${(await read()).map((a) => `${a.title} (${a.state})`).join(', ')}`);
    await app.evaluate(() => globalThis.alerts.find((a) => a.title.startsWith('Needs input')).note.emit('click'));
    await main.locator(`[data-workspace="${ws[1].id}"] [data-question="${far.id}"]`).waitFor();
    await call(main, 'agent.remove', { id: far.id });
    await main.locator(`[data-open="${ws[0].id}"]`).click();
  });

  const fromMenu = async (id, item) => {
    await main.locator(`[data-pane="${id}"]`).getByRole('button', { name: 'More' }).click();
    await main.getByRole('menuitem', { name: item }).click();
  };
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

  await step('dark theme', async () => {
    await main.keyboard.press('Control+Shift+K');
    await main.getByPlaceholder(/Find a session/).fill('dark');
    await main.keyboard.press('Enter');
    await until(() => main.evaluate(() => document.documentElement.dataset.theme === 'dark'), 'dark');
    await sleep(500);
    await shot(main, '9-dark');
  });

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
