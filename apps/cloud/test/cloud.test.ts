import {
  CLOSE,
  Initiator,
  Line,
  newKey,
  RELAY_PATHS,
  type RelayToComputer,
  Responder,
  toHex,
} from '@agenticpane/remote';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { DESKTOP_CLIENT } from '../src/auth.ts';
import { type Cloud, startCloud } from '../src/server.ts';

let cloud: Cloud;
let base: string;
const PASSWORD = 'a long test password 1';

beforeAll(async () => {
  cloud = await startCloud({
    database: 'memory',
    publicUrl: 'http://localhost:1',
    secret: 'x'.repeat(40),
    port: 0,
    rateLimit: false,
    log: () => {},
  });
  base = cloud.url;
}, 60_000);
afterAll(() => cloud?.close());

/** The web app asks with its own origin, so the cloud must think it is the public address. */
const ORIGIN = 'http://localhost:1';

async function call(
  p: string,
  o: { method?: string; body?: unknown; cookie?: string; token?: string; origin?: string } = {},
) {
  const headers: Record<string, string> = { origin: o.origin ?? ORIGIN };
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  if (o.cookie) headers.cookie = o.cookie;
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  const res = await fetch(base + p, {
    method: o.method ?? (o.body === undefined ? 'GET' : 'POST'),
    headers,
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {}
  // biome-ignore lint/suspicious/noExplicitAny: a test reads what it needs
  return { status: res.status, json: json as any, cookies: res.headers.getSetCookie() };
}

const cookieOf = (cookies: string[]) => cookies.map((c) => c.split(';')[0]).join('; ');

async function signUp(email: string) {
  const r = await call('/api/auth/sign-up/email', { body: { email, password: PASSWORD, name: email.split('@')[0] } });
  expect(r.status).toBe(200);
  return cookieOf(r.cookies);
}

/** The device flow, as the desktop app runs it, with the person who approves in the browser. */
async function signInComputer(cookie: string) {
  const code = await call('/api/auth/device/code', { body: { client_id: DESKTOP_CLIENT } });
  expect(code.status).toBe(200);
  expect(code.json.verification_uri).toBe('http://localhost:1/device');
  const wait = await call('/api/auth/device/token', {
    body: {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: code.json.device_code,
      client_id: DESKTOP_CLIENT,
    },
  });
  expect(wait.json.error).toBe('authorization_pending');
  // The /device page first checks the code while signed in. That ties the code to this person.
  const check = await call(`/api/auth/device?user_code=${encodeURIComponent(code.json.user_code)}`, { cookie });
  expect(check.status).toBe(200);
  const ok = await call('/api/auth/device/approve', { body: { userCode: code.json.user_code }, cookie });
  expect(ok.json).toEqual({ success: true });
  // The desktop asks again after the interval. Better Auth says "slow_down" when it asks too fast.
  await new Promise((r) => setTimeout(r, 5_100));
  const token = await call('/api/auth/device/token', {
    body: {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: code.json.device_code,
      client_id: DESKTOP_CLIENT,
    },
  });
  expect(token.status).toBe(200);
  return token.json.access_token as string;
}

type Sock = WebSocket & { inbox: Buffer[]; wake: (() => void) | null };

/** Keeps every message from the start, so a test never misses one that came early. */
function open(p: string, headers: Record<string, string>): Sock {
  const ws = new WebSocket(base.replace('http', 'ws') + p, { headers }) as Sock;
  ws.binaryType = 'nodebuffer';
  ws.inbox = [];
  ws.wake = null;
  ws.on('message', (d) => {
    ws.inbox.push(d as Buffer);
    ws.wake?.();
  });
  ws.on('error', () => {});
  return ws;
}

const opened = (ws: WebSocket) =>
  new Promise<void>((ok, fail) => {
    ws.once('open', () => ok());
    ws.once('unexpected-response', (_q, res) => fail(new Error(`HTTP ${res.statusCode}`)));
    ws.once('error', fail);
  });
const closed = (ws: WebSocket) => new Promise<number>((ok) => ws.once('close', (code) => ok(code)));
async function next(ws: Sock): Promise<Buffer> {
  while (!ws.inbox.length) await new Promise<void>((ok) => (ws.wake = ok));
  return ws.inbox.shift()!;
}

describe('the cloud', () => {
  let cookie: string;
  let token: string;
  let computerId: string;
  const computerKey = newKey();

  it('never keeps a password as plain text: only a salted scrypt hash', async () => {
    await signUp('hash-check@example.com');
    const rows = await cloud.db.query<{ password: string }>(
      `select a.password from account a join "user" u on u.id = a."userId" where u.email = $1`,
      ['hash-check@example.com'],
    );
    expect(rows).toHaveLength(1);
    const stored = rows[0]!.password;
    expect(stored).not.toContain(PASSWORD);
    // Better Auth writes salt:key, both hex: a 16-byte salt and a 64-byte scrypt key.
    expect(stored).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
    const again = await call('/api/auth/sign-up/email', {
      body: { email: 'hash-check-2@example.com', password: PASSWORD, name: 'two' },
    });
    expect(again.status).toBe(200);
    const [other] = await cloud.db.query<{ password: string }>(
      `select a.password from account a join "user" u on u.id = a."userId" where u.email = $1`,
      ['hash-check-2@example.com'],
    );
    // The same password gives a different hash, because each one has its own salt.
    expect(other!.password).not.toBe(stored);
  });

  it('signs a computer in with the device flow and lists it for the browser', async () => {
    cookie = await signUp('ada@example.com');
    token = await signInComputer(cookie);
    const reg = await call('/api/computer', {
      body: { name: 'Desk\u0007 PC', publicKey: toHex(computerKey.publicKey) },
      token,
    });
    expect(reg.status).toBe(200);
    expect(reg.json.name).toBe('Desk PC');
    expect(reg.json.email).toBe('ada@example.com');
    computerId = reg.json.id;
    const list = await call('/api/computers', { cookie });
    expect(list.json).toEqual([
      expect.objectContaining({ id: computerId, online: false, publicKey: toHex(computerKey.publicKey) }),
    ]);
    // The same computer signs in again: it stays one computer.
    const again = await signInComputer(cookie);
    const reg2 = await call('/api/computer', {
      body: { name: 'Desk PC', publicKey: toHex(computerKey.publicKey) },
      token: again,
    });
    expect(reg2.json.id).toBe(computerId);
    expect((await call('/api/computer', { token })).status).toBe(401);
    token = again;
  }, 30_000);

  it('refuses a bad key, a missing token, and a browser cookie as a computer token', async () => {
    expect((await call('/api/computer', { body: { name: 'x', publicKey: 'nope' }, token })).status).toBe(400);
    expect((await call('/api/computer', {})).status).toBe(401);
    const raw = cookie.split('=')[1]!.split('.')[0]!;
    // The cookie is signed, but its first part is the session token. A page cannot read it (HttpOnly).
    expect((await call('/api/computer', { token: raw })).status).toBe(404);
    expect((await call('/api/computers', {})).status).toBe(401);
  });

  it('passes encrypted messages between the browser and the computer, and cannot read them', async () => {
    const control = open(RELAY_PATHS.computer, { authorization: `Bearer ${token}` });
    await opened(control);
    const ready = JSON.parse(String(await next(control))) as RelayToComputer;
    expect(ready).toEqual({ t: 'ready', computerId });
    expect((await call('/api/computers', { cookie })).json[0].online).toBe(true);

    const browserKey = newKey();
    const browser = open(RELAY_PATHS.browser(computerId), { cookie, origin: ORIGIN });
    await opened(browser);
    const i = new Initiator(browserKey, computerKey.publicKey);
    browser.send(await i.first(), { binary: true });
    const o = JSON.parse(String(await next(control))) as RelayToComputer & { t: 'open' };
    expect(o.t).toBe('open');

    const channel = open(RELAY_PATHS.channel(o.channel), { authorization: `Bearer ${token}` });
    await opened(channel);
    const r = new Responder(computerKey);
    const seen = await r.first(await next(channel));
    expect(toHex(seen.remoteStatic)).toBe(toHex(browserKey.publicKey));
    const two = await r.second();
    channel.send(two.message, { binary: true });
    const one = await i.second(await next(browser));
    const b = new Line(one);
    const c = new Line(two);

    for (const m of b.seal({ t: 'call', id: 1, op: 'state', args: {} })) browser.send(m, { binary: true });
    expect(c.open(await next(channel))).toEqual({ t: 'call', id: 1, op: 'state', args: {} });
    const big = 'y'.repeat(150_000);
    const parts = c.seal({ big });
    for (const m of parts) channel.send(m, { binary: true });
    let got: unknown;
    while (got === undefined) got = b.open(await next(browser));
    expect(got).toEqual({ big });

    // The computer goes away: the browser hears it.
    const gone = closed(browser);
    control.close();
    expect(await gone).toBe(CLOSE.offline);
    channel.close();
  });

  it('refuses a browser socket from another site, from another account, and while the computer is offline', async () => {
    const other = await signUp('bob@example.com');
    await expect(
      opened(open(RELAY_PATHS.browser(computerId), { cookie, origin: 'https://evil.example' })),
    ).rejects.toThrow('403');
    await expect(opened(open(RELAY_PATHS.browser(computerId), { cookie: other, origin: ORIGIN }))).rejects.toThrow(
      '404',
    );
    await expect(opened(open(RELAY_PATHS.browser(computerId), { origin: ORIGIN }))).rejects.toThrow('401');
    const offline = open(RELAY_PATHS.browser(computerId), { cookie, origin: ORIGIN });
    expect(await closed(offline)).toBe(CLOSE.offline);
    await expect(opened(open(RELAY_PATHS.computer, { authorization: 'Bearer nope' }))).rejects.toThrow('401');
    await expect(opened(open(RELAY_PATHS.channel('made-up'), { authorization: `Bearer ${token}` }))).rejects.toThrow(
      '404',
    );
  });

  it('signs the computer out when the browser removes it', async () => {
    const control = open(RELAY_PATHS.computer, { authorization: `Bearer ${token}` });
    await opened(control);
    await next(control);
    const gone = closed(control);
    expect(
      (await call(`/api/computers/${computerId}`, { method: 'DELETE', cookie, origin: 'https://evil.example' })).status,
    ).toBe(403);
    expect((await call(`/api/computers/${computerId}`, { method: 'DELETE', cookie })).status).toBe(200);
    expect(await gone).toBe(CLOSE.signedOut);
    expect((await call('/api/computer', { token })).status).toBe(401);
    expect((await call('/api/computers', { cookie })).json).toEqual([]);
  });
});

describe('mail that really goes out', () => {
  it('a new account confirms its email first, and the link signs it in', async () => {
    const sent: { to: string; link: string }[] = [];
    const live = await startCloud({
      database: 'memory',
      publicUrl: 'http://localhost:2',
      secret: 'y'.repeat(40),
      port: 0,
      rateLimit: false,
      mailer: { live: true, send: async (m) => void sent.push(m) },
      log: () => {},
    });
    try {
      const at = (p: string, o: RequestInit = {}) =>
        fetch(live.url + p, { redirect: 'manual', ...o, headers: { origin: 'http://localhost:2', ...o.headers } });
      const json = { 'content-type': 'application/json' };
      const body = { email: 'mia@example.com', password: PASSWORD, name: 'Mia', callbackURL: '/device?user_code=AB' };
      const up = await at('/api/auth/sign-up/email', { method: 'POST', headers: json, body: JSON.stringify(body) });
      expect(up.status).toBe(200);
      expect(((await up.json()) as { token: string | null }).token).toBeNull();
      expect(sent.map((m) => m.to)).toEqual(['mia@example.com']);
      // Signing in before the email is confirmed fails, and a new link goes out.
      const early = await at('/api/auth/sign-in/email', {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ email: body.email, password: PASSWORD, callbackURL: '/' }),
      });
      expect(early.status).toBe(403);
      expect(sent).toHaveLength(2);
      // The link confirms the email, signs in, and goes back to the page where the person started.
      const link = new URL(sent[0]!.link);
      expect(link.origin).toBe('http://localhost:2');
      const open = await at(link.pathname + link.search);
      expect(open.status).toBe(302);
      expect(open.headers.get('location')).toBe('/device?user_code=AB');
      const cookie = cookieOf(open.headers.getSetCookie());
      const me = await at('/api/auth/get-session', { headers: { cookie } });
      expect(((await me.json()) as { user: { emailVerified: boolean } }).user.emailVerified).toBe(true);
    } finally {
      await live.close();
    }
  }, 60_000);
});

describe('Resend', () => {
  it('sends the link as text and as a link, and fails when Resend refuses', async () => {
    const { resendMailer } = await import('../src/mail.ts');
    const calls: { url: string; init: RequestInit }[] = [];
    let status = 200;
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response('{"id":"1"}', { status });
    }) as unknown as typeof fetch;
    const m = resendMailer({ apiKey: 're_test', from: 'AgenticPane <noreply@agenticpane.com>', fetch: fake });
    expect(m.live).toBe(true);
    await m.send({ to: 'a@example.com', subject: 'Reset', text: 'Open <this>', link: 'https://x/r?token=1&a=2' });
    expect(calls[0]!.url).toBe('https://api.resend.com/emails');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer re_test');
    const sent = JSON.parse(String(calls[0]!.init.body));
    expect(sent.to).toEqual(['a@example.com']);
    expect(sent.text).toContain('https://x/r?token=1&a=2');
    expect(sent.html).toContain('href="https://x/r?token=1&amp;a=2"');
    expect(sent.html).toContain('Open &lt;this&gt;');
    status = 422;
    await expect(m.send({ to: 'a@example.com', subject: 'x', text: 'x', link: 'https://x' })).rejects.toThrow(
      'Resend did not send the mail (422).',
    );
  });
});
