/**
 * The relay passes encrypted bytes between a browser and a computer. It cannot read them.
 * It knows who is online, and how many bytes pass. See packages/remote/src/relay.ts for the paths.
 */
import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { CLOSE, type ComputerToRelay, type RelayToComputer } from '@agenticpane/remote';
import { type RawData, WebSocket, WebSocketServer } from 'ws';
import { type Auth, bearerOf, browserSession, computerSession, type Signed } from './auth.ts';
import { type ComputerRow, computerOfSession, computerOfUser, seen } from './computers.ts';
import type { Db } from './db.ts';
import type { Push } from './push.ts';

/** One Noise message, plus room. */
const MAX_PAYLOAD = 70_000;
const OPEN_WAIT_MS = 10_000;
const CHECK_MS = 60_000;
/** Messages a browser may send before its computer joins: the hello, and not much more. */
const EARLY_MAX = 8;
const HIGH_WATER = 4 * 1024 * 1024;
/** The grid of the web app opens one for each computer, on each device of the person. */
const CHANNELS_PER_USER = 100;

interface Computer {
  row: ComputerRow;
  sessionToken: string;
  control: WebSocket;
}

interface Channel {
  id: string;
  computerId: string;
  userId: string;
  browser: WebSocket;
  browserSession: string;
  computer: WebSocket | null;
  early: Buffer[];
  timer: NodeJS.Timeout | null;
  bytes: number;
}

export interface RelayOptions {
  db: Db;
  auth: Auth;
  publicUrl: string;
  push: Push;
  log: (line: string) => void;
}

