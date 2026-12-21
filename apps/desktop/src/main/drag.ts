/** A workspace that moves over the whole desktop, from window to window or out into its own window. */
import crypto from 'node:crypto';
import { MAIN_WINDOW } from '@agenticpane/protocol';
import { BrowserWindow, screen } from 'electron';
import type { TabDrag } from '../shared/bridge.ts';
import { changeLayout, loadPage, pagePrefs, send, showWindow, state, type Win, wins } from './windows.ts';

let drag: { tab: TabDrag; from: Win; over: Win | null } | null = null;
let ghost: BrowserWindow | null = null;
const GHOST = { width: 260, height: 64 };

/** A small sign that follows the pointer outside our windows. */
function getGhost(): BrowserWindow {
  if (ghost && !ghost.isDestroyed()) return ghost;
  ghost = new BrowserWindow({
    ...GHOST,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    webPreferences: pagePrefs('ghost'),
  });
  ghost.setIgnoreMouseEvents(true);
  loadPage(ghost, 'ghost');
  return ghost;
}
export const closeGhost = () => ghost?.destroy();

function under(p: Electron.Point): Win | null {
  // Electron does not tell which window is on top. The one that had the focus last is on top.
  const list = [...wins.values()].sort((a, b) => b.focusedAt - a.focusedAt);
  return (
    list.find(({ win }) => {
      if (win.isMinimized() || !win.isVisible()) return false;
      const b = win.getBounds();
      return p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
    }) ?? null
  );
}
const inside = (w: Win, p: Electron.Point) => {
  const b = w.win.getContentBounds();
  return { x: p.x - b.x, y: p.y - b.y };
};

function finish() {
  if (drag?.over) send(drag.over, 'dragOver', null);
  drag = null;
  ghost?.hide();
}

export function tabDrag(from: Win, phase: 'start' | 'move' | 'end' | 'cancel', tab?: TabDrag) {
  if (phase === 'start' && tab) {
    drag = { tab, from, over: null };
    const g = getGhost();
    if (g.webContents.isLoading()) g.webContents.once('did-finish-load', () => g.webContents.send('ap:ghost', tab));
    else g.webContents.send('ap:ghost', tab);
  }
  if (!drag || drag.from !== from) return;
  if (phase === 'cancel') {
    finish();
    return;
  }
  const p = screen.getCursorScreenPoint();
  const over = under(p);
  const { tab: t } = drag;

  if (phase !== 'end') {
    if (drag.over && drag.over !== over) send(drag.over, 'dragOver', null);
    drag.over = over;
    if (over) {
      send(over, 'dragOver', { ...t, ...inside(over, p) });
      ghost?.hide();
    } else {
      ghost?.setBounds({ x: p.x + 14, y: p.y + 14, ...GHOST });
      ghost?.showInactive();
    }
    return;
  }

  finish();
  if (over) {
    send(over, 'drop', { ...t, ...inside(over, p) });
    return;
  }
  const size = from.win.getNormalBounds();
  const at = { x: Math.round(p.x - 120), y: Math.round(p.y - 18), width: size.width, height: size.height };
  const home = state?.layout.windows.find((w) => w.tabs.includes(t.workspaceId));
  const alone = home && home.id !== MAIN_WINDOW && home.tabs.length === 1 && wins.get(home.id);
  if (alone) {
    // It is already in its own window, so the whole window moves.
    const { width, height } = alone.win.getNormalBounds();
    alone.win.setBounds({ ...at, width, height });
    showWindow(alone);
    return;
  }
  void changeLayout({ kind: 'tearOff', workspaceId: t.workspaceId, windowId: crypto.randomUUID(), bounds: at });
}
