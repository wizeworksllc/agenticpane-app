/** The link of the daemon, the cloud and a browser line, all on this computer. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RemoteStatus } from '@agenticpane/protocol';
import {
  CLOSE,
  ComputerLine,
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

const ORIGIN = 'http://localhost:1';
let cloud: Cloud;
let dir: string;
let link: RemoteLink;
let cookie: string;
let last: RemoteStatus | null = null;
let awake = false;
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

beforeAll(async () => {
  cloud = await startCloud({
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
