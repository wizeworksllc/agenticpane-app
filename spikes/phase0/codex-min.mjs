// Smallest case: server + Codex screen, no second client. Does the screen stay connected?
import { Client, startHost, CODEX, HERE, sleep } from './client.mjs'; import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process';
const cwd = path.resolve(process.argv[2]), mode = process.argv[3], port = 48000 + Math.floor(Math.random() * 900); const tag = 'cmin-' + mode; const log = fs.openSync(path.join(HERE, 'out', tag + '.log'), 'w');
const trust = ['-c', `projects={'${cwd.toLowerCase()}'={trust_level="trusted"},'${cwd}'={trust_level="trusted"}}`]; const extra = process.argv.slice(4); const onServer = mode !== 'plain' ? trust : [];
const srv = spawn(CODEX, ['app-server', ...onServer, ...extra, '--listen', `ws://127.0.0.1:${port}`], { cwd, windowsHide: true, env: { ...process.env, RUST_LOG: 'info' }, stdio: ['ignore', log, log] }); await sleep(2500);
startHost(tag); const c = await Client.open(tag);
try { await c.op('create', { id: 'x', file: CODEX, cwd, args: [...(mode === "both" ? trust : []), ...extra, '--remote', `ws://127.0.0.1:${port}`] }); await sleep(9000); console.log(`--- ${mode}\n` + (await c.op('screen', { id: 'x' })).text.split('\n').filter((l) => l.trim()).join('\n')); }
finally { await c.op('quit').catch(() => {}); c.close(); srv.kill(); setTimeout(() => process.exit(), 300); }
