/** The update box behind the scenes: when to look, what the windows see, and the install. See updates.ts. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { app, ipcMain } from 'electron';
import type { UpdateOp, UpdateStatus } from '../shared/bridge.ts';
import {
  checkSignature,
  cleanDownloads,
  download,
  fetchLatest,
  type Latest,
  newer,
  ours,
  signerOf,
} from './updates.ts';
import { send, wins } from './windows.ts';

const SERVER = (process.env.AGENTICPANE_UPDATE_SERVER || 'https://app.agenticpane.com').replace(/\/+$/, '');
const EVERY = 6 * 60 * 60_000;
const FIRST = Number(process.env.AGENTICPANE_UPDATE_FIRST_CHECK_MS ?? 20_000);

export function startUpdates() {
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
    // On Windows, in the installed app. A test can turn it on with its own server.
    can: process.platform === 'win32' && (app.isPackaged || !!process.env.AGENTICPANE_UPDATE_SERVER),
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
        latest = await fetchLatest(SERVER);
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
    set({ phase: 'downloading', progress: 0, error: null, asked: true });
    try {
      const exe = await download(SERVER, want, dir, (progress) => set({ progress }));
      set({ phase: 'installing', progress: 1 });
      // An update may never drop the signature: when this app is signed, the new one must be too.
      checkSignature(exe, want.signed || ours(signerOf(process.execPath)));
      // Silent. The installer closes this app, puts the new one in place and starts it. The terminals live in
      // their own program outside the app folder, so the agents go on.
      spawn(exe, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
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

  if (status.can) {
    setTimeout(() => status.auto && void check(), FIRST);
    setInterval(() => status.auto && void check(), EVERY).unref();
  }
}
