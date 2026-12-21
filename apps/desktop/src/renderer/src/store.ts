import type {
  Agent,
  AppState,
  LayoutChange,
  OpArgs,
  OpName,
  OpResult,
  WindowLayout,
  Workspace,
} from '@agenticpane/protocol';
import { useSyncExternalStore } from 'react';
import type { Bridge } from '../../shared/bridge.ts';

declare global {
  interface Window {
    ap: Bridge;
  }
}
export const ap = window.ap;
export const isMac = ap.platform === 'darwin';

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

/** Something went wrong, in words for the user. */
export const problem = cell<{ text: string; at: number } | null>(null);
export async function ask<K extends OpName>(op: K, args: OpArgs<K>): Promise<OpResult<K> | undefined> {
  try {
    return await ap.call(op, args);
  } catch (e) {
    problem.set({ text: e instanceof Error ? e.message : String(e), at: Date.now() });
    return undefined;
  }
}
export const layout = (change: LayoutChange) => ask('layout.apply', { change });

export const myWindow = (s: AppState): WindowLayout | undefined => s.layout.windows.find((w) => w.id === ap.windowId);
export const workspaceOf = (s: AppState, id: string | null | undefined): Workspace | undefined =>
  s.workspaces.find((w) => w.id === id);
export const agentsIn = (s: AppState, workspaceId: string): Agent[] =>
  s.agents.filter((a) => a.workspaceId === workspaceId);

/** The pane that has the keyboard, for each window. */
export const focused = cell<string | null>(null);
/** The pane that fills the whole workspace, if there is one. */
export const zoomed = cell<string | null>(null);
/** Asks a terminal to take the keyboard. */
export const wantFocus = cell<{ id: string } | null>(null);

export async function goTo(a: Agent) {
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
interface Prefs {
  theme: Theme;
  fontSize: number;
  /** The colors of the terminals. They do not follow the theme of the app. */
  lightTerminals: boolean;
}
const readPrefs = (): Prefs => {
  const start: Prefs = { theme: 'system', fontSize: 13, lightTerminals: false };
  try {
    return { ...start, ...JSON.parse(localStorage.getItem('prefs') ?? '{}') };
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
    color: css.getPropertyValue('--color-base-200').trim(),
    symbolColor: css.getPropertyValue('--color-base-content').trim(),
  });
}
export const isDark = cell(true);
systemDark.addEventListener('change', applyTheme);
prefs.watch(applyTheme);