export class Relay {
  private o: RelayOptions;
  private wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD, perMessageDeflate: false });
  private computers = new Map<string, Computer>();
  private channels = new Map<string, Channel>();
  private checker: NodeJS.Timeout;

  constructor(o: RelayOptions) {
    this.o = o;
    this.checker = setInterval(() => void this.checkSessions(), CHECK_MS);
    this.checker.unref();
  }

  isOnline(computerId: string) {
    return this.computers.has(computerId);
  }

  /** The computer was removed or signed out: close all its sockets. */
  drop(computerId: string) {
    const c = this.computers.get(computerId);
    c?.control.close(CLOSE.signedOut, 'signed out');
    for (const ch of this.channels.values())
      if (ch.computerId === computerId) this.end(ch, CLOSE.signedOut, 'signed out');
  }

  /** The account is gone: close every socket of the person, at once. */
  dropUser(userId: string) {
    for (const c of [...this.computers.values()]) if (c.row.user_id === userId) this.drop(c.row.id);
    for (const ch of [...this.channels.values()]) if (ch.userId === userId) this.end(ch, CLOSE.signedOut, 'signed out');
  }

  /** Signed out sessions lose their sockets within a minute. */
  async checkSessions() {
    for (const c of [...this.computers.values()]) {
      const s = await computerSession(this.o.auth, c.sessionToken);
      const row = s && (await computerOfSession(this.o.db, s.sessionId));
      if (!row) this.drop(c.row.id);
    }
    for (const ch of [...this.channels.values()]) {
      const rows = await this.o.db.query<{ expiresAt: Date }>('SELECT "expiresAt" FROM session WHERE id = $1', [
        ch.browserSession,
      ]);
      if (!rows[0] || new Date(rows[0].expiresAt).getTime() <= Date.now()) this.end(ch, CLOSE.signedOut, 'signed out');
    }
  }

  close() {
    clearInterval(this.checker);
    for (const c of this.computers.values()) c.control.terminate();
    for (const ch of this.channels.values()) this.end(ch, 1001, 'going away');
    this.wss.close();
  }

  /** Handles `/relay/*`. Gives false for any other path. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const url = new URL(req.url ?? '/', 'http://x');
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'relay') return false;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const refuse = (status: number, text: string) => {
      socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    const go = async () => {
      if (parts[1] === 'computer' && parts.length === 2) {
        const s = await computerSession(this.o.auth, bearerOf(headers));
        const row = s && (await computerOfSession(this.o.db, s.sessionId));
        if (!s || !row) return refuse(401, 'Unauthorized');
        this.wss.handleUpgrade(req, socket, head, (ws) => this.onComputer(ws, row, s.token));
      } else if (parts[1] === 'channel' && parts.length === 3) {
        const s = await computerSession(this.o.auth, bearerOf(headers));
        const ch = this.channels.get(decodeURIComponent(parts[2]!));
        if (!s || !ch || ch.computer) return refuse(404, 'Not Found');
        const row = await computerOfSession(this.o.db, s.sessionId);
        if (!row || row.id !== ch.computerId) return refuse(404, 'Not Found');
        this.wss.handleUpgrade(req, socket, head, (ws) => this.onComputerChannel(ws, ch));
      } else if (parts[1] === 'browser' && parts.length === 3) {
        // A page on another site must not open a socket with our cookie.
        if (headers.get('origin') !== new URL(this.o.publicUrl).origin) return refuse(403, 'Forbidden');
        const s = await browserSession(this.o.auth, headers);
        if (!s) return refuse(401, 'Unauthorized');
        const row = await computerOfUser(this.o.db, s.userId, decodeURIComponent(parts[2]!));
        if (!row) return refuse(404, 'Not Found');
        const open = [...this.channels.values()].filter((c) => c.userId === s.userId).length;
        if (open >= CHANNELS_PER_USER) return refuse(429, 'Too Many Requests');
        this.wss.handleUpgrade(req, socket, head, (ws) => this.onBrowser(ws, row, s, headers.get('user-agent')));
      } else refuse(404, 'Not Found');
    };
    go().catch((e) => {
      this.o.log(`relay: ${(e as Error).message}`);
      refuse(500, 'Internal Server Error');
    });
    return true;
  }

  private onComputer(ws: WebSocket, row: ComputerRow, sessionToken: string) {
    const old = this.computers.get(row.id);
    if (old) old.control.close(CLOSE.replaced, 'replaced');
    const c: Computer = { row, sessionToken, control: ws };
    this.computers.set(row.id, c);
    void seen(this.o.db, row.id);
    this.say(ws, { t: 'ready', computerId: row.id });
    const alive = keepAlive(ws);
    ws.on('message', (data, binary) => {
      if (binary) return;
      let m: Partial<ComputerToRelay> | null = null;
      try {
        m = JSON.parse(String(data));
      } catch {}
      if (m?.t !== 'alert') return;
      this.o.push.alert(row, m.to, m.count).catch((e) => this.o.log(`push: ${(e as Error).message}`));
    });
    ws.on('close', () => {
      clearInterval(alive);
      if (this.computers.get(row.id) === c) {
        this.computers.delete(row.id);
        void seen(this.o.db, row.id);
        for (const ch of this.channels.values())
          if (ch.computerId === row.id) this.end(ch, CLOSE.offline, 'the computer went offline');
      }
    });
  }

  private onBrowser(ws: WebSocket, row: ComputerRow, s: Signed, userAgent: string | null) {
    const c = this.computers.get(row.id);
    if (!c) {
      ws.close(CLOSE.offline, 'the computer is offline');
      return;
    }
    const ch: Channel = {
      id: crypto.randomBytes(18).toString('base64url'),
      computerId: row.id,
      userId: s.userId,
      browser: ws,
      browserSession: s.sessionId,
      computer: null,
      early: [],
      timer: null,
      bytes: 0,
    };
    this.channels.set(ch.id, ch);
    ch.timer = setTimeout(() => this.end(ch, CLOSE.noAnswer, 'the computer did not answer'), OPEN_WAIT_MS);
    ws.on('message', (data, binary) => {
      if (!binary) return this.end(ch, 1003, 'binary only');
      if (ch.computer) return this.pass(ch, ws, ch.computer, data);
      if (ch.early.length >= EARLY_MAX) return this.end(ch, CLOSE.tooBig, 'too much before the computer joined');
      ch.early.push(asBuffer(data));
    });
    ws.on('close', (code, why) => this.end(ch, code >= 4000 ? code : 1000, why.toString() || 'the browser left'));
    const alive = keepAlive(ws);
    ws.once('close', () => clearInterval(alive));
    this.say(c.control, { t: 'open', channel: ch.id, userAgent: userAgent?.slice(0, 300) ?? null });
  }

  private onComputerChannel(ws: WebSocket, ch: Channel) {
    if (ch.timer) clearTimeout(ch.timer);
    ch.timer = null;
    ch.computer = ws;
    for (const m of ch.early) ws.send(m, { binary: true });
    ch.early = [];
    ws.on('message', (data, binary) => {
      if (!binary) return this.end(ch, 1003, 'binary only');
      this.pass(ch, ws, ch.browser, data);
    });
    // The reason of the computer goes to the browser, for example "this browser was removed".
    ws.on('close', (code, why) => this.end(ch, code >= 4000 ? code : 1000, why.toString() || 'the computer left'));
  }

  /** Passes one message. When the other side reads slowly, this side waits. */
  private pass(ch: Channel, from: WebSocket, to: WebSocket, data: RawData) {
    if (to.readyState !== WebSocket.OPEN) return;
    const b = asBuffer(data);
    ch.bytes += b.length;
    to.send(b, { binary: true });
    if (to.bufferedAmount > HIGH_WATER) {
      from.pause();
      const wait = setInterval(() => {
        if (to.readyState !== WebSocket.OPEN || to.bufferedAmount < HIGH_WATER / 2) {
          clearInterval(wait);
          from.resume();
        }
      }, 20);
    }
  }

  private end(ch: Channel, code: number, reason: string) {
    if (!this.channels.has(ch.id)) return;
    this.channels.delete(ch.id);
    if (ch.timer) clearTimeout(ch.timer);
    for (const ws of [ch.browser, ch.computer]) if (ws && ws.readyState <= WebSocket.OPEN) ws.close(code, reason);
    this.o.log(`relay: a line closed after ${ch.bytes} bytes (${reason})`);
  }

  private say(ws: WebSocket, m: RelayToComputer) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
  }
}

function asBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

/** Proxies close a quiet socket. A ping every 25 seconds keeps it open, and finds a dead one. */
function keepAlive(ws: WebSocket) {
  let answered = true;
  ws.on('pong', () => {
    answered = true;
  });
  const t = setInterval(() => {
    if (!answered) return ws.terminate();
    answered = false;
    ws.ping();
  }, 25_000);
  t.unref();
  return t;
}
