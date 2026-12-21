// A view, or any other program that talks to the terminal host.
import net from 'node:net'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { spawn } from 'node:child_process'; import { EventEmitter } from 'node:events'; import { fileURLToPath } from 'node:url';
export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const names = (tag) => ({ pipe: `\\\\.\\pipe\\agenticpane-phase0-${tag}-${process.env.AP_RUN ?? process.pid}`, secretFile: path.join(HERE, 'out', `${tag}.secret`) });

export class Client extends EventEmitter {
  n = 0; waiting = new Map();
  static async open(tag, { answers = false, tries = 40 } = {}) {
    const { pipe, secretFile } = names(tag);
    for (let i = 0; ; i++) try {
      const c = new Client(); c.sock = net.connect(pipe); c.sock.setEncoding('utf8');
      await new Promise((ok, no) => { c.sock.once('connect', ok); c.sock.once('error', no); });
      let buf = ''; c.sock.on('data', (d) => { buf += d; let j; while ((j = buf.indexOf('\n')) >= 0) { c.got(JSON.parse(buf.slice(0, j))); buf = buf.slice(j + 1); } });
      c.sock.on('error', () => {}); c.sock.on('close', () => { for (const w of c.waiting.values()) w.no(new Error('host closed')); c.emit('close'); });
      await c.req({ secret: fs.readFileSync(secretFile, 'utf8'), answers }); return c;
    } catch (e) { if (i >= tries) throw e; await sleep(100); }
  }
  got(m) { if (m.re) { const w = this.waiting.get(m.re); this.waiting.delete(m.re); m.ok ? w.ok(m.r) : w.no(new Error(m.err)); } else this.emit(m.ev, m); }
  req(m) { const n = ++this.n; return new Promise((ok, no) => { this.waiting.set(n, { ok, no }); this.sock.write(JSON.stringify({ ...m, n }) + '\n'); }); }
  op(op, a = {}) { return this.req({ op, ...a }); }
  close() { this.sock.destroy(); }
  async until(id, re, ms = 60000) { const end = Date.now() + ms; for (;;) { const { text } = await this.op('screen', { id }); if (re.test(text)) return text; if (Date.now() > end) throw new Error(`not seen in ${ms} ms: ${re}\n--- screen of ${id}\n${text}`); await sleep(150); } }
}

export function startHost(tag, node = process.execPath, env = process.env, ttl = 90) {
  const { pipe, secretFile } = names(tag); fs.mkdirSync(path.dirname(secretFile), { recursive: true });
  fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  const log = fs.openSync(path.join(HERE, 'out', `${tag}.host.log`), 'w');
  const p = spawn(node, [path.join(HERE, 'host.mjs'), pipe, secretFile, String(ttl)], { detached: true, windowsHide: true, stdio: ['ignore', log, log], cwd: HERE, env }); p.unref();
  return p.pid;
}
const npm = path.join(process.env.APPDATA ?? '', 'npm', 'node_modules');
export const CLAUDE = path.join(npm, '@anthropic-ai/claude-code/bin/claude.exe');
export const CODEX = fs.globSync ? fs.globSync('**/codex.exe', { cwd: path.join(npm, '@openai/codex') }).map((f) => path.join(npm, '@openai/codex', f))[0] : null;
