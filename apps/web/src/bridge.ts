/**
 * The web app shows the same screens as the desktop app. Those screens talk to `window.ap`.
 * Here `window.ap` is made from the encrypted line to the computer:
 * - Calls go to the computer, but only the ones that this browser may do.
 * - The place of the workspaces and panes stays in this browser. The windows on the computer do not move.
 * - Files, folders, code editors and windows are on the computer, so the screens hide them here.
 */
import type { AppState, DaemonEvent, Layout, LayoutChange, WindowLayout } from '@agenticpane/protocol';
import { MAIN_WINDOW, moveToWindow, setPanes, showWorkspace, splitWith, unsplit } from '@agenticpane/protocol/web';
import { allowed, REMOTE_OPS } from '@agenticpane/remote';
import type { AppEvents, Bridge, RemoteSide, TabDrag } from '../../desktop/src/shared/bridge.ts';
import { go } from './api.ts';
import { type Conn, call, conn, watchEvents } from './connect.ts';

type Listener = (value: never) => void;
const listeners = new Map<keyof AppEvents, Set<Listener>>();
function emit<K extends keyof AppEvents>(name: K, value: AppEvents[K]) {
  for (const f of listeners.get(name) ?? []) (f as (v: AppEvents[K]) => void)(value);
}

// ---------- the place of things, in this browser only

interface Local {
  layout: Layout;
  /** The order of the workspaces in the sidebar. */
  order: string[];
}
const keyOf = (computerId: string) => `desk:${computerId}`;
function readLocal(c: Conn): Local {
  try {
    const l = JSON.parse(localStorage.getItem(keyOf(c.computer.id)) ?? 'null') as Local | null;
    if (l?.layout?.windows?.[0]) return { layout: l.layout, order: l.order ?? [] };
  } catch {}
  // The first time, start where the main window of the computer is.
  const theirs = c.state?.layout.windows.find((w) => w.id === MAIN_WINDOW);
  return {
    layout: {
      windows: [
        { id: MAIN_WINDOW, bounds: null, tabs: [], active: theirs?.active ?? null, split: theirs?.split ?? null },
      ],
      panes: {},
    },
    order: [],
  };
}
let local: Local | null = null;
let localFor: string | null = null;
function mine(c: Conn): Local {
  if (!local || localFor !== c.computer.id) {
    local = readLocal(c);
    localFor = c.computer.id;
  }
  return local;
}
function save(next: Local) {
  local = next;
  if (localFor) localStorage.setItem(keyOf(localFor), JSON.stringify(next));
  sendState();
}

/** The state of the computer, with the place of things in this browser. */
function view(c: Conn): AppState | null {
  const s = c.state;
  if (!s) return null;
  const l = mine(c);
  const ids = new Set(s.workspaces.map((w) => w.id));
  const rank = (id: string) => {
    const at = l.order.indexOf(id);
    return at < 0 ? Number.POSITIVE_INFINITY : at;
  };
  const workspaces = [...s.workspaces].sort((a, b) => rank(a.id) - rank(b.id));
  const saved = l.layout.windows[0]!;
  const win: WindowLayout = {
    ...saved,
    tabs: saved.tabs.filter((id) => ids.has(id)),
    active: saved.active && ids.has(saved.active) ? saved.active : null,
    split: saved.split && ids.has(saved.split.workspaceId) ? saved.split : null,
  };
  if (win.split?.workspaceId === win.active) win.split = null;
  // Something is always on the screen when there is something to show.
  if (!win.active) {
    const theirs = s.layout.windows.find((w) => w.id === MAIN_WINDOW)?.active;
    win.active = theirs && ids.has(theirs) ? theirs : (workspaces[0]?.id ?? null);
    win.split = null;
  }
  return { ...s, workspaces, layout: { windows: [win], panes: { ...s.layout.panes, ...l.layout.panes } } };
}

function applyHere(change: LayoutChange) {
  const c = conn.get();
  if (!c) return;
  const l = mine(c);
  const known = !('workspaceId' in change) || !!c.state?.workspaces.some((w) => w.id === change.workspaceId);
  if (!known) throw new Error('This workspace is gone.');
  let layout = l.layout;
  // Start from what the screen shows now, so that a workspace that was picked for the screen stays.
  const shown = view(c)?.layout.windows[0];
  if (shown) layout = { ...layout, windows: [shown] };
  switch (change.kind) {
    case 'show':
      layout = showWorkspace(layout, change.workspaceId);
      break;
    case 'move':
      layout = moveToWindow(layout, change.workspaceId, MAIN_WINDOW, change.index);
      break;
    case 'split':
      layout = splitWith(layout, change.workspaceId, MAIN_WINDOW, change.side);
      break;
    case 'unsplit':
      layout = unsplit(layout, MAIN_WINDOW);
      break;
    case 'panes':
      layout = setPanes(layout, change.workspaceId, change.panes);
      break;
    // A browser has only one window.
    default:
      return;
  }
  save({ ...l, layout });
}

