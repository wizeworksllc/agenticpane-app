// Test: status and outside answers for Claude Code, through hooks. The CLI is the normal one, in a terminal.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { Client, startHost, CLAUDE, HERE, sleep } from './client.mjs';
const cwd = process.argv[2], T0 = Date.now(), t = () => ((Date.now() - T0) / 1000).toFixed(1) + 's';
const token = crypto.randomBytes(24).toString('hex'); let status = 'starting'; const seen = [], asks = [];
const set = (s, why) => { if (s !== status) { status = s; seen.push(s); console.log(t(), 'STATUS', s, `(${why})`); } };
const srv = http.createServer((q, r) => {
  if (q.headers.authorization !== `Bearer ${token}`) { console.log(t(), 'REFUSED a call without the token'); r.writeHead(401).end(); return; }
  let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
    const e = JSON.parse(b), h = e.hook_event_name; const none = () => r.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    if (h === 'PermissionRequest') { const a = { e, at: Date.now(), dropped: false, done: false, answer: (d) => { a.done = true; r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ hookSpecificOutput: { hookEventName: h, decision: d } })); } };
      r.on('close', () => { if (!a.done) { a.dropped = true; console.log(t(), 'the CLI closed the open question itself'); } }); asks.push(a); set('needs you', `${e.tool_name}`); return; }
    if (h === 'Stop') set('done', h); else if (h === 'Notification') console.log(t(), 'note', e.notification_type); else if (h !== 'SessionStart') set('working', h + (e.tool_name ? ' ' + e.tool_name : '')); else set('ready', h);
    none(); }); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${srv.address().port}/hook`;
const hook = (timeout) => [{ hooks: [{ type: 'http', url, timeout, headers: { Authorization: 'Bearer $AGENTICPANE_TOKEN' }, allowedEnvVars: ['AGENTICPANE_TOKEN'] }] }];
const settings = path.join(HERE, 'out', 'claude-settings.json');
fs.writeFileSync(settings, JSON.stringify({ hooks: { ...Object.fromEntries(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Notification', 'Stop'].map((k) => [k, hook(10)])), PermissionRequest: hook(86400) } }));
startHost('claude'); const c = await Client.open('claude'); const results = {};
const say = async (s) => { await c.op('write', { id: 'a', data: s }); await sleep(400); await c.op('write', { id: 'a', data: '\r' }); };
const wait = async (f, what, ms = 25000) => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('never happened: ' + what + '\n' + (await c.op('screen', { id: 'a' })).text); await sleep(50); } };
const screen = async () => (await c.op('screen', { id: 'a' })).text;
try {
  await c.op('create', { id: 'a', file: CLAUDE, cwd, args: ['--model', 'haiku', '--permission-mode', 'manual', '--settings', settings], env: { AGENTICPANE_TOKEN: token } });
  await sleep(4000); if (/Trust this folder/.test(await screen())) { await c.op('write', { id: 'a', data: '\x1b[B' }); await sleep(300); await c.op('write', { id: 'a', data: '\r' }); }
  await c.until('a', /for shortcuts|manual mode/, 20000); results.startEventArrives = seen.includes('ready'); set('ready', 'screen'); await sleep(800);
  const ask = async (file) => { const n = asks.length; fs.rmSync(path.join(cwd, file), { force: true }); await say(`Use the Write tool to create the file ${file} with the text hello. Do nothing else. If I refuse, just stop.`); await wait(() => asks.length > n, 'question for ' + file); await sleep(2500); return asks.at(-1); };

  let a = await ask('one.txt'); let s = await screen(); results.dialogShowsWhileWeHold = /one\.txt/.test(s) && /Yes/.test(s); console.log('--- screen while the question is open\n' + s.split('\n').filter((l) => l.trim()).slice(-14).join('\n'));
  console.log(t(), 'answer YES from outside'); a.answer({ behavior: 'allow' }); await wait(() => status === 'done', 'done'); await sleep(500);
  results.outsideYesWorks = fs.existsSync(path.join(cwd, 'one.txt')); results.dialogGoneAfterOutsideYes = !/Do you want|❯ 1\. Yes/.test((await screen()).split('\n').slice(-14).join('\n'));

  a = await ask('two.txt'); console.log(t(), 'answer NO from outside'); a.answer({ behavior: 'deny', message: 'The user said no from the phone.' }); await wait(() => status !== 'needs you', 'status moves on'); await wait(() => status === 'done', 'done'); results.outsideNoWorks = !fs.existsSync(path.join(cwd, 'two.txt'));

  if (results.dialogShowsWhileWeHold) { a = await ask('three.txt'); console.log(t(), 'answer YES in the terminal'); await c.op('write', { id: 'a', data: '\r' }); await wait(() => status === 'done', 'done after terminal answer'); await sleep(500); results.terminalYesWorks = fs.existsSync(path.join(cwd, 'three.txt')); results.cliDropsOurQuestion = a.dropped; }
} catch (e) { results.error = e.message; } finally { console.log(seen.join(' > ')); console.log(results); await c.op('quit').catch(() => {}); c.close(); srv.closeAllConnections(); srv.close(); }
