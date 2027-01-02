/**
 * The iPhone and iPad app against a real AgenticPane, all on this Mac: the cloud (accounts and relay), the real desktop
 * app, and the app in a simulator. This script plays the person at the computer.
 * Usage: pnpm build && node apps/ios/test/e2e.mjs ["iPhone 18 Pro" "iPad Pro 11-inch (M5)"]
 * The devices run at the same time, so give at most one iPhone and one iPad.
 * With `watch` instead: a pair of an iPhone and a Watch. The iPhone is let in, then the Watch answers
 * through it. The simulator has no working WatchConnectivity (see WatchSide.swift), so this script carries the messages.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, pipePath, readOrMakeSecret } from '../../../packages/wire/src/index.ts';
import { startCloud } from '../../cloud/src/server.ts';
import { fakeApple } from '../../cloud/test/fake-apple.ts';

const ios = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const desktop = path.join(ios, '..', 'desktop');
const { _electron } = createRequire(path.join(desktop, 'package.json'))('playwright-core');
// ONLY=testName runs one test.
const only = process.env.ONLY ? [`-only-testing:UITests/PairingUITests/${process.env.ONLY}`] : [];
const watch = process.argv[2] === 'watch' && { phone: 'iPhone Air', name: 'Apple Watch Series 12 (42mm)' };
const devices = watch
  ? []
  : process.argv.length > 2
    ? process.argv.slice(2)
    : ['iPhone 18 Pro', 'iPad Pro 11-inch (M5)'];
const results = path.join(ios, 'test-results');
fs.rmSync(results, { recursive: true, force: true });
fs.mkdirSync(results, { recursive: true });

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ap-ios-')));
const bin = path.join(root, 'bin');
const home = path.join(root, 'home');
const project = path.join(root, 'AgenticPane');
for (const d of [bin, home, project]) fs.mkdirSync(d);
spawnSync('git', ['-C', project, 'init', '-q', '-b', 'main']);
fs.writeFileSync(path.join(project, 'notes.md'), 'one\ntwo\nthree\n');
spawnSync('git', ['-C', project, 'add', '.']);
spawnSync('git', ['-C', project, '-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', 'commit', '-qm', 'first']);
fs.writeFileSync(path.join(project, 'notes.md'), 'one\nTWO\nthree\nfour\n');
fs.copyFileSync(path.join(desktop, 'test', 'fake-claude.mjs'), path.join(bin, 'claude.mjs'));
fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${bin}/claude.mjs" "$@"\n`, {
  mode: 0o755,
});
const env = {
  ...process.env,
  AGENTICPANE_DATA: path.join(root, 'data'),
  AGENTICPANE_USAGE_HOME: home,
  TEST_HOME: home,
  FAKE_STDIN_LOG: path.join(root, 'stdin.log'),
  // Never this computer's own list of programs that start at login.
  AGENTICPANE_LOGIN_DIR: path.join(root, 'LaunchAgents'),
  PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
};
for (const k of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'COPILOT_HOME', 'ELECTRON_RUN_AS_NODE']) delete env[k];

async function until(f, what, ms = 15_000) {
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

function xcodebuild(logFile, args, more = {}, scheme = 'AgenticPane') {
  const log = fs.createWriteStream(logFile);
  const all = ['-project', 'AgenticPane.xcodeproj', '-scheme', scheme, '-derivedDataPath', 'build', ...args];
  const p = spawn('xcodebuild', all, { cwd: ios, env: { ...process.env, ...more } });
  p.stdout.pipe(log);
  p.stderr.pipe(log);
  return new Promise((ok) => p.on('close', ok));
}
const anyDevice = ['-destination', 'generic/platform=iOS Simulator', 'ARCHS=arm64'];
const anyWatch = ['-destination', 'generic/platform=watchOS Simulator', 'ARCHS=arm64'];
const building = xcodebuild(path.join(results, 'build.log'), [...anyDevice, 'build-for-testing']).then(async (code) =>
  code || !watch
    ? code
    : xcodebuild(path.join(results, 'build-watch.log'), [...anyWatch, 'build-for-testing'], {}, 'Watch'),
);

const port = await freePort();
const server = `http://localhost:${port}`;
const person = { email: 'ada@example.com', password: 'a long test password 1' };
const apple = await fakeApple();
const cloud = await startCloud({
  push: apple.push,
  database: 'memory',
  publicUrl: server,
  secret: 'e2e-only-'.repeat(5),
  port,
  rateLimit: false,
  log: () => {},
});
let app;
let helper;
let failed = 0;
try {
  app = await _electron.launch({ env, args: [desktop] });
  const main = await app.firstWindow();
  await main.locator('header').first().waitFor();
  const call = (op, args = {}) => main.evaluate(([o, a]) => window.ap.call(o, a), [op, args]);

  // An account, and the computer signed in to it.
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
  // Each device deletes an account of its own. The other one still needs Ada.
  for (const d of ['iphone', 'ipad'])
    await post('/api/auth/sign-up/email', { name: 'Gone', ...person, email: `gone-${d}@example.com` });
  const { userCode } = (await call('remote.signIn', { server })).signIn;
  await post(`/api/auth/device?user_code=${userCode}`, null, cookie);
  await post('/api/auth/device/approve', { userCode }, cookie);
  const status = () => call('remote.status');
  await until(async () => (await status()).signedIn, 'the computer signs in', 20_000);
  if (!(await status()).enabled) await call('remote.enable', { on: true });
  await until(async () => (await status()).link === 'online', 'the computer is online', 20_000);
  const w = await call('workspace.add', { path: project });

  const agents = new Map();
  const start = async (title) => {
    const a = await call('agent.start', { workspaceId: w.id, cli: 'claude', task: 'ask for the ws package', title });
    agents.set(title, a.id);
    const asks = async () => (await call('state')).agents.find((x) => x.id === a.id)?.status === 'needs';
    await until(asks, 'it asks');
  };
  const browsers = new Map();
  // How much Apple had got when this device last started an agent. What came before is not about that agent.
  const told = new Map();
  const does = {
    '/allow': async (code) => {
      const r = await until(
        async () => (await status()).requests.find((x) => x.code === code),
        'the same code on both screens',
      );
      assert.match(r.name, /^AgenticPane on (iPhone|iPad)$/);
      await call('remote.allow', {
        id: r.id,
        rights: { see: true, answer: true, type: false, start: true, stop: true, manage: false },
      });
      const b = await until(async () => (await status()).browsers.find((x) => x.name === r.name), 'it is allowed');
      browsers.set(r.name.split(' ').at(-1), b.key);
    },
    '/start': (title) => {
      told.set(title.split(' ')[0], apple.got.length);
      return start(title);
    },
    // The person lets this device type.
    '/type': async (device) => {
      const rights = { see: true, answer: true, type: true, start: true, stop: true, manage: false };
      await call('remote.rights', { key: browsers.get(device), rights });
    },
    // Our server told Apple. Apple is not there in a test, so we bring its message to this simulator.
    '/alert': async (device) => {
      const mine = async () => {
        const rows = await cloud.db.query(
          'SELECT p.token FROM push p JOIN session s ON s.id = p.session_id WHERE s."userAgent" LIKE $1',
          [`%${device}%`],
        );
        return apple.got.slice(told.get(device)).findLast((g) => rows.some((r) => r.token === g.token));
      };
      const { payload, topic } = await until(mine, 'the alert reaches Apple', 20_000);
      assert.ok(!JSON.stringify(payload).includes('ws'), 'it says nothing of the question');
      const file = path.join(root, `${device}.apns`);
      fs.writeFileSync(file, JSON.stringify(payload));
      const name = devices.find((d) => d.startsWith(device));
      const list = JSON.parse(spawnSync('xcrun', ['simctl', 'list', 'devices', 'booted', '-j']).stdout.toString());
      const { udid } = Object.values(list.devices)
        .flat()
        .find((d) => d.name === name);
      const r = spawnSync('xcrun', ['simctl', 'push', udid, topic, file]);
      assert.equal(r.status, 0, String(r.stderr));
    },
    '/no-alerts': async (device) => {
      const { browsers: all } = JSON.parse(fs.readFileSync(path.join(env.AGENTICPANE_DATA, 'remote.json'), 'utf8'));
      assert.ok(!all.find((b) => b.key === browsers.get(device)).alerts);
    },
    '/project': (name) => until(() => fs.existsSync(path.join(root, name, '.git')), 'the project is there'),
    // The agents of these names all got the words.
    '/said': async (what) => {
      const [text, ...titles] = what.split('|');
      const ids = (await call('state')).agents.filter((a) => titles.includes(a.title)).map((a) => a.id);
      assert.equal(ids.length, titles.length);
      const all = async () => {
        const { items } = await call('room.read');
        return ids.every((id) => items.some((i) => i.agentId === id && i.text === text));
      };
      await until(all, 'every agent gets the message');
    },
    // What the computer wrote down about our answer.
    '/got': async (what) => {
      const [title, word] = what.split('|');
      const mine = (i) => i.agentId === agents.get(title) && i.kind === 'answer';
      const got = await until(async () => (await call('room.read')).items.find(mine), 'the answer arrives');
      assert.match(got.text, new RegExp(`^${word}: `));
    },
    '/forget': async (title) => {
      await call('remote.forget', { key: browsers.get(title.split(' ')[0]) });
    },
  };
  // Questions of the Watch that the iPhone did not take yet, and the ones that wait for its answer.
  const asks = [];
  const waiting = new Map();
  let n = 0;
  helper = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    if (req.url === '/watch-ask') {
      waiting.set(String(++n), res);
      return asks.push(`${n}\n${body}`);
    }
    if (req.url === '/watch-next') return res.end(asks.shift() ?? '');
    if (req.url === '/watch-reply') {
      const i = body.indexOf('\n');
      waiting.get(body.slice(0, i))?.end(body.slice(i + 1));
      waiting.delete(body.slice(0, i));
      return res.end();
    }
    try {
      await does[req.url](body);
      res.end('ok');
    } catch (e) {
      console.log(`helper ${req.url}: ${e.message}`);
      res.writeHead(500).end(e.message);
    }
  });
  await new Promise((ok) => helper.listen(0, '127.0.0.1', ok));

  const code = await building;
  assert.equal(code, 0, 'the app builds');
  const simctl = (...args) => spawnSync('xcrun', ['simctl', ...args]).stdout.toString();
  const onTheWatch = async () => {
    const all = Object.values(JSON.parse(simctl('list', 'devices', 'available', '-j')).devices).flat();
    const [phone, wrist] = [watch.phone, watch.name].map((n) => all.find((d) => d.name === n));
    const ours = [phone, wrist].filter((d) => d.state === 'Shutdown');
    for (const d of ours) simctl('boot', d.udid);
    for (const d of ours) simctl('bootstatus', d.udid);
    const title = 'Wrist adds ws';
    await start(title);
    const more = { TEST_RUNNER_AP_SERVER: server, TEST_RUNNER_AP_KEEP: '1', TEST_RUNNER_AP_AGENT: title };
    more.TEST_RUNNER_AP_HELPER = `http://127.0.0.1:${helper.address().port}`;
    more.TEST_RUNNER_AP_EMAIL = person.email;
    more.TEST_RUNNER_AP_PASSWORD = person.password;
    const test = async (name, platform, d, scheme, which) => {
      const t = Date.now();
      const out = path.join(results, name);
      const to = ['-destination', `platform=${platform},id=${d.udid}`, '-resultBundlePath', `${out}.xcresult`];
      const code = await xcodebuild(
        `${out}.log`,
        [...to, `-only-testing:${which}`, 'test-without-building'],
        more,
        scheme,
      );
      spawnSync('xcrun', ['xcresulttool', 'export', 'attachments', '--path', `${out}.xcresult`, '--output-path', out]);
      console.log(`${code === 0 ? 'ok  ' : 'FAIL'} ${name} (${Date.now() - t} ms)`);
      if (code !== 0) failed++;
      return code === 0;
    };
    if (await test('phone', 'iOS Simulator', phone, 'AgenticPane', 'UITests/PairingUITests/testLeaveItForTheWatch')) {
      // The test ended the app. It starts again as the same device.
      simctl('launch', phone.udid, 'com.agenticpane.app');
      await test('wrist', 'watchOS Simulator', wrist, 'Watch', 'WatchUITests/WatchUITests/testAnswerFromTheWrist');
    }
    for (const d of ours) simctl('shutdown', d.udid);
  };
  const run = async (name) => {
    const title = `${name.split(' ')[0]} adds ws`;
    const t = Date.now();
    const out = path.join(results, name.replace(/\W+/g, '-'));
    const to = [
      '-destination',
      `platform=iOS Simulator,name=${name},arch=arm64`,
      '-resultBundlePath',
      `${out}.xcresult`,
    ];
    const exit = await xcodebuild(`${out}.log`, [...to, ...only, 'test-without-building'], {
      TEST_RUNNER_AP_SERVER: server,
      TEST_RUNNER_AP_HELPER: `http://127.0.0.1:${helper.address().port}`,
      TEST_RUNNER_AP_EMAIL: person.email,
      TEST_RUNNER_AP_PASSWORD: person.password,
      TEST_RUNNER_AP_AGENT: title,
    });
    spawnSync('xcrun', ['xcresulttool', 'export', 'attachments', '--path', `${out}.xcresult`, '--output-path', out]);
    console.log(`${exit === 0 ? 'ok  ' : 'FAIL'} ${name} (${Date.now() - t} ms)`);
    if (exit !== 0) failed++;
  };
  await Promise.all(devices.map(run));
  if (watch) await onTheWatch();
} catch (e) {
  failed++;
  console.error(e);
} finally {
  helper?.close();
  // The background programs stay alive when the app ends. Here they must end too.
  const data = env.AGENTICPANE_DATA;
  const c = await Client.connect(pipePath(data, 'daemon'), readOrMakeSecret(data)).catch(() => null);
  await c?.call('shutdown', { stopAgents: true }).catch(() => {});
  c?.close();
  await Promise.race([app?.close().catch(() => {}), new Promise((ok) => setTimeout(ok, 4000))]);
  await cloud.close();
  apple.close();
}
console.log(failed ? `${failed} failed. See ${results}` : 'All passed.');
fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
process.exit(failed ? 1 : 0);
