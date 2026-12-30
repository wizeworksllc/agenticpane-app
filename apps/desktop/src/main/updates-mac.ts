/**
 * Puts a new version in place on a Mac. There is no installer: the download is a zip with the whole app. We unpack it
 * next to this app, check it, and change the two names. The old app stays until the new one is in its place.
 * No Electron here, so a unit test can run it.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PUBLISHER } from './updates.ts';

const APP_ID = 'com.agenticpane.desktop';
/** Signed with an Apple Developer ID that Apple gave to our company. */
const OURS = [
  'anchor apple generic',
  'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
  'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
  `certificate leaf[subject.O] = "${PUBLISHER}"`,
].join(' and ');

const run = (file: string, args: string[]) => {
  const r = spawnSync(file, args, { encoding: 'utf8', timeout: 180_000 });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr || r.error?.message || '').trim() };
};

/** `/Applications/AgenticPane.app` for the program inside it, or null when it does not run from an app. */
export function bundleOf(execPath: string): string | null {
  const m = /^(.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath);
  return m ? m[1]! : null;
}

/** Throws when this app cannot be replaced where it is, before anything is downloaded. */
export function checkPlace(bundle: string) {
  // macOS runs a downloaded app from a hidden read-only copy until the person moves it. A .dmg is read-only too.
  if (bundle.includes('/AppTranslocation/') || bundle.startsWith('/Volumes/'))
    throw new Error('Move AgenticPane to the Applications folder first. Then it can update itself.');
  try {
    fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
    fs.accessSync(bundle, fs.constants.W_OK);
  } catch {
    throw new Error(`This account may not change ${bundle}. Install the new version by hand.`);
  }
}

/** Signed by our company, and not changed since. */
export const signedByUs = (bundle: string) =>
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', `-R=${OURS}`, bundle]).ok;

const stagingOf = (bundle: string) => path.join(path.dirname(bundle), '.AgenticPane-update');

/** Unpacks the zip next to this app, on the same disk, and checks that it is the app and the version we asked for. */
export function unpack(
  zip: string,
  bundle: string,
  version: string,
  mustSign: boolean,
  signed: (bundle: string) => boolean = signedByUs,
): string {
  const staging = stagingOf(bundle);
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { mode: 0o700 });
  try {
    const r = run('/usr/bin/ditto', ['-x', '-k', zip, staging]);
    if (!r.ok) throw new Error(`The new version could not be unpacked. ${r.err}`);
    const next = path.join(staging, 'AgenticPane.app');
    const info = (key: string) =>
      run('/usr/bin/plutil', ['-extract', key, 'raw', path.join(next, 'Contents', 'Info.plist')]).out;
    if (info('CFBundleIdentifier') !== APP_ID || info('CFBundleShortVersionString') !== version)
      throw new Error('The download is not the version that was published.');
    // Also a build for tests has a seal. It shows that no file is missing or changed.
    const seal = run('/usr/bin/codesign', ['--verify', '--deep', '--strict', next]);
    // The first line says what is wrong. It names our own folder, which says nothing to the person.
    const why = (seal.err.split('\n')[0] ?? '').replaceAll(`${staging}${path.sep}`, '');
    if (!seal.ok) throw new Error(`The new version is damaged. It was not installed. (${why})`);
    if (mustSign && !signed(next))
      throw new Error(`The new version is not signed by ${PUBLISHER}. It was not installed.`);
    return next;
  } catch (e) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw e;
  }
}

/** Changes the names. When the second change fails, the old app comes back. */
export function swap(bundle: string, next: string) {
  const old = path.join(stagingOf(bundle), 'old.app');
  fs.renameSync(bundle, old);
  try {
    fs.renameSync(next, bundle);
  } catch (e) {
    fs.renameSync(old, bundle);
    throw e;
  }
}

/** Waits until this app is closed, removes the old one and starts the new one. It lives longer than this app. */
export function relaunch(bundle: string, pid = process.pid, open = '/usr/bin/open') {
  const script = 'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; rm -rf "$2"; shift 2; exec "$@"';
  const data = process.env.AGENTICPANE_DATA;
  // `open` starts the app as Finder does, so nothing of our own environment goes along.
  const start = [open, ...(data ? ['--env', `AGENTICPANE_DATA=${data}`] : []), bundle];
  spawn('/bin/sh', ['-c', script, 'sh', String(pid), stagingOf(bundle), ...start], {
    cwd: '/',
    detached: true,
    stdio: 'ignore',
  }).unref();
}
