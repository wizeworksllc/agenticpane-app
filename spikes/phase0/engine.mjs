// Which terminal engine loses lines when the size changes, and which one flashes a window when a terminal closes?
import { Client, startHost, HERE, sleep } from './client.mjs'; import path from 'node:path'; import fs from 'node:fs'; import { spawn } from 'node:child_process';
const flash = path.join(HERE, 'out/flash-engine.txt'); fs.rmSync(flash, { force: true }); const w = spawn('pwsh', ['-NoProfile', '-File', path.join(HERE, 'flash.ps1'), '-Out', flash, '-Seconds', '60'], { windowsHide: true, stdio: 'ignore' }); while (!fs.existsSync(flash)) await sleep(100); await sleep(300);
const now = () => new Date().toISOString().slice(11, 23);
for (const [name, old] of [['built into Windows', '1'], ['newer, shipped with the app', '0']]) {
  const tag = 'eng' + old; startHost(tag, process.execPath, { ...process.env, AP_OLD_CONPTY: old, AP_RAW: '1' }); const c = await Client.open(tag); const ids = ['noise1', 'noise2', 'noise3']; for (const id of ids) await c.op('create', { id, file: process.execPath, args: [path.join(HERE, 'noise.mjs')], cwd: HERE, cols: 80, rows: 24 });
  await sleep(800); for (let i = 0; i < 60; i++) { const [cols, rows] = [[77, 24], [56, 18], [92, 28]][i % 3]; for (const id of ids.slice(0, 2)) await c.op('resize', { id, cols, rows }); await sleep(120); }
  for (const id of ids) await c.op('write', { id, data: 'q' }); await sleep(500); console.log(name); for (const id of ids) console.log('  ', id === 'noise3' ? 'no size changes ' : '60 size changes ', JSON.stringify(await c.op('missing', { id })));
  console.log('  ', now(), 'close one terminal'); await c.op('kill', { id: 'noise1' }); await sleep(1500); console.log('  ', now(), 'quit'); await c.op('quit').catch(() => {}); c.close(); await sleep(1500);
}
w.kill(); console.log(fs.readFileSync(flash, 'utf8'));
