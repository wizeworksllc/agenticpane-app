/** The link of the daemon, the cloud and a browser line, all on this computer. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RemoteStatus } from '@agenticpane/protocol';
import {
  CLOSE,
  ComputerLine,
  challengeOfMany,
  DEFAULT_RIGHTS,
  fromHex,
  newKey,
  RELAY_PATHS,
  type Socket,
  type StaticKey,
} from '@agenticpane/remote';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { RemoteLink, type RemoteView } from '../../../packages/daemon/src/remote.ts';
import { type Cloud, startCloud } from '../src/server.ts';
import { fakeApple } from './fake-apple.ts';

const ORIGIN = 'http://localhost:1';
let cloud: Cloud;
let apple: Awaited<ReturnType<typeof fakeApple>>;
let dir: string;
let link: RemoteLink;
let cookie: string;
let last: RemoteStatus | null = null;
let awake = false;
let setUpMs = 60_000;
const calls: { op: string; args: unknown }[] = [];
let lastView: RemoteView | null = null;

async function until<T>(what: () => T | null | undefined | false, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = what();
    if (v) return v;
    if (Date.now() > end) throw new Error('It did not happen in time.');
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function call(p: string, o: { method?: string; body?: unknown; cookie?: string } = {}) {
  const res = await fetch(cloud.url + p, {
    method: o.method ?? (o.body === undefined ? 'GET' : 'POST'),
    headers: {
      origin: ORIGIN,
      ...(o.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(o.cookie ? { cookie: o.cookie } : {}),
    },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const text = await res.text();
  // biome-ignore lint/suspicious/noExplicitAny: a test reads what it needs
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, cookies: res.headers.getSetCookie() };
}

function browser(key: StaticKey, computerKey: Uint8Array, computerId: string, events: unknown[] = []) {
  return new ComputerLine({
    key,
    computerKey,
    socket: () =>
      new WebSocket(cloud.url.replace('http', 'ws') + RELAY_PATHS.browser(computerId), {
        headers: { cookie, origin: ORIGIN },
      }) as unknown as Socket,
    onEvent: (ev) => events.push(ev),
  });
}

/** Like the passkey of a phone. */
function device() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const id = crypto.randomBytes(16).toString('base64url');
  const passkey = {
    id,
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
    alg: -7,
  };
  const prove = (challenge: string, o: { type?: string; origin?: string; flags?: number; host?: string } = {}) => {
    const site = new URL(cloud.url);
    const type = o.type ?? 'webauthn.get';
    const client = Buffer.from(JSON.stringify({ type, challenge, origin: o.origin ?? site.origin }));
    const rp = crypto
      .createHash('sha256')
      .update(o.host ?? site.hostname)
      .digest();
    const auth = Buffer.concat([rp, Buffer.from([o.flags ?? 0x05, 0, 0, 0, 0])]);
    const signed = Buffer.concat([auth, crypto.createHash('sha256').update(client).digest()]);
    return {
      id,
      clientData: client.toString('base64url'),
      authData: auth.toString('base64url'),
      signature: type === 'webauthn.get' ? crypto.sign('sha256', signed, privateKey).toString('base64url') : '',
    };
  };
  return { passkey, prove };
}

beforeAll(async () => {
  apple = await fakeApple();
  cloud = await startCloud({
    push: apple.push,
    database: 'memory',
    publicUrl: ORIGIN,
    secret: 'x'.repeat(40),
    port: 0,
    rateLimit: false,
    log: () => {},
  });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-link-'));
  link = new RemoteLink({
    dataDir: dir,
    log: () => {},
    computerName: 'Test PC',
    alertMs: 200,
    get setUpMs() {
      return setUpMs;
    },
    awake: {
      error: null,
      set: (on) => {
        awake = on;
      },
      stop: () => {
        awake = false;
      },
    },
    onStatus: (s) => {
      last = s;
    },
    handle: async (op, args, view) => {
      calls.push({ op, args });
      lastView = view;
      if (op === 'state') return { agents: [{ id: 'a1', title: 'Fix the login' }] };
      return null;
    },
  });
  const r = await call('/api/auth/sign-up/email', {
    body: { email: 'ada@example.com', password: 'a long test password 1', name: 'Ada' },
  });
  cookie = r.cookies.map((c) => c.split(';')[0]).join('; ');
}, 60_000);

