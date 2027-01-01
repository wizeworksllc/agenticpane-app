import {
  type Agent,
  type AppState,
  type LayoutChange,
  MAIN_WINDOW,
  type OpArgs,
  type OpName,
  type OpResult,
  type WindowLayout,
  type Workspace,
} from '@agenticpane/protocol';
import { useSyncExternalStore } from 'react';
import type { Bridge, EditorChoice } from '../../shared/bridge.ts';
import { USAGE_START, type UsagePrefs } from '../../shared/usage.ts';

declare global {
  interface Window {
    ap: Bridge;
  }
}
export const ap = window.ap;
export const isMac = ap.platform === 'darwin';
/** In the web app the same screens run in a browser, far from the computer. */
export const remote = ap.remote ?? null;
/** Files, folders, code editors and windows are on the computer. Only a window there can open them. */
export const atComputer = !remote;

/** A value that many parts of the screen can watch. */
export function cell<T>(value: T) {
  const watchers = new Set<() => void>();
  const c = {
    get: () => value,
    set(next: T) {
      if (Object.is(next, value)) return;
      value = next;
      for (const w of watchers) w();
    },
    watch(f: () => void) {
      watchers.add(f);
      return () => {
        watchers.delete(f);
      };
    },
    use: () => useSyncExternalStore(c.watch, c.get),
  };
  return c;
}

export const state = cell<AppState | null>(null);
export const linkUp = cell(false);
ap.on('daemon', (m) => {
  if (m.ev === 'state') state.set(m.state);
});
ap.on('link', (up) => linkUp.set(up));
// The main process can be faster than this page, so ask once.
void ap.call('state', {}).then(
  (s) => {
    if (!state.get()) state.set(s);
    linkUp.set(true);
  },
  () => {},
);

const rightsChanged = cell(0);
if (remote) ap.on('rights', () => rightsChanged.set(rightsChanged.get() + 1));
/** May this window do the op? A window on the computer may do all. A browser may do what the person allowed. */
export const useCan = (op: OpName) => {
  rightsChanged.use();
  return !remote || remote.can(op);
};
/**
 * A phone, or a very narrow browser. Then the sidebar is the small strip, and each workspace shows one pane at a time.
 * A window on the computer is never this narrow.
 */
export const narrow = cell(false);
/** A finger, not a mouse: the browser then shows keys that a phone keyboard does not have. */
export const touch = !!remote && matchMedia('(pointer: coarse)').matches;
/** A tablet held tall, or a browser of that size. The sidebar is then the small strip. */
export const compact = cell(false);
if (remote) {
  const c = matchMedia('(max-width: 1023px)');
  compact.set(c.matches);
  c.addEventListener('change', () => compact.set(c.matches));
}
if (remote) {
  const q = matchMedia('(max-width: 767px)');
  narrow.set(q.matches);
  q.addEventListener('change', () => narrow.set(q.matches));
}
/** Why a browser may not do something, for a tooltip. */
export const NOT_ALLOWED =
  'This browser may not do this. You can allow it on the computer, in Settings, Remote access.';

/** Something went wrong, in words for the user. */
export const problem = cell<{ text: string; at: number } | null>(null);
const tell = (e: unknown) => problem.set({ text: e instanceof Error ? e.message : String(e), at: Date.now() });
export const openFolder = (workspaceOrAgentId: string) => ap.openFolder(workspaceOrAgentId).catch(tell);
export const copyText = (text: string) => navigator.clipboard.writeText(text).catch(tell);
export type SettingsPage = 'look' | 'terminals' | 'editor' | 'bar' | 'usage' | 'agents' | 'remote' | 'updates' | 'keys';
/** The settings window, open at one page, or closed. */
export const settingsAt = cell<SettingsPage | null>(null);

// ---------- the code editor of the user
export const editors = cell<EditorChoice | null>(null);
/** Again when the window comes back, because the user may have installed one, or chosen one in another window. */
export const loadEditors = () => ap.editors().then(editors.set, () => {});
void loadEditors();
window.addEventListener('focus', () => void loadEditors());
const chosenOf = (c: EditorChoice | null) => c?.list.find((e) => e.id === c.chosen) ?? null;
/** "Open in VS Code", or a word that leads to the settings when there is no editor yet. */
export const useEditorLabel = () => {
  const name = chosenOf(editors.use())?.name;
  return name ? `Open in ${name}` : 'Open in a code editor…';
};
/** The project, or the folder where an agent works now, in the editor. Without one, the user picks one first. */
/** What the code button opens: the pane that you type in, or else the workspace in front. */
export function editorTarget(): string | null {
  const s = state.get();
  const win = s && myWindow(s);
  if (!s || !win) return null;
  const a = s.agents.find((x) => x.id === focused.get());
  return a && shownIn(win).includes(a.workspaceId) ? a.id : win.active;
}
export function openInEditor(workspaceOrAgentId: string, file?: { path: string; line: number | null }) {
  if (!chosenOf(editors.get())) settingsAt.set('editor');
  else void ap.openInEditor(workspaceOrAgentId, file).catch(tell);
}
export async function ask<K extends OpName>(op: K, args: OpArgs<K>): Promise<OpResult<K> | undefined> {
  try {
    return await ap.call(op, args);
  } catch (e) {
    tell(e);
    return undefined;
  }
}
const answeredAt = new Map<string, number>();
/** After an answer, the next question can take the same place. A double click must not answer that one too. */
export function answerQuestion(id: string, questionId: string, yes: boolean) {
  if (Date.now() - (answeredAt.get(id) ?? 0) < 600) return;
  answeredAt.set(id, Date.now());
  void ask('agent.answer', { id, questionId, yes });
}
export const layout = (change: LayoutChange) => ask('layout.apply', { change });

