/**
 * Control from the web, end to end, all on this computer: the real desktop app, the cloud (accounts and relay)
 * and a real browser. A person signs the computer in, pairs a browser with the code, answers an agent and types.
 * Usage: pnpm build && pnpm --filter @agenticpane/web build && node test/remote-e2e.mjs [path of a packaged app]
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron, chromium } from 'playwright-core';
import { RemoteLink } from '../../../packages/daemon/src/remote.ts';
import { Client, pipePath, readOrMakeSecret } from '../../../packages/wire/src/index.ts';
import { startCloud } from '../../cloud/src/server.ts';
import { keepLinks } from './keep-links.mjs';

keepLinks();

const desktop = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const webDir = path.join(desktop, '..', 'web', 'dist');
assert.ok(
  fs.existsSync(path.join(webDir, 'index.html')),
  'Build the web app first: pnpm --filter @agenticpane/web build',
);
const packaged = process.argv[2];
const shots = path.join(desktop, 'test-results', 'remote');
fs.rmSync(shots, { recursive: true, force: true });
fs.mkdirSync(shots, { recursive: true });
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ap-remote-')));
const data = path.join(root, 'data');
const bin = path.join(root, 'bin');
const project = path.join(root, 'WizeWorks', 'AgenticPane');
const git = (cwd, ...args) => {
  const who = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.hooksPath=none'];
  const r = spawnSync('git', ['-C', cwd, ...who, ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
fs.mkdirSync(project, { recursive: true });
git(project, 'init', '-q', '-b', 'main');
git(project, 'commit', '-q', '--allow-empty', '-m', 'first');
const project2 = path.join(root, 'WizeWorks', 'NounIQ');
fs.mkdirSync(project2, { recursive: true });
git(project2, 'init', '-q', '-b', 'main');
git(project2, 'commit', '-q', '--allow-empty', '-m', 'first');
fs.mkdirSync(bin);
fs.copyFileSync(path.join(desktop, 'test', 'fake-claude.mjs'), path.join(bin, 'claude.mjs'));
fs.writeFileSync(path.join(bin, 'claude.cmd'), `@"${process.execPath}"  "%~dp0\\claude.mjs" %*\r\n`);
fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${bin}/claude.mjs" "$@"\n`, {
  mode: 0o755,
});
const home = path.join(root, 'home');
fs.mkdirSync(home);
const stdinLog = path.join(root, 'stdin.log');
const env = {
  ...process.env,
  AGENTICPANE_DATA: data,
  AGENTICPANE_USAGE_HOME: home,
  TEST_HOME: home,
  FAKE_STDIN_LOG: stdinLog,
  // Never this computer's own list of programs that start at login.
  AGENTICPANE_LOGIN_DIR: path.join(root, 'LaunchAgents'),
};
for (const k of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'COPILOT_HOME']) delete env[k];
const gitAt = git(root, '--exec-path');
if (process.platform === 'win32') env.TEST_SHELL = path.resolve(gitAt, '..', '..', '..', 'bin', 'bash.exe');
for (const k of Object.keys(env)) if (/^path$/i.test(k)) delete env[k];
env.PATH = [
  bin,
  path.dirname(process.execPath),
  ...(process.platform === 'win32' ? [path.resolve(gitAt, '..', '..', '..', 'cmd')] : []),
  ...(process.platform === 'win32' ? [`${process.env.SystemRoot}\\System32`] : ['/usr/bin', '/bin']),
].join(path.delimiter);
delete env.ELECTRON_RUN_AS_NODE;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(f, what, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve(f()).catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`never happened: ${what}`);
    await sleep(50);
  }
}
const freePort = () =>
  new Promise((ok) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

const problems = [];
const watch = (page, who) => {
  page.on('console', (m) => {
    if (!['error', 'warning'].includes(m.type()) || /GL Driver Message|^task queue exceeded/.test(m.text())) return;
    // A refused socket (a computer that is offline) is normal here, and the browser tells it.
    if (/WebSocket connection to .* failed/.test(m.text())) return;
    problems.push(`${who} ${m.type()}: ${m.text().slice(0, 300)}`);
    if (m.text().includes('%s'))
      void Promise.all(m.args().map((x) => x.jsonValue().catch(() => '?'))).then((v) =>
        problems.push(`  details: ${v.map(String).join(' | ').slice(0, 1500)}`),
      );
  });
  page.on('pageerror', (e) => problems.push(`${who} page: ${e.message}`));
};

const passed = [];
const step = async (name, f) => {
  const t = Date.now();
  await f();
  passed.push(name);
  console.log(`ok  ${name} (${Date.now() - t} ms)`);
};

const port = await freePort();
// A name, not a number: a passkey does not work on an address of numbers.
const publicUrl = `http://localhost:${port}`;
const cloudLog = [];
const cloud = await startCloud({
  database: 'memory',
  publicUrl,
  secret: 'e2e-only-'.repeat(5),
  port,
  webDir,
  rateLimit: false,
  log: (l) => cloudLog.push(l),
});

let app;
let browser;
let mini;
let failed = null;
try {
  app = await _electron.launch({
    env,
    ...(packaged
      ? { executablePath: packaged, args: [] }
      : { args: [desktop, ...(process.env.CI ? ['--no-sandbox'] : [])] }),
  });
  // The app opens the sign-in page in the browser of the person. Here the test opens it.
  await app.evaluate(({ shell }) => {
    globalThis.opened = [];
    shell.openExternal = async (url) => {
      globalThis.opened.push(url);
    };
  });
  const main = await app.firstWindow();
  watch(main, 'desktop');
  main.setDefaultTimeout(10_000);
  await main.locator('header').first().waitFor();
  const call = (op, args = {}) => main.evaluate(([o, a]) => window.ap.call(o, a), [op, args]);

  browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chrome', headless: true });
  // Like a real phone: a finger, not a mouse.
  const phone = await browser.newContext({
    viewport: { width: 390, height: 780 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  });
  const page = await phone.newPage();
  watch(page, 'browser');
  page.setDefaultTimeout(10_000);

  let agent;
  let w;
  /** Every byte that reached the agent. */
  const typedIn = () =>
    fs
      .readFileSync(stdinLog, 'utf8')
      .split('\n')
      .filter((l) => l && !l.includes('resize'))
      .map((l) => JSON.parse(l));
  await step('an agent asks a question on the computer', async () => {
    w = await call('workspace.add', { path: project });
    agent = await call('agent.start', {
      workspaceId: w.id,
      cli: 'claude',
      task: 'ask for the ws package',
      title: 'Add ws',
    });
    await until(async () => (await call('state')).agents.find((a) => a.id === agent.id)?.status === 'needs', 'it asks');
  });

  let signInUrl;
  await step('sign the computer in from Settings, Remote access', async () => {
    await main.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma');
    await main.locator('[data-settings]').getByRole('button', { name: 'Remote access' }).click();
    await main.getByRole('button', { name: 'Other server' }).click();
    await main.locator('#remote-server').fill(publicUrl);
    await main.getByRole('button', { name: 'Sign in to AgenticPane' }).click();
    const code = await main.locator('[data-sign-in-code] p.font-mono').textContent();
    assert.match(code, /^[A-Z0-9]{8}$/);
    signInUrl = await until(() => app.evaluate(() => globalThis.opened[0]), 'the sign-in page opens');
    assert.ok(signInUrl.startsWith(`${publicUrl}/device?user_code=${code}`), signInUrl);
    await main.screenshot({ path: path.join(shots, '1-desktop-sign-in-code.png') });
  });

  await step('make an account in the browser and let the computer in', async () => {
    await page.goto(signInUrl);
    await page.getByText('Sign in to let your computer use your account.').waitFor();
    await page.getByRole('button', { name: 'Make an account' }).click();
    await page.locator('#name').fill('Ada');
    await page.locator('#email').fill('ada@example.com');
    await page.locator('#password').fill('a long test password 1');
    await page.getByRole('button', { name: 'Make the account' }).click();
    await page.getByRole('button', { name: 'Yes, sign it in' }).click();
    await page.getByText('Your computer is signed in.').waitFor();
    await page.screenshot({ path: path.join(shots, '2-browser-device-done.png') });
    await main.locator('[data-link="online"]').waitFor({ timeout: 20_000 });
    await main.getByText('Signed in as').waitFor();
    await main.screenshot({ path: path.join(shots, '3-desktop-online.png') });
  });

  await step('a computer that nobody sits at: it stays awake, and starts AgenticPane at login', async () => {
    const awake = main.getByRole('switch', { name: 'Keep this computer awake' });
    await awake.click();
    await until(async () => (await call('remote.status')).awake.on, 'it stays awake');
    if (process.platform === 'darwin') {
      const held = () => spawnSync('/usr/bin/pmset', ['-g', 'assertions'], { encoding: 'utf8' }).stdout;
      const pids = () => new Set([...held().matchAll(/pid (\d+)\(caffeinate\)/g)].map((m) => m[1]));
      const ours = [...pids()].filter((pid) => {
        const cmd = spawnSync('/bin/ps', ['-o', 'command=', '-p', pid], { encoding: 'utf8' }).stdout;
        const daemon = / -w (\d+)/.exec(cmd)?.[1];
        return (
          daemon && spawnSync('/bin/ps', ['-o', 'command=', '-p', daemon], { encoding: 'utf8' }).stdout.includes(data)
        );
      });
      assert.equal(ours.length, 1, 'macOS holds this computer awake for our daemon');
      const login = main.getByRole('switch', { name: 'Start when I log in' });
      const file = path.join(root, 'LaunchAgents', 'com.agenticpane.desktop.login.plist');
      await login.click();
      await until(() => fs.existsSync(file), 'it starts at login');
      await main.screenshot({ path: path.join(shots, '3b-desktop-unattended.png') });
      await login.click();
      await until(() => !fs.existsSync(file), 'it does not start at login any more');
      await awake.click();
      await until(() => !pids().has(ours[0]), 'it may sleep again');
    }
    assert.equal((await call('remote.status')).awake.error, null);
  });

  let code;
  await step('pair the browser: both screens show the same code, and the person allows it', async () => {
    await page.getByRole('button', { name: 'My computers' }).click();
    // The Fleet screen says that this browser is new here. The list of computers opens the desk of one of them.
    await page.locator('[data-ask-access]').getByRole('button', { name: 'Ask for access' }).waitFor();
    await page.getByRole('button', { name: 'Your computers' }).click();
    await page.locator('[data-computer]').first().click();
    await page.getByRole('button', { name: /^Ask .* for access$/ }).click();
    code = await page.locator('[data-pair-code] [data-code]').textContent();
    assert.match(code, /^\d{3} \d{3}$/);
    await page.screenshot({ path: path.join(shots, '4-browser-code.png') });
    const q = main.locator('[data-pair-question]');
    await q.waitFor();
    assert.equal(await q.locator('[data-code]').textContent(), code, 'the same code on both screens');
    await main.screenshot({ path: path.join(shots, '5-desktop-question.png') });
    await q.getByRole('button', { name: 'Allow' }).click();
    await q.waitFor({ state: 'detached' });
    // The computer says yes. The browser believes it only when the person does too.
    const v = page.locator('[data-verify]');
    await v.getByText(code).waitFor();
    assert.equal(await page.locator('[data-question]').count(), 0, 'nothing of the computer is shown yet');
    await v.getByRole('button', { name: 'Yes, it is mine' }).click();
  });

  await step('the browser sees the agent that needs you, and answers Yes', async () => {
    // The phone shows one pane at a time, and the dock with the panes of the workspace.
    await page.locator('[data-phone] [data-dock]').waitFor();
    const q = page.locator(`[data-question="${agent.id}"]`);
    await q.getByText('pnpm add ws').waitFor();
    await page.screenshot({ path: path.join(shots, '6-browser-needs-you.png') });
    await q.getByRole('button', { name: 'Yes' }).click();
    await until(
      async () => (await call('state')).agents.find((a) => a.id === agent.id)?.status === 'done',
      'it goes on',
    );
  });

  await step('the browser shows the live terminal, but cannot type yet', async () => {
    const rows = page.locator(`[data-term="${agent.id}"] .xterm-rows`);
    await until(async () => (await rows.textContent())?.includes('You said: allow'), 'the terminal shows the answer');
    await page.getByText('This browser can only read.').waitFor();
    await page.locator('[data-phone] [data-read-only]').waitFor();
    await page.screenshot({ path: path.join(shots, '7-browser-terminal.png') });
  });

  await step(
    'opening the page and a tap change nothing on the computer: a browser that may only read never sets the size',
    async () => {
      const view = (w) =>
        w
          .locator(`[data-term="${agent.id}"]`)
          .evaluate((el) => ({ cols: el.terminal.cols, rows: el.terminal.rows, font: el.terminal.options.fontSize }));
      const desk = await view(main);
      await sleep(800);
      assert.equal((await view(main)).cols, desk.cols, 'the computer kept its size when the page opened');
      // The browser shows the computer's size, with smaller letters.
      await until(async () => (await view(page)).cols === desk.cols, 'the phone shows the size of the computer');
      await page.locator(`[data-term="${agent.id}"]`).tap();
      await sleep(800);
      assert.equal((await view(main)).cols, desk.cols, 'a tap did not change the size');
    },
  );

  await step('the browser follows a new size on the computer, and every column fits without side scroll', async () => {
    const box = page.locator(`[data-term="${agent.id}"]`);
    const cols = () => box.evaluate((el) => el.querySelector('.xterm-screen')?.getBoundingClientRect().width ?? 0);
    const fits = () => box.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    // As if the pane on the computer got narrow, then wide again.
    await call('term.resize', { id: agent.id, cols: 50, rows: 20 });
    await until(fits, 'a 50-column terminal fits the phone');
    const narrow = await cols();
    await call('term.resize', { id: agent.id, cols: 70, rows: 20 });
    await until(async () => (await fits()) && (await cols()) !== narrow, 'a 70-column terminal fits the phone too');
    await page.screenshot({ path: path.join(shots, '7b-browser-fits.png') });
  });

  await step('the person allows typing on the computer, and the browser types', async () => {
    const b = main.locator('[data-browser]').first();
    await b.waitFor();
    await b.getByRole('switch', { name: 'Type' }).click();
    await page.getByRole('textbox', { name: 'Type to the agent' }).fill('hello from the phone');
    await page.getByRole('button', { name: 'Send' }).click();
    const rows = page.locator(`[data-term="${agent.id}"] .xterm-rows`);
    await until(async () => (await rows.textContent())?.includes('hello from the phone'), 'the text reaches the agent');
    await page.screenshot({ path: path.join(shots, '8-browser-typed.png') });
    // A picture pasted in the browser: its clipboard is not on the computer, so the picture travels as a file.
    await page.locator(`[data-term="${agent.id}"]`).evaluate((el) => {
      const clip = new DataTransfer();
      clip.items.add(
        new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])], 'a.png', { type: 'image/png' }),
      );
      el.querySelector('textarea').dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: clip, bubbles: true, cancelable: true }),
      );
    });
    const pastes = path.join(data, 'pastes');
    await until(
      () => fs.existsSync(pastes) && fs.readdirSync(pastes).some((f) => /^pasted-.*\.png$/.test(f)),
      'the picture from the browser is a file on the computer',
    );
    await main.screenshot({ path: path.join(shots, '9-desktop-browsers.png') });
  });

  await step(
    'the phone becomes a manager, and allows a second browser with a passkey, not at the computer',
    async () => {
      const cdp = await phone.newCDPSession(page);
      await cdp.send('WebAuthn.enable');
      const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: {
          protocol: 'ctap2',
          transport: 'internal',
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      });
      await main.locator('[data-browser]').first().getByRole('switch', { name: 'Manage' }).click();
      const setup = page.locator('[data-manage-setup]');
      await setup.waitFor();
      await sleep(300);
      await page.screenshot({ path: path.join(shots, '9b-phone-manager-setup.png') });
      await setup.getByRole('button', { name: 'Set up' }).click();
      await setup.waitFor({ state: 'detached' });

      const laptop = await browser.newContext({ storageState: { cookies: await phone.cookies(), origins: [] } });
      const two = await laptop.newPage();
      watch(two, 'second browser');
      two.setDefaultTimeout(10_000);
      await two.goto(`${publicUrl}/computers`);
      await two.locator('[data-computer]').first().click();
      await two.getByRole('button', { name: /^Ask .* for access$/ }).click();
      const theirs = await two.locator('[data-pair-code] [data-code]').textContent();
      const q = page.locator('[data-manage-question]');
      await q.waitFor();
      assert.equal(await q.locator('[data-code]').textContent(), theirs, 'the same code on both browsers');
      await sleep(300);
      await page.screenshot({ path: path.join(shots, '9c-phone-allows.png') });
      // The device does not know the person: nothing may happen.
      await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
      await q.getByRole('button', { name: 'Allow' }).click();
      await q.getByText('It was not confirmed').waitFor();
      assert.equal((await call('remote.status')).browsers.length, 1, 'nobody new came in');
      await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true });
      await q.getByRole('button', { name: 'Allow' }).click();
      await q.waitFor({ state: 'detached' });
      await main.locator('[data-pair-question]').waitFor({ state: 'detached' });
      await until(async () => (await call('remote.status')).browsers.length === 2, 'the second browser is in');
      await two.locator('[data-pair-code]').waitFor({ state: 'detached' });
      await two.locator('[data-verify]').getByText(theirs).waitFor();
      const mine = (await call('remote.status')).browsers;
      assert.deepEqual(
        mine.map((b) => b.rights.manage),
        [true, false],
        'only the phone manages',
      );
      await laptop.close();
      await call('remote.forget', { key: mine[1].key });
      // Back to how the next steps know the phone.
      await call('remote.rights', { key: mine[0].key, rights: { ...mine[0].rights, manage: false } });
    },
  );

  let second;
  await step(
    'typing sets the size: the agent wraps for the phone, the computer takes it back, and gets it back by itself when the phone leaves',
    async () => {
      const term = `[data-term="${agent.id}"]`;
      const view = (w) =>
        w.locator(term).evaluate((el) => ({ cols: el.terminal.cols, font: el.terminal.options.fontSize }));
      // The computer uses its own size first.
      await main.locator(term).dispatchEvent('pointerdown');
      await until(async () => (await view(main)).cols > 60, 'the computer has its own size');
      await sleep(300);
      const desk = await view(main);
      const send = async (text) => {
        await page.getByRole('textbox', { name: 'Type to the agent' }).fill(text);
        await page.getByRole('button', { name: 'Send' }).click();
      };
      const phoneSize = async () => {
        const [p, m] = [await view(page), await view(main)];
        return p.cols === m.cols && p.cols < 60 && p.font === desk.font;
      };
      await send('one');
      await until(phoneSize, 'the computer follows the size of the phone that types');
      // Back at the computer: a click takes the size back.
      await main.locator(term).dispatchEvent('pointerdown');
      await until(async () => (await view(main)).cols === desk.cols, 'the computer takes the size back');
      await send('two');
      await until(phoneSize, 'the phone takes it again by typing');
      // The phone leaves (the page goes away): the computer gets its own size back, with no click.
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await until(async () => (await view(main)).cols === desk.cols, 'the computer gets its size back by itself');
      await page.evaluate(() => {
        delete document.visibilityState;
      });
    },
  );

  await step('on a wide screen the browser shows the same desk as the computer', async () => {
    second = await call('agent.start', {
      workspaceId: w.id,
      cli: 'claude',
      task: 'say hello',
      title: 'Write the docs',
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('aside:not([data-small]) [data-open]').first().waitFor();
    await page.locator(`[data-pane="${agent.id}"]`).waitFor();
    await page.locator(`[data-pane="${second.id}"]`).waitFor();
    await page.locator('[data-machines]').waitFor();
    await page.locator(`[data-session="${second.id}"]`).waitFor();
    // Only what a browser can do: no code editor, no new window.
    assert.equal(await page.locator('[data-editor]').count(), 0, 'no code editor button');
    assert.equal(await page.getByRole('button', { name: 'New window' }).count(), 0, 'no new window button');
    await sleep(600);
    await page.screenshot({ path: path.join(shots, '10-browser-desk.png') });
    await page.evaluate(() => {
      localStorage.setItem(
        'prefs',
        JSON.stringify({ ...JSON.parse(localStorage.getItem('prefs') ?? '{}'), theme: 'dark' }),
      );
      window.dispatchEvent(new StorageEvent('storage'));
    });
    await sleep(400);
    await page.screenshot({ path: path.join(shots, '11-browser-desk-dark.png') });
  });

  await step('a pane docks to a new place by its bar, only in this browser', async () => {
    const before = JSON.stringify((await call('state')).layout.panes);
    const title = page.locator(`[data-pane="${agent.id}"] [data-title]`);
    const from = await title.boundingBox();
    const to = await page.locator(`[data-pane="${second.id}"]`).boundingBox();
    await page.mouse.move(from.x + 10, from.y + from.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++)
      await page.mouse.move(
        from.x + 10 + ((to.x + to.width / 2 - from.x - 10) * i) / 12,
        from.y + ((to.y + to.height * 0.92 - from.y) * i) / 12,
      );
    await page.mouse.up();
    await until(async () => {
      const a = await page.locator(`[data-pane="${agent.id}"]`).boundingBox();
      const b = await page.locator(`[data-pane="${second.id}"]`).boundingBox();
      return a && b && a.y > b.y + 100 && Math.abs(a.x - b.x) < 5;
    }, 'the pane sits below the other one');
    await page.screenshot({ path: path.join(shots, '12-browser-docked.png') });
    assert.equal(JSON.stringify((await call('state')).layout.panes), before, 'the panes on the computer stay');
    await page.reload();
    await until(async () => {
      const a = await page.locator(`[data-pane="${agent.id}"]`).boundingBox();
      const b = await page.locator(`[data-pane="${second.id}"]`).boundingBox();
      return a && b && a.y > b.y + 100;
    }, 'the browser keeps the place after a reload');
  });

  await step('the settings and the menus show only what a browser can do', async () => {
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma');
    const settings = page.locator('[data-settings]');
    await settings.getByRole('button', { name: 'This browser' }).click();
    await settings.locator('[data-right="type"][data-on="true"]').waitFor();
    await settings.locator('[data-right="stop"][data-on="false"]').waitFor();
    await sleep(500);
    assert.equal(await settings.getByRole('button', { name: 'Code editor' }).count(), 0, 'no code editor page');
    await page.screenshot({ path: path.join(shots, '13-browser-settings.png') });
    await page.keyboard.press('Escape');
    await settings.waitFor({ state: 'detached' });
    await page.locator(`[data-open="${w.id}"]`).click({ button: 'right' });
    const menu = page.getByRole('menu');
    await menu.getByText('Copy the path').waitFor();
    await sleep(300);
    assert.equal(await menu.getByText('Open the folder').count(), 0, 'no folder on a browser');
    assert.equal(await menu.getByText('Move to a new window').count(), 0, 'no new window on a browser');
    await page.screenshot({ path: path.join(shots, '14-browser-menu.png') });
    await page.keyboard.press('Escape');
  });

  await step('on a phone: the dock, a swipe, all panes as cards, and the sheet with the workspaces', async () => {
    await page.setViewportSize({ width: 390, height: 780 });
    await page.locator('[data-phone]').waitFor();
    const shown = (id) => page.locator(`[data-pane="${id}"]`).isVisible();
    await page.locator(`[data-dock-pane="${second.id}"]`).click();
    await until(() => shown(second.id), 'a tap in the dock shows the other pane');
    assert.equal(await shown(agent.id), false, 'one pane at a time');
    await sleep(400);
    await page.screenshot({ path: path.join(shots, '15-phone-pane.png') });
    // A swipe to the side on the terminal goes to the next pane.
    await page.locator(`[data-pane="${second.id}"]`).evaluate((el) => {
      const at = (x) => [new Touch({ identifier: 1, target: el, clientX: x, clientY: 300 })];
      el.dispatchEvent(new TouchEvent('touchstart', { touches: at(300), changedTouches: at(300), bubbles: true }));
      el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: at(120), bubbles: true }));
    });
    await until(() => shown(agent.id), 'a swipe shows the next pane');
    await page.locator('[data-all]').click();
    const all = page.locator('[data-all-panes]');
    await all.locator(`[data-card="${second.id}"]`).waitFor();
    await sleep(300);
    await page.screenshot({ path: path.join(shots, '16-phone-all.png') });
    await all.locator(`[data-card="${second.id}"]`).click();
    await until(() => shown(second.id), 'a card shows its pane');
    await page.locator('[data-workspaces-button]').click();
    await page.locator(`[data-sheet-workspace="${w.id}"]`).waitFor();
    await sleep(500);
    await page.screenshot({ path: path.join(shots, '17-phone-sheet.png') });
    await page.locator(`[data-sheet-workspace="${w.id}"]`).click();
    await page.locator(`[data-sheet-workspace="${w.id}"]`).waitFor({ state: 'detached' });
    // Typing: the keys that a phone lacks come up, and the dock makes room.
    await page.getByRole('textbox', { name: 'Type to the agent' }).focus();
    await page.locator('[data-keys]').waitFor();
    assert.equal(await page.locator('[data-dock]').count(), 0, 'the dock hides while you type');
    await page.screenshot({ path: path.join(shots, '18-phone-typing.png') });
    await page.getByRole('button', { name: 'Esc' }).click();
    await page.getByRole('textbox', { name: 'Type to the agent' }).blur();
    await page.locator('[data-dock]').waitFor();
  });

  await step('on a phone: a finger scrolls the terminal back', async () => {
    const box = page.locator(`[data-pane="${second.id}"] [data-term]`);
    // Lines that only this screen shows, so that there is something to scroll back to.
    await box.evaluate(
      (el) =>
        new Promise((ok) => el.terminal.write(Array.from({ length: 120 }, (_, i) => `line ${i}`).join('\r\n'), ok)),
    );
    const top = () => box.evaluate((el) => el.terminal.buffer.active.viewportY);
    const before = await top();
    await box.evaluate((el) => {
      const at = (y) => [new Touch({ identifier: 1, target: el, clientX: 150, clientY: y })];
      el.dispatchEvent(new TouchEvent('touchstart', { touches: at(200), changedTouches: at(200), bubbles: true }));
      for (let y = 210; y <= 500; y += 10)
        el.dispatchEvent(new TouchEvent('touchmove', { touches: at(y), changedTouches: at(y), bubbles: true }));
      el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: at(500), bubbles: true }));
    });
    await until(async () => (await top()) < before - 5, 'the terminal scrolls back');
  });

  await step('on a phone: a finger scrolls a full-screen program, such as Claude Code, with wheel turns', async () => {
    const box = page.locator(`[data-pane="${second.id}"] [data-term]`);
    // Only this screen switches: the alternate screen, and the program reads the mouse (SGR).
    await box.evaluate(
      (el) =>
        new Promise((ok) => {
          window.__sent = '';
          window.__listen = el.terminal.onData((d) => {
            window.__sent += d;
          });
          el.terminal.write('\x1b[?1049h\x1b[?1000h\x1b[?1006h', ok);
        }),
    );
    await box.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const at = (y) => [new Touch({ identifier: 1, target: el, clientX: x, clientY: y })];
      const y0 = r.top + 40;
      el.dispatchEvent(new TouchEvent('touchstart', { touches: at(y0), changedTouches: at(y0), bubbles: true }));
      for (let y = y0 + 10; y <= y0 + 200; y += 10)
        el.dispatchEvent(new TouchEvent('touchmove', { touches: at(y), changedTouches: at(y), bubbles: true }));
      el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: at(y0 + 200), bubbles: true }));
    });
    // A finger down is a wheel turn up: button 64.
    await until(() => page.evaluate(() => (window.__sent.match(/\x1b\[<64;/g) ?? []).length > 3), 'wheel turns up');
    // A browser that may only read can still scroll: the wheel turns go as term.scroll, and the computer takes them.
    const { browsers } = await call('remote.status');
    const b = browsers[0];
    await call('remote.rights', { key: b.key, rights: { ...b.rights, type: false } });
    await until(() => page.evaluate(() => !window.ap.remote.can('term.write')), 'the browser may only read');
    const ops = await page.evaluate(async () => {
      const real = window.ap.call;
      const seen = [];
      window.ap.call = (op, args) =>
        real(op, args).then(
          (r) => {
            seen.push(`${op}:ok`);
            return r;
          },
          (e) => {
            seen.push(`${op}:refused`);
            throw e;
          },
        );
      window.__seen = seen;
      return true;
    });
    assert.ok(ops);
    await box.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const at = (y) => [new Touch({ identifier: 1, target: el, clientX: x, clientY: y })];
      const y0 = r.top + 240;
      el.dispatchEvent(new TouchEvent('touchstart', { touches: at(y0), changedTouches: at(y0), bubbles: true }));
      for (let y = y0 - 10; y >= y0 - 200; y -= 10)
        el.dispatchEvent(new TouchEvent('touchmove', { touches: at(y), changedTouches: at(y), bubbles: true }));
      el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: at(y0 - 200), bubbles: true }));
    });
    await until(
      () => page.evaluate(() => window.__seen.filter((x) => x === 'term.scroll:ok').length > 3),
      'the computer takes the scroll from a browser that may only read',
    );
    assert.ok(!(await page.evaluate(() => window.__seen.some((x) => x.endsWith(':refused')))), 'nothing was refused');
    await call('remote.rights', { key: b.key, rights: { ...b.rights, type: true } });
    await box.evaluate(
      (el) =>
        new Promise((ok) => {
          window.__listen.dispose();
          el.terminal.write('\x1b[?1006l\x1b[?1000l\x1b[?1049l', ok);
        }),
    );
  });

  await step('on a phone that may only read, a tap on a full-screen agent sends it nothing', async () => {
    const busy = await call('agent.start', {
      workspaceId: w.id,
      cli: 'claude',
      task: 'fullscreen work',
      title: 'Busy',
    });
    const { browsers } = await call('remote.status');
    const b = browsers[0];
    await call('remote.rights', { key: b.key, rights: { ...b.rights, type: false } });
    await until(() => page.evaluate(() => !window.ap.remote.can('term.write')), 'the browser may only read');
    // Start alone never gives a shell, which could run any command.
    await call('remote.rights', { key: b.key, rights: { ...b.rights, type: false, start: true } });
    await until(() => page.evaluate(() => window.ap.remote.can('agent.start')), 'the browser may start agents');
    const shell = await page.evaluate(
      (id) =>
        window.ap.call('agent.start', { workspaceId: id, cli: 'shell', task: 'id' }).then(
          () => 'it ran',
          (e) => e.message,
        ),
      w.id,
    );
    assert.match(shell, /not allowed/);
    await call('remote.rights', { key: b.key, rights: { ...b.rights, type: false } });
    await page.locator(`[data-dock-pane="${busy.id}"]`).click();
    const box = page.locator(`[data-pane="${busy.id}"] [data-term]`);
    await until(() => box.isVisible(), 'the busy pane is in front');
    await until(
      () => box.evaluate((el) => el.terminal.buffer.active.type === 'alternate'),
      'the agent is in its full screen',
    );
    await sleep(500);
    fs.writeFileSync(stdinLog, '');
    await box.tap();
    await sleep(300);
    await box.tap({ position: { x: 100, y: 120 } });
    await sleep(1500);
    const got = fs
      .readFileSync(stdinLog, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    console.log('    what the agent got:', JSON.stringify(got));
    assert.deepEqual(got, [], 'a tap from a browser that may only read reaches the agent');
    // Full screen: only the terminal, to read and scroll.
    const before = await box.evaluate((el) => el.getBoundingClientRect().height);
    await page.locator('[data-maximize]').click();
    await page.locator('[data-minimize]').waitFor();
    assert.equal(await page.locator('[data-phone] [data-dock]').count(), 0, 'no dock in full screen');
    await until(
      async () => (await box.evaluate((el) => el.getBoundingClientRect().height)) > before + 100,
      'the terminal gets taller',
    );
    await page.screenshot({ path: path.join(shots, '18b-phone-full-screen.png') });
    await page.locator('[data-minimize]').click();
    await page.locator('[data-phone] [data-dock]').waitFor();
    await call('remote.rights', { key: b.key, rights: { ...b.rights, type: true } });
    await call('agent.stop', { id: busy.id });
  });

  await step('on a phone: two workspaces side by side on a wide screen, and the sheet picks either one', async () => {
    const w2 = await call('workspace.add', { path: project2 });
    // As if the wide screen of this browser showed both, side by side. The phone must know the workspace first.
    await until(
      () =>
        page
          .evaluate(
            (id) =>
              window.ap.call('layout.apply', {
                change: { kind: 'split', workspaceId: id, windowId: 'main', side: 'right' },
              }),
            w2.id,
          )
          .then(() => true),
      'the two workspaces side by side',
    );
    const name = page.locator('[data-workspaces-button]');
    for (const [id, words] of [
      [w2.id, 'NounIQ'],
      [w.id, 'AgenticPane'],
      [w2.id, 'NounIQ'],
    ]) {
      await name.click();
      await page.locator(`[data-sheet-workspace="${id}"]`).click();
      await page.locator(`[data-sheet-workspace="${id}"]`).waitFor({ state: 'detached' });
      await until(async () => (await name.textContent())?.includes(words), `the top says ${words}`);
    }
    await page.screenshot({ path: path.join(shots, '17b-phone-other-workspace.png') });
    // A pane of the first workspace, from the cards, brings its workspace back.
    await page.locator('[data-all]').click();
    await page.getByRole('tab', { name: 'AgenticPane' }).click();
    await page.locator(`[data-card="${agent.id}"]`).click();
    await until(async () => (await name.textContent())?.includes('AgenticPane'), 'the top follows the card');
    await until(() => page.locator(`[data-pane="${agent.id}"]`).isVisible(), 'and shows its pane');
  });

  await step('a tablet held tall shows the small sidebar and the panes', async () => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await page.locator('aside[data-small]').waitFor();
    await page.locator(`[data-pane="${second.id}"]`).waitFor();
    await sleep(400);
    await page.screenshot({ path: path.join(shots, '19-tablet-tall.png') });
  });

  // ---------- Fleet: this computer and a second one, on one screen

  const desk = page.url();
  /** The page itself never scrolls to the side, so look at each button: is a part of it outside the window or its row? */
  const allFits = async (what) => {
    const out = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '[data-fleet] :is(button, input, select, textarea), [role=dialog] :is(button, input, textarea)',
        ),
      ]
        // These rows scroll to the side on purpose.
        .filter((el) => !el.closest('.g-chips, .win-keys'))
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.width && (r.right > innerWidth - 7 || r.left < 7))
        .map(({ el }) => el.getAttribute('aria-label') ?? el.textContent),
    );
    assert.deepEqual(out, [], `${what}: these hang off the side`);
    const logo = await page
      .locator('[data-fleet] > header a')
      .first()
      .evaluate((a) => {
        const mine = a.lastElementChild.getBoundingClientRect();
        const row = [...a.parentElement.querySelectorAll('button, label, input')].map((b) => b.getBoundingClientRect());
        return row.every(
          (r) => !r.width || r.top >= mine.bottom || r.left >= mine.right || r.right <= a.getBoundingClientRect().left,
        );
      });
    assert.ok(logo, `${what}: the logo does not run into the buttons`);
  };
  const started = [];
  const told = [];
  let miniState = null;
  const tellMini = (p) => {
    miniState = { ...miniState, ...p };
    for (const v of mini.views) v.send({ ev: 'state', state: miniState });
  };
  const answered = [];
  let miniStatus = null;
  await step('Grid: one confirmation sets the tablet up as a manager of two computers', async () => {
    const real = await call('state');
    miniState = {
      ...real,
      machines: [{ id: 'here', name: 'Mini 2', here: true, kind: 'mini' }],
      workspaces: [{ id: 'mw', name: 'storefront', path: '/work/storefront', branch: 'main' }],
      agents: [
        {
          id: 'm1',
          workspaceId: 'mw',
          cli: 'claude',
          title: 'Speed up checkout',
          status: 'needs',
          question: { id: 'mq', title: 'Run this command?', detail: 'pnpm bench checkout', answerable: true },
          note: null,
          turnAt: Date.now(),
          turnMs: null,
          createdAt: Date.now(),
        },
        {
          id: 'm2',
          workspaceId: 'mw',
          cli: 'claude',
          title: 'Fix the footer',
          status: 'done',
          question: null,
          note: null,
          turnAt: Date.now() - 60_000,
          turnMs: 30_000,
          createdAt: Date.now() - 60_000,
        },
      ],
    };
    mini = new RemoteLink({
      dataDir: fs.mkdtempSync(path.join(root, 'mini-')),
      log: () => {},
      computerName: 'Mini 2',
      awake: { error: null, set: () => {}, stop: () => {} },
      onStatus: (s) => {
        miniStatus = s;
      },
      handle: async (op, args) => {
        if (op === 'state') return miniState;
        // What an AgenticPane from before the grid says.
        if (/^(room|project)\./.test(op)) throw new Error('This browser is not allowed to do that.');
        if (op === 'agent.say') {
          if (args.id === 'x7' && !told.some((t) => t.id === 'x7' && t.failed)) {
            told.push({ ...args, failed: true });
            throw new Error('It asks something. Answer that first.');
          }
          told.push(args);
        }
        if (op === 'agent.answer') answered.push(args);
        if (op === 'agent.start') {
          started.push(args);
          return { id: 'm1' };
        }
        return null;
      },
    });
    const { signIn } = await mini.startSignIn(publicUrl);
    await page.goto(publicUrl);
    await page.evaluate(async (code) => {
      await fetch(`/api/auth/device?user_code=${code}`);
      const r = await fetch('/api/auth/device/approve', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userCode: code }),
      });
      if (!r.ok) throw new Error(`approve: ${r.status}`);
    }, signIn.userCode);
    await until(() => miniStatus?.link === 'online', 'the second computer is online');
    await page.reload();
    const ask = page.locator('[data-ask-access]');
    await ask.getByRole('button', { name: 'Ask for access' }).click();
    const shown = await ask.locator('[data-code]').textContent();
    const request = await until(() => miniStatus.requests[0], 'the second computer is asked');
    assert.equal(request.code, shown);
    const rights = { see: true, answer: true, type: true, start: true, stop: true, manage: true };
    mini.allow(request.id, rights);
    const v = page.locator('[data-verify]');
    await v.getByText(shown).waitFor();
    await page.screenshot({ path: path.join(shots, '19b-fleet-is-it-yours.png') });
    assert.equal(
      await page.getByText('Speed up checkout').count(),
      0,
      'nothing of it is shown before the person says yes',
    );
    assert.equal(await page.locator('[data-fleet-setup]').count(), 0);
    await v.getByRole('button', { name: 'Yes, it is mine' }).click();
    const tablet = (await call('remote.status')).browsers[0];
    await call('remote.rights', { key: tablet.key, rights });
    // Count how often the person must confirm.
    await page.evaluate(() => {
      window.__confirmed = 0;
      const get = navigator.credentials.get.bind(navigator.credentials);
      navigator.credentials.get = (o) => {
        window.__confirmed++;
        return get(o);
      };
    });
    const setup = page.locator('[data-fleet-setup]');
    await setup.getByText('Mini 2').waitFor();
    await until(async () => (await setup.locator('strong').textContent()).includes(','), 'it names both computers');
    await setup.getByRole('button', { name: 'Set up' }).click();
    await setup.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.__confirmed), 1, 'one confirmation for both');
  });

  await step('Grid: a new browser asks both computers, and one confirmation lets it in on both', async () => {
    const laptop = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      storageState: { cookies: await phone.cookies(), origins: [] },
    });
    const two = await laptop.newPage();
    watch(two, 'laptop');
    two.setDefaultTimeout(10_000);
    await two.goto(publicUrl);
    const ask = two.locator('[data-ask-access]');
    await until(async () => (await ask.textContent()).includes(', '), 'both computers are new to it');
    await ask.getByRole('button', { name: 'Ask for access' }).click();
    await until(async () => (await ask.locator('[data-code]').count()) === 2, 'a code for each computer');
    const q = page.locator('[data-manage-question]');
    await until(async () => (await q.locator('[data-code]').count()) === 2, 'one question for both');
    const rows = async (at) => (await at.locator('[data-codes] li').allTextContents()).sort();
    assert.deepEqual(await rows(q), await rows(ask), 'the same codes on both screens');
    await sleep(300);
    await page.screenshot({ path: path.join(shots, '20-fleet-allow-on-both.png') });
    await two.screenshot({ path: path.join(shots, '21-fleet-asks.png') });
    await q.getByRole('button', { name: 'Allow on 2' }).click();
    await q.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.__confirmed), 2, 'one more confirmation, not two');
    await ask.waitFor({ state: 'detached' });
    const mineToo = two.locator('[data-verify-one]');
    await until(async () => (await mineToo.count()) === 2, 'it asks about both computers');
    await mineToo.first().getByRole('button', { name: 'Yes, it is mine' }).click();
    await until(async () => (await mineToo.count()) === 1, 'one is left');
    await mineToo.first().getByRole('button', { name: 'Yes, it is mine' }).click();
    assert.equal(miniStatus.browsers.length, 2);
    const mine = (await call('remote.status')).browsers;
    assert.equal(mine.length, 2);
    assert.equal(mine[1].rights.type, false, 'only what the manager gave');
    // It may not type, so its window has no box for a message.
    await two.locator('[data-card="m1"]').getByRole('button', { name: 'Open' }).click();
    const w2 = two.locator('[data-window="m1"]');
    await w2.getByText('This browser can watch and answer on Mini 2, but not type.').waitFor();
    assert.equal(await w2.getByRole('textbox', { name: /^Type to/ }).count(), 0);
    await two.screenshot({ path: path.join(shots, '22-fleet-desktop.png') });
    await w2.getByRole('button', { name: 'Close' }).click();
    // With the right to type and a real keyboard, the terminal itself is the place to type. No box, no Send.
    await call('remote.rights', { key: mine[1].key, rights: { ...mine[1].rights, type: true } });
    await two.locator(`[data-card="${agent.id}"]`).getByRole('button', { name: 'Open' }).click();
    const w3 = two.locator(`[data-window="${agent.id}"]`);
    await until(async () => (await w3.locator('.xterm-rows').textContent())?.trim(), 'its terminal');
    assert.equal(await w3.getByRole('textbox', { name: /^Type to/ }).count(), 0);
    assert.equal(await w3.getByRole('button', { name: 'Send' }).count(), 0);
    assert.equal(await w3.locator('.win-foot').isVisible(), false, 'no empty bar');
    fs.writeFileSync(stdinLog, '');
    await w3.locator('.xterm-screen').click();
    await two.keyboard.type('ok');
    await until(() => typedIn().join('') === 'ok', 'a click and the keyboard are enough');
    await two.screenshot({ path: path.join(shots, '22b-window-desktop.png') });
    await laptop.close();
    await call('remote.forget', { key: mine[1].key });
  });

  const card = (id) => page.locator(`[data-card="${id}"]`);
  const openCard = (id) =>
    card(id)
      .getByRole('button', { name: /^Open / })
      .click();
  await step('Grid: what waits on any computer is first, and Yes on a card answers the right one', async () => {
    const here = await call('agent.start', {
      workspaceId: w.id,
      cli: 'claude',
      task: 'ask for the ws package',
      title: 'Add ws again',
    });
    const mineAsks = card(here.id);
    const theirs = card('m1');
    await mineAsks.getByText('pnpm add ws').waitFor();
    await theirs.getByText('pnpm bench checkout').waitFor();
    const kinds = await page.locator('[data-card]').evaluateAll((l) => l.map((c) => c.dataset.kind));
    assert.deepEqual(kinds.slice(0, 2), ['needs', 'needs']);
    assert.ok(!kinds.slice(kinds.lastIndexOf('needs') + 1).includes('needs'));
    await page.screenshot({ path: path.join(shots, '23-grid.png') });
    await allFits('the grid on a tablet held tall');
    await assert.rejects(call('agent.say', { id: here.id, text: 'hi' }), /Answer that first/);
    // Only the button opens a terminal.
    await theirs.locator('.g-main').click();
    await theirs.locator('.g-at').click();
    await sleep(200);
    assert.equal(await page.locator('[data-window]').count(), 0, 'a click on the card opens nothing');
    // A double click: the second one must not answer another question.
    await theirs.getByRole('button', { name: 'Yes' }).dblclick();
    assert.ok(await mineAsks.getByRole('button', { name: 'Yes' }).isDisabled(), 'the others pause for a moment');
    await until(() => answered.length === 1, 'the second computer gets its answer');
    assert.deepEqual(answered, [{ id: 'm1', questionId: 'mq', yes: true }]);
    const status = async () => (await call('state')).agents.find((a) => a.id === here.id)?.status;
    assert.equal(await status(), 'needs', 'the question on this computer still waits');
    // The same question in its window, and on to the next one.
    await openCard(here.id);
    const win = page.locator(`[data-window="${here.id}"]`);
    await win.getByText('pnpm add ws').first().waitFor();
    assert.ok(await win.getByRole('textbox', { name: /^Type to/ }).isDisabled(), 'words could answer the question');
    await win.getByRole('button', { name: 'Next question (1)' }).click();
    await page.locator('[data-window="m1"]').waitFor();
    await page.locator('[data-window="m1"]').getByRole('button', { name: 'Next question (1)' }).click();
    await win.getByRole('button', { name: 'Yes' }).click();
    await until(async () => (await status()) === 'done', 'this one goes on');
    await win.locator('[data-state]').getByText('Done').waitFor();
    await win.getByRole('button', { name: 'Close' }).click();
    await win.waitFor({ state: 'detached' });
    assert.equal(new URL(page.url()).pathname, '/');
  });

  await step('Grid: the window is a real terminal: read, type, send, and see what it changed', async () => {
    fs.writeFileSync(path.join(project, 'notes.md'), 'one\ntwo\n');
    const size = () =>
      main.locator(`[data-term="${agent.id}"]`).evaluate((el) => `${el.terminal.cols}x${el.terminal.rows}`);
    await main.keyboard.press('Escape');
    const before = await size();
    await openCard(agent.id);
    const win = page.locator(`[data-window="${agent.id}"]`);
    const rows = win.locator('.xterm-rows');
    await until(async () => (await rows.textContent())?.includes('You said: allow'), 'the live terminal');
    await sleep(500);
    assert.equal(await size(), before, 'to look changes nothing on the computer');
    fs.writeFileSync(stdinLog, '');
    await win.getByRole('textbox', { name: /^Type to/ }).fill('first line\nsecond line');
    await page.screenshot({ path: path.join(shots, '24-window.png') });
    await allFits('the window on a tablet');
    await win.getByRole('button', { name: 'Send' }).click();
    await until(() => typedIn().at(-1) === '\r', 'Enter comes last');
    assert.equal(typedIn().join(''), '\x1b[200~first line\nsecond line\x1b[201~\r');
    assert.equal(await win.getByRole('textbox', { name: /^Type to/ }).inputValue(), '', 'the box is empty again');
    await until(async () => (await size()) !== before, 'the person types here, so this window sets the size');
    // A browser that may not type any more cannot give the size back itself. The computer does it.
    const [b] = (await call('remote.status')).browsers;
    await call('remote.rights', { key: b.key, rights: { ...b.rights, type: false } });
    await until(async () => (await size()) === before, 'the computer takes its size back with the right');
    await call('remote.rights', { key: b.key, rights: b.rights });
    await win.getByRole('textbox', { name: /^Type to/ }).waitFor();
    // Right in the terminal, too. Esc there is for the agent and closes nothing.
    fs.writeFileSync(stdinLog, '');
    await win.locator('.xterm-helper-textarea').focus();
    await page.keyboard.type('hey');
    await page.keyboard.press('Escape');
    await until(() => typedIn().join('') === 'hey\x1b', 'each key reaches the agent');
    assert.equal(await win.count(), 1, 'the window stays');
    // The keys that a touch keyboard does not have.
    fs.writeFileSync(stdinLog, '');
    await win.locator('[data-keys]').getByRole('button', { name: 'Down' }).tap();
    await until(() => typedIn().join('') === '\x1b[B', 'an arrow key');
    await win.getByRole('button', { name: 'Changes' }).click();
    await win.locator('[data-file="notes.md"]').getByText('two').waitFor();
    await page.screenshot({ path: path.join(shots, '25-window-changes.png') });
    await win.getByRole('button', { name: 'Close' }).click();
    await win.waitFor({ state: 'detached' });
    await until(async () => (await size()) === before, 'the computer gets its own size back');
    // Its last words, without the signs of Markdown.
    await card(agent.id).getByText('I read your message. Two things changed:').waitFor();
  });

  await step('Grid: sub-agents are counted, and to move the mouse over a terminal types nothing', async () => {
    const { id } = await call('agent.start', {
      workspaceId: agent.workspaceId,
      cli: 'claude',
      task: 'helpers in fullscreen',
    });
    const count = (n) => card(id).locator(`[data-helpers="${n}"]`).waitFor();
    await count(2);
    assert.equal(await card(id).locator('[data-helpers]').getAttribute('title'), '2 sub-agents at work');
    assert.equal(await card(agent.id).locator('[data-helpers]').getAttribute('data-helpers'), '0', 'none is a zero');
    await page.screenshot({ path: path.join(shots, '25-helpers.png') });
    await openCard(id);
    const win = page.locator(`[data-window="${id}"]`);
    await until(async () => (await win.locator('.xterm-rows').textContent())?.includes('agent 3 works'), 'its screen');
    await sleep(300);
    fs.writeFileSync(stdinLog, '');
    const b = await win.locator('.xterm-screen').boundingBox();
    for (let i = 1; i < 12; i++) await page.mouse.move(b.x + i * 25, b.y + i * 9);
    await sleep(400);
    assert.equal(typedIn().join(''), '', 'the mouse moved and nothing was typed');
    await page.mouse.click(b.x + 60, b.y + 40);
    await until(() => typedIn().length > 0, 'a click reaches the program');
    assert.match(typedIn().join(''), /^(\x1b\[<0;\d+;\d+[Mm])+$/, 'in the form that the program asked for');
    fs.writeFileSync(path.join(home, 'helpers-1'), '');
    await win.locator('[data-helpers="1"]').waitFor();
    await win.locator('[data-state]').getByText('Done').waitFor();
    fs.writeFileSync(path.join(home, 'helpers-2'), '');
    await win.locator('[data-helpers="0"]').waitFor();
    await win.getByRole('button', { name: 'Close' }).click();
    await win.waitFor({ state: 'detached' });
    await call('agent.stop', { id });
    await call('agent.remove', { id });
  });

  await step('Grid: 120 more agents, with groups, filters, and one message to several', async () => {
    const base = miniState.agents.find((a) => a.id === 'm2');
    const tools = ['claude', 'codex', 'copilot'];
    const more = Array.from({ length: 120 }, (_, n) => ({
      ...base,
      id: `x${n}`,
      cli: tools[n % 3],
      title: `job-${n}`,
      workspaceId: n % 4 ? 'mw' : 'mp',
      status: n === 5 ? 'failed' : n % 2 ? 'working' : 'done',
      activity: n % 2 ? 'Running the tests' : null,
      createdAt: base.createdAt - 1000 * n,
    }));
    tellMini({
      workspaces: [...miniState.workspaces, { id: 'mp', name: 'profiler', path: '/work/profiler', branch: 'main' }],
      agents: [...miniState.agents, ...more],
    });
    const cards = page.locator('[data-card]');
    const total = (await call('state')).agents.length + miniState.agents.length;
    await until(async () => (await cards.count()) === total, 'a card for every agent on both');
    await sleep(300);
    await page.screenshot({ path: path.join(shots, '26-grid-many.png') });
    // One agent that changes must not draw all the others again.
    const ms = await page.evaluate(async () => {
      let long = 0;
      const o = new PerformanceObserver((l) => {
        for (const e of l.getEntries()) long = Math.max(long, e.duration);
      });
      o.observe({ type: 'longtask' });
      await new Promise((r) => setTimeout(r, 1500));
      o.disconnect();
      return long;
    });
    console.log(`   longest pause while idle with ${total} agents: ${Math.round(ms)} ms`);
    const t0 = Date.now();
    tellMini({ agents: miniState.agents.map((a) => (a.id === 'x1' ? { ...a, activity: 'Almost there' } : a)) });
    await card('x1').getByText('Almost there').waitFor();
    console.log(`   a change shows after ${Date.now() - t0} ms`);
    assert.ok(Date.now() - t0 < 1500, 'a change shows quickly');

    await page.getByRole('button', { name: /^Failed/ }).click();
    assert.deepEqual(await cards.evaluateAll((l) => l.map((c) => c.dataset.card)), ['x5']);
    await page.getByRole('button', { name: /^All/ }).click();
    await page.getByRole('button', { name: 'Codex' }).click();
    assert.equal(await cards.count(), 40);
    await page.getByRole('button', { name: 'Codex' }).click();
    const by = page.getByRole('combobox', { name: 'Group by' });
    for (const [v, n] of [
      ['machine', 2],
      ['project', 3],
      ['kind', 5],
      ['tool', 3],
    ]) {
      await by.selectOption(v);
      await until(async () => (await page.locator('[data-group]').count()) === n, `${n} groups by ${v}`);
      assert.equal(await cards.count(), total, `every agent is in a group by ${v}`);
      await sleep(150);
      await page.screenshot({ path: path.join(shots, `27-grid-by-${v}.png`) });
    }
    await by.selectOption('machine');
    const group = page.locator('[data-group="Mini 2"]');
    assert.equal(await group.locator('[data-machine-kind="mini"]').first().count(), 1);
    await group.getByRole('button', { expanded: true }).click();
    assert.equal(await group.locator('[data-card]').count(), 0, 'folded');
    await by.selectOption('');

    // One message to two agents. One of them does not get it at first, and only that one gets it again.
    await page.getByRole('searchbox', { name: 'Find an agent' }).fill('job-');
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    const several = page.locator('[data-several]');
    await card('x5').locator('.g-main').click();
    await several.getByText('job-5 is not running.').waitFor();
    await card('x7').locator('.g-main').click();
    await card('x9').locator('.g-main').click();
    await several.getByText('2 agents picked').waitFor();
    const box = several.getByRole('textbox', { name: 'Message to the picked agents' });
    await box.fill('stop and commit');
    await page.screenshot({ path: path.join(shots, '28-grid-several.png') });
    await allFits('the message for several');
    await box.press('Enter');
    await several.getByText('job-7 did not get it: It asks something. Answer that first.').waitFor();
    await box.press('Enter');
    await several.waitFor({ state: 'detached' });
    assert.deepEqual(
      told.filter((t) => !t.failed),
      [
        { id: 'x9', text: 'stop and commit' },
        { id: 'x7', text: 'stop and commit' },
      ],
      'each one got it once',
    );
    await page.getByRole('searchbox', { name: 'Find an agent' }).fill('');
  });

  await step('Projects: a new name, a picture and another folder, and an older computer says so', async () => {
    const old = path.join(root, 'profiler');
    fs.mkdirSync(old);
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: old });
    const made = await call('workspace.add', { path: old });
    await page.getByRole('button', { name: 'Projects' }).click();
    const l = page.locator('[data-projects]');
    const row = l.locator('[data-project="profiler"]');
    await until(async () => (await row.textContent())?.includes(','), 'one project on two computers');
    await sleep(300);
    await page.screenshot({ path: path.join(shots, '29-projects.png') });
    await row.getByRole('button', { name: 'Edit profiler' }).click();
    const d = page.locator('[data-edit-project]');
    await d.getByRole('textbox', { name: 'Name' }).fill('WizeLens');
    assert.equal(await d.getByRole('textbox', { name: 'Letters' }).inputValue(), 'WI', 'the letters follow the name');
    await d.getByRole('button', { name: 'Color #1864ab' }).click();
    await d.getByRole('button', { name: 'Image' }).click();
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><script>window.hacked=1</script><circle cx="4" cy="4" r="4" fill="red"/></svg>';
    await d
      .getByLabel('Image')
      .last()
      .setInputFiles({ name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
    await d.locator('svg[data-look="image"] image').first().waitFor();
    const next = path.join(root, 'wizelens');
    const folder = d.locator('.g-path').filter({ hasNotText: 'Mini 2' }).getByRole('textbox');
    await folder.fill(next);
    await d.getByText('start in the new folder').waitFor();
    await page.screenshot({ path: path.join(shots, '30-edit-project.png'), fullPage: true });
    await allFits('the project window');
    await d.getByRole('button', { name: 'Save' }).click();
    // The folder is not there yet, and the second computer is too old. The new name is saved all the same.
    await d.getByText('Move or rename the folder first').waitFor();
    await d.getByText('Mini 2: Update AgenticPane there').waitFor();
    const now = async () => (await call('state')).workspaces.find((x) => x.id === made.id);
    assert.deepEqual([(await now()).name, (await now()).path], ['WizeLens', fs.realpathSync.native(old)]);
    fs.renameSync(old, next);
    // Only for this computer now, so the old one has nothing to refuse, and the window closes.
    await d.getByRole('checkbox', { name: 'Change it on Mini 2' }).click();
    await page.screenshot({ path: path.join(shots, '31-edit-one.png') });
    await d.getByRole('button', { name: 'Save' }).click();
    await d.waitFor({ state: 'detached' });
    await until(async () => (await now()).path === fs.realpathSync.native(next), 'the new folder');
    const { look } = await now();
    assert.deepEqual([look.color, look.kind], ['#1864ab', 'image']);
    const picture = await call('project.image', { id: made.id });
    assert.equal(picture.type, 'image/png', 'a drawing becomes a plain picture');
    assert.equal(await page.evaluate(() => window.hacked), undefined);
    await l.locator('[data-project="WizeLens"] svg[data-look="image"] image').waitFor();
    await l.getByRole('button', { name: 'Close' }).click();
    await main.getByText('WizeLens').first().waitFor();
    await call('workspace.remove', { id: made.id });
  });

  await step('Grid: make a project on a computer from the browser', async () => {
    await page.getByRole('button', { name: 'Projects' }).click();
    await page.locator('[data-projects]').getByRole('button', { name: 'New project' }).click();
    const d = page.locator('[data-fleet-project]');
    await d.locator('#project-place').waitFor();
    await d.locator('#project-name').fill('lab');
    await allFits('the window for a new project');
    await d.getByRole('button', { name: 'Create' }).click();
    const made = await until(async () => (await call('state')).workspaces.find((x) => x.name === 'lab'), 'the project');
    assert.equal(made.branch, 'main');
    // It goes on to the first agent in the new project.
    const start = page.locator('[data-fleet-new]');
    await until(
      async () => (await start.locator('#fleet-project').inputValue()) === made.id,
      'the new project is picked',
    );
    await start.getByRole('button', { name: 'Cancel' }).click();
    await call('workspace.remove', { id: made.id });
  });

  await step('Grid: start an agent on the other computer, and its terminal opens', async () => {
    await page.getByRole('button', { name: 'New agent', exact: true }).click();
    const d = page.locator('[data-fleet-new]');
    await d.getByText('Mini 2').click();
    await d.locator('#fleet-project').waitFor();
    await d.locator('#fleet-task').fill('Make checkout faster');
    await sleep(300);
    await page.screenshot({ path: path.join(shots, '31-new-agent.png') });
    await d.getByRole('button', { name: 'Start' }).click();
    await d.waitFor({ state: 'detached' });
    assert.deepEqual(started, [
      { workspaceId: 'mw', cli: 'claude', task: 'Make checkout faster', title: '', place: 'worktree' },
    ]);
    const win = page.locator('[data-window="m1"]');
    await win.locator('.xterm-rows').waitFor();
    // The back button of the browser closes the window.
    await page.goBack();
    await win.waitFor({ state: 'detached' });
  });

  await step('the switch goes between the terminals and the grid, and a list picks the computer', async () => {
    const view = (name) => page.getByRole('tab', { name, exact: true });
    await page.goto(desk);
    await page.locator(`[data-pane="${agent.id}"]`).waitFor();
    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await view('Fleet').click();
      await card(agent.id).waitFor();
      assert.equal(await view('Fleet').getAttribute('aria-selected'), 'true');
      await sleep(250);
      await page.screenshot({ path: path.join(shots, `37-switch-grid-${width}.png`) });
      await allFits(`the grid with the switch at ${width}`);
      await view('Terminals').click();
      await page.locator(`[data-pane="${agent.id}"]`).first().waitFor();
      assert.equal(page.url(), desk, 'the computer that was there last');
      await sleep(250);
      await page.screenshot({ path: path.join(shots, `38-switch-terminals-${width}.png`) });
      const over = await page.evaluate(() => {
        const row = document.querySelector('header > div');
        return row.scrollWidth - row.clientWidth;
      });
      assert.equal(over, 0, `the top row is ${over} too wide at ${width}`);
    }
    const pick = page.getByRole('combobox', { name: 'Computer', exact: true });
    const here = await pick.inputValue();
    await pick.selectOption({ label: 'Mini 2' });
    await page.locator('[data-pane="m1"]').waitFor();
    assert.equal(await page.locator(`[data-pane="${agent.id}"]`).count(), 0, 'only the terminals of the other one');
    await page.screenshot({ path: path.join(shots, '39-other-computer.png') });
    await view('Fleet').click();
    await card(agent.id).waitFor();
    await view('Terminals').click();
    await page.locator('[data-pane="m1"]').waitFor();
    await pick.selectOption(here);
    await page.locator(`[data-pane="${agent.id}"]`).waitFor();
    await view('Fleet').click();
    await card(agent.id).waitFor();
  });

  await step('Grid: on a phone and on a wide screen, and a computer that goes away', async () => {
    await page.setViewportSize({ width: 390, height: 780 });
    await sleep(300);
    await page.screenshot({ path: path.join(shots, '32-phone-grid.png') });
    await allFits('the grid on a phone');
    await openCard(agent.id);
    const win = page.locator(`[data-window="${agent.id}"]`);
    await win.locator('.xterm-rows').waitFor();
    await sleep(400);
    await page.screenshot({ path: path.join(shots, '33-phone-window.png') });
    await allFits('the window on a phone');
    const r = await win.boundingBox();
    assert.deepEqual([r.x, r.y, r.width, r.height].map(Math.round), [0, 0, 390, 780], 'it fills the phone');
    await win.getByRole('button', { name: 'Close' }).click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await sleep(300);
    await page.screenshot({ path: path.join(shots, '34-wide-grid.png') });
    await allFits('a wide screen');
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    await page.locator('main').evaluate((el) => el.scrollTo(0, 0));
    await sleep(200);
    await page.screenshot({ path: path.join(shots, '34b-wide-grid-light.png') });
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await page.getByRole('combobox', { name: 'Group by' }).selectOption('machine');
    await page.getByRole('button', { name: 'Details of Mini 2' }).click();
    const m = page.locator('[data-machine]');
    await m.getByText('/work/storefront').waitFor();
    await sleep(300);
    await page.screenshot({ path: path.join(shots, '35-computer.png') });
    await m.getByRole('button', { name: 'Close' }).click();
    // Its cards stay, and turn to offline. The others go on.
    mini.stop();
    await page.locator('[data-card="m1"][data-kind="off"]').waitFor({ timeout: 20_000 });
    assert.notEqual(await card(agent.id).getAttribute('data-kind'), 'off');
    await page.screenshot({ path: path.join(shots, '36-offline.png') });
    await page.goto(desk);
    await page.locator(`[data-pane="${agent.id}"]`).waitFor();
  });

  await step('Fleet in the app: a closed view of the web app, and both codes show in one window', async () => {
    const tab = (name) => main.getByRole('tab', { name });
    await main.keyboard.press('Escape');
    await tab('Fleet').click();
    await main.locator('[data-fleet="ready"]').waitFor({ timeout: 20_000 });
    const view = await until(
      () =>
        app
          .context()
          .pages()
          .find((p) => p.url().startsWith(publicUrl)),
      'the view',
    );
    watch(view, 'fleet');
    view.setDefaultTimeout(10_000);
    const inside = await view.evaluate(() => [typeof window.ap, typeof window.require, typeof window.process]);
    assert.deepEqual(inside, ['undefined', 'undefined', 'undefined'], 'the page cannot reach the app');
    const shown = () =>
      app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows().find((x) =>
          x.contentView.children.some((c) => c.webContents?.getURL().startsWith('http')),
        );
        const v = w.contentView.children.find((c) => c.webContents?.getURL().startsWith('http'));
        return { ...v.getBounds(), on: v.getVisible(), all: w.getContentBounds().width };
      });
    const full = await shown();
    assert.ok(
      full.on && full.y >= 40 && full.width === full.all,
      `it fills the window under the top row: ${JSON.stringify(full)}`,
    );
    await view.getByRole('textbox', { name: 'Email' }).fill('ada@example.com');
    await view.getByLabel('Password').fill('a long test password 1');
    await view.getByRole('button', { name: 'Sign in' }).click();
    const ask = view.locator('[data-ask-access]');
    await ask.getByRole('button', { name: 'Ask for access' }).click();
    const q = main.locator('[data-pair-question]');
    await q.locator('[data-code]').waitFor();
    const code = (await q.locator('[data-code]').textContent()).trim();
    await until(async () => (await view.locator('body').textContent()).includes(code), 'the same code in the page');
    assert.match(await q.textContent(), /The AgenticPane app on /, 'the question says that it is the app');
    await until(async () => (await shown()).width <= full.width - 300, 'the page makes room for the question');
    await sleep(300);
    await main.screenshot({ path: path.join(shots, '40-app-asks.png') });
    await view.screenshot({ path: path.join(shots, '40b-app-asks-page.png') });
    await q.getByRole('switch', { name: /type/i }).click();
    await q.getByRole('button', { name: 'Allow' }).click();
    await until(async () => (await shown()).width === full.width, 'the page has the whole window again');
    await view.locator('[data-verify-one]').getByRole('button', { name: 'Yes, it is mine' }).first().click();
    await view.locator(`[data-card="${agent.id}"]`).waitFor();
    assert.equal(await view.locator('.g-bar > a').isVisible(), false, 'one logo in the window is enough');
    await view.screenshot({ path: path.join(shots, '41-app-grid.png') });
    await main.screenshot({ path: path.join(shots, '41b-app-top.png') });
    await view
      .locator(`[data-card="${agent.id}"]`)
      .getByRole('button', { name: /^Open / })
      .click();
    const w = view.locator(`[data-window="${agent.id}"]`);
    await until(async () => (await w.locator('.xterm-rows').textContent())?.trim(), 'its terminal');
    fs.writeFileSync(stdinLog, '');
    await w.locator('.xterm-screen').click();
    await view.keyboard.type('hi');
    await until(() => typedIn().join('') === 'hi', 'typing in the view reaches the agent');
    await view.screenshot({ path: path.join(shots, '42-app-window.png') });
    await w.getByRole('button', { name: 'Close' }).click();
    await tab('Terminals').click();
    await main.getByText('Add ws', { exact: true }).first().click();
    await main.locator('.xterm').first().waitFor();
    assert.equal((await shown()).on, false, 'the panes of this computer are back');
    await tab('Fleet').click();
    await until(async () => (await shown()).on, 'the same page comes back at once');
    await view.locator(`[data-card="${agent.id}"]`).waitFor();
    // A link in the page opens in the browser of the person, and the view stays where it is.
    await app.evaluate(() => {
      globalThis.opened = [];
    });
    await view.evaluate(() => {
      window.open('https://example.com/a');
      location.href = 'https://example.com/b';
    });
    await until(async () => (await app.evaluate(() => globalThis.opened)).length === 2, 'two links');
    assert.deepEqual(await app.evaluate(() => globalThis.opened), ['https://example.com/a', 'https://example.com/b']);
    assert.ok(view.url().startsWith(publicUrl));
    await tab('Terminals').click();
    for (const b of (await call('remote.status')).browsers.filter((x) => /AgenticPane app/.test(x.name)))
      await call('remote.forget', { key: b.key });
  });

  await step('removing the browser on the computer closes its line', async () => {
    await main.getByRole('button', { name: 'Settings', exact: true }).click();
    await main.getByText('Remote access', { exact: true }).first().click();
    await main
      .locator('[data-browser]')
      .first()
      .getByRole('button', { name: /^Remove / })
      .click();
    await page.getByRole('button', { name: /^Ask .* for access$/ }).waitFor({ timeout: 20_000 });
  });

  await step('the relay never saw the messages: it logs only byte counts', async () => {
    const all = cloudLog.join('\n');
    assert.ok(!all.includes('hello from the phone'), 'no typed text in the cloud log');
    assert.ok(!all.includes('pnpm add ws'), 'no question in the cloud log');
  });

  assert.deepEqual(problems, [], 'the pages reported problems');

  // Last, because it ends everything: the browsers say so in their logs.
  await step('delete the account: a wrong password does nothing, the right one signs every device out', async () => {
    await page.goto(new URL('/computers', signInUrl).href);
    await page.getByRole('button', { name: 'Delete account' }).click();
    const form = page.locator('[data-delete-account]');
    await form.getByLabel('Your password').fill('not my password 1');
    await form.getByRole('button', { name: 'Delete account' }).click();
    await form.getByText('This password is not right.').waitFor();
    await page.screenshot({ path: path.join(shots, '40-delete-account.png') });
    await form.getByLabel('Your password').fill('a long test password 1');
    await form.getByRole('button', { name: 'Delete account' }).click();
    await page.getByText('Your account is deleted.').waitFor();
    await page.screenshot({ path: path.join(shots, '41-account-deleted.png') });
    await main.getByText('Signed in as').waitFor({ state: 'detached', timeout: 20_000 });
    await page.locator('#email').fill('ada@example.com');
    await page.locator('#password').fill('a long test password 1');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByText('Invalid email or password').waitFor();
  });
} catch (e) {
  failed = e;
  for (const [i, w] of (app?.windows() ?? []).entries())
    await w.screenshot({ path: path.join(shots, `failed-desktop-${i}.png`) }).catch(() => {});
  for (const c of browser?.contexts() ?? [])
    for (const [i, p] of c.pages().entries())
      await p.screenshot({ path: path.join(shots, `failed-browser-${i}.png`) }).catch(() => {});
} finally {
  mini?.stop();
  const c = await Client.connect(pipePath(data, 'daemon'), readOrMakeSecret(data)).catch(() => null);
  await c?.call('remote.enable', { on: false }).catch(() => {});
  await c?.call('shutdown', { stopAgents: true }).catch(() => {});
  c?.close();
  await Promise.race([app?.close().catch(() => {}), sleep(4000)]);
  await browser?.close().catch(() => {});
  await cloud.close();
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
