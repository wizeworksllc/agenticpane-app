import fs from 'node:fs';
import path from 'node:path';
import type { DaemonEvent } from '@agenticpane/protocol';
import { app, BrowserWindow, dialog, ipcMain, Notification, nativeTheme, screen, session, shell } from 'electron';
import { customEditor, findEditors, openIn } from './editors.ts';
import { BACKGROUND } from './login-item.ts';
import { setMenu } from './menu.ts';

// The development app keeps its own data, so that we can build AgenticPane inside AgenticPane.
app.setPath('userData', path.join(app.getPath('appData'), app.isPackaged ? 'AgenticPane' : 'AgenticPane Dev'));
if (process.env.AGENTICPANE_DATA) app.setPath('userData', path.join(process.env.AGENTICPANE_DATA, 'app'));
app.setAppUserModelId('com.agenticpane.desktop');

if (app.requestSingleInstanceLock()) void (process.argv.includes(BACKGROUND) ? startInBackground() : start());
else app.quit();

/**
 * At login: starts the background programs and ends, with no window. They go on alone while the link to the web is on.
 * When the person opens the app in the meantime, it becomes the normal app.
 */
async function startInBackground() {
  if (process.platform === 'darwin') app.setActivationPolicy('accessory');
  let opened = false;
  const open = (_e: unknown, argv: string[]) => {
    if (!argv.includes(BACKGROUND)) opened = true;
  };
  const activate = () => {
    opened = true;
  };
  app.on('second-instance', open);
  app.on('activate', activate);
  await app.whenReady();
  const { Link } = await import('./link.ts');
  const link = new Link();
  await Promise.race([
    new Promise<void>((done) => link.once('up', () => done())),
    new Promise((done) => setTimeout(done, 60_000)),
  ]);
  link.close();
  app.off('second-instance', open);
  app.off('activate', activate);
  if (!opened) return app.quit();
  if (process.platform === 'darwin') app.setActivationPolicy('regular');
  await start();
}

