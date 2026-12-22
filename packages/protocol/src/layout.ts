/**
 * Which window shows which workspace. Moving a workspace changes only this data.
 * The agents and their terminals are never touched by a move.
 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Place extends Rect {
  maximized?: boolean;
}
export type Side = 'left' | 'right';
export interface WindowLayout {
  id: string;
  bounds: Place | null;
  tabs: string[];
  active: string | null;
  /** A second workspace next to the active one. */
  split: { workspaceId: string; side: Side } | null;
}
export interface Layout {
  /** The first window is the main window. It always exists, and it holds the side bar. */
  windows: WindowLayout[];
  /** The pane arrangement inside each workspace, owned by the view. */
  panes: Record<string, unknown>;
}

export const MAIN_WINDOW = 'main';
const blank = (id: string, bounds: Place | null = null): WindowLayout => ({
  id,
  bounds,
  tabs: [],
  active: null,
  split: null,
});
export const emptyLayout = (): Layout => ({ windows: [blank(MAIN_WINDOW)], panes: {} });

const clone = (l: Layout): Layout => ({
  panes: l.panes,
  windows: l.windows.map((w) => ({ ...w, tabs: [...w.tabs] })),
});
const prune = (l: Layout): Layout => {
  l.windows = l.windows.filter((w) => w.id === MAIN_WINDOW || w.tabs.length > 0);
  return l;
};

function take(l: Layout, ws: string) {
  for (const w of l.windows) {
    const at = w.tabs.indexOf(ws);
    if (at < 0) continue;
    w.tabs.splice(at, 1);
    if (w.split?.workspaceId === ws) w.split = null;
    if (w.active === ws) {
      w.active = w.split?.workspaceId ?? w.tabs[Math.min(at, w.tabs.length - 1)] ?? null;
      w.split = null;
    }
  }
}

export const windowOf = (l: Layout, ws: string) => l.windows.find((w) => w.tabs.includes(ws));

/** Show a workspace where it already is. If it is nowhere, open it in the main window. */
export function showWorkspace(l: Layout, ws: string): Layout {
  const next = clone(l);
  const w = windowOf(next, ws) ?? next.windows[0]!;
  if (!w.tabs.includes(ws)) w.tabs.push(ws);
  if (w.split?.workspaceId !== ws) w.active = ws;
  return next;
}

export function moveToWindow(l: Layout, ws: string, windowId: string, index = Number.POSITIVE_INFINITY): Layout {
  const next = clone(l);
  const target = next.windows.find((w) => w.id === windowId);
  if (!target) return l;
  // Taking the tab out shifts the tabs after it, so a move to the right in the same window needs a correction.
  const from = target.tabs.indexOf(ws);
  const at = from >= 0 && index > from ? index - 1 : index;
  take(next, ws);
  target.tabs.splice(Math.max(0, Math.min(at, target.tabs.length)), 0, ws);
  target.active = ws;
  return prune(next);
}

export function tearOff(l: Layout, ws: string, windowId: string, bounds: Place): Layout {
  const next = clone(l);
  take(next, ws);
  next.windows.push({ ...blank(windowId, bounds), tabs: [ws], active: ws });
  return prune(next);
}

export function splitWith(l: Layout, ws: string, windowId: string, side: Side): Layout {
  const before = l.windows.find((w) => w.id === windowId);
  if (!before) return l;
  // Dropping the workspace that is on screen onto its own side: put another tab next to it.
  // The one that is next to it on screen stays there, so two workspaces can trade sides.
  const other =
    before.active !== ws
      ? before.active
      : before.split && before.split.workspaceId !== ws
        ? before.split.workspaceId
        : before.tabs.find((t) => t !== ws);
  const next = moveToWindow(l, ws, windowId);
  const w = next.windows.find((x) => x.id === windowId)!;
  if (!other) return next;
  w.active = other;
  w.split = { workspaceId: ws, side };
  return next;
}

export function unsplit(l: Layout, windowId: string): Layout {
  const next = clone(l);
  const w = next.windows.find((x) => x.id === windowId);
  if (w) w.split = null;
  return next;
}

/** Closing a second window gives its workspaces back to the main window. Nothing gets lost. */
export function closeWindow(l: Layout, windowId: string): Layout {
  if (windowId === MAIN_WINDOW) return l;
  const next = clone(l);
  const gone = next.windows.find((w) => w.id === windowId);
  if (!gone) return l;
  next.windows = next.windows.filter((w) => w !== gone);
  const main = next.windows[0]!;
  main.tabs.push(...gone.tabs);
  main.active ??= gone.active;
  return next;
}

export function setBounds(l: Layout, windowId: string, bounds: Place): Layout {
  const next = clone(l);
  const w = next.windows.find((x) => x.id === windowId);
  if (w) w.bounds = bounds;
  return next;
}

export function closeTab(l: Layout, ws: string): Layout {
  const next = clone(l);
  take(next, ws);
  return prune(next);
}

export function forgetWorkspace(l: Layout, ws: string): Layout {
  const next = closeTab(l, ws);
  const { [ws]: _gone, ...panes } = next.panes;
  return { ...next, panes };
}

export const setPanes = (l: Layout, ws: string, panes: unknown): Layout => ({
  ...l,
  panes: { ...l.panes, [ws]: panes },
});

/** A screen can be gone when the app starts again. Keep a place only where the user can see it. */
export function onScreen(b: Place | null, screens: Rect[]): Place | null {
  if (!b) return null;
  const seen = screens.some((s) => {
    const w = Math.min(b.x + b.width, s.x + s.width) - Math.max(b.x, s.x);
    const h = Math.min(b.y + b.height, s.y + s.height) - Math.max(b.y, s.y);
    return w >= 120 && h >= 60 && b.y >= s.y - 10;
  });
  return seen ? b : null;
}
