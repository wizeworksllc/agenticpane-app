import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkSignature,
  cleanDownloads,
  download,
  fetchLatest,
  type Latest,
  newer,
  ours,
} from '../src/main/updates.ts';

const SERVER = 'https://app.example.test';
const BODY = Buffer.from('MZ a fake installer '.repeat(5000));
const LATEST: Latest = {
  version: '0.2.0',
  file: 'windows/0.2.0-7/AgenticPane-Setup-0.2.0.exe',
  size: BODY.length,
  sha256: crypto.createHash('sha256').update(BODY).digest('hex'),
  signed: false,
};

/** The cloud and the storage, as one fake `fetch`. */
function fake(o: { latest?: unknown; body?: Buffer; ready?: boolean } = {}) {
  const asked: string[] = [];
  const f = (async (input: string) => {
    const url = String(input);
    asked.push(url);
    if (url === `${SERVER}/api/update`)
      return Response.json(o.ready === false ? { ready: false } : { ready: true, latest: 'https://store/latest.json' });
    if (url === 'https://store/latest.json') return Response.json(o.latest ?? LATEST);
    if (url.startsWith(`${SERVER}/api/update/windows?file=`)) return new Response(o.body ?? BODY);
    return new Response('no', { status: 404 });
  }) as unknown as typeof fetch;
  return { f, asked };
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ap-update-'));

describe('versions', () => {
  it('compare as numbers, and a test build comes before its release', () => {
    expect(newer('0.2.0', '0.1.0')).toBe(true);
    expect(newer('0.1.10', '0.1.9')).toBe(true);
    expect(newer('1.0.0', '0.9.9')).toBe(true);
    expect(newer('0.1.0', '0.1.0')).toBe(false);
    expect(newer('0.1.0', '0.2.0')).toBe(false);
    expect(newer('0.2.0', '0.2.0-beta.1')).toBe(true);
    expect(newer('0.2.0-beta.1', '0.2.0')).toBe(false);
    expect(newer('0.2.0-beta.2', '0.2.0-beta.1')).toBe(true);
  });
});

describe('looking for a new version', () => {
  it('reads latest.json through a short link from the cloud', async () => {
    const { f, asked } = fake();
    expect(await fetchLatest(SERVER, f)).toEqual(LATEST);
    expect(asked).toEqual([`${SERVER}/api/update`, 'https://store/latest.json']);
  });

  it('finds nothing before the first build, and refuses something that is not an update', async () => {
    expect(await fetchLatest(SERVER, fake({ ready: false }).f)).toBeNull();
    for (const latest of [
      { ...LATEST, sha256: 'abc' },
      { ...LATEST, file: 'windows/../x.exe?y' },
      { ...LATEST, size: -1 },
      { ...LATEST, signed: 'yes' },
    ])
      await expect(fetchLatest(SERVER, fake({ latest }).f)).rejects.toThrow('not an update');
  });
});

describe('the download', () => {
  it('keeps the installer only when its size and fingerprint are right', async () => {
    const dir = tmp();
    const parts: number[] = [];
    const file = await download(SERVER, LATEST, dir, (p) => parts.push(p), fake().f);
    expect(path.basename(file)).toBe('AgenticPane-Setup-0.2.0.exe');
    expect(fs.readFileSync(file).equals(BODY)).toBe(true);
    expect(parts.at(-1)).toBe(1);
    expect(fs.readdirSync(dir)).toEqual(['AgenticPane-Setup-0.2.0.exe']);
  });

  it('throws away a changed file, a short file and a long file', async () => {
    const dir = tmp();
    const changed = Buffer.from(BODY);
    changed[10] = 0;
    await expect(download(SERVER, LATEST, dir, () => {}, fake({ body: changed }).f)).rejects.toThrow(
      'not the file that was published',
    );
    await expect(download(SERVER, LATEST, dir, () => {}, fake({ body: BODY.subarray(1) }).f)).rejects.toThrow(
      'stopped before the end',
    );
    await expect(
      download(SERVER, LATEST, dir, () => {}, fake({ body: Buffer.concat([BODY, BODY]) }).f),
    ).rejects.toThrow('bigger than it should be');
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('removes old installers', () => {
    const dir = tmp();
    for (const n of ['a.exe', 'b.exe']) fs.writeFileSync(path.join(dir, n), 'x');
    cleanDownloads(dir, path.join(dir, 'b.exe'));
    expect(fs.readdirSync(dir)).toEqual(['b.exe']);
  });
});

describe('the signature', () => {
  it('must be ours when the build is signed, or when this app is signed', () => {
    expect(ours('CN=Wize Works LLC, O=Wize Works LLC, L=Somewhere, C=US')).toBe(true);
    expect(ours('CN=Wize Works LLC Fake, O=Someone Else')).toBe(false);
    expect(ours('CN=Microsoft Corporation, O=Microsoft Corporation')).toBe(false);
    expect(ours(null)).toBe(false);
    const signer = (s: string | null) => () => s;
    expect(() => checkSignature('x.exe', false, signer(null))).not.toThrow();
    expect(() => checkSignature('x.exe', true, signer(null))).toThrow('not signed by Wize Works LLC');
    expect(() => checkSignature('x.exe', true, signer('CN=Someone Else'))).toThrow('not signed by Wize Works LLC');
    expect(() => checkSignature('x.exe', true, signer('CN=Wize Works LLC, O=Wize Works LLC'))).not.toThrow();
  });

  it.runIf(process.platform === 'win32')(
    'reads a real Windows signature',
    async () => {
      const { signerOf } = await import('../src/main/updates.ts');
      const explorer = path.join(process.env.windir ?? 'C:\\Windows', 'explorer.exe');
      // Windows signs explorer.exe in a catalog, not in the file: the check sees no signature of ours either way.
      expect(ours(signerOf(explorer))).toBe(false);
      const plain = path.join(tmp(), 'plain.exe');
      fs.writeFileSync(plain, BODY);
      expect(signerOf(plain)).toBeNull();
    },
    60_000,
  );
});

describe('moving an old install', () => {
  it('moves only the old folder name, and puts /D= last', async () => {
    const { installDir, installerArgs } = await import('../src/main/updates.ts');
    expect(installDir('C:\\Users\\a b\\AppData\\Local\\Programs\\@agenticpanedesktop\\AgenticPane.exe')).toBe(
      'C:\\Users\\a b\\AppData\\Local\\Programs\\AgenticPane',
    );
    expect(installDir('C:\\Users\\a\\AppData\\Local\\Programs\\AgenticPane\\AgenticPane.exe')).toBeNull();
    expect(installDir('G:\\code\\release\\eleven\\win-unpacked\\AgenticPane.exe')).toBeNull();
    expect(installerArgs('C:\\x y\\AgenticPane')).toEqual([
      '/S',
      '--updated',
      '--force-run',
      '/D=C:\\x y\\AgenticPane',
    ]);
    expect(installerArgs(null)).toEqual(['/S', '--updated', '--force-run']);
  });

  it('points our shortcuts to a program that is gone at this app, and leaves the rest', async () => {
    const { repairLinks } = await import('../src/main/updates.ts');
    const dir = tmp();
    const alive = path.join(dir, 'AgenticPane.exe');
    fs.writeFileSync(alive, 'x');
    const links: Record<string, string> = {
      [path.join(dir, 'AgenticPane.lnk')]: path.join(dir, 'gone', 'AgenticPane.exe'),
      [path.join(dir, 'AgenticPane (2).lnk')]: alive,
      [path.join(dir, 'Other.lnk')]: path.join(dir, 'gone', 'AgenticPane.exe'),
      [path.join(dir, 'AgenticPane notes.lnk')]: path.join(dir, 'gone', 'notes.txt'),
    };
    for (const l of Object.keys(links)) fs.writeFileSync(l, '');
    const fixed = repairLinks(
      'C:\\new\\AgenticPane.exe',
      [dir, path.join(dir, 'missing')],
      (l) => links[l] ?? null,
      (l, t) => {
        links[l] = t;
      },
    );
    expect(fixed).toEqual([path.join(dir, 'AgenticPane.lnk')]);
    expect(links[path.join(dir, 'AgenticPane.lnk')]).toBe('C:\\new\\AgenticPane.exe');
    expect(links[path.join(dir, 'Other.lnk')]).toBe(path.join(dir, 'gone', 'AgenticPane.exe'));
  });
});
