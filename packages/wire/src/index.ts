/** Messages between programs on the same computer: one JSON object per line, over a named pipe or a private socket. */
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const MAX_LINE = 64 * 1024 * 1024;

/** Where a program listens. The name holds a hash of the data folder, so two users or two tests never meet. */
export function pipePath(dataDir: string, name: string): string {
  const dir = path.resolve(dataDir);
  const windows = process.platform === 'win32';
  const key = crypto
    .createHash('sha256')
    .update(windows ? dir.toLowerCase() : dir)
    .digest('hex')
    .slice(0, 16);
  if (windows) return `\\\\.\\pipe\\agenticpane-${key}-${name}`;
  // A socket path may hold about 100 characters, so a deep folder needs a short place.
  const inside = path.join(dir, `${name}.sock`);
  return inside.length < 100 ? inside : path.join(os.tmpdir(), `agenticpane-${key}-${name}.sock`);
}

export function readOrMakeSecret(dataDir: string): string {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = path.join(dataDir, 'secret');
  try {
    fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  }
  return fs.readFileSync(file, 'utf8');
}

export const sameSecret = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

function lines(sock: net.Socket, onLine: (line: string) => void) {
  let parts: string[] = [];
  let size = 0;
  sock.setEncoding('utf8');
  sock.on('data', (data) => {
    const chunk = String(data);
    let from = 0;
    for (let at = chunk.indexOf('\n'); at >= 0; at = chunk.indexOf('\n', from)) {
      parts.push(chunk.slice(from, at));
      const line = parts.join('');
      parts = [];
      size = 0;
      from = at + 1;
      onLine(line);
    }
    const rest = chunk.slice(from);
    size += rest.length;
    if (size > MAX_LINE) sock.destroy();
    else if (rest) parts.push(rest);
  });
}

// biome-ignore lint/suspicious/noExplicitAny: the receiver checks the shape of each message
export type Msg = Record<string, any>;

export class Peer extends EventEmitter {
  readonly sock: net.Socket;
  constructor(sock: net.Socket) {
    super();
    this.setMaxListeners(200);
    this.sock = sock;
  }
  /** False means: the other side reads too slowly, wait for `drain`. */
  send(m: Msg): boolean {
    return this.sock.writable ? this.sock.write(`${JSON.stringify(m)}\n`) : true;
  }
  get waiting() {
    return this.sock.writableLength;
  }
  close() {
    this.sock.destroy();
  }
}

export type Handler = (op: string, args: Msg, peer: Peer) => unknown;

const answers = (where: string) =>
  new Promise<boolean>((r) => {
    const s = net.connect(where);
    s.once('connect', () => {
      s.destroy();
      r(true);
    });
    s.once('error', () => r(false));
  });

/** Fails with EADDRINUSE when another program already owns this place. */
export async function serve(where: string, secret: string, handle: Handler) {
  // On Linux and macOS a socket file stays behind after a crash. Remove it only when nobody answers.
  if (process.platform !== 'win32' && fs.existsSync(where) && !(await answers(where)))
    fs.rmSync(where, { force: true });

  const peers = new Set<Peer>();
  const server = net.createServer((sock) => {
    const peer = new Peer(sock);
    let trusted = false;
    sock.on('error', () => sock.destroy());
    sock.on('close', () => {
      peers.delete(peer);
      peer.emit('close');
    });
    lines(sock, async (line) => {
      let m: Msg;
      try {
        m = JSON.parse(line);
      } catch {
        sock.destroy();
        return;
      }
      if (!trusted) {
        if (!sameSecret(String(m.secret ?? ''), secret)) {
          sock.destroy();
          return;
        }
        trusted = true;
        peers.add(peer);
        peer.send({ re: m.n, ok: true });
        return;
      }
      const { n, op, ...args } = m;
      try {
        peer.send({ re: n, ok: true, r: (await handle(String(op), args, peer)) ?? null });
      } catch (e) {
        peer.send({ re: n, ok: false, err: e instanceof Error ? e.message : String(e) });
      }
    });
  });
  await new Promise<void>((ok, no) => {
    server.once('error', no);
    server.listen(where, () => {
      server.off('error', no);
      ok();
    });
  });
  if (process.platform !== 'win32') fs.chmodSync(where, 0o600);
  return {
    peers,
    close() {
      server.close();
      for (const p of peers) p.close();
    },
  };
}

interface Waiting {
  ok: (v: unknown) => void;
  no: (e: Error) => void;
}

/** Emits `event` for each message that is not an answer, and `close`. */
export class Client extends Peer {
  private n = 0;
  private pending = new Map<number, Waiting>();

  static async connect(where: string, secret: string): Promise<Client> {
    const sock = net.connect(where);
    await new Promise<void>((ok, no) => {
      sock.once('connect', ok);
      sock.once('error', no);
    });
    const c = new Client(sock);
    lines(sock, (line) => {
      const m = JSON.parse(line) as Msg;
      if (m.re === undefined) {
        c.emit('event', m);
        return;
      }
      const p = c.pending.get(m.re);
      c.pending.delete(m.re);
      if (m.ok) p?.ok(m.r);
      else p?.no(new Error(m.err));
    });
    sock.on('error', () => sock.destroy());
    sock.on('close', () => {
      for (const p of c.pending.values()) p.no(new Error('The connection closed.'));
      c.pending.clear();
      c.emit('close');
    });
    await c.request({ secret });
    return c;
  }

  private request(m: Msg): Promise<unknown> {
    if (this.sock.destroyed) return Promise.reject(new Error('The connection closed.'));
    const n = ++this.n;
    return new Promise((ok, no) => {
      this.pending.set(n, { ok, no });
      this.send({ ...m, n });
    });
  }

  // biome-ignore lint/suspicious/noExplicitAny: the caller knows the result of the op that it asks for
  call<T = any>(op: string, args: Msg = {}): Promise<T> {
    return this.request({ ...args, op }) as Promise<T>;
  }
}

/** Connect, or start the program and connect. Two callers at once are fine: only one program gets the place. */
export async function connectOrStart(where: string, secret: string, start: () => void, waitMs = 15_000) {
  try {
    return await Client.connect(where, secret);
  } catch {
    start();
  }
  const end = Date.now() + waitMs;
  for (;;) {
    await new Promise((r) => setTimeout(r, 80));
    try {
      return await Client.connect(where, secret);
    } catch (e) {
      if (Date.now() > end) throw e;
    }
  }
}
