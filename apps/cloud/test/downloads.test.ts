import {
  BlobSASPermissions,
  generateBlobSASQueryParameters,
  SASProtocol,
  StorageSharedKeyCredential,
} from '@azure/storage-blob';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { downloads } from '../src/downloads.ts';
import { type Cloud, startCloud } from '../src/server.ts';

// A made-up key, the shape of a real one.
const KEY = Buffer.alloc(64, 7).toString('base64');
const ACCOUNT = 'stagenticpanetest';
const FILE = 'windows/0.1.0-12/AgenticPane-Setup-0.1.0.exe';
const T = Date.parse('2026-12-23T10:00:30.500Z');

describe('download links', () => {
  it('are signed the way Azure signs them', () => {
    const d = downloads({ account: ACCOUNT, key: KEY, now: () => T });
    const mine = new URL(d.installerLink(FILE)!);
    const theirs = generateBlobSASQueryParameters(
      {
        containerName: 'downloads',
        blobName: FILE,
        permissions: BlobSASPermissions.parse('r'),
        startsOn: new Date('2026-12-23T09:55:30Z'),
        expiresOn: new Date('2026-12-23T10:15:30Z'),
        protocol: SASProtocol.Https,
        version: '2022-11-02',
        contentDisposition: 'attachment; filename="AgenticPane-Setup-0.1.0.exe"',
      },
      new StorageSharedKeyCredential(ACCOUNT, KEY),
    );
    expect(mine.origin).toBe(`https://${ACCOUNT}.blob.core.windows.net`);
    expect(mine.pathname).toBe(`/downloads/${FILE}`);
    expect(mine.searchParams.get('sig')).toBe(theirs.signature);
    expect(mine.searchParams.get('sp')).toBe('r');
    expect(mine.searchParams.get('se')).toBe('2026-12-23T10:15:30Z');
  });

  it('refuse a name that is not one of our installers', () => {
    const d = downloads({ account: ACCOUNT, key: KEY });
    for (const bad of [
      'windows/latest.json',
      'windows/../secret.exe',
      'windows/0.1.0/../../x/AgenticPane-Setup-0.1.0.exe',
      'windows/0.1.0/other.exe',
      `/${FILE}`,
      `${FILE}?x=1`,
    ])
      expect(d.installerLink(bad), bad).toBeNull();
  });
});

describe('the download routes', () => {
  let cloud: Cloud;
  const ORIGIN = 'http://localhost:1';
  beforeAll(async () => {
    cloud = await startCloud({
      database: 'memory',
      publicUrl: ORIGIN,
      secret: 'x'.repeat(40),
      port: 0,
      rateLimit: false,
      downloads: { account: ACCOUNT, key: KEY },
      log: () => {},
    });
  }, 60_000);
  afterAll(() => cloud?.close());

  async function signUp(email: string) {
    const r = await fetch(`${cloud.url}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'a long test password 1', name: 'x' }),
    });
    expect(r.status).toBe(200);
    return r.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
  }
  const get = (p: string, cookie?: string) =>
    fetch(cloud.url + p, { headers: cookie ? { cookie } : {}, redirect: 'manual' });

  it('gives every signed-in person a short link, and nobody else', async () => {
    expect((await get('/api/download')).status).toBe(401);
    const out = await get(`/api/download/windows?file=${encodeURIComponent(FILE)}`);
    expect(out.status).toBe(303);
    expect(out.headers.get('location')).toBe('/');

    const tester = await signUp('tester@example.com');
    const info = (await (await get('/api/download', tester)).json()) as { ready: boolean; latest: string };
    expect(info.ready).toBe(true);
    expect(new URL(info.latest).pathname).toBe('/downloads/windows/latest.json');
    const go = await get(`/api/download/windows?file=${encodeURIComponent(FILE)}`, tester);
    expect(go.status).toBe(302);
    const to = new URL(go.headers.get('location')!);
    expect(to.pathname).toBe(`/downloads/${FILE}`);
    expect(to.searchParams.get('rscd')).toBe('attachment; filename="AgenticPane-Setup-0.1.0.exe"');
    expect((await get('/api/download/windows?file=windows%2Flatest.json', tester)).status).toBe(400);
  });

  it('tells an installed app about a new version without an account', async () => {
    const info = (await (await get('/api/update')).json()) as { ready: boolean; latest: string };
    expect(info.ready).toBe(true);
    expect(new URL(info.latest).pathname).toBe('/downloads/windows/latest.json');
    const go = await get(`/api/update/windows?file=${encodeURIComponent(FILE)}`);
    expect(go.status).toBe(302);
    expect(new URL(go.headers.get('location')!).pathname).toBe(`/downloads/${FILE}`);
    expect((await get('/api/update/windows?file=windows%2Flatest.json')).status).toBe(400);
  });

  it('gives Macs their own build, and no other file', async () => {
    const info = (await (await get('/api/update?for=mac-arm64')).json()) as { latest: string };
    expect(new URL(info.latest).pathname).toBe('/downloads/mac-arm64/latest.json');
    for (const name of ['AgenticPane-0.3.0-arm64.dmg', 'AgenticPane-0.3.0-arm64-mac.zip']) {
      const go = await get(`/api/update/mac-arm64?file=${encodeURIComponent(`mac-arm64/0.3.0-9/${name}`)}`);
      expect(go.status).toBe(302);
      expect(new URL(go.headers.get('location')!).pathname).toBe(`/downloads/mac-arm64/0.3.0-9/${name}`);
    }
    expect((await get(`/api/update/mac-arm64?file=${encodeURIComponent(FILE)}`)).status).toBe(400);
    expect((await get('/api/update/mac-arm64?file=mac-arm64%2Flatest.json')).status).toBe(400);
    expect((await get('/api/update?for=toString')).status).toBe(404);
    expect((await get('/api/download/mac-arm64?file=x')).status).toBe(303);
  });

  it('lets the page read latest.json from storage', async () => {
    const csp = (await get('/api/health')).headers.get('content-security-policy')!;
    expect(csp).toContain(`connect-src 'self' ws://localhost:1 https://${ACCOUNT}.blob.core.windows.net;`);
  });
});
