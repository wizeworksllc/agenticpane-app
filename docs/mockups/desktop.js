// AgenticPane desktop mockup. Sample data only: no agent runs here.
// Open with #main, #split, #torn, #drag, #new, #review or #devices to jump to a state.

const icon = (d) => `<svg class="i" viewBox="0 0 16 16" aria-hidden="true">${d}</svg>`;
const I = {
  pc: icon('<rect x="2" y="2.5" width="12" height="8" rx="1"/><path d="M5.5 13.5h5M8 10.5v3"/>'),
  server: icon('<rect x="2.5" y="2.5" width="11" height="4.5" rx="1"/><rect x="2.5" y="9" width="11" height="4.5" rx="1"/><path d="M5 4.75h.01M5 11.25h.01"/>'),
  laptop: icon('<rect x="3" y="3" width="10" height="7" rx="1"/><path d="M1.5 12.5h13"/>'),
  phone: icon('<rect x="4.5" y="1.5" width="7" height="13" rx="1.5"/><path d="M7.5 12.5h1"/>'),
  branch: icon('<circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="5.5" r="1.5"/><path d="M4.5 5v6M11.5 7c0 2.5-4 2-6.5 4"/>'),
  plus: icon('<path d="M8 3v10M3 8h10"/>'),
  back: icon('<path d="M10 3 5 8l5 5"/>'),
  folder: icon('<path d="M2 4.5c0-.6.4-1 1-1h3l1.5 1.5H13c.6 0 1 .4 1 1V12c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1z"/>'),
};
const MARK = '<svg viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round"><circle cx="6" cy="12" r="3.2"/><path d="M9.2 12h5.3M14.5 12l5-5M14.5 12h6M14.5 12l5 5"/></svg>';

const DEV = {
  desk: { name: 'Desk PC', icon: I.pc, os: 'Windows 11', link: 'This computer', state: 'on' },
  linux: { name: 'Linux box', icon: I.server, os: 'Ubuntu 24.04', link: 'Direct, same network', state: 'on' },
  mac: { name: 'MacBook', icon: I.laptop, os: 'macOS', link: 'Asleep, seen 2 h ago', state: 'off' },
  phone: { name: 'Phone', icon: I.phone, os: 'Android', link: 'Relay, encrypted', state: 'on' },
};

const A = {
  a1: { t: 'Fix relay reconnect', by: 'Claude Code', wt: 'fix-relay-reconnect', dev: 'desk', st: 'needs', q: 'Run <span class="mono">pnpm add ws@8</span>?',
    log: '<span class="d">The socket closes after the laptop sleeps, and nothing\nopens it again. I will add a retry with a growing delay.</span>\n\n<span class="c">Edit</span> src/relay/socket.ts   <span class="g">+41</span> <span class="r">-7</span>\n<span class="c">Edit</span> src/relay/backoff.ts  <span class="g">+28</span>\n<span class="c">Edit</span> src/pair/copy.ts      <span class="g">+3</span>\n\nThe new test needs the ws package.' },
  a2: { t: 'Windows terminal host', by: 'Codex', wt: 'conpty-host', dev: 'desk', st: 'working', foot: '6 files changed, port 4310',
    log: '<span class="d">Ran</span> pnpm test pty\n<span class="g">ok</span>   opens a hidden console\n<span class="g">ok</span>   keeps running after the app closes\n<span class="r">fail</span> leaves conhost.exe behind on exit\n\n<span class="d">Reading</span> src/pty/windows.ts\nThe host process id is saved too late. Moving it\nbefore the first write.' },
  a3: { t: 'Load test the event log', by: 'OpenCode', wt: 'event-log-load', dev: 'linux', st: 'working', foot: '2 files changed, port 4320',
    log: '$ node bench/log.mjs --agents 40\n<span class="d">warm up            done</span>\nwrites per second  18,204\nslowest write      11 ms\n<span class="d">pass 2 of 5 ...</span>' },
  a4: { t: 'Pairing screen copy', by: 'Claude Code', wt: 'pairing-copy', dev: 'desk', st: 'done', foot: '3 files changed, tests pass', review: true,
    log: '<span class="c">Edit</span> src/pair/PairScreen.tsx  <span class="g">+22</span> <span class="r">-19</span>\n<span class="c">Edit</span> src/pair/copy.ts         <span class="g">+14</span> <span class="r">-14</span>\n\n<span class="g">12 tests pass</span>\n\nThe screen now says what the phone is allowed to do\nbefore you pair it.' },
  b1: { t: 'Dock panel component', by: 'Claude Code', wt: 'dock-panel', dev: 'desk', st: 'working', foot: '9 files changed, port 4330',
    log: '<span class="c">Edit</span> packages/panels/src/Dock.tsx  <span class="g">+130</span>\n<span class="d">Running</span> pnpm test panels\n<span class="g">ok</span>   drops on the left edge\n<span class="g">ok</span>   drops on the right edge\n<span class="d">...</span>' },
  b2: { t: 'Contrast check for amber', by: 'Codex', wt: 'amber-contrast', dev: 'linux', st: 'needs', q: 'Change the shared token, or add a new one?', no: 'Change it', yes: 'Add new',
    log: 'Amber on the light surface measures 1.9 to 1.\nText needs 4.5 to 1.\n\nI can darken the shared token, but that changes 14\nother components.' },
  c1: { t: 'Search is slow on old notes', by: 'Codex', wt: 'search-index', dev: 'linux', st: 'working', foot: '1 file changed, port 4340',
    log: '<span class="d">Seq Scan on notes  (actual 812 ms)</span>\nNo index covers the tenant and the text together.\n<span class="d">Writing</span> migrations/0042_notes_search.sql' },
};
const W = {
  agenticpane: { name: 'agenticpane', path: 'G:\\code\\agenticpane', agents: ['a1', 'a2', 'a3', 'a4'] },
  silica: { name: 'silicaui', path: 'G:\\code\\silicaui', agents: ['b1', 'b2'] },
  jot: { name: 'jotacular', path: 'G:\\code\\jotacular', agents: ['c1'] },
};
let nextId = 1;
let S;
const pick = { by: 'Claude Code', dev: 'linux', where: 'new' };

