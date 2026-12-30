/** The switch "Start when I log in" of the settings. */
import path from 'node:path';
import { app, ipcMain } from 'electron';
import type { StartupStatus } from '../shared/bridge.ts';
import { BACKGROUND, MacLogin, wrongPlace } from './login-item.ts';

/** A test gives its own folder, so that it never changes what starts on this computer. */
const testFolder = process.env.AGENTICPANE_LOGIN_DIR;
const real = app.isPackaged && !process.env.AGENTICPANE_DATA;

const mac =
  process.platform === 'darwin' && (real || testFolder)
    ? new MacLogin(testFolder ?? path.join(app.getPath('home'), 'Library', 'LaunchAgents'), process.execPath)
    : null;
const windows = process.platform === 'win32' && real ? { path: process.execPath, args: [BACKGROUND] } : null;

function isOn(): boolean {
  if (mac) return mac.on;
  if (!windows) return false;
  const s = app.getLoginItemSettings(windows);
  // The second one is false when the person turned it off in the Task Manager.
  return s.openAtLogin && s.executableWillLaunchAtLogin;
}

export function startStartup() {
  try {
    if (!wrongPlace(process.execPath)) mac?.refresh();
  } catch {}
  ipcMain.handle('startup', (_e, op: 'get' | 'on' | 'off'): StartupStatus => {
    let error: string | null = null;
    try {
      if (op === 'on') {
        error = mac && wrongPlace(process.execPath);
        if (!error) {
          mac?.set(true);
          if (windows) app.setLoginItemSettings({ ...windows, openAtLogin: true });
        }
      } else if (op === 'off') {
        mac?.set(false);
        if (windows) app.setLoginItemSettings({ ...windows, openAtLogin: false });
      }
    } catch (e) {
      error = (e as Error).message;
    }
    return { can: !!(mac || windows), on: isOn(), error };
  });
}
