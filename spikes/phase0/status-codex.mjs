// Test: status and outside answers for Codex. The normal Codex screen runs in a terminal and talks to a local
// `codex app-server`. Our program is a second client of the same server.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import net from 'node:net'; import { spawn } from 'node:child_process'; import WebSocket, { WebSocketServer } from 'ws';
import { Client, startHost, CODEX, HERE, sleep } from './client.mjs';
const cwd = path.resolve(process.argv[2]), T0 = Date.now(), t = () => ((Date.now() - T0) / 1000).toFixed(1) + 's'; const results = {};
const token = crypto.randomBytes(24).toString('hex'); const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const log = fs.openSync(path.join(HERE, 'out', 'codex-server.log'), 'w');
const trust = ['-c', 'model="gpt-6-luna"', '-c', 'model_reasoning_effort="low"', '-c', `projects={'${cwd.toLowerCase()}'={trust_level="trusted"},'${cwd}'={trust_level="trusted"}}`];
const srv = spawn(CODEX, ['app-server', ...trust, '--listen', `ws://127.0.0.1:${port}`, '--ws-auth', 'capability-token', '--ws-token-sha256', crypto.createHash('sha256').update(token).digest('hex')], { cwd, windowsHide: true, stdio: ['ignore', log, log] });
let status = 'starting', thread = null; const seen = [], asks = [], pend = new Map(); let n = 0, ws;
const set = (s, why) => { if (s !== status) { status = s; seen.push(s); console.log(t(), 'STATUS', s, `(${why})`); } };
const open = (tok) => new Promise((ok, no) => { const w = new WebSocket(`ws://127.0.0.1:${port}`, { headers: tok ? { authorization: `Bearer ${tok}` } : {}, perMessageDeflate: false }); w.once('open', () => ok(w)); w.once('error', no); });
const rpc = (method, params) => new Promise((ok, no) => { const id = ++n; pend.set(id, { ok, no }); ws.send(JSON.stringify({ id, method, params })); });
const front = new WebSocketServer({ port: 0, host: '127.0.0.1', perMessageDeflate: false, verifyClient: ({ req }) => req.headers.authorization === `Bearer ${token}` }); await new Promise((r) => front.on('listening', r)); results.repliesCut = 0;
front.on('connection', (a) => { const b = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { authorization: `Bearer ${token}` }, perMessageDeflate: false, maxPayload: 0 }), q = [], names = new Map(); b.on('open', () => { for (const m of q.splice(0)) b.send(m); });
  a.on('message', (d) => { const x = d.toString(), m = JSON.parse(x); if (m.id != null && m.method) names.set(m.id, m.method); b.readyState === 1 ? b.send(x) : q.push(x); });
  b.on('message', (d) => { let x = d.toString(); if (d.length > 8e6) { const id = /"id":\s*("[^"]+"|\d+)/.exec(x.slice(0, 300) + x.slice(-300))?.[1]; const what = names.get(id && JSON.parse(id)); console.log(t(), 'cut a reply of', Math.round(d.length / 1e6), 'MB to', what); results.repliesCut++; x = `{"id":${id},"error":{"code":-32000,"message":"reply too large"}}`; } a.readyState === 1 && a.send(x); });
  a.on('close', () => b.close()); b.on('close', () => a.close()); b.on('error', () => a.close()); });
startHost('codex'); const c = await Client.open('codex'); const screen = async () => (await c.op('screen', { id: 'x' })).text;
const wait = async (f, what, ms = 30000) => { const end = Date.now() + ms; while (!(await f())) { if (Date.now() > end) throw new Error('never happened: ' + what + '\n' + (await screen().catch(() => ''))); await sleep(80); } };
const say = async (s) => { await c.op('write', { id: 'x', data: s }); await sleep(500); await c.op('write', { id: 'x', data: '\r' }); };
try {
  for (let i = 0; ; i++) try { ws = await open(token); break; } catch (e) { if (i > 60) throw e; await sleep(200); }
  results.noTokenIsRefused = await open(null).then((w) => (w.close(), false), () => true);
  ws.on('message', (d) => { const m = JSON.parse(d);
    if (m.id != null && !m.method) { const p = pend.get(m.id); pend.delete(m.id); return m.error ? p.no(new Error(JSON.stringify(m.error))) : p.ok(m.result); }
    if (m.id != null) { console.log(t(), 'QUESTION', m.method, JSON.stringify(m.params.command ?? m.params.reason ?? '').slice(0, 160)); asks.push({ m, resolved: false, answer: (r) => ws.send(JSON.stringify({ id: m.id, result: r })) }); return; }
    if (m.method === 'thread/started') { thread ??= m.params.thread.id; }
    if (m.method === 'serverRequest/resolved') { const a = asks.find((x) => x.m.id === m.params.requestId); if (a) a.resolved = true; }
    if (m.method === 'thread/status/changed' && (!thread || m.params.threadId === thread)) { const s = m.params.status; set(s.type === 'active' ? (s.activeFlags.length ? 'needs you' : 'working') : s.type === 'idle' ? 'done' : s.type, JSON.stringify(s)); } });
  await rpc('initialize', { clientInfo: { name: 'agenticpane_phase0', title: 'AgenticPane test', version: '0.0.0' }, capabilities: null }); ws.send(JSON.stringify({ method: 'initialized' }));
  await c.op('create', { id: 'x', file: CODEX, cwd, args: [...trust, '-a', 'on-request', '-s', 'read-only', '--remote', `ws://127.0.0.1:${front.address().port}`, '--remote-auth-token-env', 'AGENTICPANE_TOKEN'], env: { AGENTICPANE_TOKEN: token } });
  await sleep(5000); let s = await screen(); if (/Trust this folder/.test(s)) { console.log('trust question shown'); await c.op('write', { id: 'x', data: '\r' }); await sleep(3000); }
  console.log('--- first screen\n' + (await screen()).split('\n').filter((l) => l.trim()).slice(0, 24).join('\n'));
  const ask = async (file) => { const k = asks.length; await say(`Run exactly this one shell command and nothing else: node -e "require('fs').writeFileSync('${file}','hello')"  If I refuse, just stop.`);
    await wait(async () => { if (!thread) thread = (await rpc('thread/loaded/list', {})).data[0] ?? null; return !!thread; }, 'the session is visible to us', 20000);
    if (!results.joined) { await wait(() => rpc('thread/resume', { threadId: thread, excludeTurns: true }).then(() => true, (e) => { results.joinRetries = (results.joinRetries ?? 0) + 1; if (!/no rollout/.test(e.message)) throw e; return false; }), 'join', 15000); results.joined = true; console.log(t(), 'joined the running session'); }
    await wait(() => asks.length > k, 'question for ' + file); await sleep(2000); return asks.at(-1); };
  let a = await ask('c-one.txt'); s = await screen(); console.log('--- screen while the question is open\n' + s.split('\n').filter((l) => l.trim()).slice(-14).join('\n')); results.dialogShowsToo = /c-one/.test(s) && /Yes|Allow|approve/i.test(s);
  console.log(t(), 'answer YES from outside'); a.answer({ decision: 'accept' }); await wait(() => status === 'done', 'done'); await sleep(500); results.outsideYesWorks = fs.existsSync(path.join(cwd, 'c-one.txt')); results.dialogGone = !/Yes, proceed|Would you like/i.test((await screen()).split('\n').slice(-12).join('\n'));
  a = await ask('c-three.txt'); console.log(t(), 'answer YES in the terminal'); await c.op('write', { id: 'x', data: 'y' }); await wait(() => status === 'done', 'done'); await sleep(500); results.terminalYesWorks = fs.existsSync(path.join(cwd, 'c-three.txt')); results.weAreToldItIsAnswered = a.resolved;
  a = await ask('c-four.txt'); console.log(t(), 'press Escape on the question'); await c.op('write', { id: 'x', data: '\x1b' }); await sleep(2500); results.afterEscapeOnQuestion = { status, weAreTold: a.resolved };
  await say('Count from 1 to 300 in words, one per line. Do not use tools.'); await wait(() => status === 'working', 'working'); await sleep(3000); results.wasWriting = status; await c.op('write', { id: 'x', data: '\x1b' }); await sleep(2000); results.afterInterruptWhileWriting = status;
  a = await ask('c-two.txt'); console.log(t(), 'answer NO from outside'); a.answer({ decision: 'decline' }); await wait(() => status === 'done', 'done'); results.outsideNoWorks = !fs.existsSync(path.join(cwd, 'c-two.txt'));
} catch (e) { results.error = e.message; } finally { console.log(seen.join(' > ')); console.log(results); await c.op('quit').catch(() => {}); c.close(); ws?.close(); front.close(); srv.kill(); setTimeout(() => process.exit(0), 500); }
