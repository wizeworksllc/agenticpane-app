// Runs the desktop app, kills it hard, checks the agents, starts it again.
import { spawn, execFileSync } from 'node:child_process'; import path from 'node:path'; import fs from 'node:fs'; import { createRequire } from 'node:module'; import { HERE, sleep } from './client.mjs';
const [, , A, B] = process.argv; const electron = createRequire(import.meta.url)('electron'); const tag = 'tear'; const env = { ...process.env, AP_RUN: String(process.pid), NODE_EXE: process.execPath, AP_RAW: '1' }; delete env.ELECTRON_RUN_AS_NODE;
const flash = path.join(HERE, 'out/flash.txt'); fs.rmSync(flash, { force: true }); for (const f of ['tear-first.json', 'tear-again.json']) fs.rmSync(path.join(HERE, 'out', f), { force: true });
const w = spawn('pwsh', ['-NoProfile', '-File', path.join(HERE, 'flash.ps1'), '-Out', flash, '-Seconds', '110'], { windowsHide: true, stdio: 'ignore' }); while (!fs.existsSync(flash)) await sleep(100); await sleep(300);
const mark = (s) => console.log(new Date().toISOString().slice(11, 23), s);
const run = (m) => spawn(electron, [path.join(HERE, 'tear/main.mjs'), m, tag, path.resolve(A), path.resolve(B)], { env, stdio: ['ignore', 'pipe', 'pipe'], cwd: HERE });
const alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } }; const load = (m) => JSON.parse(fs.readFileSync(path.join(HERE, 'out', `tear-${m}.json`)));
mark('start app'); const a = run('first'); let log = ''; a.stderr.on('data', (d) => (log += d)); await new Promise((r) => { a.stdout.on('data', (d) => String(d).includes('WAITING') && r()); a.on('exit', r); });
mark('first part done, kill'); const one = load('first'); console.log(one); if (a.exitCode === null) { process.kill(a.pid, 'SIGKILL'); await new Promise((r) => a.once('exit', r)); }
await sleep(3000); console.log('app killed. still alive:', Object.fromEntries(Object.entries(one.pids ?? {}).map(([k, p]) => [k, alive(p)])));
mark('start again'); const b = run('again'); b.stderr.on('data', (d) => (log += d)); await new Promise((r) => b.on('exit', r)); const two = load('again'); console.log(two); console.log('same programs after restart:', Object.entries(one.pids ?? {}).every(([k, p]) => two.now?.[k]?.[0] === p && !two.now[k][1]));
mark('app quit, host quit'); await sleep(1500); console.log('left running after quit:', Object.values(one.pids ?? {}).filter(alive)); w.kill(); console.log('console windows seen:\n' + fs.readFileSync(flash, 'utf8')); if (log.trim()) console.log('electron said:', log.slice(0, 1500));
