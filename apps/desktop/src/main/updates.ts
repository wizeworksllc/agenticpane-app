/**
 * New versions of the app. No Electron here, so a unit test can run it.
 *
 * The app asks the cloud for a short link to <build>/latest.json, reads it, and compares the version with its own.
 * To update, it gets the installer with another short link, checks its size and its SHA-256, and checks its
 * signature when the build is signed (or when this app is signed, so an update can never drop the signature).
 * On a Mac the download is a zip, and updates-mac.ts puts it in place.
 * It never updates without the person's click. See apps/cloud/README.md, "Downloads".
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** The builds that can update themselves. Each has its own folder in the storage. */
export type Build = 'windows' | 'mac-arm64';
const FILES: Record<Build, RegExp> = {
  windows: /^windows\/[^?#\\]+\.exe$/,
  'mac-arm64': /^mac-arm64\/[^?#\\]+\.zip$/,
};

/** The build for this computer, or null when we make none. */
export const buildFor = (platform: NodeJS.Platform, arch: string): Build | null =>
  platform === 'win32' ? 'windows' : platform === 'darwin' && arch === 'arm64' ? 'mac-arm64' : null;

/** What latest.json says about the newest build. */
export interface Latest {
  version: string;
  file: string;
  size: number;
  sha256: string;
  signed: boolean;
}

/** The company in the signature of a signed build. */
export const PUBLISHER = 'Wize Works LLC';

/** 1.2.10 is newer than 1.2.9. A build after a dash (1.2.0-beta) comes before 1.2.0. */
export function newer(a: string, b: string): boolean {
  const parse = (v: string) => {
    const [main = '', pre] = v.trim().replace(/^v/, '').split('-', 2);
    return { n: main.split('.').map((x) => Number.parseInt(x, 10) || 0), pre: pre ?? null };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.n[i] ?? 0) - (y.n[i] ?? 0);
    if (d) return d > 0;
  }
  if (x.pre === y.pre) return false;
  if (x.pre === null) return true;
  if (y.pre === null) return false;
  return x.pre > y.pre;
}

const isLatest = (v: unknown, build: Build): v is Latest => {
  const l = v as Latest;
  return (
    !!l &&
    typeof l.version === 'string' &&
    FILES[build].test(String(l.file)) &&
    Number.isSafeInteger(l.size) &&
    l.size > 0 &&
    /^[0-9a-f]{64}$/.test(String(l.sha256)) &&
    typeof l.signed === 'boolean'
  );
};

/** The newest build, or null when there is none yet. Throws when the cloud cannot be reached. */
export async function fetchLatest(
  server: string,
  f: typeof fetch = fetch,
  build: Build = 'windows',
): Promise<Latest | null> {
  // The Windows apps that are out there ask without a name, so that stays the question for Windows.
  const which = build === 'windows' ? '' : `?for=${build}`;
  const info = (await (await f(`${server}/api/update${which}`, { cache: 'no-store' })).json()) as {
    ready?: boolean;
    latest?: string;
  };
  if (!info.ready || !info.latest) return null;
  const r = await f(info.latest, { cache: 'no-store' });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`The update server said ${r.status}.`);
  const latest: unknown = await r.json();
  if (!isLatest(latest, build)) throw new Error('The update server sent something that is not an update.');
  return latest;
}

/**
 * Gets the installer into `dir`, and checks that it is the file that latest.json names.
 * A half file never has the name of the installer.
 */
export async function download(
  server: string,
  latest: Latest,
  dir: string,
  progress: (part: number) => void,
  f: typeof fetch = fetch,
): Promise<string> {
  fs.mkdirSync(dir, { recursive: true });
  const name = path.basename(latest.file);
  const done = path.join(dir, name);
  const half = `${done}.part`;
  const build = latest.file.split('/')[0];
  const r = await f(`${server}/api/update/${build}?file=${encodeURIComponent(latest.file)}`);
  if (!r.ok || !r.body) throw new Error(`The download failed (${r.status}).`);
  const hash = crypto.createHash('sha256');
  let got = 0;
  let told = 0;
  const count = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, c) {
      got += chunk.byteLength;
      if (got > latest.size) throw new Error('The download is bigger than it should be.');
      hash.update(chunk);
      const part = got / latest.size;
      if (part - told >= 0.01 || got === latest.size) {
        told = part;
        progress(part);
      }
      c.enqueue(chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(r.body.pipeThrough(count) as never), fs.createWriteStream(half));
    if (got !== latest.size) throw new Error('The download stopped before the end.');
    if (hash.digest('hex') !== latest.sha256) throw new Error('The download is not the file that was published.');
    fs.rmSync(done, { force: true });
    fs.renameSync(half, done);
    return done;
  } catch (e) {
    fs.rmSync(half, { force: true });
    throw e;
  }
}