export const myWindow = (s: AppState): WindowLayout | undefined => s.layout.windows.find((w) => w.id === ap.windowId);
/** The workspaces on the screen of a window, from left to right. */
export function shownIn(win: WindowLayout): string[] {
  const ids = [win.active, win.split?.workspaceId].filter((id) => !!id) as string[];
  return win.split?.side === 'left' ? ids.reverse() : ids;
}
export const workspaceOf = (s: AppState, id: string | null | undefined): Workspace | undefined =>
  s.workspaces.find((w) => w.id === id);
export const agentsIn = (s: AppState, workspaceId: string): Agent[] =>
  s.agents.filter((a) => a.workspaceId === workspaceId);

/** The pane that has the keyboard, for each window. */
export const focused = cell<string | null>(null);
/**
 * The workspace in front: the one of the pane that you type in. With two workspaces side by side,
 * a click in the right one brings it to the front, also in the sidebar.
 */
export function useFront(s: AppState, win: WindowLayout): string | null {
  const now = focused.use();
  const at = s.agents.find((a) => a.id === now)?.workspaceId;
  return at && shownIn(win).includes(at) ? at : win.active;
}
/** The pane that fills the whole workspace, if there is one. */
export const zoomed = cell<string | null>(null);
/** Asks a terminal to take the keyboard. */
export const wantFocus = cell<{ id: string } | null>(null);

/** The window that has a workspace. The main window has all that no other window has. */
export const homeOf = (s: AppState, workspaceId: string) =>
  s.layout.windows.find((w) => w.tabs.includes(workspaceId))?.id ?? MAIN_WINDOW;
/** The workspaces that this window can show, in the order that the user sees. */
export const workspacesHere = (s: AppState, win: WindowLayout): string[] =>
  win.id === MAIN_WINDOW ? s.workspaces.map((w) => w.id).filter((id) => homeOf(s, id) === MAIN_WINDOW) : win.tabs;
const isElsewhere = (workspaceId: string) => {
  const s = state.get();
  return !!s && homeOf(s, workspaceId) !== ap.windowId;
};

export function showWorkspace(id: string) {
  if (isElsewhere(id)) ap.front(id);
  else void layout({ kind: 'show', workspaceId: id });
}
export function ownWindow(id: string) {
  const bounds = {
    x: window.screenX + 60,
    y: window.screenY + 60,
    width: window.outerWidth,
    height: window.outerHeight,
  };
  void layout({ kind: 'tearOff', workspaceId: id, windowId: crypto.randomUUID(), bounds });
}

export async function goTo(a: Agent) {
  if (isElsewhere(a.workspaceId)) {
    ap.front(a.workspaceId, a.id);
    return;
  }
  await layout({ kind: 'show', workspaceId: a.workspaceId });
  if (zoomed.get() && zoomed.get() !== a.id) zoomed.set(null);
  focused.set(a.id);
  wantFocus.set({ id: a.id });
}
export async function openProject() {
  const path = await ap.pickFolder();
  if (path) await ask('workspace.add', { path });
}

// ---------- choices of the user, the same in all windows
type Theme = 'system' | 'light' | 'dark';
/** The parts of the status bar. Each one can be turned off. */
export const BAR_PARTS = {
  computer: 'The computer',
  place: 'The project and the folder',
  branch: 'The branch and its changes',
  activity: 'What the agent does now',
  usage: 'Token usage',
  states: 'The agents and their states',
} as const;
export type BarPart = keyof typeof BAR_PARTS;
export interface Prefs {
  theme: Theme;
  fontSize: number;
  /** The colors of the terminals. They do not follow the theme of the app. */
  lightTerminals: boolean;
  usage: UsagePrefs;
  smallSideBar: boolean;
  bar: Record<BarPart, boolean>;
}
const readPrefs = (): Prefs => {
  const start: Prefs = {
    theme: 'system',
    fontSize: 13,
    lightTerminals: false,
    usage: USAGE_START,
    smallSideBar: false,
    bar: { computer: true, place: true, branch: true, activity: true, usage: true, states: true },
  };
  try {
    const saved = JSON.parse(localStorage.getItem('prefs') ?? '{}');
    return { ...start, ...saved, bar: { ...start.bar, ...saved.bar }, usage: { ...start.usage, ...saved.usage } };
  } catch {
    return start;
  }
};
export const prefs = cell(readPrefs());
export const setPrefs = (p: Partial<Prefs>) => {
  const next = { ...prefs.get(), ...p };
  next.fontSize = Math.max(8, Math.min(28, next.fontSize));
  localStorage.setItem('prefs', JSON.stringify(next));
  prefs.set(next);
};
window.addEventListener('storage', () => prefs.set(readPrefs()));

const systemDark = matchMedia('(prefers-color-scheme: dark)');
export function applyTheme() {
  const { theme, lightTerminals } = prefs.get();
  document.documentElement.dataset.terminals = lightTerminals ? 'light' : 'dark';
  const dark = theme === 'dark' || (theme === 'system' && systemDark.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  isDark.set(dark);
  const css = getComputedStyle(document.documentElement);
  ap.frame({
    theme,
    color: css.getPropertyValue('--color-base-200').trim(),
    symbolColor: css.getPropertyValue('--color-base-content').trim(),
  });
}
export const isDark = cell(true);
systemDark.addEventListener('change', applyTheme);
prefs.watch(applyTheme);
