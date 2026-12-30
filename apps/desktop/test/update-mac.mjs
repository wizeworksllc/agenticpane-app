/**
 * A real update on a Mac: the packed app finds a newer version, downloads it, changes places with it and starts it,
 * while a terminal runs on.
 * Usage: node test/update-mac.mjs <old AgenticPane.app> <zip of the new app> <its version>
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import { Client, pipePath, readOrMakeSecret } from '../../../packages/wire/src/index.ts';

const [, , oldApp, zip, version] = process.argv;
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ap update mac ')));
const data = path.join(root, 'data');
const app = path.join(root, 'AgenticPane.app');
fs.cpSync(oldApp, app, { recursive: true, verbatimSymlinks: true });

const body = fs.readFileSync(zip);
const file = `mac-arm64/${version}-1/${path.basename(zip)}`;
const server = http.createServer((req, res) => {
  const base = `http://127.0.0.1:${server.address().port}`;
  if (req.url === '/api/update?for=mac-arm64')
    return res.end(JSON.stringify({ ready: true, latest: `${base}/latest.json` }));
  if (req.url === '/latest.json') {
    const sha256 = crypto.createHash('sha256').update(body).digest('hex');
    return res.end(JSON.stringify({ version, file, size: body.length, sha256, signed: false }));
  }
  if (req.url === `/api/update/mac-arm64?file=${encodeURIComponent(file)}`) return res.end(body);
  res.statusCode = 404;
  res.end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const env = { ...process.env, AGENTICPANE_DATA: data, AGENTICPANE_USAGE_HOME: root };
env.AGENTICPANE_UPDATE_SERVER = `http://127.0.0.1:${server.address().port}`;
env.AGENTICPANE_UPDATE_FIRST_CHECK_MS = String(24 * 60 * 60_000);
delete env.ELECTRON_RUN_AS_NODE;

const until = async (f, what, ms = 40_000) => {
  for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 100))) {
    const v = await (async () => f())().catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`never happened: ${what}`);
  }
};
const ask = async (name, op, args = {}) => {
  const c = await Client.connect(pipePath(data, name), readOrMakeSecret(data));
  try {
    return await c.call(op, args);
  } finally {
    c.close();
  }
};
/** The main program of the app in our own folder. Never an AgenticPane that the person uses. */
const running = () =>
  spawnSync('/usr/bin/pgrep', ['-f', `^${app}/Contents/MacOS/AgenticPane`], { encoding: 'utf8' })
    .stdout.split('\n')
    .filter(Boolean)
    .map(Number);

let old;
try {
  old = await _electron.launch({ env, executablePath: path.join(app, 'Contents/MacOS/AgenticPane'), args: [] });
  const w = await old.firstWindow();
  await w.locator('header').first().waitFor();
  const before = old.process().pid;
  const ws = await w.evaluate((p) => window.ap.call('workspace.add', { path: p }), root);
  await w.evaluate((id) => window.ap.call('agent.start', { workspaceId: id, cli: 'shell', task: '' }), ws.id);
  const [{ pid }] = await until(async () => {
    const l = await ask('pty-host', 'list');
    return l.length && l;
  }, 'the terminal runs');

  const found = await w.evaluate(() => window.ap.updates('check'));
  assert.equal(found.latest?.version, version, JSON.stringify(found));
  const t = Date.now();
  // Each stage with its time. A build server can need a minute for what takes a few seconds on a desk.
  let stage = '';
  let error = null;
  await w.exposeFunction('told', (u) => {
    if (u.phase !== stage) console.log(`    ${u.phase} after ${Date.now() - t} ms${u.error ? `: ${u.error}` : ''}`);
    stage = u.phase;
    error = u.error;
  });
  await w.evaluate(() => void window.ap.on('update', (u) => window.told(u)));
  await w.evaluate(() => void window.ap.updates('install'));
  const now = await until(
    () => {
      if (error) return 'error';
      const l = running();
      return l.length > 0 && !l.includes(before) && l;
    },
    'the new app started',
    180_000,
  );
  assert.equal(error, null);
  const s = await until(async () => {
    const x = await ask('daemon', 'state');
    return x.version.startsWith(`${version}+`) && x;
  }, 'the new background program took over');
  console.log(`ok  updated to ${s.version} in ${Date.now() - t} ms, pid ${before} -> ${now[0]}`);
  const [after] = await ask('pty-host', 'list');
  assert.equal(after.pid, pid, 'the same terminal');
  assert.equal(after.exitCode, null);
  assert.equal(spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]).status, 0, 'the seal is whole');
  await until(() => !fs.existsSync(path.join(root, '.AgenticPane-update')), 'the old app is gone');
  console.log('ok  the terminal ran on, and nothing is left behind');
} catch (e) {
  console.log(`FAILED ${e.stack}`);
  const show = (file, ...args) => {
    const r = spawnSync(file, args, { encoding: 'utf8' });
    console.log(`--- ${path.basename(file)} ${args.join(' ')}\n${r.stdout}${r.stderr}`.slice(0, 3000));
  };
  show('/bin/ls', '-la', root);
  // Where does the damage start: in the build, or when it is unpacked?
  const by = path.join(root, 'by-ditto');
  show('/usr/bin/ditto', '-x', '-k', zip, by);
  for (const a of [
    oldApp,
    path.join(path.dirname(zip), 'mac-arm64', 'AgenticPane.app'),
    path.join(by, 'AgenticPane.app'),
  ])
    show('/usr/bin/codesign', '--verify', '--deep', '--strict', '--verbose=4', a);
  show('/usr/bin/plutil', '-extract', 'CFBundleShortVersionString', 'raw', path.join(app, 'Contents', 'Info.plist'));
  show('/usr/bin/pgrep', '-fl', 'AgenticPane|codesign|ditto|/usr/bin/open');
  process.exitCode = 1;
} finally {
  server.close();
  await ask('daemon', 'shutdown', { stopAgents: true }).catch(() => {});
  for (const p of running()) process.kill(p);
  await new Promise((r) => setTimeout(r, 1500));
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
process.exit();