async function start() {
  await app.whenReady();
  // These use the paths above, so they load after them.
  const windows = await import('./windows.ts');
  const { control, match, rescueWindows, showWindow, wins, winOf } = windows;
  const { tabDrag, closeGhost } = await import('./drag.ts');
  const { front, watchForAlerts } = await import('./alerts.ts');
  const { startUpdates } = await import('./updater.ts');
  startUpdates();
  const { startStartup } = await import('./startup.ts');
  startStartup();
  const { isFleet, startFleet } = await import('./fleet.ts');
  startFleet();

  setMenu();
  session.defaultSession.setPermissionRequestHandler((_w, permission, answer) =>
    answer(permission === 'clipboard-sanitized-write'),
  );

  // A browser asks for access: bring the main window to the front, where the question is. The alert names no code.
  let asking = new Set<string>();
  control.on('event', (m: DaemonEvent) => {
    if (m.ev === 'remote') {
      const now = new Set(m.status.requests.map((r) => r.id));
      if ([...now].some((id) => !asking.has(id))) {
        const w = wins.get('main');
        if (w) {
          showWindow(w);
          w.win.flashFrame(true);
        }
        new Notification({ title: 'A browser wants access', body: 'Check the code in AgenticPane.' }).show();
      }
      asking = now;
      return;
    }
    if (m.ev !== 'state') return;
    match(m.state);
    watchForAlerts(m.state);
  });
  screen.on('display-removed', () => setTimeout(rescueWindows, 500));
  screen.on('display-metrics-changed', () => setTimeout(rescueWindows, 500));

  app.on('web-contents-created', (_e, c) => {
    // The view of all computers has its own rules for links.
    if (isFleet(c)) return;
    c.on('will-navigate', (e) => e.preventDefault());
    c.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
  app.on('second-instance', (_e, argv) => {
    if (argv.includes(BACKGROUND)) return;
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
  // The page gives the name of a workspace, never a path, so only the user's own projects can open.
  /** The folder of a workspace, or the folder where an agent works now. */
  ipcMain.handle('openFolder', (_e, id: string) => {
    const s = windows.state;
    const a = s?.agents.find((x) => x.id === id);
    const w = s?.workspaces.find((x) => x.id === (a?.workspaceId ?? id));
    const folder = a?.folder ?? w?.path;
    return folder ? shell.openPath(folder) : 'This folder is gone.';
  });
  ipcMain.on('front', (_e, workspaceId: string, agentId?: string) => void front(workspaceId, agentId));

  // ---------- the code editor of the user
  const choiceFile = path.join(app.getPath('userData'), 'editor.json');
  const readChoice = (): { chosen: string | null; custom: string | null } => {
    try {
      return { chosen: null, custom: null, ...JSON.parse(fs.readFileSync(choiceFile, 'utf8')) };
    } catch {
      return { chosen: null, custom: null };
    }
  };
  const saveChoice = (c: ReturnType<typeof readChoice>) => fs.writeFileSync(choiceFile, JSON.stringify(c));
  const editorList = () => {
    const c = readChoice();
    const list = [...findEditors(), ...(c.custom && fs.existsSync(c.custom) ? [customEditor(c.custom)] : [])];
    // Until the user chooses, the first one that we found.
    const chosen = list.find((e) => e.id === c.chosen) ?? list[0] ?? null;
    return { list, chosen };
  };
  ipcMain.handle('editors', () => {
    const { list, chosen } = editorList();
    return { list: list.map(({ id, name, file }) => ({ id, name, file })), chosen: chosen?.id ?? null };
  });
  ipcMain.handle('setEditor', (_e, id: string) => {
    if (editorList().list.some((x) => x.id === id)) saveChoice({ ...readChoice(), chosen: id });
  });
  ipcMain.handle('pickEditor', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return false;
    const r = await dialog.showOpenDialog(win, {
      title: 'Choose your code editor',
      properties: ['openFile'],
      filters:
        process.platform === 'win32'
          ? [{ name: 'Programs', extensions: ['exe', 'cmd', 'bat', 'com'] }]
          : process.platform === 'darwin'
            ? [{ name: 'Apps', extensions: ['app'] }]
            : [],
    });
    const file = r.filePaths[0];
    if (!file) return false;
    saveChoice({ chosen: 'custom', custom: file });
    return true;
  });
  /** The folder of a workspace, or the folder where an agent works now, in the editor of the user. */
  ipcMain.handle('openInEditor', async (_e, id: string, file?: { path: string; line: number | null }) => {
    const s = windows.state;
    const a = s?.agents.find((x) => x.id === id);
    const w = s?.workspaces.find((x) => x.id === (a?.workspaceId ?? id));
    const folder = a?.folder ?? w?.path;
    if (!folder) return 'This folder is gone.';
    const { chosen } = editorList();
    if (!chosen) return 'Choose a code editor in the settings first.';
    // The page gives a file of the review. It may only be inside the folder.
    let at: { file: string; line: number | null } | undefined;
    if (file) {
      const full = path.resolve(folder, String(file.path));
      if (!full.startsWith(path.resolve(folder) + path.sep)) return 'This file is not in the folder of the agent.';
      at = { file: full, line: Number.isInteger(file.line) && file.line! > 0 ? file.line : null };
    }
    try {
      await openIn(chosen, folder, at);
      return null;
    } catch (x) {
      return x instanceof Error ? x.message : String(x);
    }
  });
  ipcMain.on('tabDrag', (e, phase, tab) => {
    const w = winOf(e.sender);
    if (w) tabDrag(w, phase, tab);
  });
  ipcMain.on('frame', (e, { theme, ...c }: { color: string; symbolColor: string; theme: string }) => {
    // The page with all computers follows the system, so it gets the theme that the person picked here.
    if (theme === 'light' || theme === 'dark' || theme === 'system') nativeTheme.themeSource = theme;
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
