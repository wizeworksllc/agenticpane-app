/**
 * Replaces the app with a newer one while a terminal runs, as an update does.
 * Usage: node test/update.mjs <folder of the old packed app> <folder of the new packed app>
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import { Client, pipePath, readOrMakeSecret } from '../../../packages/wire/src/index.ts';
import { keepLinks } from './keep-links.mjs';

keepLinks();

const [, , oldApp, newApp] = process.argv;
const mac = process.platform === 'darwin';
const exe = process.platform === 'win32' ? 'AgenticPane.exe' : mac ? 'Contents/MacOS/AgenticPane' : 'agenticpane';
const resources = mac ? 'Contents/Resources' : 'resources';
/** A Mac app holds links between its own folders. They must stay relative. */
const copy = { recursive: true, verbatimSymlinks: true };
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ap-update-')));
const data = path.join(root, 'data');
const project = path.join(root, 'project');
fs.mkdirSync(project);
const count = path.join(root, 'count.txt');
fs.writeFileSync(
  path.join(project, 'count.cjs'),
  `let n = 0; setInterval(() => { require('fs').writeFileSync(${JSON.stringify(count)}, String(++n)); console.log('count ' + n); }, 200);`,
);
const env = { ...process.env, AGENTICPANE_DATA: data, AGENTICPANE_USAGE_HOME: data };
delete env.ELECTRON_RUN_AS_NODE;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what, ms = 20_000) => {
  for (const end = Date.now() + ms; ; await sleep(60)) {
    const v = await (async () => f())().catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`never happened: ${what}`);
  }
};
const place = (name) => path.join(root, name);
const run = async (name) => {
  const app = await _electron.launch({ env, executablePath: path.join(place(name), exe), args: [] });
  const w = await app.firstWindow();
  await w.locator('header').first().waitFor();
  return { app, call: (op, args = {}) => w.evaluate(([o, a]) => window.ap.call(o, a), [op, args]), w };
};
const host = async (op) => {
  const c = await Client.connect(pipePath(data, 'pty-host'), readOrMakeSecret(data));
  const r = await c.call(op);
  c.close();
  return r;
};
const from = () => fs.readFileSync(path.join(data, 'pty-host.from'), 'utf8');
const counted = () => Number(fs.readFileSync(count, 'utf8'));
/** What an installer does: the old files go away, and the new ones come. It fails when a program in there runs. */
const replaceApp = (by) => {
  fs.renameSync(place('app'), place('old')); // all or nothing, so a locked folder stays whole
  fs.rmSync(place('old'), { recursive: true });
  fs.cpSync(by, place('app'), copy);
};

let a;
/** The background programs stay, and they hold our pipes open. So we wait for the app itself, not for the pipes. */
const quit = async () => {
  const p = a.app.process();
  void a.app.close().catch(() => {});
  await until(() => p.exitCode !== null, 'the app closed', 8_000);
  await sleep(300);
};
try {
  fs.cpSync(oldApp, place('app'), copy);
  a = await run('app');
  const ws = await a.call('workspace.add', { path: project });
  const { id } = await a.call('agent.start', { workspaceId: ws.id, cli: 'shell', task: 'node count.cjs' });
  await until(() => counted() > 3, 'it counts');
  const [{ pid }] = await host('list');
  const v1 = (await a.call('state')).version;
  await quit();

  let gone = true;
  try {
    replaceApp(newApp);
  } catch (e) {
    gone = false;
    // A version before this change ran from its own folder. Then a second folder is the only way.
    console.log(`the old app folder is locked (${e.code}). The new one goes next to it.`);
    fs.cpSync(newApp, place('new'), copy);
  }
  const at = counted();
  const name = fs.existsSync(place('new')) ? 'new' : 'app';
  a = await run(name);
  const v2 = await until(async () => {
    const s = await a.call('state');
    return s.version !== v1 && s.version;
  }, 'the new background program took over');
  const [t] = await host('list');
  assert.equal(t.pid, pid, 'the same terminal');
  assert.equal(t.exitCode, null);
  await until(() => counted() > at + 10, 'it still counts');
  await a.w.locator(`[data-term="${id}"]`).waitFor();
  await until(
    () =>
      a.w.evaluate((i) => {
        const b = document.querySelector(`[data-term="${i}"]`)?.terminal?.buffer.active;
        let s = '';
        for (let n = 0; n < (b?.length ?? 0); n++) s += `${b.getLine(n).translateToString(true)}\n`;
        return /count \d+/.test(s);
      }, id),
    'the new window shows it',
  );
  console.log(`ok  ${v1} -> ${v2}: the terminal ran on. The old files could be deleted: ${gone}`);

  // When nothing runs, the old terminal host may go, and the next start brings the new one.
  await a.call('agent.stop', { id });
  await a.call('shutdown', {}).catch(() => {});
  await quit();
  a = await run(name);
  const id2 = fs.readFileSync(path.join(newApp, resources, 'runtime', 'id'), 'utf8');
  await until(() => path.basename(from()) === id2, 'the terminal host is new too');
  await until(() => fs.readdirSync(path.join(data, 'runtime')).join() === id2, 'only the new copy is left');
  await a.call('agent.resume', { id });
  await until(async () => (await host('list')).some((x) => x.exitCode === null), 'it starts again');
  console.log('ok  with nothing running, the terminal host is replaced too');
} catch (e) {
  console.log(`FAILED ${e.stack}`);
  for (const t of await host('list').catch(() => [])) {
    const c = await Client.connect(pipePath(data, 'pty-host'), readOrMakeSecret(data));
    console.log(JSON.stringify(t), await c.call('screen', { id: t.id }).catch((x) => x.message));
    c.close();
  }
  console.log(JSON.stringify((await a?.call('state').catch(() => null))?.agents));
  for (const f of ['daemon.log', 'pty-host.log'])
    if (fs.existsSync(path.join(data, f))) console.log(f, fs.readFileSync(path.join(data, f), 'utf8').slice(0, 1500));
  process.exitCode = 1;
} finally {
  await a?.call('shutdown', { stopAgents: true }).catch(() => {});
  await Promise.race([a?.app.close().catch(() => {}), sleep(4000)]);
  await sleep(1200);
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (e) {
    console.log(`could not clean up: ${e.message}`);
  }
}