/** The Windows signature of a file: who signed it, or null when it has no valid signature. */
export function signerOf(file: string): string | null {
  if (process.platform !== 'win32') return null;
  const ps = `$s = Get-AuthenticodeSignature -LiteralPath $env:AP_FILE; if ($s.Status -eq 'Valid') { $s.SignerCertificate.Subject }`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, AP_FILE: file },
    timeout: 60_000,
  });
  const subject = r.status === 0 ? r.stdout.trim() : '';
  return subject || null;
}

/** True when the subject of a signature names our company, as `CN=Wize Works LLC, O=Wize Works LLC, ...`. */
export const ours = (subject: string | null) =>
  !!subject && subject.split(/,\s*/).some((part) => part === `CN=${PUBLISHER}` || part === `O=${PUBLISHER}`);

/** Throws unless the installer may run. `mustSign`: the build says it is signed, or this app is signed. */
export function checkSignature(file: string, mustSign: boolean, signer: (f: string) => string | null = signerOf) {
  if (!mustSign) return;
  if (!ours(signer(file))) throw new Error(`The new version is not signed by ${PUBLISHER}. It was not installed.`);
}

/** Removes old installers that we downloaded. */
export function cleanDownloads(dir: string, keep?: string) {
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const full = path.join(dir, name);
    if (full !== keep) fs.rmSync(full, { force: true });
  }
}

/**
 * Up to 0.2.1 the installer put the app in a folder named after the code's package: "@agenticpanedesktop".
 * An update from there moves it to "AgenticPane", next to it. Null when the app is where it should be.
 */
export function installDir(execPath: string): string | null {
  const dir = path.win32.dirname(execPath);
  return path.win32.basename(dir).toLowerCase() === '@agenticpanedesktop'
    ? path.win32.join(path.win32.dirname(dir), 'AgenticPane')
    : null;
}

/**
 * The command line of the installer for an update: silent, then start the app. `/D=` must be last and has no
 * quotes, even with spaces, so the line is written by hand (spawn's windowsVerbatimArguments).
 */
export const installerArgs = (dir: string | null) => ['/S', '--updated', '--force-run', ...(dir ? [`/D=${dir}`] : [])];

/**
 * Starts the installer and waits until Windows has started it. Only then may the app close.
 * The program name gets its quotes through argv0: with windowsVerbatimArguments Node adds none. A quoted `file`
 * fails (ENOENT), which is the bug that stopped every update from 0.2.2.
 */
export function runInstaller(
  exe: string,
  args: string[],
  run: typeof import('node:child_process').spawn,
): Promise<void> {
  return new Promise((ok, fail) => {
    const c = run(exe, args, {
      argv0: `"${exe}"`,
      detached: true,
      stdio: 'ignore',
      windowsVerbatimArguments: true,
    });
    c.once('error', (e) => fail(new Error(`The installer did not start: ${e.message}`)));
    c.once('spawn', () => {
      c.unref();
      ok();
    });
  });
}

/**
 * Shortcuts of ours that point to a program that is gone (the app moved), pointed at this app again.
 * The installer fixes the Start menu and the desktop. A taskbar pin only the app can fix.
 */
export function repairLinks(
  execPath: string,
  folders: string[],
  read: (lnk: string) => string | null,
  write: (lnk: string, target: string) => void,
): string[] {
  const fixed: string[] = [];
  for (const folder of folders) {
    let names: string[];
    try {
      names = fs.readdirSync(folder);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!/^AgenticPane.*\.lnk$/i.test(name)) continue;
      const lnk = path.join(folder, name);
      const target = read(lnk);
      if (!target || path.win32.basename(target).toLowerCase() !== 'agenticpane.exe' || fs.existsSync(target)) continue;
      write(lnk, execPath);
      fixed.push(lnk);
    }
  }
  return fixed;
}
