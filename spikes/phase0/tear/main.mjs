// A tiny desktop app: windows are only views. The terminals live in the host.
//   electron tear/main.mjs first|again <tag> <project A> <project B>
import { app, BrowserWindow, ipcMain, screen } from 'electron'; import path from 'node:path'; import fs from 'node:fs';
import { Client, startHost, HERE, sleep, CLAUDE, CODEX } from '../client.mjs';
const args = process.argv.slice(process.argv.findIndex((a) => a.endsWith('main.mjs')) + 1), [mode, tag, projA, projB] = args; const MOVES = +(process.env.MOVES ?? 50);
app.setPath('userData', path.join(HERE, 'out', 'electron-' + tag)); app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const out = { mode, moves: 0, slowestMoveMs: 0, moveMs: [], problems: [] }; const IDS = ['claude', 'codex', 'noise1', 'noise2']; const wins = new Map();
async function makeWindow(x, y, w, h) {
  const win = new BrowserWindow({ x, y, width: w, height: h, show: false, webPreferences: { preload: path.join(HERE, 'tear/preload.cjs'), backgroundThrottling: false } });
  const c = await Client.open(tag); for (const ev of ['snapshot', 'data', 'exit']) c.on(ev, (m) => win.isDestroyed() || win.webContents.send('ev', m));
  const wcid = win.webContents.id; wins.set(wcid, { win, c, ws: null }); win.on('closed', () => { c.close(); wins.delete(wcid); });
  const ready = new Promise((r) => ipcMain.on('ready', function f(e) { if (e.sender.id === wcid) { ipcMain.off('ready', f); r(); } })); win.webContents.on('render-process-gone', (_, d) => out.problems.push('view crashed: ' + d.reason));
  await win.loadFile(path.join(HERE, 'tear/page.html')); await ready; win.showInactive(); return wins.get(wcid);
}
ipcMain.handle('op', (e, op, a) => wins.get(e.sender.id)?.c.op(op, a).catch((x) => { if (!/closed/.test(x.message)) out.problems.push(op + ': ' + x.message); }));
const read = (w, id) => w.win.webContents.executeJavaScript(`read(${JSON.stringify(id)})`);
const show = async (w, ws) => { w.ws = ws; w.win.webContents.send('ev', { ev: 'show', ws, ids: IDS }); for (let i = 0; i < 400; i++) { if (await w.win.webContents.executeJavaScript(`T.size===${IDS.length} && [...T.values()].every(t=>t.seq!==null)`)) return; await sleep(10); } throw new Error('view did not fill'); };
const hide = async (w) => { w.ws = null; for (const id of IDS) await w.c.op('detach', { id }); w.win.webContents.send('ev', { ev: 'hide' }); };
let onDrop = null; ipcMain.on('dropped', (e, ws, x, y) => onDrop?.(ws, x, y));
// A real drag through the page's own mouse handling: press the tab, move out of the window, let go.
const drag = async (w, dx, dy) => { const got = new Promise((r, no) => { onDrop = (ws, x, y) => r({ ws, x, y }); setTimeout(() => no(new Error('drag did nothing')), 3000); }); const s = (type, x, y, o = {}) => w.win.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1, ...o }); s('mouseMove', 30, 14); s('mouseDown', 30, 14); for (const k of [0.3, 0.7, 1]) { s('mouseMove', Math.round(30 + dx * k), Math.round(14 + dy * k), { modifiers: ['leftButtonDown'] }); await sleep(8); } s('mouseUp', 30 + dx, 14 + dy); return got; };
const same = async (w, when) => { for (const id of IDS) { let ok = false, a, b; for (let k = 0; k < 25 && !ok; k++) { b = await host.op('screen', { id }); a = await read(w, id); const z = (x) => x.replace(/[ ]+$/gm, ''); ok = a.seq === b.seq && z(a.screen) === z(b.text); if (!ok) await sleep(80); } if (!ok) { out.problems.push(`${when}: ${id} view is different from the host (seq ${a.seq}/${b.seq})`); fs.writeFileSync(path.join(HERE, 'out', `diff-${id}.txt`), a.screen + '\n=======\n' + b.text); } } };
let host;
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const D = screen.getAllDisplays(), A = D[0].workArea, B = (D[1] ?? D[0]).workArea; out.screens = D.map((d) => `${d.size.width}x${d.size.height}@${d.scaleFactor}`);
  if (mode === 'first') out.hostPid = startHost(tag, process.execPath, { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, 60);
  host = await Client.open(tag);
  if (mode === 'first') {
    const luna = ['-c', 'model="gpt-6-luna"', '-c', 'model_reasoning_effort="low"', '-c', `projects={'${projB.toLowerCase()}'={trust_level="trusted"},'${projB}'={trust_level="trusted"}}`];
    await host.op('create', { id: 'claude', file: CLAUDE, args: ['--model', 'haiku', '--permission-mode', 'manual'], cwd: projA, cols: 80, rows: 24 }); await host.op('create', { id: 'codex', file: CODEX, args: luna, cwd: projB, cols: 80, rows: 24 });
    for (const n of ['noise1', 'noise2']) await host.op('create', { id: n, file: process.env.NODE_EXE, args: [path.join(HERE, 'noise.mjs')], cwd: HERE, cols: 80, rows: 24 });
    await host.until('claude', /for shortcuts|manual mode/, 20000); await host.until('codex', /for shortcuts|Ask Codex/, 20000); await sleep(1500);
    for (const id of ['claude', 'codex']) { await host.op('write', { id, data: 'Count from 1 to 600 in words, one per line. Do not use tools.' }); await sleep(500); await host.op('write', { id, data: '\r' }); }
  }
  const main = await makeWindow(A.x + 60, A.y + 60, 1100, 720); await show(main, 'agenticpane'); await sleep(300);
  const nums = { noise1: new Set(), noise2: new Set() }; const collect = async (w) => { for (const id of ['noise1', 'noise2']) { const r = await read(w, id); if (r.gaps) out.problems.push(`${id}: ${r.gaps} gaps`); for (const n of r.nums) nums[id].add(n); } };
  if (mode === 'first') {
    out.pids = Object.fromEntries((await host.op('list')).map((t) => [t.id, t.pid]));
    for (let i = 0; i < MOVES; i++) { // one move = out to its own window, then back
      const t0 = Date.now(); await collect(main); const d = await drag(main, 1300, 300); await hide(main);
      const size = [[1100, 720], [820, 560], [1300, 800]][i % 3]; const torn = await makeWindow(B.x + 120 + (i % 5) * 20, B.y + 90, ...size); await show(torn, d.ws); const t1 = Date.now(); out.moveMs.push(t1 - t0);
      if (i % 10 === 0) await sleep(250); await collect(torn); await drag(torn, -300, 200); const p = new Promise((r) => torn.win.once('closed', r)); torn.win.close(); await p; await show(main, d.ws); out.moves++;
      out.moveMs.push(Date.now() - t1); await sleep(60);
    }
    await collect(main); for (const n of ['noise1', 'noise2']) await host.op('write', { id: n, data: 'q' }); await sleep(400); await collect(main);
    for (const id of ['noise1', 'noise2']) { const s = nums[id], max = Math.max(...s), miss = []; for (let k = 1; k <= max; k++) if (!s.has(k)) miss.push(k); out[id] = { lines: max, neverShown: miss.length, first: miss.slice(0, 6), engineNeverSent: (await host.op('missing', { id })).missing }; }
    for (const id of ['claude', 'codex']) out[id + 'Status'] = (await host.op('list')).find((t) => t.id === id).title;
  }
  // stop the two real CLIs, so that the screens stand still, then compare what we show with what the host has
  for (const id of ['claude', 'codex']) await host.op('write', { id, data: '\x1b' }); await sleep(1800); await same(main, mode);
  const img = await main.win.webContents.capturePage(); fs.writeFileSync(path.join(HERE, 'out', `tear-${mode}.png`), img.toPNG());
  out.moveMs.sort((a, b) => a - b); out.slowestMoveMs = out.moveMs.at(-1); out.middleMoveMs = out.moveMs[out.moveMs.length >> 1]; delete out.moveMs; out.now = Object.fromEntries((await host.op('list')).map((t) => [t.id, [t.pid, t.exit]]));
}).catch((e) => out.problems.push(e.stack)).finally(async () => { fs.writeFileSync(path.join(HERE, 'out', `tear-${mode}.json`), JSON.stringify(out, null, 1)); if (mode === 'first') { console.log('WAITING TO BE KILLED'); setTimeout(() => app.exit(3), 20000); } else { await host?.op('quit').catch(() => {}); app.exit(0); } });
