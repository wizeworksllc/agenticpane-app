import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fetchLatest, type Latest } from '../src/main/updates.ts';
import { bundleOf, checkPlace, relaunch, signedByUs, swap, unpack } from '../src/main/updates-mac.ts';

const run = (file: string, ...args: string[]) => {
  const r = spawnSync(file, args, { encoding: 'utf8' });
  expect(r.status, r.stderr).toBe(0);
};
/** A very small app with a seal, as electron-builder makes for tests. */
function makeApp(dir: string, version: string, id = 'com.agenticpane.desktop') {
  const app = path.join(dir, 'AgenticPane.app');
  fs.mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true });
  fs.copyFileSync('/bin/echo', path.join(app, 'Contents', 'MacOS', 'AgenticPane'));
  fs.writeFileSync(
    path.join(app, 'Contents', 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleShortVersionString</key><string>${version}</string><key>CFBundleExecutable</key><string>AgenticPane</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`,
  );
  run('/usr/bin/codesign', '--force', '--sign', '-', app);
  return app;
}
const zipOf = (app: string) => {
  const zip = path.join(path.dirname(app), 'app.zip');
  run('/usr/bin/ditto', '-c', '-k', '--keepParent', app, zip);
  return zip;
};
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ap mac update '));
const versionOf = (app: string) =>
  /ShortVersionString<\/key><string>([^<]+)/.exec(
    fs.readFileSync(path.join(app, 'Contents', 'Info.plist'), 'utf8'),
  )![1];

describe('where a Mac app is', () => {
  it('finds the app around its program', () => {
    expect(bundleOf('/Applications/AgenticPane.app/Contents/MacOS/AgenticPane')).toBe('/Applications/AgenticPane.app');
    expect(bundleOf('/usr/local/bin/node')).toBeNull();
  });

  it('asks to move the app when macOS runs it from a read-only place', () => {
    for (const at of ['/Volumes/AgenticPane/AgenticPane.app', '/private/var/x/AppTranslocation/1/d/AgenticPane.app'])
      expect(() => checkPlace(at)).toThrow('Applications folder');
    expect(() => checkPlace('/nowhere/AgenticPane.app')).toThrow('by hand');
  });
});

describe('looking for a new version on a Mac', () => {
  const latest: Latest = {
    version: '0.3.0',
    file: 'mac-arm64/0.3.0-9/AgenticPane-0.3.0-arm64-mac.zip',
    size: 5,
    sha256: 'a'.repeat(64),
    signed: true,
  };
  const fake = (l: Latest) =>
    (async (url: string) =>
      Response.json(url.includes('/api/') ? { ready: true, latest: 'https://store/latest.json' } : l)) as typeof fetch;

  it('takes only a Mac download', async () => {
    expect(await fetchLatest('https://x.test', fake(latest), 'mac-arm64')).toEqual(latest);
    // A cloud from before the Mac version answers with the Windows build.
    const windows = { ...latest, file: 'windows/0.3.0-9/AgenticPane-Setup-0.3.0.exe' };
    await expect(fetchLatest('https://x.test', fake(windows), 'mac-arm64')).rejects.toThrow('not an update');
    await expect(fetchLatest('https://x.test', fake(latest), 'windows')).rejects.toThrow('not an update');
  });
});

describe.runIf(process.platform === 'darwin')('a new version on a Mac', () => {
  it('takes the place of the old one', () => {
    const here = tmp();
    const app = makeApp(here, '0.1.0');
    const next = unpack(zipOf(makeApp(tmp(), '0.2.0')), app, '0.2.0', false);
    expect(versionOf(app)).toBe('0.1.0');
    swap(app, next);
    expect(versionOf(app)).toBe('0.2.0');
    run('/usr/bin/codesign', '--verify', '--strict', app);
  });

  it('is refused when it is another version, another app, damaged, or not signed by us', () => {
    const here = tmp();
    const app = makeApp(here, '0.1.0');
    const good = zipOf(makeApp(tmp(), '0.2.0'));
    expect(() => unpack(good, app, '0.3.0', false)).toThrow('not the version');
    expect(() => unpack(zipOf(makeApp(tmp(), '0.2.0', 'com.other')), app, '0.2.0', false)).toThrow('not the version');
    const broken = makeApp(tmp(), '0.2.0');
    fs.writeFileSync(path.join(broken, 'Contents', 'MacOS', 'AgenticPane'), 'changed');
    expect(() => unpack(zipOf(broken), app, '0.2.0', false)).toThrow('damaged');
    expect(() => unpack(good, app, '0.2.0', true)).toThrow('not signed by Wize Works LLC');
    expect(versionOf(app)).toBe('0.1.0');
    expect(fs.readdirSync(here)).toEqual(['AgenticPane.app']);
  });

  it('does not take the signature of someone else for ours', () => {
    expect(signedByUs('/System/Applications/Calculator.app')).toBe(false);
  });

  it('brings the old app back when the change of names fails', () => {
    const here = tmp();
    const app = makeApp(here, '0.1.0');
    const next = unpack(zipOf(makeApp(tmp(), '0.2.0')), app, '0.2.0', false);
    fs.rmSync(next, { recursive: true });
    expect(() => swap(app, next)).toThrow();
    expect(versionOf(app)).toBe('0.1.0');
  });

  it('starts only after the old app has closed, and cleans up', async () => {
    const { spawn } = await import('node:child_process');
    const here = tmp();
    const app = path.join(here, 'AgenticPane.app');
    const staging = path.join(here, '.AgenticPane-update');
    fs.mkdirSync(staging);
    const out = path.join(here, 'started.txt');
    const open = path.join(here, 'open.sh');
    fs.writeFileSync(open, `#!/bin/sh\necho "$@" > "${out}"\n`, { mode: 0o755 });
    const old = spawn('/bin/sleep', ['30']);
    relaunch(app, old.pid, open);
    await new Promise((r) => setTimeout(r, 700));
    expect(fs.existsSync(out)).toBe(false);
    old.kill();
    // The shell makes the file first, and writes into it a moment later.
    const said = () => (fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '');
    for (let i = 0; i < 50 && !said(); i++) await new Promise((r) => setTimeout(r, 100));
    expect(said()).toContain(app);
    expect(fs.existsSync(staging)).toBe(false);
  });
});
