/**
 * Control from the web, end to end, all on this computer: the real desktop app, the cloud (accounts and relay)
 * and a real browser. A person signs the computer in, pairs a browser with the code, answers an agent and types.
 * Usage: pnpm build && pnpm --filter @agenticpane/web build && node test/remote-e2e.mjs [path of a packaged app]
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron, chromium } from 'playwright-core';
import { Client, pipePath, readOrMakeSecret } from '../../../packages/wire/src/index.ts';
import { startCloud } from '../../cloud/src/server.ts';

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
fs.mkdirSync(bin);
fs.copyFileSync(path.join(desktop, 'test', 'fake-claude.mjs'), path.join(bin, 'claude.mjs'));
fs.writeFileSync(path.join(bin, 'claude.cmd'), `@"${process.execPath}"  "%~dp0\\claude.mjs" %*\r\n`);
fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${bin}/claude.mjs" "$@"\n`, {
  mode: 0o755,
});
const home = path.join(root, 'home');
fs.mkdirSync(home);
const env = { ...process.env, AGENTICPANE_DATA: data, AGENTICPANE_USAGE_HOME: home, TEST_HOME: home };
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
    if (!['error', 'warning'].includes(m.type()) || m.text().includes('GL Driver Message')) return;
    // A refused socket (a computer that is offline) is normal here, and the browser tells it.
    if (/WebSocket connection to .* failed/.test(m.text())) return;
    problems.push(`${who} ${m.type()}: ${m.text().slice(0, 300)}`);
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
const publicUrl = `http://127.0.0.1:${port}`;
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
  const phone = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2 });
  const page = await phone.newPage();
  watch(page, 'browser');
  page.setDefaultTimeout(10_000);

  let agent;
  await step('an agent asks a question on the computer', async () => {
    const w = await call('workspace.add', { path: project });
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

  let code;
  await step('pair the browser: both screens show the same code, and the person allows it', async () => {
    await page.getByRole('button', { name: 'My computers' }).click();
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
  });

  await step('the browser sees the agent that needs you, and answers Yes', async () => {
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
    await page.locator(`[data-agent="${agent.id}"]`).click();
    const rows = page.locator(`[data-terminal="${agent.id}"] .xterm-rows`);
    await until(async () => (await rows.textContent())?.includes('You said: allow'), 'the terminal shows the answer');
    await page.getByText('This browser can only read.').waitFor();
    await page.screenshot({ path: path.join(shots, '7-browser-terminal.png') });
  });

  await step('the browser follows a new size on the computer, and every column fits without side scroll', async () => {
    const box = page.locator(`[data-terminal="${agent.id}"]`);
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
    const rows = page.locator(`[data-terminal="${agent.id}"] .xterm-rows`);
    await until(async () => (await rows.textContent())?.includes('hello from the phone'), 'the text reaches the agent');
    await page.screenshot({ path: path.join(shots, '8-browser-typed.png') });
    await main.screenshot({ path: path.join(shots, '9-desktop-browsers.png') });
  });

  await step('removing the browser on the computer closes its line', async () => {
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
} catch (e) {
  failed = e;
  for (const [i, w] of (app?.windows() ?? []).entries())
    await w.screenshot({ path: path.join(shots, `failed-desktop-${i}.png`) }).catch(() => {});
  for (const c of browser?.contexts() ?? [])
    for (const [i, p] of c.pages().entries())
      await p.screenshot({ path: path.join(shots, `failed-browser-${i}.png`) }).catch(() => {});
} finally {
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
