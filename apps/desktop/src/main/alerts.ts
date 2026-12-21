/** Tells the user, through the system, that an agent needs them or is done. */
import { type Agent, type AppState, MAIN_WINDOW, STATUS_WORDS, type Status } from '@agenticpane/protocol';
import { app, Notification } from 'electron';
import { changeLayout, send, showWindow, wins } from './windows.ts';

const last = new Map<string, Status>();
const open = new Map<string, Notification>();
let first = true;

const seen = (id: string) => [...wins.values()].some((w) => w.win.isFocused() && w.looking.has(id));

export async function reveal(a: Agent) {
  await changeLayout({ kind: 'show', workspaceId: a.workspaceId }).catch(() => {});
  // The window that shows this workspace can be new, so give the layout a moment to arrive.
  setTimeout(() => {
    const id = lastLayout?.windows.find((w) => w.tabs.includes(a.workspaceId))?.id ?? MAIN_WINDOW;
    const w = wins.get(id);
    if (!w) return;
    showWindow(w);
    send(w, 'reveal', { agentId: a.id });
  }, 80);
}

let lastLayout: AppState['layout'] | null = null;

export function watchForAlerts(s: AppState) {
  lastLayout = s.layout;
  for (const a of s.agents) {
    const was = last.get(a.id);
    last.set(a.id, a.status);
    if (was === a.status) continue;
    if (a.status !== 'needs') open.get(a.id)?.close();
    // At the start we learn the state of all agents at once. That is not news.
    if (first || was === undefined || a.cli === 'shell') continue;
    const news = a.status === 'needs' || a.status === 'failed' || (a.status === 'done' && was === 'working');
    if (!news || seen(a.id)) continue;
    const place = s.workspaces.find((w) => w.id === a.workspaceId)?.name ?? '';
    const n = new Notification({
      title: `${STATUS_WORDS[a.status]}: ${a.title}`,
      body: [a.question ? `${a.question.title} ${a.question.detail}`.trim() : a.note, place].filter(Boolean).join('\n'),
      silent: a.status === 'done',
    });
    n.on('click', () => void reveal(a));
    n.on('close', () => {
      if (open.get(a.id) === n) open.delete(a.id);
    });
    open.get(a.id)?.close();
    open.set(a.id, n);
    n.show();
    if (a.status === 'needs' && ![...wins.values()].some((w) => w.win.isFocused())) {
      const holder = s.layout.windows.find((w) => w.tabs.includes(a.workspaceId))?.id ?? MAIN_WINDOW;
      wins.get(holder)?.win.flashFrame(true);
    }
  }
  for (const id of last.keys()) if (!s.agents.some((a) => a.id === id)) last.delete(id);
  first = false;
  // The number on the app icon, where the system has one.
  if (process.platform !== 'win32') app.setBadgeCount(s.agents.filter((a) => a.status === 'needs').length);
}