function reset() {
  const w = Math.min(innerWidth - 60, 1500), h = Math.min(innerHeight - 74, 880);
  S = { view: null, sheet: null, drag: null, wins: [{ id: 'w0', x: (innerWidth - w) / 2, y: 22, w, h, tabs: ['agenticpane', 'silica', 'jot'], on: 'agenticpane', split: null }] };
}
const needs = (ws) => W[ws].agents.filter((a) => A[a].st === 'needs').length;
const word = { working: 'Working', needs: 'Needs you', done: 'Done', idle: 'Idle' };
const st = (s) => `<span class="st ${s}">${word[s]}</span>`;

function pane(id) {
  const a = A[id], d = S.drag;
  const foot = a.st === 'needs'
    ? `<span class="grow">${a.q}</span><button class="btn" data-act="deny" data-a="${id}">${a.no || 'No'}</button><button class="btn warn" data-act="allow" data-a="${id}">${a.yes || 'Yes'}</button>`
    : `<span class="grow muted">${a.foot || 'No changes yet'}</span>${a.review ? '<button class="btn primary" data-act="review">Review and land</button>' : ''}`;
  return `<section class="pane ${a.st} ${d?.pane === id ? 'lifted' : ''} ${d?.over === id ? 'target' : ''}" data-pane="${id}">
    <header class="phead" data-drag="pane" data-a="${id}"><div class="t"><b>${a.t}</b>${st(a.st)}</div>
    <div class="m"><span>${a.by}</span><span>${I.branch}${a.wt}</span><span>${DEV[a.dev].icon}${DEV[a.dev].name}</span></div></header>
    <div class="termtext mono"><div>${a.log}</div></div><footer class="pfoot">${foot}</footer></section>`;
}
function doc(ws, narrow) {
  const w = W[ws], n = w.agents.length, cols = narrow ? 1 : n > 1 ? 2 : 1;
  return `<article class="doc"><div class="toolbar"><h1>${w.name}</h1><span class="path muted mono">${w.path}</span>
    <button class="btn primary" data-act="new" data-ws="${ws}">${I.plus}New agent</button></div>
    <div class="panes" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${w.agents.map(pane).join('')}</div></article>`;
}
function side(win) {
  const all = Object.keys(W).flatMap((ws) => W[ws].agents.map((a) => [ws, a]));
  const asks = all.filter(([, a]) => A[a].st === 'needs');
  return `<nav class="side" aria-label="Work">
    <div><h2>Needs you</h2>${asks.map(([ws, a]) => `<button class="ask" data-act="goto" data-ws="${ws}"><b>${A[a].t}</b><span class="muted">${W[ws].name}, ${DEV[A[a].dev].name}</span></button>`).join('') || '<div class="row muted">Nothing. Go get a coffee.</div>'}</div>
    <div><h2>Workspaces</h2>${Object.keys(W).map((ws) => `<button class="row ${win.on === ws ? 'on' : ''}" data-act="goto" data-ws="${ws}">${I.folder}<b class="grow">${W[ws].name}</b></button>` +
      W[ws].agents.map((a) => `<button class="row sub" data-act="goto" data-ws="${ws}"><span class="grow">${A[a].t}</span><span class="st ${A[a].st === 'needs' ? 'wait' : A[a].st}" title="${word[A[a].st]}"></span></button>`).join('')).join('')}</div>
    <div class="bottom"><h2>Devices</h2>${Object.values(DEV).map((d) => `<button class="row" data-act="devices">${d.icon}<span class="grow">${d.name}</span><span class="muted">${d.state === 'on' ? 'On' : 'Asleep'}</span></button>`).join('')}</div></nav>`;
}
const L = (n, k, t) => `<div class="ln ${k === '+' ? 'a' : k === '-' ? 'x' : ''}"><span>${n}</span><span>${k}</span><span>${t}</span></div>`;
function review() {
  return `<div class="view"><div class="toolbar"><button class="btn ghost icon" data-act="closeview" aria-label="Back">${I.back}</button><h1>Pairing screen copy</h1><span class="path muted">Claude Code, pairing-copy, 3 files</span>
    <button class="btn">Open in editor</button><button class="btn">Send 1 comment to the agent</button><button class="btn primary" data-act="land">Land on main</button></div>
    <div class="review"><div><h2>Files</h2><button class="row on"><span class="grow mono">PairScreen.tsx</span></button><button class="row"><span class="grow mono">copy.ts</span></button><button class="row"><span class="grow mono">PairScreen.test.tsx</span></button></div>
    <div class="diff mono"><div class="fh">src/pair/PairScreen.tsx</div>
      ${L(18, ' ', 'export function PairScreen({ code, device }) {')}${L(19, ' ', '  return (')}${L(20, '-', '    &lt;Panel title="Connect a device"&gt;')}${L(20, '+', '    &lt;Panel title={`Pair ${device.name}`}&gt;')}${L(21, ' ', '      &lt;Code value={code} /&gt;')}${L(22, '+', '      &lt;RightsList rights={device.rights} /&gt;')}
      <div class="comment"><b>You</b><br>Show "start work" switched off by default.</div>
      ${L(23, '-', '      &lt;p&gt;Success! Your device is linked.&lt;/p&gt;')}${L(23, '+', '      &lt;p&gt;{device.name} can now watch and answer.&lt;/p&gt;')}${L(24, ' ', '    &lt;/Panel&gt;')}${L(25, ' ', '  );')}${L(26, ' ', '}')}</div>
    <div><h2>Before it lands</h2><div class="warnbox"><b>Another agent changed copy.ts</b><br>Fix relay reconnect edits the same lines. Land this one first, then AgenticPane updates the other branch.</div>
      <ul class="checks"><li class="st done">Tests pass (12)</li><li class="st done">Types pass</li><li class="st done">Up to date with main</li><li class="st idle">Preview not opened yet</li></ul>
      <h2>After it lands</h2><ul class="checks"><li>Delete the worktree (1.2 GB)</li><li>Delete the branch</li><li>Stop port 4300</li></ul></div></div></div>`;
}
function devices() {
  const right = { desk: 'Everything', linux: 'Watch, answer, start work', mac: 'Watch, answer, start work', phone: 'Watch, answer, start work' };
  const run = { desk: '4 agents', linux: '3 agents', mac: 'None', phone: 'Does not run agents' };
  let bits = ''; for (let y = 0; y < 21; y++) for (let x = 0; x < 21; x++) {
    const eye = (a, b) => x >= a && x < a + 7 && y >= b && y < b + 7;
    const ring = (a, b) => { const p = Math.max(Math.abs(x - a - 3), Math.abs(y - b - 3)); return p === 3 || p < 2; };
    const f = eye(0, 0) ? ring(0, 0) : eye(14, 0) ? ring(14, 0) : eye(0, 14) ? ring(0, 14) : (x * 7 + y * 13 + x * y * 3) % 5 < 2;
    if (f) bits += `<rect x="${x}" y="${y}" width="1.02" height="1.02"/>`; }
  return `<div class="view"><div class="toolbar"><button class="btn ghost icon" data-act="closeview" aria-label="Back">${I.back}</button><h1>Devices</h1><span class="path"></span></div>
    <div class="dev"><table><thead><tr><th>Device</th><th>Connection</th><th>Running</th><th>What it may do to this computer</th></tr></thead><tbody>
    ${Object.entries(DEV).map(([k, d]) => `<tr><td><b>${d.icon}${d.name}</b><span class="muted">${d.os}</span></td><td>${d.link}</td><td>${run[k]}</td><td>${k === 'desk' ? right[k] : `<button class="btn">${right[k]}</button>`}</td></tr>`).join('')}</tbody></table>
    <aside class="pair"><h2>Add a device</h2><p class="muted" style="margin:0 0 12px">Install AgenticPane on it. Then scan this, or type the code.</p><div class="qr"><svg viewBox="0 0 21 21" fill="#111" shape-rendering="crispEdges">${bits}</svg></div><div class="code mono">7F3K-92QD</div><p class="muted" style="margin:0">Works once, for 5 minutes. A new device can only watch until you give it more.</p></aside></div></div>`;
}
function sheet(win) {
  const p = (g, v, t, s, dis) => `<button class="pick" role="radio" aria-checked="${pick[g] === v}" ${dis ? 'disabled' : ''} data-act="pick" data-g="${g}" data-v="${v}"><b>${t}</b><span>${s}</span></button>`;
  return `<div class="scrim"><form class="sheet" role="dialog" aria-label="New agent"><h1>New agent in ${W[S.sheet].name}</h1>
    <label class="field"><span class="lab">What should it do?</span><textarea class="input" id="task">Show how much disk each worktree uses</textarea></label>
    <div class="field"><span class="lab">Agent</span><div class="picks" role="radiogroup">${p('by', 'Claude Code', 'Claude Code', 'Signed in')}${p('by', 'Codex', 'Codex', 'Signed in')}${p('by', 'OpenCode', 'OpenCode', 'Signed in')}</div></div>
    <div class="field"><span class="lab">Run on</span><div class="picks" role="radiogroup">${p('dev', 'desk', I.pc + 'Desk PC', 'This computer')}${p('dev', 'linux', I.server + 'Linux box', 'Has this project')}${p('dev', 'mac', I.laptop + 'MacBook', 'Asleep', true)}</div></div>
    <div class="field"><span class="lab">Work in</span><div class="picks" role="radiogroup">${p('where', 'new', 'New worktree', 'Starts from main')}${p('where', 'old', 'Existing worktree', 'Choose one')}${p('where', 'main', 'Project folder', 'No separate copy')}</div></div>
    <p class="note">${pick.where === 'new' ? `${DEV[pick.dev].name} gets its own copy, its own port, and your .env file.` : pick.where === 'main' ? 'This agent will edit your real project folder.' : 'Two agents in one worktree can overwrite each other.'}</p>
    <div class="actions"><button type="button" class="btn" data-act="closesheet">Cancel</button><button type="button" class="btn primary" data-act="start">Start agent</button></div></form></div>`;
}
function windowHtml(win, i) {
  const d = S.drag, ins = d?.kind === 'tab' && d.win === win.id && d.at != null;
  const tabs = win.tabs.map((ws, n) => `${ins && d.at === n ? '<span class="insert"></span>' : ''}<button class="tab ${win.on === ws || win.split === ws ? 'on' : ''} ${d?.ws === ws ? 'lifted' : ''}" data-drag="tab" data-ws="${ws}">${W[ws].name}<span class="count">${W[ws].agents.length}</span>${needs(ws) ? `<span class="flag" title="${needs(ws)} need you">${needs(ws)}</span>` : ''}</button>`).join('') + (ins && d.at === win.tabs.length ? '<span class="insert"></span>' : '');
  const body = i === 0 && S.view === 'review' ? review() : i === 0 && S.view === 'devices' ? devices()
    : win.on ? doc(win.on, !!win.split || win.w < 700) + (win.split ? doc(win.split, true) : '') : `<div class="doc empty"><b>No workspace here</b>Drag one back, or open a project.</div>`;
  const zone = d?.win === win.id && d.zone ? `<div class="zone ${d.zone}">Side by side</div>` : '';
  const n = win.tabs.reduce((s, ws) => s + W[ws].agents.length, 0);
  return `<div class="win ${i ? 'torn' : ''}" data-win="${win.id}" style="left:${win.x}px;top:${win.y}px;width:${win.w}px;height:${win.h}px">
    <div class="titlebar" data-drag="win"><span class="mark">${MARK}</span><div class="tabs">${tabs}</div><button class="btn ghost icon" style="align-self:center;margin-left:4px" aria-label="Open project">${I.plus}</button><span class="grab"></span>
    <span class="sys" aria-hidden="true"><span>${icon('<path d="M4 8h8"/>')}</span><span>${icon('<rect x="4" y="4" width="8" height="8"/>')}</span><span>${icon('<path d="m4 4 8 8M12 4l-8 8"/>')}</span></span></div>
    <div class="main">${i ? '' : side(win)}<div class="docs">${body}${zone}</div></div>
    <div class="statusbar"><span>${n} agents in this window</span><span class="grow"></span><span>Agents keep running if you close this window</span></div>${i === 0 && S.sheet ? sheet(win) : ''}</div>`;
}
function render() {
  const d = S.drag; let g = '';
  if (d?.kind === 'tab') g = d.win ? `<div class="dragging tabg" style="left:${d.x - 40}px;top:${d.y - 16}px">${W[d.ws].name}</div>` : `<div class="dragging wing" style="left:${d.x - 80}px;top:${d.y - 18}px;width:420px;height:270px">${W[d.ws].name}<br><span class="muted">Let go to open in a new window</span></div>`;
  if (d?.kind === 'pane') g = `<div class="dragging tabg" style="left:${d.x - 40}px;top:${d.y - 16}px">${A[d.pane].t}</div>`;
  document.getElementById('desktop').innerHTML = S.wins.map(windowHtml).join('') + g +
    `<div id="hint"><button class="btn" data-act="theme">Light or dark</button><button class="btn" data-act="reset">Start over</button><span>Drag a workspace tab out of the window, to a side, or into another window.</span></div>`;
}