afterAll(async () => {
  apple?.close();
  link?.stop();
  await cloud?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('control from the web', () => {
  let computerId: string;
  let computerKey: Uint8Array;
  const browserKey = newKey();

  it('signs the computer in with a code that the person types in the browser', async () => {
    const s = await link.startSignIn(cloud.url);
    expect(s.signIn?.userCode).toMatch(/^[A-Z0-9]{8}$/);
    expect(s.signIn?.url).toContain('/device?user_code=');
    // What the /device page does: check the code while signed in, then approve.
    expect((await call(`/api/auth/device?user_code=${s.signIn!.userCode}`, { cookie })).status).toBe(200);
    expect((await call('/api/auth/device/approve', { body: { userCode: s.signIn!.userCode }, cookie })).status).toBe(
      200,
    );
    const online = await until(() => last?.link === 'online' && last);
    expect(online).toMatchObject({ signedIn: true, email: 'ada@example.com', computerName: 'Test PC', enabled: true });
    expect(fs.readFileSync(path.join(dir, 'remote.json'), 'utf8')).not.toContain('privateKey');
    const list = await call('/api/computers', { cookie });
    expect(list.json).toHaveLength(1);
    expect(list.json[0].online).toBe(true);
    computerId = list.json[0].id;
    computerKey = fromHex(list.json[0].publicKey);
  }, 30_000);

  it('lets a new browser in only after the person allows it, with the same code on both screens', async () => {
    const line = browser(browserKey, computerKey, computerId);
    await line.connect();
    expect(line.status).toBe('unpaired');
    expect(line.computerName).toBe('Test PC');
    await expect(line.call('state')).rejects.toThrow('not ready');
    const code = await line.pair('My phone');
    expect(line.status).toBe('asking');
    const asked = await until(() => last?.requests[0]);
    expect(asked.code).toBe(code);
    expect(asked.name).toBe('My phone');
    link.allow(asked.id, DEFAULT_RIGHTS);
    await until(() => line.status === 'ready');
    expect(line.rights).toEqual(DEFAULT_RIGHTS);
    expect(await line.call('state')).toEqual({ agents: [{ id: 'a1', title: 'Fix the login' }] });
    expect(last?.browsers).toEqual([expect.objectContaining({ name: 'My phone', online: true })]);
    line.close();
  });

  it('knows the browser the next time, and checks its rights on every call', async () => {
    const events: unknown[] = [];
    const line = browser(browserKey, computerKey, computerId, events);
    await line.connect();
    expect(line.status).toBe('ready');
    await line.call('agent.answer', { id: 'a1', questionId: 'q', yes: true });
    expect(calls.at(-1)).toEqual({ op: 'agent.answer', args: { id: 'a1', questionId: 'q', yes: true } });
    const before = calls.length;
    await expect(line.call('term.write', { id: 'a1', data: 'rm -rf /\r' })).rejects.toThrow('not allowed');
    await expect(line.call('shutdown', { stopAgents: true })).rejects.toThrow('not allowed');
    await expect(line.call('remote.allow', { id: 'x' })).rejects.toThrow('not allowed');
    expect(calls.length).toBe(before);

    // The person gives this browser the right to type.
    const key = last!.browsers[0]!.key;
    link.setRights(key, { ...DEFAULT_RIGHTS, type: true });
    await until(() => line.rights?.type);
    await line.call('term.write', { id: 'a1', data: 'yes\r' });
    expect(calls.at(-1)?.op).toBe('term.write');

    // The daemon sends the state and the terminals the same way as to a window.
    lastView!.send({ ev: 'term.data', id: 'a1', seq: 1, data: 'hello' });
    await until(() => events.length);
    expect(events[0]).toEqual({ ev: 'term.data', id: 'a1', seq: 1, data: 'hello' });

    // The person removes this browser: its line closes at once, and it must pair again.
    link.forget(key);
    await until(() => line.status === 'closed');
    expect(line.closeCode).toBe(CLOSE.notYours);
    const again = browser(browserKey, computerKey, computerId);
    await again.connect();
    expect(again.status).toBe('unpaired');
    again.close();
  });

  it('refuses when the person says no, and a browser that uses a wrong key for the computer', async () => {
    const line = browser(newKey(), computerKey, computerId);
    await line.connect();
    const asking = line.pair('Someone');
    await asking;
    const asked = await until(() => last?.requests[0]);
    link.deny(asked.id);
    await until(() => line.status === 'refused');
    expect(line.reason).toContain('said no');

    const wrong = browser(newKey(), newKey().publicKey, computerId);
    await expect(wrong.connect()).rejects.toThrow();
  });

  it('lets a manager allow a browser from far away, but only after the person confirmed it there', async () => {
    const key = newKey();
    const boss = browser(key, computerKey, computerId);
    await boss.connect();
    await boss.pair('iPad');
    link.allow((await until(() => last?.requests[0])).id, DEFAULT_RIGHTS);
    await until(() => boss.status === 'ready');
    const begin = (action: unknown) => boss.call<{ challenge: string; passkey: string }>('manage.begin', { action });
    const finish = (proof: unknown, passkey?: unknown) => boss.call('manage.finish', { proof, passkey });

    // Seeing and answering is not managing.
    await expect(begin({ do: 'enroll' })).rejects.toThrow('not allowed');
    expect(boss.manage).toBeNull();
    const hex = last!.browsers.find((b) => b.name === 'iPad')!.key;
    link.setRights(hex, { ...DEFAULT_RIGHTS, manage: true });
    await until(() => boss.manage);
    // Before it is set up, it learns nothing about the others.
    expect(boss.manage).toMatchObject({ ready: false, canSetUp: true, browsers: [], requests: [] });
    await expect(boss.call('manage.deny', { id: 'x' })).rejects.toThrow('Set this browser up');

    // Too late: somebody else may hold the device now. Turning Manage off and on gives a new chance.
    setUpMs = 0;
    link.setRights(hex, DEFAULT_RIGHTS);
    link.setRights(hex, { ...DEFAULT_RIGHTS, manage: true });
    await expect(begin({ do: 'enroll' })).rejects.toThrow('time to set this up is over');
    setUpMs = 60_000;
    link.setRights(hex, { ...DEFAULT_RIGHTS, manage: true });
    await expect(begin({ do: 'enroll' })).rejects.toThrow('time to set this up is over');
    link.setRights(hex, DEFAULT_RIGHTS);
    link.setRights(hex, { ...DEFAULT_RIGHTS, manage: true });

    const phone = device();
    const forget = { do: 'forget', key: hex };
    await expect(begin(forget)).rejects.toThrow('Set this browser up');
    // The set-up also needs a person that the device checked.
    let c = (await begin({ do: 'enroll' })).challenge;
    await expect(finish(phone.prove(c, { type: 'webauthn.create', flags: 0x01 }), phone.passkey)).rejects.toThrow(
      'did not check',
    );
    c = (await begin({ do: 'enroll' })).challenge;
    await finish(phone.prove(c, { type: 'webauthn.create' }), phone.passkey);
    await until(() => boss.manage?.ready);
    await expect(begin({ do: 'enroll' })).rejects.toThrow('set up already');
    expect(JSON.stringify(link.status())).not.toContain(phone.passkey.publicKey);

    // A new browser asks. The manager sees the same code.
    const line = browser(newKey(), computerKey, computerId);
    await line.connect();
    const code = await line.pair('Laptop');
    const asked = await until(() => boss.manage?.requests[0]);
    expect(asked).toMatchObject({ name: 'Laptop', code });
    const allow = { do: 'allow', id: asked.id, rights: { ...DEFAULT_RIGHTS, type: true } };

    // Each of these must fail, and leave the browser outside.
    const other = device();
    const wrong: [string, (c: string) => unknown][] = [
      ['no check of the person', (c) => phone.prove(c, { flags: 0x01 })],
      ['another site', (c) => phone.prove(c, { origin: 'https://evil.example' })],
      ['a passkey of another site', (c) => phone.prove(c, { host: 'evil.example' })],
      ['another passkey', (c) => other.prove(c)],
      ['another passkey with our name', (c) => ({ ...other.prove(c), id: phone.passkey.id })],
      ['no signature', (c) => ({ ...phone.prove(c), signature: '' })],
      ['a made passkey, not a confirmation', (c) => phone.prove(c, { type: 'webauthn.create' })],
      ['an old challenge', () => phone.prove(c)],
      ['nothing', () => undefined],
    ];
    for (const [what, prove] of wrong) {
      const { challenge } = await begin(allow);
      await expect(finish(prove(challenge)), what).rejects.toThrow();
      // A wrong answer uses the challenge up.
      await expect(finish(phone.prove(challenge)), what).rejects.toThrow('too long');
    }
    expect(line.status).toBe('asking');

    const good = await begin(allow);
    expect(good.passkey).toBe(phone.passkey.id);
    const proof = phone.prove(good.challenge);
    // What it confirms is what it said at first: more words in the answer change nothing.
    await boss.call('manage.finish', { proof, action: { ...allow, rights: { ...allow.rights, manage: true } } });
    await until(() => line.status === 'ready');
    expect(line.rights).toEqual({ ...DEFAULT_RIGHTS, type: true });
    await expect(finish(proof)).rejects.toThrow('too long');
    await expect(line.call('manage.begin', { action: allow })).rejects.toThrow('not allowed');
    await expect(line.call('manage.deny', { id: 'x' })).rejects.toThrow('not allowed');

    // One confirmation for several computers: good only when the challenge of this computer is in it.
    const many = (all: unknown) => Buffer.from(challengeOfMany(all)!).toString('base64url');
    const theirs = crypto.randomBytes(32).toString('base64url');
    const wrongMany: [string, (c: string) => { proof: unknown; all: unknown }][] = [
      ['only another computer', () => ({ proof: phone.prove(many([theirs])), all: [theirs] })],
      ['a list that was not signed', (c) => ({ proof: phone.prove(many([theirs])), all: [theirs, c] })],
      ['another order', (c) => ({ proof: phone.prove(many([theirs, c])), all: [c, theirs] })],
      ['no list', () => ({ proof: phone.prove(theirs), all: [] })],
      ['not a list', (c) => ({ proof: phone.prove(c), all: c })],
      ['words in the list', (c) => ({ proof: phone.prove(c), all: [c, 'x\ny'] })],
      ['another passkey', (c) => ({ proof: other.prove(many([c, theirs])), all: [c, theirs] })],
      ['signed for one, sent for many', (c) => ({ proof: phone.prove(c), all: [c] })],
    ];
    const typed = boss.manage!.browsers.find((b) => b.name === 'Laptop')!;
    const change = { do: 'rights', key: typed.key, was: typed.rights, rights: { ...typed.rights, start: true } };
    for (const [what, make] of wrongMany) {
      const { challenge } = await begin(change);
      await expect(boss.call('manage.finish', make(challenge)), what).rejects.toThrow();
      await expect(finish(phone.prove(challenge)), what).rejects.toThrow('too long');
    }
    expect(line.rights?.start).toBe(false);
    c = (await begin(change)).challenge;
    await boss.call('manage.finish', { proof: phone.prove(many([theirs, c])), all: [theirs, c] });
    await until(() => line.rights?.start);
    link.setRights(typed.key, typed.rights);
    await until(() => !line.rights?.start);

    // Changing rights and removing need it too.
    const laptop = boss.manage!.browsers.find((b) => b.name === 'Laptop')!.key;
    const typing = { ...DEFAULT_RIGHTS, type: true };
    // A screen that shows old rights changes nothing, also when they change during the confirmation.
    await expect(begin({ do: 'rights', key: laptop, was: DEFAULT_RIGHTS, rights: typing })).rejects.toThrow('changed');
    c = (await begin({ do: 'rights', key: laptop, was: typing, rights: { ...typing, stop: true } })).challenge;
    link.setRights(laptop, DEFAULT_RIGHTS);
    await expect(finish(phone.prove(c))).rejects.toThrow('changed');
    link.setRights(laptop, typing);
    await until(() => line.rights?.type);
    c = (await begin({ do: 'rights', key: laptop, was: typing, rights: DEFAULT_RIGHTS })).challenge;
    await finish(phone.prove(c));
    await until(() => !line.rights?.type);
    c = (await begin({ do: 'forget', key: laptop })).challenge;
    await finish(phone.prove(c));
    await until(() => line.status === 'closed');

    // No longer a manager: it is out at once, and its passkey is gone too.
    c = (await begin(forget)).challenge;
    link.setRights(hex, DEFAULT_RIGHTS);
    await expect(finish(phone.prove(c))).rejects.toThrow('not allowed');
    link.setRights(hex, { ...DEFAULT_RIGHTS, manage: true });
    await until(() => boss.manage?.ready === false);
    boss.close();
  }, 30_000);

  it('gives one browser one set of rights, and lets a removed one do nothing more', async () => {
    const key = newKey();
    const asks = async () => {
      const b = browser(key, computerKey, computerId);
      await b.connect();
      await b.pair('Two tabs');
      return b;
    };
    const one = await asks();
    const two = await asks();
    await until(() => one.status === 'refused');
    expect(last!.requests).toHaveLength(1);
    link.allow(last!.requests[0]!.id, { ...DEFAULT_RIGHTS, type: true });
    await until(() => two.status === 'ready');
    await two.call('term.write', { id: 'a1', data: 'x' });

    // Removed: what it sends in the same moment does not run any more.
    const before = calls.length;
    const late = two.call('term.write', { id: 'a1', data: 'too late' }).catch(() => 'refused');
    link.forget(last!.browsers.find((b) => b.name === 'Two tabs')!.key);
    await until(() => two.status === 'closed');
    expect(await late).toBe('refused');
    expect(calls.length).toBe(before);
  });

  it('alerts only the devices that asked for it, and says only how many agents wait', async () => {
    const [c] = (await call('/api/computers', { cookie })).json;
    const computerKey = fromHex(c.publicKey);
    const phone = browser(newKey(), computerKey, c.id);
    await phone.connect();
    await phone.pair('Phone');
    const r = await until(() => last?.requests[0]);
    link.allow(r.id, DEFAULT_RIGHTS);
    await until(() => phone.status === 'ready');
    const key = link.status().browsers.at(-1)!.key;

    const quiet = () => new Promise((ok) => setTimeout(ok, 500));
    const token = 'ab'.repeat(32);
    expect((await call('/api/push', { body: { token } })).status).toBe(401);
    expect((await call('/api/push', { body: { token: 'x' }, cookie })).status).toBe(400);
    const { address } = (await call('/api/push', { body: { token, sandbox: true }, cookie })).json;
    expect((await call('/api/push', { body: { token }, cookie })).json.address).toBe(address);

    // What waited before is no news, and the computer does not know the address yet.
    link.waiting(['old q']);
    link.waiting(['old q', 'a 1']);
    await quiet();
    expect(apple.got).toEqual([]);
    await expect(phone.call('alerts.set', { address: 'x' })).rejects.toThrow('not right');
    await phone.call('alerts.set', { address });
    expect(JSON.stringify(link.status())).not.toContain(address);

    // A question that the person answers at once stays quiet.
    link.waiting(['a 2']);
    link.waiting([]);
    await quiet();
    expect(apple.got).toEqual([]);

    link.waiting(['a 3']);
    await until(() => apple.got.length === 1);
    expect(apple.got[0]).toMatchObject({ token, topic: 'com.agenticpane.app', collapse: c.id });
    expect(apple.got[0]!.payload).toEqual({
      aps: { alert: { title: 'Test PC', body: 'An agent needs you.' }, sound: 'default', 'thread-id': c.id },
    });
    // The same question is not news twice. A second one is.
    link.waiting(['a 3']);
    await quiet();
    expect(apple.got.length).toBe(1);
    link.waiting(['a 3', 'b 1']);
    await until(() => apple.got.length === 2);
    expect(apple.got[1]!.payload.aps.alert.body).toBe('2 agents need you.');

    // Without a link it waits, and says it later.
    link.setEnabled(false);
    link.waiting(['a 3', 'b 1', 'c 1']);
    await quiet();
    expect(apple.got.length).toBe(2);
    link.setEnabled(true);
    await until(() => apple.got.length === 3);

    // A device that may see nothing, and one that was removed, hear nothing.
    link.setRights(key, { ...DEFAULT_RIGHTS, see: false });
    link.waiting(['d 1']);
    await quiet();
    link.setRights(key, DEFAULT_RIGHTS);
    link.forget(key);
    link.waiting(['d 2']);
    await quiet();
    expect(apple.got.length).toBe(3);
  }, 30_000);

  it('never alerts the device of another person, one that signed out, or one without the app', async () => {
    const send = async (to: string[]) => {
      const [row] = await cloud.db.query<import('../src/computers.ts').ComputerRow>('SELECT * FROM computer');
      await cloud.push.alert({ ...row!, id: crypto.randomUUID() }, to, 1);
    };
    const before = apple.got.length;
    const other = await call('/api/auth/sign-up/email', {
      body: { name: 'Eve', email: 'eve@example.com', password: 'a long test password 1' },
    });
    const eve = other.cookies.map((x) => x.split(';')[0]).join('; ');
    const join = async (token: string, who: string) =>
      (await call('/api/push', { body: { token }, cookie: who })).json.address as string;
    const hers = await join('cd'.repeat(32), eve);
    await send([hers]);
    expect(apple.got.length).toBe(before);

    const mine = await join('ef'.repeat(32), cookie);
    await send([mine, hers, 'nobody']);
    expect(apple.got.length).toBe(before + 1);
    // The app is gone from the device: the address goes too.
    apple.gone.add('ef'.repeat(32));
    await send([mine]);
    expect(await cloud.db.query('SELECT 1 FROM push WHERE address = $1', [mine])).toEqual([]);

    const next = await join('12'.repeat(32), cookie);
    expect((await call('/api/push', { method: 'DELETE', cookie })).status).toBe(200);
    await send([next]);
    expect((await call('/api/auth/sign-out', { body: {}, cookie: eve })).status).toBe(200);
    expect(await cloud.db.query('SELECT 1 FROM push')).toEqual([]);
    expect(apple.got.length).toBe(before + 1);

    // A computer that says too much is cut short.
    const [row] = await cloud.db.query<import('../src/computers.ts').ComputerRow>('SELECT * FROM computer');
    const again = await join('34'.repeat(32), cookie);
    for (let i = 0; i < 30; i++) await cloud.push.alert(row!, [again], 1);
    expect(apple.got.length - before - 1).toBeLessThanOrEqual(10);
  }, 30_000);

  it('deletes an account with its password only, and cuts its computers and browsers off at once', async () => {
    const up = await call('/api/auth/sign-up/email', {
      body: { name: 'Gone', email: 'gone@example.com', password: 'a long test password 1' },
    });
    const me = up.cookies.map((x) => x.split(';')[0]).join('; ');
    const id = up.json.user.id as string;
    const code = await call('/api/auth/device/code', { body: { client_id: 'agenticpane-desktop' } });
    await call(`/api/auth/device?user_code=${code.json.user_code}`, { cookie: me });
    await call('/api/auth/device/approve', { body: { userCode: code.json.user_code }, cookie: me });
    const tok = await call('/api/auth/device/token', {
      body: {
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code: code.json.device_code,
        client_id: 'agenticpane-desktop',
      },
    });
    const bearer = { authorization: `Bearer ${tok.json.access_token}` };
    const made = await fetch(`${cloud.url}/api/computer`, {
      method: 'POST',
      headers: { ...bearer, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Old PC', publicKey: Buffer.from(newKey().publicKey).toString('hex') }),
    });
    expect(made.status).toBe(200);
    const pc = (await made.json()) as { id: string };
    expect((await call('/api/push', { body: { token: '56'.repeat(32) }, cookie: me })).status).toBe(200);
    // A code that was approved and not used yet.
    const spare = await call('/api/auth/device/code', { body: { client_id: 'agenticpane-desktop' } });
    await call(`/api/auth/device?user_code=${spare.json.user_code}`, { cookie: me });
    await call('/api/auth/device/approve', { body: { userCode: spare.json.user_code }, cookie: me });

    const ws = cloud.url.replace('http', 'ws');
    const ended = (s: WebSocket) => new Promise<number>((ok) => s.once('close', (c) => ok(c)));
    const open = (s: WebSocket) => new Promise((ok, no) => s.once('open', ok).once('error', no));
    const computer = new WebSocket(ws + RELAY_PATHS.computer, { headers: bearer });
    const computerEnd = ended(computer);
    await open(computer);
    const page = new WebSocket(ws + RELAY_PATHS.browser(pc.id), { headers: { cookie: me, origin: ORIGIN } });
    const pageEnd = ended(page);
    await open(page);

    const rows = async () => {
      const n: Record<string, number> = {};
      for (const [t, col] of [
        ['user', 'id'],
        ['session', 'userId'],
        ['account', 'userId'],
        ['deviceCode', 'userId'],
        ['computer', 'user_id'],
        ['push', 'user_id'],
      ] as const)
        n[t] = (await cloud.db.query(`SELECT 1 FROM "${t}" WHERE "${col}" = $1`, [id])).length;
      return n;
    };
    const before = await rows();
    for (const n of Object.values(before)) expect(n).toBeGreaterThan(0);

    const remove = (body: unknown, who?: string) => call('/api/auth/delete-user', { body, cookie: who });
    expect((await remove({ password: 'a long test password 1' })).status).toBe(401);
    expect((await remove({}, me)).status).toBe(400);
    expect((await remove({ password: 'not the password' }, me)).status).toBe(400);
    expect(await rows()).toEqual(before);

    expect((await remove({ password: 'a long test password 1' }, me)).status).toBe(200);
    expect(await computerEnd).toBe(CLOSE.signedOut);
    expect(await pageEnd).toBe(CLOSE.signedOut);
    expect(await rows()).toEqual({ user: 0, session: 0, account: 0, deviceCode: 0, computer: 0, push: 0 });
    expect((await call('/api/computers', { cookie: me })).status).toBe(401);
    expect((await fetch(`${cloud.url}/api/computer`, { headers: bearer })).status).toBe(401);
    // Everybody else stays.
    expect((await call('/api/computers', { cookie })).status).toBe(200);
  }, 30_000);

  it('never lets more than three browsers ask at the same time', async () => {
    const all = await Promise.all(
      Array.from({ length: 6 }, async () => {
        const b = browser(newKey(), computerKey, computerId);
        await b.connect();
        return b;
      }),
    );
    const out = await Promise.allSettled(all.map((b) => b.pair('Many')));
    expect(out.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(last!.requests).toHaveLength(3);
    for (const b of all) b.close();
    await until(() => last!.requests.length === 0);
  });

  it('does not let a browser try codes until it gets the one that it wants', async () => {
    let tries = 0;
    let why = '';
    for (; tries < 30 && !why; tries++) {
      const b = browser(newKey(), computerKey, computerId);
      await b.connect();
      await b.pair('Many codes').catch((e: Error) => {
        why = e.message;
      });
      b.close();
    }
    expect(why).toContain('Too many tries');
    expect(tries).toBeLessThanOrEqual(13);
  });

  it('keeps the computer awake only while the person wants it and the link is on', async () => {
    expect(link.status().awake.on).toBe(false);
    expect(awake).toBe(false);
    link.setAwake(true);
    expect(awake).toBe(true);
    link.setEnabled(false);
    expect(awake).toBe(false);
    link.setEnabled(true);
    expect(awake).toBe(true);
    await until(() => last?.link === 'online');
  });

  it('turns the link off and on, and signs out', async () => {
    link.setEnabled(false);
    expect(link.status().link).toBe('off');
    await until(async () => false, 300).catch(() => {});
    expect((await call('/api/computers', { cookie })).json[0].online).toBe(false);
    link.setEnabled(true);
    await until(() => last?.link === 'online');
    await link.signOut();
    expect(link.status()).toMatchObject({ signedIn: false, enabled: false, link: 'off' });
    expect(awake).toBe(false);
    expect((await call('/api/computers', { cookie })).json).toEqual([]);
  });

  it('hears it when the computer is removed on the website', async () => {
    const s = await link.startSignIn(cloud.url);
    await call(`/api/auth/device?user_code=${s.signIn!.userCode}`, { cookie });
    await call('/api/auth/device/approve', { body: { userCode: s.signIn!.userCode }, cookie });
    await until(() => last?.link === 'online');
    const [c] = (await call('/api/computers', { cookie })).json;
    expect((await call(`/api/computers/${c.id}`, { method: 'DELETE', cookie })).status).toBe(200);
    const out = await until(() => last && !last.signedIn && last);
    expect(out.error).toContain('signed out');
  }, 30_000);
});
