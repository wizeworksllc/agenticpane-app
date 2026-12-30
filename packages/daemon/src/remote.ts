/**
 * The link to the web: the daemon connects out to the AgenticPane relay, only when the person turned it on.
 * A browser reaches this computer through the relay, but only with an encrypted line (Noise IK), and only after
 * the person allowed it here, with a code that both screens show. Each browser has its own rights.
 * See docs/remote.md.
 */
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PairRequest, RemoteBrowser, RemoteRights, RemoteStatus } from '@agenticpane/protocol';
import {
  allowed,
  CLOSE,
  checkCommit,
  cleanRights,
  codeOf,
  fingerprintOf,
  fromHex,
  keyFromPrivate,
  Line,
  newKey,
  newNonce,
  RELAY_PATHS,
  type RelayToComputer,
  Responder,
  type ToBrowser,
  type ToComputer,
  toHex,
} from '@agenticpane/remote';
import type { Msg } from '@agenticpane/wire';
import WebSocket from 'ws';
import { Awake } from './awake.ts';

export const DEFAULT_SERVER = 'https://app.agenticpane.com';
const CLIENT_ID = 'agenticpane-desktop';
const HANDSHAKE_MS = 15_000;
const ASK_MS = 120_000;
const MAX_ASKING = 3;
const HIGH_WATER = 1024 * 1024;
const MAX_BACKOFF_MS = 60_000;

interface Saved {
  server: string;
  token: string | null;
  computerId: string | null;
  email: string | null;
  computerName: string | null;
  enabled: boolean;
  /** Keep the computer awake while the link is on. */
  awake: boolean;
  browsers: Omit<RemoteBrowser, 'online' | 'fingerprint'>[];
}

/** What the daemon gives the link. */
export interface RemoteHost {
  dataDir: string;
  log: (e: unknown) => void;
  /** Runs one op for a browser. The link checked the rights before. */
  handle: (op: string, args: Msg, view: RemoteView) => Promise<unknown>;
  onStatus: (s: RemoteStatus) => void;
  /** For tests: the name of this computer. */
  computerName?: string;
  /** For tests: what keeps the computer awake. */
  awake?: Pick<Awake, 'set' | 'stop' | 'error'>;
}

/**
 * A browser with an open line, as the daemon sees it: like a desktop window, it gets the state and the terminals.
 * `sock` looks like the part of a socket that the daemon uses for slow readers.
 */
export class RemoteView extends EventEmitter {
  readonly key: string;
  rights: RemoteRights;
  readonly sock: EventEmitter & { destroyed: boolean };
  private ws: WebSocket;
  private line: Line;
  private waiting: NodeJS.Timeout | null = null;
  constructor(key: string, rights: RemoteRights, ws: WebSocket, line: Line) {
    super();
    this.setMaxListeners(200);
    this.key = key;
    this.rights = rights;
    this.ws = ws;
    this.line = line;
    this.sock = Object.assign(new EventEmitter(), { destroyed: false });
  }
  may(op: string) {
    return allowed(this.rights, op);
  }
  /** False means: the browser reads slowly, wait for `drain` on `sock`. */
  send(m: Msg): boolean {
    return this.say({ t: 'event', ev: m });
  }
  say(m: ToBrowser): boolean {
    if (this.sock.destroyed || this.ws.readyState !== WebSocket.OPEN) return true;
    for (const part of this.line.seal(m)) this.ws.send(part, { binary: true });
    if (this.ws.bufferedAmount < HIGH_WATER) return true;
    this.waiting ??= setInterval(() => {
      if (this.ws.readyState !== WebSocket.OPEN || this.ws.bufferedAmount < HIGH_WATER / 2) {
        clearInterval(this.waiting!);
        this.waiting = null;
        this.sock.emit('drain');
      }
    }, 20);
    return false;
  }
  closed() {
    if (this.sock.destroyed) return;
    this.sock.destroyed = true;
    if (this.waiting) clearInterval(this.waiting);
    this.emit('close');
  }
  close(code = 1000, reason = '') {
    this.ws.close(code, reason);
    this.closed();
  }
}

interface Asking {
  request: PairRequest;
  key: string;
  ws: WebSocket;
  line: Line;
  timer: NodeJS.Timeout;
}

const wsBase = (server: string) => server.replace(/^http/, 'ws').replace(/\/+$/, '');

