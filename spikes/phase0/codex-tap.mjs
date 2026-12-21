// A listener between the Codex screen and its server: prints sizes and names of messages, and who hangs up.
import { Client, startHost, CODEX, HERE, sleep } from './client.mjs'; import path from 'node:path'; import { spawn } from 'node:child_process'; import WebSocket, { WebSocketServer } from 'ws';
const cwd = path.resolve(process.argv[2]), port = 48900 + 2 * Math.floor(Math.random() * 90); const T = Date.now(), t = () => String(Date.now() - T).padStart(6);
const srv = spawn(CODEX, ['app-server', '--listen', `ws://127.0.0.1:${port}`, '-c', 'model="gpt-6-luna"'], { cwd, windowsHide: true, stdio: 'ignore' }); await sleep(2500);
const wss = new WebSocketServer({ port: port + 1, host: '127.0.0.1', perMessageDeflate: false });
wss.on('connection', (a) => { const b = new WebSocket(`ws://127.0.0.1:${port}`, { perMessageDeflate: false, maxPayload: 0 }); const q = []; b.on('open', () => { for (const m of q) b.send(m); q.length = 0; });
  const show = (who, d) => { const s = d.toString(); let m = {}; try { m = JSON.parse(s); } catch {} if (m.method === undefined && s.length > 2e6) console.log('BIG', (s.length / 1e6).toFixed(1) + ' MB'); console.log(t(), who, s.length, m.method ?? (m.error ? 'ERROR ' + JSON.stringify(m.error).slice(0, 200) : 'reply'), String(m.id ?? '').slice(0, 34)); };
  a.on('message', (d) => { show('screen>', d); b.readyState === 1 ? b.send(d.toString()) : q.push(d.toString()); }); b.on('message', (d) => { show('server>', d); a.readyState === 1 && a.send(d.toString()); });
  a.on('close', (c, r) => { console.log(t(), 'SCREEN CLOSED', c, String(r)); b.close(); }); b.on('close', (c, r) => { console.log(t(), 'server closed', c, String(r)); a.close(); }); a.on('error', (e) => console.log('a', e.message)); });
startHost('tap'); const c = await Client.open('tap');
try { await c.op('create', { id: 'x', file: CODEX, cwd, args: ['-c', 'model="gpt-6-luna"', '--remote', `ws://127.0.0.1:${port + 1}`] }); await sleep(8000); console.log((await c.op('screen', { id: 'x' })).text.split('\n').filter((l) => l.trim()).slice(6).join('\n')); }
finally { await c.op('quit').catch(() => {}); c.close(); srv.kill(); setTimeout(() => process.exit(), 300); }
