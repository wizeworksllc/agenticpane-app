/** The update box behind the scenes: when to look, what the windows see, and the install. See updates.ts. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { app, ipcMain, shell } from 'electron';
import type { UpdateOp, UpdateStatus } from '../shared/bridge.ts';
import {
  buildFor,
  checkSignature,
  cleanDownloads,
  download,
  fetchLatest,
  installDir,
  installerArgs,
  type Latest,
  newer,
  ours,
  repairLinks,
  runInstaller,
  signerOf,
} from './updates.ts';
import { bundleOf, checkPlace, relaunch, signedByUs, swap, unpack } from './updates-mac.ts';
import { send, wins } from './windows.ts';

const SERVER = (process.env.AGENTICPANE_UPDATE_SERVER || 'https://app.agenticpane.com').replace(/\/+$/, '');
const EVERY = 6 * 60 * 60_000;
const FIRST = Number(process.env.AGENTICPANE_UPDATE_FIRST_CHECK_MS ?? 20_000);

export function startUpdates() {
  const build = buildFor(process.platform, process.arch);
  const file = path.join(app.getPath('userData'), 'updates.json');
  const dir = path.join(app.getPath('userData'), 'updates');
  const saved = (() => {
    try {
      return { auto: true, skipped: null as string | null, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
    } catch {
      return { auto: true, skipped: null as string | null };
    }
  })();
  const save = () => fs.writeFileSync(file, JSON.stringify({ auto: status.auto, skipped: status.skipped }));

  let latest: Latest | null = null;
  let status: UpdateStatus = {
    // In the installed app, where we make builds. A test can turn it on with its own server.
    can: !!build && (app.isPackaged || !!process.env.AGENTICPANE_UPDATE_SERVER),
    current: app.getVersion(),
    phase: 'idle',
    latest: null,
    skipped: typeof saved.skipped === 'string' ? saved.skipped : null,
    later: false,
    asked: false,
    progress: null,
    error: null,
    checkedAt: null,
    auto: saved.auto !== false,
  };
  const set = (p: Partial<UpdateStatus>) => {
    status = { ...status, ...p };
    for (const w of wins.values()) send(w, 'update', status);
  };

  let checking: Promise<void> | null = null;
  const check = () =>
    (checking ??= (async () => {
      if (!status.can || status.phase === 'downloading' || status.phase === 'installing') return;
      set({ phase: 'checking', error: null });
      try {
        latest = await fetchLatest(SERVER, fetch, build!);
        const isNew = !!latest && newer(latest.version, status.current);
        set({
          phase: isNew ? 'available' : 'current',
          latest: isNew && latest ? { version: latest.version, size: latest.size, signed: latest.signed } : null,
          later: false,
          asked: false,
          checkedAt: Date.now(),
        });
        // Old installers are not needed once this version runs.
        if (!isNew) cleanDownloads(dir);
      } catch (e) {
        // Offline is normal. The next check tries again, and the box stays quiet.
        set({ phase: 'error', error: (e as Error).message, asked: false, checkedAt: Date.now() });
      }
    })().finally(() => {
      checking = null;
    }));

  let installing = false;
  const install = async () => {
    if (!latest || installing || !status.can) return;
    installing = true;
    const want = latest;
    const mac = process.platform === 'darwin';
    const bundle = mac && app.isPackaged ? bundleOf(process.execPath) : null;
    set({ phase: 'downloading', progress: 0, error: null, asked: true });
    try {
      if (mac) {
        if (!bundle) throw new Error('Only the installed app can update itself.');
        checkPlace(bundle);
      }
      const exe = await download(SERVER, want, dir, (progress) => set({ progress }));
      set({ phase: 'installing', progress: 1 });
      if (bundle) {
        // The window shows "Installing" first: the checks take a few seconds.
        await new Promise((r) => setTimeout(r, 100));
        swap(bundle, unpack(exe, bundle, want.version, want.signed || signedByUs(bundle)));
        relaunch(bundle);
        app.quit();
        return;
      }
      // An update may never drop the signature: when this app is signed, the new one must be too.
      checkSignature(exe, want.signed || ours(signerOf(process.execPath)));
      // Silent. The installer closes this app, puts the new one in place and starts it. The terminals live in
      // their own program outside the app folder, so the agents go on.
      // An app in the old folder moves to the new one (installDir).
      const args = installerArgs(app.isPackaged ? installDir(process.execPath) : null);
      // If the installer does not start, the app stays open and the box says why.
      await runInstaller(exe, args, spawn);
      setTimeout(() => app.quit(), 300);
    } catch (e) {
      installing = false;
      set({ phase: 'error', error: (e as Error).message, progress: null });
    }
  };

  ipcMain.handle('updates', async (_e, op: UpdateOp) => {
    if (op === 'check') await check();
    else if (op === 'install') void install();
    else if (op === 'skip' && status.latest) {
      set({ skipped: status.latest.version });
      save();
    } else if (op === 'later') set({ later: true });
    else if (op === 'auto-on' || op === 'auto-off') {
      set({ auto: op === 'auto-on' });
      save();
    }
    return status;
  });

  // After a move, a taskbar pin points to the old folder. The installer fixed the Start menu and the desktop.
  if (process.platform === 'win32' && app.isPackaged) {
    const roaming = app.getPath('appData');
    repairLinks(
      process.execPath,
      [
        path.join(roaming, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar'),
        path.join(roaming, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
        app.getPath('desktop'),
      ],
      (lnk) => {
        try {
          return shell.readShortcutLink(lnk).target;
        } catch {
          return null;
        }
      },
      (lnk, target) =>
        shell.writeShortcutLink(lnk, 'update', { target, cwd: path.dirname(target), icon: target, iconIndex: 0 }),
    );
  }

  if (status.can) {
    setTimeout(() => status.auto && void check(), FIRST);
    setInterval(() => status.auto && void check(), EVERY).unref();
  }
}