function browserName(userAgent: string | null, given: string): string {
  const clean = given
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 60);
  if (clean) return clean;
  const ua = userAgent ?? '';
  const app = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'A browser';
  const where = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return where ? `${app} on ${where}` : app;
}

export class RemoteLink {
  private h: RemoteHost;
  private file: string;
  private keyFile: string;
  private saved: Saved;
  private key: ReturnType<typeof keyFromPrivate> | null = null;
  private control: WebSocket | null = null;
  private link: RemoteStatus['link'] = 'off';
  private error: string | null = null;
  private signIn: (RemoteStatus['signIn'] & { cancel: () => void }) | null = null;
  private asking = new Map<string, Asking>();
  /** Lines in the middle of the handshake or of pairing. */
  private pending = new Set<WebSocket>();
  readonly views = new Set<RemoteView>();
  private retry: NodeJS.Timeout | null = null;
  private backoff = 1_000;
  private stopped = false;
  private awake: Pick<Awake, 'set' | 'stop' | 'error'>;

  constructor(h: RemoteHost) {
    this.h = h;
    this.awake = h.awake ?? new Awake(() => this.changed());
    this.file = path.join(h.dataDir, 'remote.json');
    this.keyFile = path.join(h.dataDir, 'remote-key');
    this.saved = {
      server: DEFAULT_SERVER,
      token: null,
      computerId: null,
      email: null,
      computerName: null,
      enabled: false,
      awake: false,
      browsers: [],
    };
    try {
      this.saved = { ...this.saved, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } catch {}
    this.saved.browsers = this.saved.browsers.map((b) => ({ ...b, rights: cleanRights(b.rights) }));
  }

  /** The link holds the daemon open, so a browser can reach the agents while the window is closed. */
  get wanted() {
    return this.saved.enabled && !!this.saved.token;
  }

  start() {
    if (this.wanted) this.connect();
    this.awake.set(this.wanted && this.saved.awake);
  }

  stop() {
    this.stopped = true;
    this.awake.stop();
    if (this.retry) clearTimeout(this.retry);
    this.signIn?.cancel();
    this.control?.terminate();
    for (const v of this.views) v.close(1001, 'the computer stops');
    for (const a of this.asking.values()) a.ws.terminate();
    for (const ws of this.pending) ws.terminate();
  }

  status(): RemoteStatus {
    const online = new Set([...this.views].map((v) => v.key));
    return {
      server: this.saved.server,
      signedIn: !!this.saved.token,
      email: this.saved.email,
      computerName: this.saved.computerName,
      enabled: this.saved.enabled,
      link: this.wanted ? this.link : 'off',
      signIn: this.signIn
        ? { userCode: this.signIn.userCode, url: this.signIn.url, expiresAt: this.signIn.expiresAt }
        : null,
      error: this.error,
      awake: { on: this.saved.awake, error: this.awake.error },
      browsers: this.saved.browsers.map((b) => ({
        ...b,
        fingerprint: fingerprintOf(fromHex(b.key)),
        online: online.has(b.key),
      })),
      requests: [...this.asking.values()].map((a) => a.request),
    };
  }

  private changed() {
    // Signing out or turning the link off lets the computer sleep again.
    if (!this.stopped) this.awake.set(this.wanted && this.saved.awake);
    this.h.onStatus(this.status());
  }

  private save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.saved, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  /** The key of this computer. It never leaves this computer: the cloud gets only the public half. */
  private ownKey() {
    if (this.key) return this.key;
    try {
      this.key = keyFromPrivate(fromHex(fs.readFileSync(this.keyFile, 'utf8').trim()));
    } catch {
      const k = newKey();
      fs.writeFileSync(this.keyFile, toHex(k.privateKey), { mode: 0o600, flag: 'wx' });
      this.key = k;
    }
    return this.key;
  }

  // ---------- sign in, with the device flow

  async startSignIn(server: string): Promise<RemoteStatus> {
    this.signIn?.cancel();
    const base = server.replace(/\/+$/, '');
    const r = await post(`${base}/api/auth/device/code`, { client_id: CLIENT_ID });
    if (!r.ok) throw new Error(`The AgenticPane cloud did not answer: ${r.json.error_description ?? r.status}`);
    const { device_code, user_code, verification_uri_complete, verification_uri, expires_in, interval } = r.json;
    let cancelled = false;
    let timer: NodeJS.Timeout | null = null;
    this.signIn = {
      userCode: String(user_code),
      url: String(verification_uri_complete ?? verification_uri),
      expiresAt: Date.now() + Number(expires_in ?? 600) * 1000,
      cancel: () => {
        cancelled = true;
        if (timer) clearTimeout(timer);
        this.signIn = null;
      },
    };
    this.error = null;
    let every = Math.max(5, Number(interval ?? 5)) * 1000;
    const poll = async () => {
      if (cancelled) return;
      const t = await post(`${base}/api/auth/device/token`, {
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code,
        client_id: CLIENT_ID,
      }).catch(() => null);
      if (cancelled) return;
      const err = t?.json?.error;
      if (t?.ok && t.json.access_token) {
        this.signIn = null;
        await this.signedIn(base, String(t.json.access_token)).catch((e) => {
          this.error = `The sign-in did not finish: ${(e as Error).message}`;
        });
        this.changed();
        return;
      }
      if (err === 'slow_down') every += 5_000;
      if (err === 'expired_token' || err === 'access_denied' || err === 'invalid_grant') {
        this.signIn = null;
        this.error = err === 'access_denied' ? 'The sign-in was refused.' : 'The code ran out. Sign in again.';
        this.changed();
        return;
      }
      timer = setTimeout(() => void poll(), every);
    };
    timer = setTimeout(() => void poll(), every);
    this.changed();
    return this.status();
  }

  cancelSignIn() {
    this.signIn?.cancel();
    this.changed();
  }

  private async signedIn(server: string, token: string) {
    const name = this.h.computerName ?? os.hostname();
    const r = await call(`${server}/api/computer`, 'POST', token, { name, publicKey: toHex(this.ownKey().publicKey) });
    if (!r.ok) throw new Error(r.json?.error ?? `HTTP ${r.status}`);
    // A new account means new people: the browsers of the old account must not stay allowed.
    const sameAccount = this.saved.email === r.json.email && this.saved.server === server;
    this.saved = {
      ...this.saved,
      server,
      token,
      computerId: r.json.id,
      email: r.json.email,
      computerName: r.json.name,
      enabled: true,
      browsers: sameAccount ? this.saved.browsers : [],
    };
    this.save();
    this.connect();
  }

  async signOut() {
    const { token, server } = this.saved;
    this.signIn?.cancel();
    if (token) await call(`${server}/api/computer`, 'DELETE', token).catch(() => null);
    this.dropLink();
    this.saved = { ...this.saved, token: null, computerId: null, enabled: false };
    this.save();
    this.changed();
  }

  setEnabled(on: boolean) {
    this.saved.enabled = on;
    this.save();
    if (on) this.connect();
    else this.dropLink();
    this.changed();
  }

  setAwake(on: boolean) {
    this.saved.awake = on;
    this.save();
    this.changed();
  }

  /** Closes the link and every browser line. */
  private dropLink() {
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    const c = this.control;
    this.control = null;
    c?.terminate();
    for (const v of this.views) v.close(1001, 'the link was turned off');
    for (const a of [...this.asking.values()]) this.endAsking(a, 'The link was turned off.');
    for (const ws of this.pending) ws.terminate();
    this.link = 'off';
  }

  // ---------- the link to the relay

  private connect() {
    if (this.stopped || !this.wanted || this.control) return;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.link = 'connecting';
    this.changed();
    const ws = new WebSocket(wsBase(this.saved.server) + RELAY_PATHS.computer, {
      headers: { authorization: `Bearer ${this.saved.token}` },
      maxPayload: 70_000,
    });
    this.control = ws;
    let answered = true;
    const alive = setInterval(() => {
      if (!answered) return ws.terminate();
      answered = false;
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }, 25_000);
    ws.on('pong', () => {
      answered = true;
    });
    ws.on('unexpected-response', (_req, res) => {
      if (res.statusCode === 401) this.lostSignIn();
      ws.terminate();
    });
    ws.on('error', (e) => {
      this.error = `The link failed: ${e.message}`;
    });
    ws.on('message', (data, binary) => {
      if (binary) return;
      let m: RelayToComputer;
      try {
        m = JSON.parse(String(data));
      } catch {
        return;
      }
      if (m.t === 'ready') {
        this.link = 'online';
        this.error = null;
        this.backoff = 1_000;
        this.changed();
      } else if (m.t === 'open' && typeof m.channel === 'string') {
        this.openLine(m.channel, typeof m.userAgent === 'string' ? m.userAgent : null);
      }
    });
    ws.on('close', (code) => {
      clearInterval(alive);
      if (this.control !== ws) return;
      this.control = null;
      if (code === CLOSE.signedOut) return this.lostSignIn();
      if (code === CLOSE.replaced) this.error = 'Another program signed in as this computer.';
      this.link = 'offline';
      this.changed();
      if (!this.wanted || this.stopped) return;
      const wait = code === CLOSE.replaced ? MAX_BACKOFF_MS : this.backoff;
      this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
      this.retry = setTimeout(() => this.connect(), wait + Math.random() * 500);
    });
  }

  /** The cloud does not know this computer any more: it was removed on the website, or the account is gone. */
  private lostSignIn() {
    this.dropLink();
    this.saved = { ...this.saved, token: null, computerId: null, enabled: false };
    this.save();
    this.error = 'This computer was signed out. Sign in again to use the web.';
    this.changed();
  }

  private openLine(channel: string, userAgent: string | null) {
    const ws = new WebSocket(wsBase(this.saved.server) + RELAY_PATHS.channel(channel), {
      headers: { authorization: `Bearer ${this.saved.token}` },
      maxPayload: 70_000,
    });
    this.pending.add(ws);
    const timer = setTimeout(() => ws.terminate(), HANDSHAKE_MS);
    ws.on('error', () => {});
    ws.on('close', () => {
      clearTimeout(timer);
      this.pending.delete(ws);
    });
    ws.once('message', (data, binary) => {
      if (!binary) return ws.terminate();
      void this.handshake(ws, toBytes(data), userAgent)
        .catch((e) => {
          this.h.log(`remote: a handshake failed: ${(e as Error).message}`);
          ws.terminate();
        })
        .finally(() => clearTimeout(timer));
    });
  }

  private async handshake(ws: WebSocket, hello: Uint8Array, userAgent: string | null) {
    const r = new Responder(this.ownKey());
    const { remoteStatic } = await r.first(hello);
    const key = toHex(remoteStatic);
    const known = this.saved.browsers.find((b) => b.key === key);
    const payload: ToBrowser = {
      t: 'hello',
      v: 1,
      computer: this.saved.computerName ?? os.hostname(),
      paired: !!known,
      rights: known?.rights ?? null,
    };
    const two = await r.second(new TextEncoder().encode(JSON.stringify(payload)));
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(two.message, { binary: true });
    const line = new Line(two);
    if (known) {
      this.pending.delete(ws);
      known.lastSeen = Date.now();
      this.save();
      this.serve(ws, line, key);
    } else this.pair(ws, line, key, userAgent);
  }

  /** A browser that the person allowed. */
  private serve(ws: WebSocket, line: Line, key: string) {
    const b = this.saved.browsers.find((x) => x.key === key)!;
    const view = new RemoteView(key, b.rights, ws, line);
    this.views.add(view);
    this.changed();
    ws.on('message', (data, binary) => {
      if (!binary) return view.close(1003, 'binary only');
      let m: ToComputer | undefined;
      try {
        m = line.open(toBytes(data)) as ToComputer | undefined;
      } catch {
        return view.close(1002, 'the line is broken');
      }
      if (!m) return;
      if (m.t !== 'call' || typeof m.id !== 'number' || typeof m.op !== 'string') return;
      const { id, op } = m;
      const args = m.args && typeof m.args === 'object' && !Array.isArray(m.args) ? m.args : {};
      if (!view.may(op)) {
        view.say({ t: 'reply', id, ok: false, error: 'This browser is not allowed to do that.' });
        return;
      }
      this.h
        .handle(op, args as Msg, view)
        .then((result) => view.say({ t: 'reply', id, ok: true, result: result ?? null }))
        .catch((e) => view.say({ t: 'reply', id, ok: false, error: e instanceof Error ? e.message : String(e) }));
    });
    ws.on('close', () => {
      this.views.delete(view);
      view.closed();
      b.lastSeen = Date.now();
      this.save();
      this.changed();
    });
  }

  /** A browser that is not allowed yet. It can only ask, with the code that both screens show. */
  private pair(ws: WebSocket, line: Line, key: string, userAgent: string | null) {
    let step: 'pair' | 'reveal' | 'asking' = 'pair';
    let commit: Uint8Array | null = null;
    let name = '';
    const nonce = newNonce();
    const send = (m: ToBrowser) => {
      for (const part of line.seal(m)) ws.send(part, { binary: true });
    };
    ws.on('message', (data, binary) => {
      let m: ToComputer | undefined;
      try {
        if (!binary) throw new Error('binary only');
        m = line.open(toBytes(data)) as ToComputer | undefined;
      } catch {
        return ws.terminate();
      }
      if (!m) return;
      if (step === 'pair' && m.t === 'pair' && typeof m.commit === 'string') {
        if (this.asking.size >= MAX_ASKING) {
          send({ t: 'refused', reason: 'Too many browsers ask at the same time. Try again in a minute.' });
          return ws.close();
        }
        commit = fromHex(m.commit.slice(0, 64));
        name = browserName(userAgent, typeof m.name === 'string' ? m.name : '');
        step = 'reveal';
        send({ t: 'nonce', nonce: toHex(nonce) });
      } else if (step === 'reveal' && m.t === 'reveal' && typeof m.nonce === 'string') {
        const theirs = fromHex(m.nonce.slice(0, 64));
        if (!commit || !checkCommit(commit, theirs)) {
          send({ t: 'refused', reason: 'The pairing check failed.' });
          return ws.close();
        }
        step = 'asking';
        this.pending.delete(ws);
        const request: PairRequest = {
          id: crypto.randomUUID(),
          name,
          code: codeOf(this.ownKey().publicKey, fromHex(key), nonce, theirs),
          userAgent,
          fingerprint: fingerprintOf(fromHex(key)),
          at: Date.now(),
        };
        const a: Asking = {
          request,
          key,
          ws,
          line,
          timer: setTimeout(() => this.endAsking(a, 'Nobody answered on the computer in time.'), ASK_MS),
        };
        this.asking.set(request.id, a);
        send({ t: 'asking' });
        this.changed();
      } else ws.terminate();
    });
    ws.on('close', () => {
      for (const a of this.asking.values()) if (a.ws === ws) this.endAsking(a, null);
    });
  }

  private endAsking(a: Asking, reason: string | null) {
    if (!this.asking.delete(a.request.id)) return;
    clearTimeout(a.timer);
    if (reason && a.ws.readyState === WebSocket.OPEN) {
      for (const part of a.line.seal({ t: 'refused', reason } satisfies ToBrowser)) a.ws.send(part, { binary: true });
      a.ws.close();
    }
    this.changed();
  }

  /** The person clicked Allow on this computer. */
  allow(id: string, rights: RemoteRights) {
    const a = this.asking.get(id);
    if (!a) throw new Error('This browser does not ask any more.');
    clearTimeout(a.timer);
    this.asking.delete(id);
    const clean = cleanRights(rights);
    this.saved.browsers = [
      ...this.saved.browsers.filter((b) => b.key !== a.key),
      { key: a.key, name: a.request.name, rights: clean, addedAt: Date.now(), lastSeen: Date.now() },
    ];
    this.save();
    if (a.ws.readyState === WebSocket.OPEN) {
      for (const part of a.line.seal({ t: 'paired', rights: clean } satisfies ToBrowser))
        a.ws.send(part, { binary: true });
      a.ws.removeAllListeners('message');
      a.ws.removeAllListeners('close');
      this.serve(a.ws, a.line, a.key);
    }
    this.changed();
  }

  deny(id: string) {
    const a = this.asking.get(id);
    if (a) this.endAsking(a, 'The person on the computer said no.');
  }

  setRights(key: string, rights: RemoteRights) {
    const b = this.saved.browsers.find((x) => x.key === key);
    if (!b) throw new Error('This browser is gone.');
    b.rights = cleanRights(rights);
    this.save();
    for (const v of this.views)
      if (v.key === key) {
        v.rights = b.rights;
        v.say({ t: 'rights', rights: b.rights });
      }
    this.changed();
  }

  forget(key: string) {
    this.saved.browsers = this.saved.browsers.filter((b) => b.key !== key);
    this.save();
    for (const v of this.views) if (v.key === key) v.close(CLOSE.notYours, 'this browser was removed');
    this.changed();
  }
}

function toBytes(data: WebSocket.RawData): Uint8Array {
  if (Buffer.isBuffer(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data));
  return new Uint8Array(data);
}

async function post(url: string, body: unknown) {
  return call(url, 'POST', null, body);
}

async function call(url: string, method: string, token: string | null, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let json: Record<string, unknown> & { error?: string; error_description?: string } = {};
  try {
    json = JSON.parse(text);
  } catch {}
  // biome-ignore lint/suspicious/noExplicitAny: the caller reads the fields it knows
  return { ok: res.ok, status: res.status, json: json as any };
}
