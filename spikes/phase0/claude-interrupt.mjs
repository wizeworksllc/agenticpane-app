// Test: status and outside answers for Claude Code, through hooks. The CLI is the normal one, in a terminal.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { Client, startHost, CLAUDE, HERE, sleep } from './client.mjs';
const cwd = process.argv[2], T0 = Date.now(), t = () => ((Date.now() - T0) / 1000).toFixed(1) + 's';
const token = crypto.randomBytes(24).toString('hex'); let transcript; let status = 'starting'; const seen = [], asks = [];
const set = (s, why) => { if (s !== status) { status = s; seen.push(s); console.log(t(), 'STATUS', s, `(${why})`); } };
const srv = http.createServer((q, r) => {
  if (q.headers.authorization !== `Bearer ${token}`) { console.log(t(), 'REFUSED a call without the token'); r.writeHead(401).end(); return; }
  let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
    const e = JSON.parse(b), h = e.hook_event_name; transcript = e.transcript_path; const none = () => r.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    if (h === 'PermissionRequest') { const a = { e, at: Date.now(), dropped: false, done: false, answer: (d) => { a.done = true; r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ hookSpecificOutput: { hookEventName: h, decision: d } })); } };
      r.on('close', () => { if (!a.done) { a.dropped = true; console.log(t(), 'the CLI closed the open question itself'); } }); asks.push(a); set('needs you', `${e.tool_name}`); return; }
    if (h === 'Stop') set('done', h); else if (h === 'Notification') console.log(t(), 'note', e.notification_type); else if (h !== 'SessionStart') set('working', h + (e.tool_name ? ' ' + e.tool_name : '')); else set('ready', h);
    none(); }); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${srv.address().port}/hook`;
const hook = (timeout) => [{ hooks: [{ type: 'http', url, timeout, headers: { Authorization: 'Bearer $AGENTICPANE_TOKEN' }, allowedEnvVars: ['AGENTICPANE_TOKEN'] }] }];
const settings = path.join(HERE, 'out', 'claude3-settings.json');
fs.writeFileSync(settings, JSON.stringify({ hooks: { ...Object.fromEntries(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Notification', 'Stop'].map((k) => [k, hook(10)])), PermissionRequest: hook(86400) } }));
startHost('claude3'); const c = await Client.open('claude3'); const results = {};
const say = async (s) => { await c.op('write', { id: 'a', data: s }); await sleep(400); await c.op('write', { id: 'a', data: '\r' }); };
const wait = async (f, what, ms = 25000) => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('never happened: ' + what + '\n' + (await c.op('screen', { id: 'a' })).text); await sleep(50); } };
const screen = async () => (await c.op('screen', { id: 'a' })).text;
try {
  await c.op('create', { id: 'a', file: CLAUDE, cwd, args: ['--model', 'haiku', '--permission-mode', 'manual', '--settings', settings], env: { AGENTICPANE_TOKEN: token } });
  await sleep(4000); if (/Trust this folder/.test(await screen())) { await c.op('write', { id: 'a', data: '\x1b[B' }); await sleep(300); await c.op('write', { id: 'a', data: '\r' }); }
  await c.until('a', /for shortcuts|manual mode/, 20000); results.startEventArrives = seen.includes('ready'); set('ready', 'screen'); await sleep(800);
  const ask = async (file) => { const n = asks.length; fs.rmSync(path.join(cwd, file), { force: true }); await say(`Use the Write tool to create the file ${file} with the text hello. Do nothing else. If I refuse, just stop.`); await wait(() => asks.length > n, 'question for ' + file); await sleep(2500); return asks.at(-1); };

  let file = null; const marks = []; await c.op('attach', { id: 'a' }); c.on('title', (m) => marks.push([m.at, m.title]));
  await say('Count slowly from 1 to 400 in words, one per line. Do not use tools.'); await wait(() => status === 'working', 'working'); await sleep(3500); const at = Date.now(); results.titlesWhileWriting = [...new Set(marks.map((m) => m[1]))].slice(0, 6);
  await c.op('write', { id: 'a', data: '\x1b' }); let fileAt = null; for (let k = 0; k < 60 && !fileAt; k++) { await sleep(50); const x = fs.readFileSync(transcript, 'utf8').split('\n').slice(-6).join('\n'); if (/\[Request interrupted by user/.test(x)) fileAt = Date.now(); }
  await sleep(1500); results.titlesAfterEscape = marks.filter((m) => m[0] >= at).map((m) => [m[0] - at, m[1]]).slice(0, 6); results.transcriptSaysInterruptedAfterMs = fileAt && fileAt - at;
} catch (e) { results.error = e.message; } finally { console.log(seen.join(' > ')); console.log(results); await c.op('quit').catch(() => {}); c.close(); srv.closeAllConnections(); srv.close(); }
