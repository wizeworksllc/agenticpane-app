import path from 'node:path';
import type { DaemonEvent } from '@agenticpane/protocol';
import { app, BrowserWindow, dialog, ipcMain, Menu, screen, session, shell } from 'electron';

// The development app keeps its own data, so that we can build AgenticPane inside AgenticPane.
app.setPath('userData', path.join(app.getPath('appData'), app.isPackaged ? 'AgenticPane' : 'AgenticPane Dev'));
if (process.env.AGENTICPANE_DATA) app.setPath('userData', path.join(process.env.AGENTICPANE_DATA, 'app'));
app.setAppUserModelId('com.agenticpane.desktop');

if (app.requestSingleInstanceLock()) void start();
else app.quit();

async function start() {
  await app.whenReady();
  // These use the paths above, so they load after them.
  const { control, match, rescueWindows, showWindow, wins, winOf } = await import('./windows.ts');
  const { tabDrag, closeGhost } = await import('./drag.ts');
  const { watchForAlerts } = await import('./alerts.ts');

  // On Windows and Linux there is no menu bar. Its shortcuts would take keys away from the terminals.
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_w, permission, answer) =>
    answer(permission === 'clipboard-sanitized-write'),
  );

  control.on('event', (m: DaemonEvent) => {
    if (m.ev !== 'state') return;
    match(m.state);
    watchForAlerts(m.state);
  });
  screen.on('display-removed', () => setTimeout(rescueWindows, 500));
  screen.on('display-metrics-changed', () => setTimeout(rescueWindows, 500));

  app.on('web-contents-created', (_e, c) => {
    c.on('will-navigate', (e) => e.preventDefault());
    c.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
  app.on('second-instance', () => {
    const w = wins.get('main');
    if (w) showWindow(w);
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    closeGhost();
    control.close();
  });

  ipcMain.handle('call', async (e, op: string, args) => {
    try {
      const w = winOf(e.sender);
      if (!w) throw new Error('This window is closed.');
      return { value: await w.link.call(op, args) };
    } catch (x) {
      return { error: x instanceof Error ? x.message : String(x) };
    }
  });
  ipcMain.on('shown', (e, chars: number) => {
    const w = winOf(e.sender);
    if (!w) return;
    w.onTheWay = Math.max(0, w.onTheWay - chars);
    if (w.paused && w.onTheWay < 500_000) {
      w.paused = false;
      w.link.resume();
    }
  });
  ipcMain.handle('pickFolder', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, { title: 'Open a project', properties: ['openDirectory'] });
    return r.filePaths[0] ?? null;
  });
  ipcMain.on('openLink', (_e, url: string) => {
    // Text from an agent can hold any link. Only normal web links may leave the app.
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  });
  ipcMain.on('tabDrag', (e, phase, tab) => {
    const w = winOf(e.sender);
    if (w) tabDrag(w, phase, tab);
  });
  ipcMain.on('frame', (e, c: { color: string; symbolColor: string }) => {
    if (process.platform !== 'darwin') winOf(e.sender)?.win.setTitleBarOverlay(c);
  });
  ipcMain.on('looking', (e, ids: string[]) => {
    const w = winOf(e.sender);
    if (w) w.looking = new Set(ids);
  });
  ipcMain.on('quit', async (_e, stopAgents: boolean) => {
    if (stopAgents) await control.call('shutdown', { stopAgents: true }).catch(() => {});
    app.quit();
  });
}
