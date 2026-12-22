/** Makes the real windows match the layout that the daemon keeps. */
import path from 'node:path';
import {
  type AppState,
  type DaemonEvent,
  type LayoutChange,
  MAIN_WINDOW,
  onScreen,
  type Place,
} from '@agenticpane/protocol';
import { app, BrowserWindow, nativeTheme, screen } from 'electron';
import type { AppEvents } from '../shared/bridge.ts';
import { Link } from './link.ts';

export const BAR_HEIGHT = 44;
/** Text that is on its way to the screen. Above this, we wait for the window to catch up. */
const MAX_ON_THE_WAY = 2_000_000;

export interface Win {
  id: string;
  win: BrowserWindow;
  link: Link;
  onTheWay: number;
  paused: boolean;
  looking: Set<string>;
  focusedAt: number;
  boundsTimer: NodeJS.Timeout | null;
}

export const wins = new Map<string, Win>();
export const winOf = (sender: Electron.WebContents) => [...wins.values()].find((w) => w.win.webContents === sender);
export const control = new Link();
export let state: AppState | null = null;
let quitting = false;
app.on('before-quit', () => {
  quitting = true;
});

export const send = <K extends keyof AppEvents>(w: Win, name: K, value: AppEvents[K]) => {
  if (!w.win.isDestroyed()) w.win.webContents.send(`ap:${name}`, value);
};
export const changeLayout = (change: LayoutChange) => control.call('layout.apply', { change });

const same = (a: Place | null | undefined, b: Place) =>
  !!a && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && !!a.maximized === !!b.maximized;

/** Page files, in development from the Vite server. */
export function loadPage(win: BrowserWindow, page: string) {
  const dev = process.env.ELECTRON_RENDERER_URL;
  if (dev) void win.loadURL(`${dev}/index.html#${page}`);
  else void win.loadFile(path.join(app.getAppPath(), 'out', 'renderer', 'index.html'), { hash: page });
}
export const pagePrefs = (id: string): Electron.WebPreferences => ({
  preload: path.join(app.getAppPath(), 'out', 'preload', 'index.cjs'),
  additionalArguments: [`--ap-window=${id}`],
  sandbox: true,
  contextIsolation: true,
  spellcheck: false,
  // Agents work while the window is behind another one. The terminals must keep up.
  backgroundThrottling: false,
});

function open(id: string, wanted: Place | null) {
  const place = onScreen(
    wanted,
    screen.getAllDisplays().map((d) => d.workArea),
  );
  const mac = process.platform === 'darwin';
  const win = new BrowserWindow({
    ...(place ?? { width: 1280, height: 820 }),
    minWidth: 480,
    minHeight: 320,
    show: false,
    title: 'AgenticPane',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#101214' : '#ffffff',
    titleBarStyle: 'hidden',
    ...(mac ? { trafficLightPosition: { x: 16, y: 14 } } : { titleBarOverlay: { height: BAR_HEIGHT - 1 } }),
    webPreferences: pagePrefs(id),
  });
  const w: Win = {
    id,
    win,
    link: new Link(),
    onTheWay: 0,
    paused: false,
    looking: new Set(),
    focusedAt: Date.now(),
    boundsTimer: null,
  };
  wins.set(id, w);
  if (place?.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());

  w.link.on('event', (m: DaemonEvent) => {
    if (m.ev === 'term.data' || m.ev === 'term.snapshot') {
      w.onTheWay += m.data.length;
      if (w.onTheWay > MAX_ON_THE_WAY && !w.paused) {
        w.paused = true;
        w.link.pause();
      }
    }
    send(w, 'daemon', m);
  });
  w.link.on('up', (up: boolean) => {
    w.onTheWay = 0;
    w.paused = false;
    send(w, 'link', up);
  });

  win.on('focus', () => {
    w.focusedAt = Date.now();
    win.flashFrame(false);
  });
  const moved = () => {
    if (w.boundsTimer) clearTimeout(w.boundsTimer);
    w.boundsTimer = setTimeout(() => saveBounds(w), 400);
  };
  for (const e of ['move', 'resize', 'maximize', 'unmaximize'] as const) win.on(e as 'move', moved);
  win.on('close', () => {
    saveBounds(w);
    // The main window is the app. The agents go on in the background.
    if (id === MAIN_WINDOW) app.quit();
    else if (!quitting && state?.layout.windows.some((x) => x.id === id)) {
      void changeLayout({ kind: 'closeWindow', windowId: id }).catch(() => {});
    }
  });
  win.on('closed', () => {
    if (w.boundsTimer) clearTimeout(w.boundsTimer);
    w.link.close();
    wins.delete(id);
  });
  loadPage(win, 'main');
}

function saveBounds(w: Win) {
  if (w.boundsTimer) clearTimeout(w.boundsTimer);
  w.boundsTimer = null;
  if (w.win.isDestroyed() || w.win.isMinimized()) return;
  const bounds: Place = { ...w.win.getNormalBounds(), maximized: w.win.isMaximized() };
  const known = state?.layout.windows.find((x) => x.id === w.id);
  if (known && !same(known.bounds, bounds)) {
    void changeLayout({ kind: 'bounds', windowId: w.id, bounds }).catch(() => {});
  }
}

export function match(s: AppState) {
  state = s;
  if (quitting) return;
  for (const l of s.layout.windows) if (!wins.has(l.id)) open(l.id, l.bounds);
  for (const w of wins.values()) if (!s.layout.windows.some((l) => l.id === w.id)) w.win.destroy();
}

/** A screen can be unplugged. Bring its windows back to where the user can see them. */
export function rescueWindows() {
  const areas = screen.getAllDisplays().map((d) => d.workArea);
  const home = screen.getPrimaryDisplay().workArea;
  for (const { win } of wins.values()) {
    if (win.isMaximized() || win.isMinimized() || onScreen(win.getBounds(), areas)) continue;
    const { width, height } = win.getBounds();
    win.setBounds({
      x: home.x + 40,
      y: home.y + 40,
      width: Math.min(width, home.width - 80),
      height: Math.min(height, home.height - 80),
    });
  }
}

export function showWindow(w: Win) {
  if (w.win.isMinimized()) w.win.restore();
  w.win.show();
  w.win.focus();
}
