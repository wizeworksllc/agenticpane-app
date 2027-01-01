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
  type ComputerToRelay,
  challengeOfMany,
  checkCommit,
  cleanRights,
  codeOf,
  fingerprintOf,
  fromHex,
  keyFromPrivate,
  Line,
  type ManageAction,
  newKey,
  newNonce,
  type Passkey,
  type PasskeyProof,
  RELAY_PATHS,
  type RelayToComputer,
  Responder,
  RIGHTS,
  type ToBrowser,
  type ToComputer,
  toHex,
} from '@agenticpane/remote';
import type { Msg } from '@agenticpane/wire';
import WebSocket from 'ws';
import { Awake } from './awake.ts';
import { checkNew, checkProof } from './passkey.ts';

export const DEFAULT_SERVER = 'https://app.agenticpane.com';
const CLIENT_ID = 'agenticpane-desktop';
const HANDSHAKE_MS = 15_000;
/** Long enough to get the device that manages this computer. */
const ASK_MS = 300_000;
const CONFIRM_MS = 120_000;
/** A new manager must make its passkey soon. Later, somebody else could hold that device. */
const SET_UP_MS = 10 * 60_000;
/** The browser sends its number at once after ours. */
const REVEAL_MS = 15_000;
const MAX_ASKING = 3;
/**
 * A browser learns the code before this computer does. So it could ask again and again until it gets the code that it
 * wants, and stop each time before anybody sees it. Every try that ends without an answer of the person counts.
 */
const MAX_TRIES = 12;
const TRIES_MS = 10 * 60_000;
/** A person at the computer answers a question at once. The phone stays quiet then. */
const ALERT_MS = 8_000;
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
  /** The passkey is only there for a browser that manages this computer. */
  browsers: (Omit<RemoteBrowser, 'online' | 'fingerprint'> & {
    passkey?: Passkey;
    setUpUntil?: number;
    /** Where the relay alerts this device. The device made it, and only this computer and the relay know it. */
    alerts?: string;
  })[];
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
  /** For tests: how long a new manager has to make its passkey. */
  setUpMs?: number;
  /** For tests: how long a question waits before the phone hears of it. */
  alertMs?: number;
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
  /** What this manager wants to do, until the person confirms it. */
  wants: { action: ManageAction; challenge: string; until: number } | null = null;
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
    // The socket still gives messages until the other side closes too. They must do nothing.
    this.rights = cleanRights({ see: false });
    this.ws.close(code, reason);
    this.closed();
  }
}