// Moving a workspace changes only the layout. The agents are not touched.
function removeTab(ws) {
  for (const w of S.wins) if (w.tabs.includes(ws)) {
    const n = w.tabs.indexOf(ws); w.tabs.splice(n, 1);
    if (w.split === ws) w.split = null;
    if (w.on === ws) { w.on = w.split || w.tabs[Math.min(n, w.tabs.length - 1)] || null; w.split = null; }
  }
}
function drop(d) {
  if (d.kind === 'pane') {
    const ws = Object.values(W).find((w) => w.agents.includes(d.pane));
    if (d.over && ws.agents.includes(d.over)) { const i = ws.agents.indexOf(d.pane), j = ws.agents.indexOf(d.over); [ws.agents[i], ws.agents[j]] = [ws.agents[j], ws.agents[i]]; }
    return;
  }
  const from = S.wins.find((w) => w.tabs.includes(d.ws)); let at = d.at;
  if (d.win) {
    const to = S.wins.find((w) => w.id === d.win), old = to.tabs.indexOf(d.ws);
    if (at != null) { removeTab(d.ws); if (from === to && old < at) at--; to.tabs.splice(at, 0, d.ws); to.on = d.ws; to.split = null; }
    else if (d.zone) { removeTab(d.ws); to.tabs.push(d.ws); if (!to.on) to.on = d.ws; else if (d.zone === 'left') { to.split = to.on; to.on = d.ws; } else to.split = d.ws; }
  } else {
    removeTab(d.ws);
    const w = 620, h = 560;
    S.wins.push({ id: 'w' + nextId++, x: Math.max(0, Math.min(d.x - 80, innerWidth - w - 8)), y: Math.max(0, Math.min(d.y - 18, innerHeight - h - 8)), w, h, tabs: [d.ws], on: d.ws, split: null });
  }
  S.wins = S.wins.filter((w, i) => i === 0 || w.tabs.length);
}
function aim(d, x, y) {
  Object.assign(d, { x, y, win: null, at: null, zone: null, over: null });
  const el = document.elementFromPoint(x, y);
  if (d.kind === 'pane') { const p = el?.closest('.pane')?.dataset.pane; if (p && p !== d.pane) d.over = p; return; }
  const win = el?.closest('.win'); if (!win) return;
  d.win = win.dataset.win;
  if (el.closest('.titlebar')) { d.at = [...win.querySelectorAll('.tab')].filter((t) => { const r = t.getBoundingClientRect(); return x > r.left + r.width / 2; }).length; return; }
  const docs = win.querySelector('.docs').getBoundingClientRect();
  const model = S.wins.find((w) => w.id === d.win);
  if (x > docs.left && (model.on !== d.ws || model.split)) d.zone = x < docs.left + docs.width / 2 ? 'left' : 'right';
}

