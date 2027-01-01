/**
 * Alerts for the iPhone and iPad app, through Apple's push service (APNs).
 *
 * A device signs up with the token that Apple gave it, and gets a random address. It gives this address only to the
 * computers that the person checked, inside the encrypted line. A computer then says "alert these addresses, 2 agents
 * wait". So a computer that the person never let in cannot alert anybody, and we never learn what an agent asks.
 */
import crypto from 'node:crypto';
import http2 from 'node:http2';
import { BadRequest, type ComputerRow } from './computers.ts';
import type { Db } from './db.ts';

export interface PushOptions {
  /** The .p8 key from Apple, as it is or in base64. */
  key: string;
  keyId: string;
  teamId: string;
  /** The app. */
  topic?: string;
  /** For tests: other servers than Apple's. */
  hosts?: { live: string; sandbox: string };
}

interface PushRow {
  address: string;
  token: string;
  sandbox: boolean;
}

const HOSTS = { live: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' };
/** Apple takes a token for 20 to 60 minutes. */
const TOKEN_MS = 45 * 60_000;
const WAIT_MS = 10_000;
/** An old question is no news any more. */
const USEFUL_S = 3600;
const MAX_TO = 50;
/** For each computer: some at once, and then one every ten seconds. */
const BURST = 10;
const REFILL_MS = 10_000;

export class Push {
  private o: PushOptions | null;
  private db: Db;
  private log: (line: string) => void;
  private signed: { token: string; at: number } | null = null;
  private lines = new Map<string, http2.ClientHttp2Session>();
  private budget = new Map<string, { left: number; at: number }>();

  constructor(o: PushOptions | null, db: Db, log: (line: string) => void) {
    this.o = o;
    this.db = db;
    this.log = log;
  }

  get ready() {
    return !!this.o;
  }

  /** The same device of the same person keeps its address. */
  async join(userId: string, sessionId: string, token: unknown, sandbox: unknown): Promise<string> {
    if (typeof token !== 'string' || !/^[0-9a-f]{64,200}$/.test(token))
      throw new BadRequest('The push token is not right.');
    await this.db.query('DELETE FROM push WHERE (token = $1 AND user_id <> $2) OR (session_id = $3 AND token <> $1)', [
      token,
      userId,
      sessionId,
    ]);
    const [row] = await this.db.query<PushRow>(
      `INSERT INTO push (address, user_id, session_id, token, sandbox) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (token) DO UPDATE SET session_id = EXCLUDED.session_id, sandbox = EXCLUDED.sandbox RETURNING *`,
      [crypto.randomBytes(24).toString('base64url'), userId, sessionId, token, sandbox === true],
    );
    return row!.address;
  }

  async leave(sessionId: string) {
    await this.db.query('DELETE FROM push WHERE session_id = $1', [sessionId]);
  }

  /** What a computer said on its control socket. Nothing in it is trusted. */
  async alert(computer: ComputerRow, to: unknown, count: unknown) {
    if (!this.o || !Array.isArray(to) || !Number.isInteger(count) || (count as number) < 1) return;
    const want = new Set(to.slice(0, MAX_TO).filter((x): x is string => typeof x === 'string'));
    if (!want.size || !this.spend(computer.id)) return;
    // A device that signed out, or whose session ran out, gets nothing.
    const rows = await this.db.query<PushRow>(
      `SELECT p.address, p.token, p.sandbox FROM push p JOIN session s ON s.id = p.session_id
       WHERE p.user_id = $1 AND s."expiresAt" > CURRENT_TIMESTAMP`,
      [computer.user_id],
    );
    const n = Math.min(count as number, 999);
    const payload = JSON.stringify({
      aps: {
        alert: { title: computer.name, body: n === 1 ? 'An agent needs you.' : `${n} agents need you.` },
        sound: 'default',
        'thread-id': computer.id,
      },
    });
    await Promise.all(
      rows
        .filter((r) => want.has(r.address))
        .map((r) => this.send(r, computer.id, payload).catch((e) => this.log(`push: ${(e as Error).message}`))),
    );
  }

  close() {
    for (const l of this.lines.values()) l.destroy();
    this.lines.clear();
  }

  private spend(id: string): boolean {
    const now = Date.now();
    const b = this.budget.get(id) ?? { left: BURST, at: now };
    const left = Math.min(BURST, b.left + (now - b.at) / REFILL_MS);
    this.budget.set(id, { left: left < 1 ? left : left - 1, at: now });
    return left >= 1;
  }

  private async send(r: PushRow, computerId: string, payload: string) {
    const hosts = this.o!.hosts ?? HOSTS;
    const { status, reason } = await this.post(r.sandbox ? hosts.sandbox : hosts.live, r.token, computerId, payload);
    if (status === 200) return;
    // The person deleted the app, or this token is from another build of it.
    if (status === 410 || reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic')
      await this.db.query('DELETE FROM push WHERE address = $1', [r.address]);
    if (reason === 'ExpiredProviderToken') this.signed = null;
    this.log(`push: Apple said ${status} ${reason}`);
  }

  private post(host: string, token: string, computerId: string, payload: string) {
    return new Promise<{ status: number; reason: string }>((ok, fail) => {
      const req = this.line(host).request({
        ':method': 'POST',
        ':path': `/3/device/${token}`,
        authorization: `bearer ${this.token()}`,
        'apns-topic': this.o!.topic ?? 'com.agenticpane.app',
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'apns-expiration': String(Math.floor(Date.now() / 1000) + USEFUL_S),
        // One alert for each computer. A new one takes the place of the old one.
        'apns-collapse-id': computerId,
      });
      let status = 0;
      let body = '';
      req.setEncoding('utf8');
      req.setTimeout(WAIT_MS, () => req.close(http2.constants.NGHTTP2_CANCEL));
      req.on('response', (h) => {
        status = Number(h[':status']);
      });
      req.on('data', (d) => {
        body += d;
      });
      req.on('error', fail);
      req.on('close', () => {
        if (!status) return fail(new Error('Apple did not answer.'));
        let reason = '';
        try {
          reason = String(JSON.parse(body).reason ?? '');
        } catch {}
        ok({ status, reason });
      });
      req.end(payload);
    });
  }

  /** Apple wants one line that stays open. */
  private line(host: string) {
    const old = this.lines.get(host);
    if (old && !old.closed && !old.destroyed) return old;
    const l = http2.connect(host);
    const gone = () => {
      if (this.lines.get(host) === l) this.lines.delete(host);
    };
    l.on('error', gone);
    l.on('goaway', gone);
    l.on('close', gone);
    l.unref();
    this.lines.set(host, l);
    return l;
  }

  private token(): string {
    if (this.signed && Date.now() - this.signed.at < TOKEN_MS) return this.signed.token;
    const { key, keyId, teamId } = this.o!;
    const part = (x: object) => Buffer.from(JSON.stringify(x)).toString('base64url');
    const at = Date.now();
    const text = `${part({ alg: 'ES256', kid: keyId })}.${part({ iss: teamId, iat: Math.floor(at / 1000) })}`;
    const pem = key.includes('BEGIN') ? key : Buffer.from(key, 'base64').toString('utf8');
    const sig = crypto.sign('sha256', Buffer.from(text), { key: pem, dsaEncoding: 'ieee-p1363' });
    this.signed = { token: `${text}.${sig.toString('base64url')}`, at };
    return this.signed.token;
  }
}
