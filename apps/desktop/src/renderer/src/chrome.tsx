/** The parts around the panes: title bar, side bar and status bar. */
import type { Agent, AppState, Status, WindowLayout } from '@agenticpane/protocol';
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
  Status as Dot,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Kbd,
} from '@wizeworks/silicaui-react';
import { Folder, GitBranch, Laptop, Plus, Search, Settings, SquareTerminal } from 'lucide-react';
import wordmarkDark from '../../../../../images/AgenticPane-Logo-Pack/logos/svg/wordmark-color-dark.svg';
import wordmarkLight from '../../../../../images/AgenticPane-Logo-Pack/logos/svg/wordmark-color-light.svg';
import mark from '../../../../../images/AgenticPane-Logo-Pack/marks/svg/mark-amber.svg';
import { StateLine } from './status.tsx';
import {
  agentsIn,
  ap,
  ask,
  cell,
  focused,
  goTo,
  isDark,
  isMac,
  layout,
  linkUp,
  openProject,
  prefs,
  setPrefs,
  workspaceOf,
} from './store.ts';

export const searchOpen = cell(false);
export const askQuit = cell(false);

function SettingsMenu() {
  const { theme, fontSize, lightTerminals } = prefs.use();
  const tick = (on: boolean) => (on ? '✓ ' : '\u2003');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>
        <Button variant="ghost" color="neutral" shape="square" size="sm" aria-label="Settings">
          <Settings className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {(['system', 'light', 'dark'] as const).map((t) => (
          <DropdownMenuItem key={t} onClick={() => setPrefs({ theme: t })}>
            {tick(theme === t)}
            {t === 'system' ? 'Same as the system' : t === 'light' ? 'Light' : 'Dark'}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setPrefs({ lightTerminals: !lightTerminals })}>
          {tick(lightTerminals)}
          White terminals
        </DropdownMenuItem>
        <DropdownMenuItem closeOnClick={false} onClick={() => setPrefs({ fontSize: fontSize + 1 })}>
          Bigger terminal text
        </DropdownMenuItem>
        <DropdownMenuItem closeOnClick={false} onClick={() => setPrefs({ fontSize: fontSize - 1 })}>
          Smaller terminal text
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => askQuit.set(true)}>Stop all agents and quit</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TitleBar({ s, win }: { s: AppState; win: WindowLayout }) {
  const dark = isDark.use();
  const active = workspaceOf(s, win.active);
  const parent = active?.path.split(/[\\/]/).at(-2);
  const main = win.id === 'main';
  return (
    <header
      className="app-drag grid h-[54px] shrink-0 grid-cols-[1fr_auto_1fr] items-center border-b border-base-300 bg-base-200"
      style={{
        // The system draws its window buttons in the rest of the bar.
        paddingLeft: isMac ? 80 : 6,
        paddingRight: isMac ? 8 : 'calc(100vw - env(titlebar-area-width, 100vw) + 8px)',
      }}
    >
      {main ? (
        <img
          src={dark ? wordmarkDark : wordmarkLight}
          alt="AgenticPane"
          className="w-[212px] shrink-0"
          draggable={false}
        />
      ) : (
        <img src={mark} alt="AgenticPane" className="ml-2 size-8" draggable={false} />
      )}
      <h1 className="truncate px-4 text-center text-base font-medium">
        {parent && <span className="ink-idle">{parent} / </span>}
        <span>{active?.name ?? 'AgenticPane'}</span>
      </h1>
      <div className="app-still flex items-center gap-1 justify-self-end">
        <Button
          variant="outline"
          color="neutral"
          size="sm"
          aria-label="Search"
          iconStart={<Search className="size-4" />}
          onClick={() => searchOpen.set(true)}
        >
          <Kbd size="sm">{isMac ? '⌘K' : 'Ctrl+Shift+K'}</Kbd>
        </Button>
        <SettingsMenu />
      </div>
    </header>
  );
}

function Session({ s, a, active, here }: { s: AppState; a: Agent; active: boolean; here: string | null }) {
  const label = s.clis.find((c) => c.id === a.cli)?.label ?? a.cli;
  const elsewhere = a.workspaceId === here ? null : workspaceOf(s, a.workspaceId);
  return (
    <button
      type="button"
      data-session={a.id}
      className={`w-full rounded-field px-2 py-1.5 text-left hover:bg-base-300 ${active ? 'bg-base-300' : ''}`}
      onClick={() => void goTo(a)}
    >
      <span className="flex items-center gap-2">
        <SquareTerminal className="size-5 shrink-0 opacity-80" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-semibold">{label}</span>
        <span className="text-xs">
          <StateLine status={a.status} />
        </span>
      </span>
      {(a.question || a.title !== label) && (
        <span className={`mt-0.5 block truncate pl-7 text-sm ${a.question ? 'ink-attention' : 'ink-idle'}`}>
          {a.question ? a.question.title : a.title}
        </span>
      )}
      {elsewhere && <span className="block truncate pl-7 text-xs ink-idle">in {elsewhere.name}</span>}
    </button>
  );
}

const ORDER: Status[] = ['needs', 'failed', 'done', 'working', 'starting', 'idle', 'stopped'];

export function SideBar({ s, win }: { s: AppState; win: WindowLayout }) {
  const now = focused.use();
  const up = linkUp.use();
  // An agent that waits for the user is always at the top.
  const sessions = [...s.agents].sort((a, b) => Number(b.status === 'needs') - Number(a.status === 'needs'));
  return (
    <aside className="flex w-[268px] shrink-0 flex-col border-r border-base-300 bg-base-200">
      <div className="flex items-center justify-between pt-3 pr-3 pb-1 pl-5">
        <h2 className="text-sm font-bold">WORKSPACES</h2>
        <Button
          variant="ghost"
          color="neutral"
          size="sm"
          shape="square"
          aria-label="Open a project"
          title="Open a project"
          onClick={() => void openProject()}
        >
          <Plus className="size-5" />
        </Button>
      </div>
      <nav className="max-h-[40%] shrink-0 overflow-y-auto px-3 pb-3">
        {s.workspaces.map((w) => {
          const active = w.id === win.active;
          const mine = agentsIn(s, w.id);
          return (
            <ContextMenu key={w.id}>
              <ContextMenuTrigger>
                <button
                  type="button"
                  data-open={w.id}
                  title={w.path}
                  className={`flex w-full items-center gap-3 rounded-field px-2 py-2 text-left ${
                    active ? 'bg-primary/25 font-semibold' : 'hover:bg-base-300'
                  }`}
                  onClick={() => void layout({ kind: 'show', workspaceId: w.id })}
                >
                  <Folder className={`size-5 shrink-0 ${active ? 'ink-brand' : 'opacity-80'}`} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{w.name}</span>
                  {mine.length > 0 && <span className="text-sm ink-idle">{mine.length}</span>}
                </button>
              </ContextMenuTrigger>
              <ContextMenuContent>
                <ContextMenuItem onClick={() => void ask('workspace.remove', { id: w.id })}>
                  Remove from the list
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          );
        })}
        {s.workspaces.length === 0 && <p className="px-2 py-1 text-sm ink-idle">Open a project with the +.</p>}
      </nav>
      <hr className="mx-5 border-base-300" />
      <h2 className="px-5 pt-4 pb-1 text-sm font-bold">SESSIONS</h2>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {sessions.map((a) => (
          <Session key={a.id} s={s} a={a} active={a.id === now} here={win.active} />
        ))}
        {sessions.length === 0 && <p className="px-2 py-1 text-sm ink-idle">Your agents show here.</p>}
      </div>
      <div className="mx-5 flex items-center gap-2 border-t border-base-300 py-3 text-sm">
        <Dot color={up ? 'success' : 'warning'} size="sm" aria-hidden />
        {up ? 'Local machine' : 'Connecting…'}
      </div>
    </aside>
  );
}

export function StatusBar({ s, win }: { s: AppState; win: WindowLayout }) {
  const w = workspaceOf(s, win.active);
  const mine = s.agents.filter((a) => a.workspaceId === win.active || a.workspaceId === win.split?.workspaceId);
  const line = <span className="h-4 w-px bg-base-300" />;
  return (
    <footer className="flex h-10 shrink-0 items-center gap-4 overflow-hidden border-t border-base-300 bg-base-200 px-5 text-sm">
      {w?.branch && (
        <span className="flex shrink-0 items-center gap-2" title="Git branch">
          <GitBranch className="size-4" aria-hidden />
          {w.branch}
        </span>
      )}
      {w?.branch && line}
      <span className="flex shrink-0 items-center gap-2" title="Where the agents run">
        <Laptop className="size-4" aria-hidden />
        Local
      </span>
      {w && line}
      {w && (
        <span className="flex min-w-0 items-center gap-2" title={w.path}>
          <Folder className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{w.path}</span>
        </span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-4">
        {ORDER.map((st) => {
          const n = mine.filter((a) => a.status === st).length;
          return n > 0 && <StateLine key={st} status={st} count={n} />;
        })}
        {line}
        {mine.length} {mine.length === 1 ? 'pane' : 'panes'}
      </span>
    </footer>
  );
}

export const quit = (stopAgents: boolean) => ap.quit(stopAgents);