let press = null;
addEventListener('pointerdown', (e) => {
  const h = e.target.closest('[data-drag]'); if (!h || (e.target.closest('button') && h.dataset.drag !== 'tab') || S.sheet) return;
  press = { x: e.clientX, y: e.clientY, kind: h.dataset.drag, ws: h.dataset.ws, a: h.dataset.a, win: h.closest('.win').dataset.win };
});
addEventListener('pointermove', (e) => {
  if (!press) return;
  if (press.kind === 'win') { const w = S.wins.find((v) => v.id === press.win); w.x += e.clientX - press.x; w.y = Math.max(0, w.y + e.clientY - press.y); press.x = e.clientX; press.y = e.clientY; return render(); }
  if (!S.drag && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6) return;
  S.drag ||= press.kind === 'tab' ? { kind: 'tab', ws: press.ws } : { kind: 'pane', pane: press.a };
  aim(S.drag, e.clientX, e.clientY); render();
});
addEventListener('pointerup', () => {
  const p = press; press = null;
  if (S.drag) { const d = S.drag; S.drag = null; drop(d); render(); }
  else if (p?.kind === 'tab') { const w = S.wins.find((v) => v.id === p.win); w.on = p.ws; w.split = null; S.view = null; render(); }
});
addEventListener('keydown', (e) => { if (e.key === 'Escape') { S.sheet = S.view = S.drag = press = null; render(); } });
addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return; const { act, ws, a, g, v } = b.dataset;
  if (act === 'theme') { const r = document.documentElement; r.dataset.theme = r.dataset.theme === 'dark' ? 'light' : 'dark'; }
  if (act === 'reset') reset();
  if (act === 'goto') { const w = S.wins.find((x) => x.tabs.includes(ws)); if (w) { w.on = ws; w.split = null; } S.view = null; }
  if (act === 'allow' || act === 'deny') { A[a].st = 'working'; A[a].foot = 'You said: ' + (act === 'allow' ? A[a].yes || 'Yes' : A[a].no || 'No'); }
  if (act === 'new') { S.sheet = ws; S.view = null; }
  if (act === 'pick') pick[g] = v;
  if (act === 'closesheet') S.sheet = null;
  if (act === 'start') {
    const t = document.getElementById('task').value.trim() || 'Untitled task', id = 'n' + nextId++;
    const el = document.createElement('i'); el.textContent = t; const safe = el.innerHTML;
    A[id] = { t: safe, by: pick.by, wt: pick.where === 'main' ? 'main' : t.toLowerCase().replace(/[^a-z0-9]+/g, '-').split('-').slice(0, 3).join('-'), dev: pick.dev, st: 'working', log: '<span class="d">Making the worktree        done\nCopying .env               done\nInstalling packages        done</span>\n\n&gt; ' + safe };
    W[S.sheet].agents.push(id); S.sheet = null;
  }
  if (act === 'review') S.view = 'review';
  if (act === 'devices') S.view = 'devices';
  if (act === 'closeview') S.view = null;
  if (act === 'land') { W.agenticpane.agents = W.agenticpane.agents.filter((x) => x !== 'a4'); S.view = null; }
  render();
});

function open(h) {
  reset(); const w = S.wins[0];
  if (h === 'split') w.split = 'silica';
  if (h === 'torn') { w.w = Math.min(w.w, innerWidth - 480); w.x = 20; drop({ kind: 'tab', ws: 'silica', x: innerWidth - 560, y: 190 }); }
  if (h === 'drag') { w.w = Math.min(w.w, innerWidth - 330); w.x = 20; S.drag = { kind: 'tab', ws: 'silica', x: innerWidth - 390, y: 300 }; }
  if (h === 'new') S.sheet = 'agenticpane';
  if (h === 'review' || h === 'devices') S.view = h;
  render();
}
if (new URLSearchParams(location.search).get('theme') === 'light') document.documentElement.dataset.theme = 'light';
addEventListener('hashchange', () => open(location.hash.slice(1)));
open(location.hash.slice(1));
