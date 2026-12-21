// The terminal host: owns the terminals, and nothing else. Windows come and go; this stays.
// Talks over a named pipe, one JSON object per line. Every client must send the secret first.
//   node host.mjs <pipe name> <secret file>
import net from 'node:net'; import fs from 'node:fs'; import crypto from 'node:crypto';
import pty from 'node-pty'; import headless from '@xterm/headless'; import ser from '@xterm/addon-serialize'; import os from 'node:os';
// Windows moves lines in its own way when the size changes. The views must copy that, or lines get lost.
export const windowsPty = process.platform === 'win32' ? { backend: 'conpty', buildNumber: +os.release().split('.')[2] } : undefined;

const [, , PIPE, SECRET_FILE, TTL = '0'] = process.argv; // TTL is for tests only: stop after this many seconds with no client
let lastSeen = Date.now(), open = 0; if (+TTL) setInterval(() => { if (!open && Date.now() - lastSeen > TTL * 1000) ops.quit(); }, 1000);
const SECRET = fs.readFileSync(SECRET_FILE);
const terms = new Map();

// A CLI started inside another agent's session behaves differently, so its marks are removed.
export const cleanEnv = (extra = {}) => {
  const e = { ...process.env, ...extra, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
  for (const k of Object.keys(e)) if (/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_AGENT|CLAUDE_EFFORT|CLAUDE_PID|AI_AGENT|CODEX_(?!HOME))/.test(k) && !(k in extra)) delete e[k];
  return e;
};

function create({ id, file, args = [], cwd, cols = 120, rows = 32, env = {} }) {
  if (terms.has(id)) throw new Error('already exists: ' + id);
  const p = pty.spawn(file, args, { cols, rows, cwd, env: cleanEnv(env), name: 'xterm-256color', useConptyDll: process.env.AP_OLD_CONPTY !== '1' });
  const vt = new headless.Terminal({ cols, rows, scrollback: 5000, allowProposedApi: true, windowsPty });
  const s = new ser.SerializeAddon(); vt.loadAddon(s);
  const t = { id, p, vt, s, seq: 0, clients: new Set(), exit: null, raw: process.env.AP_RAW && id.startsWith('noise') ? [] : null };
  p.onData((d) => { t.seq += d.length; if (t.raw) t.raw.push(d); vt.write(d); for (const c of t.clients) c.data(t, d); });
  p.onExit((e) => { t.exit = e; for (const c of t.clients) c.send({ ev: 'exit', id, code: e.exitCode }); });
  // The program asks its terminal questions (cursor place, colours). With no window open, we must answer.
  vt.onData((d) => { if (![...t.clients].some((c) => c.answers)) p.write(d); });
  vt.onTitleChange((x) => { t.title = x; for (const c of t.clients) c.send({ ev: 'title', id, title: x, at: Date.now() }); });
  terms.set(id, t);
  return { pid: p.pid };
}

const text = (t) => { const b = t.vt.buffer.active; return Array.from({ length: t.vt.rows }, (_, i) => b.getLine(b.baseY + i)?.translateToString(true) ?? '').join('\n'); };
const settled = (t) => new Promise((r) => t.vt.write('', r)); // resolves at an exact point in the output

const ops = {
  ping: () => ({ pid: process.pid }),
  create,
  list: () => [...terms.values()].map((t) => ({ id: t.id, pid: t.p.pid, seq: t.seq, exit: t.exit, clients: t.clients.size, title: t.title })),
  write: ({ id, data }) => { terms.get(id).p.write(data); },
  resize: ({ id, cols, rows }) => { const t = terms.get(id); if (t.vt.cols === cols && t.vt.rows === rows) return; t.p.resize(cols, rows); t.vt.resize(cols, rows); },
  screen: async ({ id }) => { const t = terms.get(id); await settled(t); return { text: text(t), seq: t.seq }; },
  // A new view gets the screen as it is at one exact point, then every byte after that point.
  attach: async ({ id }, c) => {
    const t = terms.get(id), at = t.seq; c.held.set(id, []); t.clients.add(c);
    await settled(t);
    const snap = t.s.serialize({ scrollback: 1000 });
    c.send({ ev: 'snapshot', id, seq: at, cols: t.vt.cols, rows: t.vt.rows, windowsPty, data: snap });
    for (const m of c.held.get(id)) c.send(m); c.held.delete(id);
    return { seq: at };
  },
  // for tests: which numbered lines did the terminal engine ever give us?
  missing: ({ id }) => { const s = new Set([...terms.get(id).raw.join('').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').matchAll(/L(\d+) /g)].map((x) => +x[1])), max = Math.max(...s), m = []; for (let i = 1; i <= max; i++) if (!s.has(i)) m.push(i); return { lines: max, missing: m.length, first: m.slice(0, 8) }; },
  detach: ({ id }, c) => { terms.get(id)?.clients.delete(c); c.held.delete(id); },
  kill: ({ id }) => { terms.get(id)?.p.kill(); terms.delete(id); },
  quit: () => { for (const t of terms.values()) try { t.p.kill(); } catch {} setTimeout(() => process.exit(0), 300); },
};

net.createServer((sock) => {
  open++; sock.on('close', () => { open--; lastSeen = Date.now(); });
  let buf = '', ok = false;
  const c = {
    held: new Map(), answers: false,
    send: (o) => sock.writable && sock.write(JSON.stringify(o) + '\n'),
    data(t, d) { const m = { ev: 'data', id: t.id, seq: t.seq, data: d }; const h = this.held.get(t.id); h ? h.push(m) : this.send(m); },
  };
  sock.setEncoding('utf8');
  sock.on('data', async (chunk) => {
    buf += chunk; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch { return sock.destroy(); }
      if (!ok) { const g = Buffer.from(String(m.secret ?? '')); ok = g.length === SECRET.length && crypto.timingSafeEqual(g, SECRET); if (!ok) return sock.destroy(); c.answers = !!m.answers; c.send({ re: m.n, ok: true }); continue; }
      try { c.send({ re: m.n, ok: true, r: await ops[m.op](m, c) }); } catch (e) { c.send({ re: m.n, ok: false, err: String(e.message ?? e) }); }
    }
  });
  const gone = () => { for (const t of terms.values()) t.clients.delete(c); };
  sock.on('close', gone); sock.on('error', gone);
}).listen(PIPE);
