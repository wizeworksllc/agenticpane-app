/**
 * The app as the system starts it at login: with `--background`. It opens no window, starts the background programs
 * and ends. They go on alone. Usage: pnpm build && node test/background.mjs [path of a packaged app]
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, pipePath, readOrMakeSecret } from '../../../packages/wire/src/index.ts';
import { keepLinks } from './keep-links.mjs';

keepLinks();
const desktop = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const packaged = process.argv[2];
const exe = packaged ?? createRequire(import.meta.url)('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-bg-'));
const data = path.join(root, 'data');
const env = { ...process.env, AGENTICPANE_DATA: data, AGENTICPANE_USAGE_HOME: root };
delete env.ELECTRON_RUN_AS_NODE;

const t = Date.now();
const app = spawn(exe, [...(packaged ? [] : [desktop]), '--background'], { env, stdio: 'ignore' });
let failed = 0;
let c;
try {
  const code = await new Promise((ok, no) => {
    app.on('error', no);
    app.on('exit', ok);
    setTimeout(() => no(new Error('the app did not end by itself')), 50_000).unref();
  });
  assert.equal(code, 0, 'the app ends well');
  console.log(`ok  the app ended by itself (${Date.now() - t} ms)`);
  await new Promise((r) => setTimeout(r, 1500));
  c = await Client.connect(pipePath(data, 'daemon'), readOrMakeSecret(data));
  const s = await c.call('state');
  assert.ok(s.version, 'the daemon answers');
  assert.equal((await c.call('remote.status')).awake.on, false, 'it may sleep until the person says no');
  console.log('ok  the background programs go on alone');
} catch (e) {
  failed = 1;
  console.error(e);
  app.kill();
} finally {
  await c?.call('shutdown', { stopAgents: true }).catch(() => {});
  c?.close();
  await new Promise((r) => setTimeout(r, 1000));
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
process.exit(failed);