function moveInList(id: string, index: number) {
  const c = conn.get();
  const s = c && view(c);
  if (!c || !s) return;
  const order = s.workspaces.map((w) => w.id);
  const from = order.indexOf(id);
  if (from < 0) return;
  order.splice(from, 1);
  order.splice(from < index ? index - 1 : index, 0, id);
  save({ ...mine(c), order });
}

// ---------- what the computer says

let lastState: AppState | null = null;
let lastSource: AppState | null = null;
function sendState() {
  const c = conn.get();
  const s = c ? view(c) : null;
  if (!s || s === lastState) return;
  lastState = s;
  emit('daemon', { ev: 'state', state: s });
}
let up = false;
let rightsSeen = '';
conn.watch(() => {
  const c = conn.get();
  const now = c?.status === 'ready' && !!c.state;
  if (now !== up) {
    up = now;
    emit('link', now);
  }
  const r = JSON.stringify(c?.rights ?? null);
  if (r !== rightsSeen) {
    rightsSeen = r;
    emit('rights', null);
  }
  if (c?.state && c.state !== lastSource) {
    lastSource = c.state;
    sendState();
  }
});
watchEvents((m: DaemonEvent) => {
  if (m.ev !== 'state') emit('daemon', m);
});

/** Waits for the first state of the computer. */
function stateSoon(): Promise<AppState> {
  return new Promise((ok) => {
    const c = conn.get();
    const s = c?.status === 'ready' && c ? view(c) : null;
    if (s) return ok(s);
    const off = conn.watch(() => {
      const c2 = conn.get();
      const s2 = c2?.status === 'ready' ? view(c2) : null;
      if (s2) {
        off();
        ok(s2);
      }
    });
  });
}

// ---------- calls

/** Calls that only tell the computer something small. A browser can skip them. */
const QUIET = new Set(['clis.check']);
export const NOT_HERE = 'This works only on the computer itself.';
const NO_RIGHT = 'This browser may not do this. You can allow it on the computer, in Settings, Remote access.';

async function callComputer(op: string, args: Record<string, unknown>): Promise<unknown> {
  if (op === 'state') return stateSoon();
  if (op === 'layout.apply') return applyHere((args as { change: LayoutChange }).change);
  if (op === 'workspace.move') return moveInList(String(args.id), Number(args.index));
  if (QUIET.has(op)) return null;
  const rights = conn.get()?.rights;
  if (!rights || !allowed(rights, op)) throw new Error(Object.hasOwn(REMOTE_OPS, op) ? NO_RIGHT : NOT_HERE);
  return call(op, args);
}
// ---------- dragging a workspace, which the desktop does with the help of the main process

const pointer = { x: 0, y: 0 };
addEventListener('pointermove', (e) => Object.assign(pointer, { x: e.clientX, y: e.clientY }), true);
addEventListener('pointerdown', (e) => Object.assign(pointer, { x: e.clientX, y: e.clientY }), true);
let dragging: TabDrag | null = null;
function tabDrag(phase: 'start' | 'move' | 'end' | 'cancel', tab?: TabDrag) {
  if (phase === 'start') dragging = tab ?? null;
  if (!dragging) return;
  const at = { ...dragging, x: pointer.x, y: pointer.y };
  if (phase === 'start' || phase === 'move') return emit('dragOver', at);
  emit('dragOver', null);
  if (phase === 'end') emit('drop', at);
  dragging = null;
}

// ---------- the whole bridge

export function makeBridge(side: Omit<RemoteSide, 'can'>): Bridge {
  const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);
  const remote: RemoteSide = {
    ...side,
    can: (op) => {
      const r = conn.get()?.rights;
      return !!r && allowed(r, op);
    },
  };
  return {
    platform: isMac ? 'darwin' : 'win32',
    windowId: MAIN_WINDOW,
    remote,
    call: ((op: string, args: Record<string, unknown>) => callComputer(op, args ?? {})) as Bridge['call'],
    on(name, f) {
      const set = listeners.get(name) ?? new Set();
      listeners.set(name, set);
      set.add(f as Listener);
      return () => {
        set.delete(f as Listener);
      };
    },
    shown: () => {},
    pickFolder: async () => null,
    openLink: (url) => {
      if (/^https?:\/\//.test(url)) window.open(url, '_blank', 'noopener,noreferrer');
    },
    openFolder: async () => {
      throw new Error(NOT_HERE);
    },
    editors: async () => ({ list: [], chosen: null }),
    setEditor: async () => {},
    pickEditor: async () => false,
    openInEditor: async () => {
      throw new Error(NOT_HERE);
    },
    front: (_workspaceId, agentId) => {
      if (agentId) emit('reveal', { agentId });
    },
    tabDrag: tabDrag as Bridge['tabDrag'],
    frame: () => {},
    looking: () => {},
    quit: () => go('/'),
  };
}

/** Shows an agent, for an address that names one. */
export const reveal = (agentId: string) => emit('reveal', { agentId });
