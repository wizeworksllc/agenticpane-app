/**
 * The grid of all computers, inside the main window. It is the web app itself, in a closed view: it has its own
 * storage, it cannot reach this app or this computer, and it can only show pages of the AgenticPane server. For the
 * computers it is one more browser, with its own key, that a person must approve.
 */
import { MAIN_WINDOW, type RemoteStatus } from '@agenticpane/protocol';
import { app, ipcMain, session, shell, WebContentsView } from 'electron';
import type { Box, FleetPhase } from '../shared/bridge.ts';
import { isWebLink, serverOrigin } from '../shared/fleet.ts';
import { control, send, type Win, winOf, wins } from './windows.ts';

const PARTITION = 'persist:fleet';
/** A page that was hidden for this long loads again, so that it is not an old version of the web app. */
const OLD_MS = 12 * 3_600_000;

export const isFleet = (c: Electron.WebContents) => c.session === session.fromPartition(PARTITION);

let view: WebContentsView | null = null;
let origin = '';
let phase: FleetPhase = 'loading';
let loadedAt = 0;
let box: Box | null = null;

function tell(next: FleetPhase) {
  phase = next;
  const w = wins.get(MAIN_WINDOW);
  if (w) send(w, 'fleet', phase);
  place();
}

/** A page that is not there yet stays hidden, and the window tells what goes on. */
function place() {
  if (!view) return;
  if (box) view.setBounds(box);
  view.setVisible(!!box && phase === 'ready');
}

async function load() {
  const v = view;
  if (!v) return;
  tell('loading');
  try {
    const { server } = (await control.call('remote.status', {})) as RemoteStatus;
    const o = serverOrigin(server);
    if (!o) throw new Error('This is not an address of a server.');
    origin = o;
    await v.webContents.loadURL(`${origin}/`);
    loadedAt = Date.now();
    if (view === v) tell('ready');
  } catch {
    if (view === v) tell('failed');
  }
}

function make(w: Win) {
  const s = session.fromPartition(PARTITION);
  s.setPermissionRequestHandler((_c, permission, answer) => answer(permission === 'clipboard-sanitized-write'));
  s.setPermissionCheckHandler((_c, permission) => permission === 'clipboard-sanitized-write');
  const v = new WebContentsView({
    webPreferences: {
      partition: PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  view = v;
  const c = v.webContents;
  // A computer shows this name when it asks the person to approve this app.
  c.setUserAgent(
    `${c.getUserAgent().replace(/ (?:AgenticPane|agenticpane[\w-]*|@agenticpane\/desktop)\/\S+/gi, '')} AgenticPane/${app.getVersion()}`,
  );
  const outside = (url: string) => {
    if (isWebLink(url)) void shell.openExternal(url);
  };
  const stay = (e: { url: string; preventDefault: () => void }) => {
    if (URL.canParse(e.url) && new URL(e.url).origin === origin) return;
    e.preventDefault();
    outside(e.url);
  };
  c.on('will-navigate', stay);
  c.on('will-redirect', stay);
  c.setWindowOpenHandler(({ url }) => {
    outside(url);
    return { action: 'deny' };
  });
  c.on('render-process-gone', () => tell('failed'));
  v.setVisible(false);
  w.win.contentView.addChildView(v);
  w.win.once('closed', () => {
    if (view === v) view = null;
    if (!c.isDestroyed()) c.close();
  });
  void load();
}

export function startFleet() {
  ipcMain.on('fleet', (e, next: Box | null) => {
    const w = winOf(e.sender);
    if (w?.id !== MAIN_WINDOW) return;
    const opens = !!next && !box;
    box = next && {
      x: Math.round(next.x),
      y: Math.round(next.y),
      width: Math.round(next.width),
      height: Math.round(next.height),
    };
    if (!view) {
      if (box) make(w);
      return;
    }
    if (opens && (phase === 'failed' || (phase === 'ready' && Date.now() - loadedAt > OLD_MS))) return void load();
    if (opens) send(w, 'fleet', phase);
    place();
    if (opens && phase === 'ready') view.webContents.focus();
  });
  ipcMain.on('fleetAgain', (e) => {
    if (winOf(e.sender)?.id === MAIN_WINDOW) void load();
  });
}