interface Asking {
  request: PairRequest;
  key: string;
  ws: WebSocket;
  line: Line;
  tried: { at: number };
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
  const app = /AgenticPane\//.test(ua)
    ? 'The AgenticPane app'
    : /Edg\//.test(ua)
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
  private tries = new Set<{ at: number }>();
  private asking = new Map<string, Asking>();
  /** Lines in the middle of the handshake or of pairing. */
  private pending = new Set<WebSocket>();
  readonly views = new Set<RemoteView>();
  private retry: NodeJS.Timeout | null = null;
  private backoff = 1_000;
  private stopped = false;
  /** The questions that wait now. `told`: the devices know of it. */
  private questions = new Map<string, { due: boolean; told: boolean; timer: NodeJS.Timeout | null }>();
  private questionsKnown = false;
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
    for (const q of this.questions.values()) if (q.timer) clearTimeout(q.timer);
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
      browsers: this.saved.browsers.map(({ passkey: _, setUpUntil: __, alerts: ___, ...b }) => ({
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
    this.tellManagers();
  }

  private tellManagers() {
    const online = new Set([...this.views].map((v) => v.key));
    for (const v of this.views) {
      const me = this.saved.browsers.find((b) => b.key === v.key);
      if (!me || !v.may('manage.begin')) continue;
      const ready = !!me.passkey;
      v.say({
        t: 'manage',
        status: {
          ready,
          canSetUp: !ready && Date.now() < (me.setUpUntil ?? 0),
          waiting: this.asking.size,
          browsers: (ready ? this.saved.browsers : []).map((b) => ({
            key: b.key,
            name: b.name,
            you: b.key === v.key,
            online: online.has(b.key),
            rights: b.rights,
          })),
          requests: (ready ? [...this.asking.values()] : []).map(({ request: r, key }) => ({
            id: r.id,
            key,
            name: r.name,
            code: r.code,
          })),
        },
      });
    }
  }

  /**
   * A browser that manages this computer. To allow a browser or to change rights, it first says what it wants, and gets
   * a challenge. The person confirms on that device (Face ID, a fingerprint or a passcode). Then we do what it said at
   * first, once. To say no needs no confirmation: it gives nobody anything.
   */
  private manage(op: string, args: Msg, view: RemoteView): unknown {
    const me = this.saved.browsers.find((b) => b.key === view.key);
    if (!me?.rights.manage) throw new Error('This browser is not allowed to do that.');
    if (op === 'manage.deny') {
      if (!me.passkey) throw new Error('Set this browser up as a manager first.');
      this.deny(String(args.id), 'The person said no.');
      return null;
    }
    const inTime = () => {
      if (Date.now() >= (me.setUpUntil ?? 0))
        throw new Error('The time to set this up is over. Turn Manage off and on again for this browser.');
    };
    if (op === 'manage.begin') {
      const action = cleanAction(args.action);
      if (action.do === 'enroll' && me.passkey)
        throw new Error('This browser is set up already. To start again, turn Manage off and on, on the computer.');
      if (action.do === 'enroll') inTime();
      if (action.do === 'rights') this.mustBe(action.key, action.was);
      if (action.do !== 'enroll' && !me.passkey) throw new Error('Set this browser up as a manager first.');
      const challenge = crypto.randomBytes(32).toString('base64url');
      view.wants = { action, challenge, until: Date.now() + CONFIRM_MS };
      // `many`: this computer takes one confirmation for several computers.
      return { challenge, passkey: me.passkey?.id ?? null, many: true };
    }
    // One try for each challenge.
    const w = view.wants;
    view.wants = null;
    if (!w || Date.now() > w.until) throw new Error('This took too long. Try again.');
    const proof = (args.proof ?? {}) as PasskeyProof;
    let { challenge } = w;
    if (args.all !== undefined) {
      const hash = challengeOfMany(args.all);
      if (!hash || !(args.all as string[]).includes(challenge))
        throw new Error('This confirmation is not for this computer.');
      challenge = Buffer.from(hash).toString('base64url');
    }
    if (w.action.do === 'enroll') {
      if (me.passkey) throw new Error('This browser is set up already.');
      inTime();
      me.passkey = checkNew(args.passkey, proof, challenge, this.saved.server);
      this.save();
      this.changed();
      return null;
    }
    if (!me.passkey) throw new Error('Set this browser up as a manager first.');
    checkProof(me.passkey, proof, challenge, this.saved.server);
    if (w.action.do === 'allow') this.allow(w.action.id, w.action.rights);
    else if (w.action.do === 'rights') {
      this.mustBe(w.action.key, w.action.was);
      this.setRights(w.action.key, w.action.rights);
    } else this.forget(w.action.key);
    return null;
  }

  /** An old screen must not give back a right that somebody just took away. */
  private mustBe(key: string, was: RemoteRights) {
    const now = this.saved.browsers.find((b) => b.key === key)?.rights;
    if (!now) throw new Error('This browser is gone.');
    if (RIGHTS.some((r) => now[r] !== was[r]))
      throw new Error('The rights of this browser changed in the meantime. Look at them again.');
  }

  // ---------- alerts on a phone

  private setAlerts(key: string, address: unknown) {
    const b = this.saved.browsers.find((x) => x.key === key);
    if (!b) throw new Error('This browser is gone.');
    if (address === null) delete b.alerts;
    else if (typeof address === 'string' && /^[A-Za-z0-9_-]{32}$/.test(address)) b.alerts = address;
    else throw new Error('This address is not right.');
    this.save();
    return null;
  }

  /** The daemon says which questions wait now, one key for each. A new one that still waits after a while is news. */
  waiting(keys: string[]) {
    const now = new Set(keys);
    for (const [k, q] of this.questions)
      if (!now.has(k)) {
        if (q.timer) clearTimeout(q.timer);
        this.questions.delete(k);
      }
    for (const k of now) {
      if (this.questions.has(k)) continue;
      // What already waited when this program started is not news.
      const old = !this.questionsKnown;
      const q = { due: old, told: old, timer: null as NodeJS.Timeout | null };
      this.questions.set(k, q);
      if (old) continue;
      q.timer = setTimeout(() => {
        q.timer = null;
        q.due = true;
        this.alert();
      }, this.h.alertMs ?? ALERT_MS);
    }
    this.questionsKnown = true;
  }

  /** Says only how many agents wait. Without a link it waits for the next one. */
  private alert() {
    const news = [...this.questions.values()].filter((q) => q.due && !q.told);
    if (!news.length || this.link !== 'online' || this.control?.readyState !== WebSocket.OPEN) return;
    for (const q of news) q.told = true;
    const to = this.saved.browsers.filter((b) => b.rights.see && b.alerts).map((b) => b.alerts!);
    if (!to.length) return;
    this.control.send(JSON.stringify({ t: 'alert', to, count: this.questions.size } satisfies ComputerToRelay));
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
        this.alert();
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
      if (view.sock.destroyed) return;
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
      const answer = op.startsWith('manage.')
        ? (async () => this.manage(op, args as Msg, view))()
        : op === 'alerts.set'
          ? (async () => this.setAlerts(key, args.address))()
          : this.h.handle(op, args as Msg, view);
      answer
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
    let slow: NodeJS.Timeout | null = null;
    const full = () => {
      if (this.asking.size < MAX_ASKING) return false;
      send({ t: 'refused', reason: 'Too many browsers ask at the same time. Try again in a minute.' });
      ws.close();
      return true;
    };
    const nonce = newNonce();
    const tried = { at: Date.now() };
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
        if (full()) return;
        for (const t of this.tries) if (Date.now() - t.at > TRIES_MS) this.tries.delete(t);
        if (this.tries.size >= MAX_TRIES) {
          this.h.log('remote: too many tries to pair');
          send({ t: 'refused', reason: 'Too many tries to get access. Try again in 10 minutes.' });
          return ws.close();
        }
        tried.at = Date.now();
        this.tries.add(tried);
        commit = fromHex(m.commit.slice(0, 64));
        name = browserName(userAgent, typeof m.name === 'string' ? m.name : '');
        step = 'reveal';
        slow = setTimeout(() => ws.terminate(), REVEAL_MS);
        send({ t: 'nonce', nonce: toHex(nonce) });
      } else if (step === 'reveal' && m.t === 'reveal' && typeof m.nonce === 'string') {
        const theirs = fromHex(m.nonce.slice(0, 64));
        if (!commit || !checkCommit(commit, theirs)) {
          send({ t: 'refused', reason: 'The pairing check failed.' });
          return ws.close();
        }
        if (slow) clearTimeout(slow);
        // Another tab of the same browser: only its newest question counts.
        for (const o of [...this.asking.values()])
          if (o.key === key) this.endAsking(o, 'You asked again in another tab.');
        if (full()) return;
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
          tried,
          timer: setTimeout(() => this.endAsking(a, 'Nobody answered in time.'), ASK_MS),
        };
        this.asking.set(request.id, a);
        send({ t: 'asking' });
        this.changed();
      } else ws.terminate();
    });
    ws.on('close', () => {
      if (slow) clearTimeout(slow);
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

  /** The person clicked Allow, on this computer or on a device that manages it. */
  allow(id: string, rights: RemoteRights) {
    const a = this.asking.get(id);
    if (!a) throw new Error('This browser does not ask any more.');
    clearTimeout(a.timer);
    this.asking.delete(id);
    this.tries.delete(a.tried);
    const clean = cleanRights(rights);
    this.saved.browsers = [
      ...this.saved.browsers.filter((b) => b.key !== a.key),
      {
        key: a.key,
        name: a.request.name,
        rights: clean,
        addedAt: Date.now(),
        lastSeen: Date.now(),
        ...(clean.manage ? { setUpUntil: this.setUpUntil() } : {}),
      },
    ];
    this.save();
    // Another tab of this browser may be open with its old rights.
    this.tellRights(a.key, clean);
    if (a.ws.readyState === WebSocket.OPEN) {
      for (const part of a.line.seal({ t: 'paired', rights: clean } satisfies ToBrowser))
        a.ws.send(part, { binary: true });
      a.ws.removeAllListeners('message');
      a.ws.removeAllListeners('close');
      this.serve(a.ws, a.line, a.key);
    }
    this.changed();
  }

  deny(id: string, reason = 'The person on the computer said no.') {
    const a = this.asking.get(id);
    if (!a) return;
    this.tries.delete(a.tried);
    this.endAsking(a, reason);
  }

  setRights(key: string, rights: RemoteRights) {
    const b = this.saved.browsers.find((x) => x.key === key);
    if (!b) throw new Error('This browser is gone.');
    const before = b.rights.manage;
    b.rights = cleanRights(rights);
    // A manager that comes back starts again with a new set-up.
    if (!b.rights.manage) {
      delete b.passkey;
      delete b.setUpUntil;
    } else if (!before) b.setUpUntil = this.setUpUntil();
    this.save();
    this.tellRights(key, b.rights);
    this.changed();
  }

  private setUpUntil() {
    return Date.now() + (this.h.setUpMs ?? SET_UP_MS);
  }

  private tellRights(key: string, rights: RemoteRights) {
    for (const v of this.views)
      if (v.key === key && !v.sock.destroyed) {
        v.rights = rights;
        v.emit('rights');
        v.say({ t: 'rights', rights });
      }
  }

  forget(key: string) {
    this.saved.browsers = this.saved.browsers.filter((b) => b.key !== key);
    this.save();
    for (const v of this.views) if (v.key === key) v.close(CLOSE.notYours, 'this browser was removed');
    this.changed();
  }
}

function cleanAction(x: unknown): ManageAction {
  const a = (x ?? {}) as Record<string, unknown>;
  const rights = (r = a.rights) => cleanRights((r ?? {}) as Record<string, unknown>);
  if (a.do === 'enroll') return { do: 'enroll' };
  if (a.do === 'allow') return { do: 'allow', id: String(a.id), rights: rights() };
  if (a.do === 'rights') return { do: 'rights', key: String(a.key), was: rights(a.was ?? {}), rights: rights() };
  if (a.do === 'forget') return { do: 'forget', key: String(a.key) };
  throw new Error('This browser asked for something that does not exist.');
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
