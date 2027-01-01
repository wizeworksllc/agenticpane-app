import type { AppState } from '@agenticpane/protocol';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  type CommandItem,
  CommandPalette,
  EmptyState,
  useToast,
} from '@wizeworks/silicaui-react';
import { FolderOpen } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { askQuit, quit, searchOpen, TopRow } from './chrome.tsx';
import { DropShade, useWorkspaceDrops } from './drag.tsx';
import { FleetPlace, fleetOpen, showFleet } from './Fleet.tsx';
import { LandDialog, Leftovers, leftoversAsked, RemoveCopy } from './Land.tsx';
import { NewAgent, newAgentFor } from './NewAgent.tsx';
import { PhoneDesk, TabletDock } from './Phone.tsx';
import { PairQuestion } from './Remote.tsx';
import { Review } from './Review.tsx';
import { SETTINGS_KEY, Settings } from './Settings.tsx';
import { SIDE_BAR_KEY, SideBar, toggleSideBar } from './SideBar.tsx';
import { StatusBar } from './StatusBar.tsx';
import {
  agentsIn,
  ap,
  atComputer,
  editorTarget,
  focused,
  goTo,
  isMac,
  layout,
  myWindow,
  narrow,
  openInEditor,
  openProject,
  problem,
  remote,
  setPrefs,
  settingsAt,
  shownIn,
  showWorkspace,
  state,
  touch,
  wantFocus,
  workspaceOf,
  workspacesHere,
  zoomed,
} from './store.ts';
import { UpdateBox, useUpdates } from './Update.tsx';
import { KeepAgentTokens } from './Usage.tsx';
import { WorkspaceView } from './WorkspaceView.tsx';

function Problems() {
  const toast = useToast();
  const p = problem.use();
  useEffect(() => {
    if (p) toast.add({ title: 'That did not work', description: p.text, type: 'error' });
  }, [p]);
  return null;
}

const nextWaiting = (s: AppState) => {
  const waiting = s.agents.filter((a) => a.status === 'needs');
  const at = waiting.findIndex((a) => a.id === focused.get());
  return waiting[(at + 1) % waiting.length];
};
const activeWorkspace = () => {
  const s = state.get();
  return s ? (myWindow(s)?.active ?? null) : null;
};
const nextWorkspace = (step: number) => {
  const s = state.get();
  const w = s && myWindow(s);
  if (!s || !w?.active) return;
  const list = workspacesHere(s, w);
  const id = list[(list.indexOf(w.active) + step + list.length) % list.length];
  if (!id || id === w.active) return;
  void layout({ kind: 'show', workspaceId: id });
};

/** Keys with Ctrl+Shift (or Command) are for the app. All other keys belong to the terminal. */
function onKey(e: KeyboardEvent) {
  const s = state.get();
  // What these keys open would be behind the page with all computers.
  if (!s || fleetOpen.get()) return;
  const key = e.key.toLowerCase();
  const mine = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && e.shiftKey;
  let used = true;
  if (mine && key === 'k') searchOpen.set(!searchOpen.get());
  else if (mine && key === 'n') newAgentFor.set(activeWorkspace());
  else if (mine && key === 'o' && atComputer) void openProject();
  else if (mine && key === 'b' && ap.windowId === 'main') toggleSideBar();
  else if (mine && key === 'u') {
    const a = nextWaiting(s);
    if (a) void goTo(a);
  } else if (mine && key === 'enter' && focused.get()) zoomed.set(zoomed.get() ? null : focused.get());
  else if (mine && key === 'e' && atComputer) {
    const id = editorTarget();
    if (id) openInEditor(id);
  } else if (e.ctrlKey && key === 'tab') nextWorkspace(e.shiftKey ? -1 : 1);
  else if ((isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey && key === ',')
    settingsAt.set(settingsAt.get() ? null : 'look');
  else used = false;
  if (used) {
    e.preventDefault();
    e.stopPropagation();
  }
}

function Search({ s }: { s: AppState }) {
  const open = searchOpen.use();
  const k = isMac ? '⌘' : 'Ctrl+Shift+';
  const items: CommandItem[] = [
    ...s.agents.map((a) => ({
      id: a.id,
      label: a.title,
      description: `${s.clis.find((c) => c.id === a.cli)?.label ?? a.cli} in ${workspaceOf(s, a.workspaceId)?.name}`,
      group: 'Sessions',
      onSelect: () => void goTo(a),
    })),
    ...s.workspaces.map((w) => ({
      id: w.id,
      label: w.name,
      description: w.path,
      group: 'Workspaces',
      onSelect: () => showWorkspace(w.id),
    })),
    {
      id: 'new',
      label: 'New pane',
      shortcut: `${k}N`,
      group: 'Do',
      disabled: !!remote && !remote.can('agent.start'),
      onSelect: () => newAgentFor.set(activeWorkspace()),
    },
    ...(atComputer
      ? [{ id: 'open', label: 'Open a project', shortcut: `${k}O`, group: 'Do', onSelect: () => void openProject() }]
      : []),
    {
      id: 'next',
      label: 'Go to the next agent that needs input',
      shortcut: `${k}U`,
      group: 'Do',
      disabled: !s.agents.some((a) => a.status === 'needs'),
      onSelect: () => {
        const a = nextWaiting(s);
        if (a) void goTo(a);
      },
    },
    ...(ap.windowId === 'main'
      ? [{ id: 'side', label: 'Small or wide sidebar', shortcut: SIDE_BAR_KEY, group: 'Do', onSelect: toggleSideBar }]
      : []),
    { id: 'settings', label: 'Settings', shortcut: SETTINGS_KEY, group: 'Do', onSelect: () => settingsAt.set('look') },
    { id: 'usage', label: 'Token usage settings', group: 'Do', onSelect: () => settingsAt.set('usage') },
    ...(atComputer
      ? [
          {
            id: 'editor',
            label: 'Open in the code editor',
            shortcut: `${k}E`,
            group: 'Do',
            onSelect: () => {
              const id = editorTarget();
              if (id) openInEditor(id);
            },
          },
          {
            id: 'leftovers',
            label: 'Find copies that are left over',
            group: 'Do',
            onSelect: () => leftoversAsked.set(Date.now()),
          },
        ]
      : [{ id: 'computers', label: 'Your computers', group: 'Do', onSelect: () => remote?.computers() }]),
    { id: 'light', label: 'Light theme', group: 'Do', onSelect: () => setPrefs({ theme: 'light' }) },
    { id: 'dark', label: 'Dark theme', group: 'Do', onSelect: () => setPrefs({ theme: 'dark' }) },
  ];
  return (
    <CommandPalette
      items={items}
      open={open}
      onOpenChange={searchOpen.set}
      hotkey={false}
      placeholder="Find a session, a workspace or a command"
      label="Search"
    />
  );
}

function Quit() {
  const open = askQuit.use();
  return (
    <AlertDialog open={open} onOpenChange={askQuit.set}>
      <AlertDialogContent>
        <AlertDialogTitle>Stop all agents and quit?</AlertDialogTitle>
        <AlertDialogDescription>
          You can resume them later. To let them go on in the background, just close the window.
        </AlertDialogDescription>
        <div className="mt-4 flex justify-end gap-2">
          <AlertDialogCancel>
            <Button variant="ghost" color="neutral">
              Cancel
            </Button>
          </AlertDialogCancel>
          <AlertDialogAction color="error" onClick={() => quit(true)}>
            Stop and quit
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function App() {
  const s = state.use();
  const side = useRef<HTMLElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLElement>(null);
  const land = useWorkspaceDrops({ side, strip, body });
  const win = s && myWindow(s);
  const shown = win ? shownIn(win) : [];
  const fleet = fleetOpen.use();
  // With all computers on the screen, nobody looks at the panes of this one, so alerts must come.
  const visible = s && !fleet ? shown.flatMap((id) => agentsIn(s, id).map((a) => a.id)) : [];
  const key = visible.join(' ');
  const phone = narrow.use();
  useUpdates();

  useEffect(() => {
    window.addEventListener('keydown', onKey, true);
    const off = ap.on('reveal', ({ agentId }) => {
      const a = state.get()?.agents.find((x) => x.id === agentId);
      if (!a) return;
      showFleet(false);
      void goTo(a);
    });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      off();
    };
  }, []);
  useEffect(() => {
    const ids = key ? key.split(' ') : [];
    ap.looking(ids);
    // A workspace that just opened gives the keyboard to one of its panes.
    if (ids.length > 0 && !ids.includes(focused.get() ?? '')) {
      focused.set(ids[0]!);
      wantFocus.set({ id: ids[0]! });
    }
  }, [key]);

  if (!s || !win) return <div className="app-drag h-full bg-base-100" />;
  // A phone: one pane fills the screen, and the dock holds the others. See Phone.tsx.
  if (phone)
    return (
      <>
        <PhoneDesk s={s} win={win} />
        <NewAgent />
        <Search s={s} />
        <Settings />
        <Problems />
      </>
    );
  if (fleet)
    return (
      <div className="flex h-full flex-col bg-base-100 text-base-content">
        <TopRow s={s} win={win} land={land} strip={strip} />
        <FleetPlace />
        <UpdateBox />
        <KeepAgentTokens />
        <Problems />
      </div>
    );
  return (
    <div className="flex h-full flex-col bg-base-100 text-base-content">
      <TopRow s={s} win={win} land={land} strip={strip} />
      <div className="flex min-h-0 flex-1">
        {win.id === 'main' && <SideBar s={s} win={win} land={land} side={side} />}
        <main ref={body} className="relative flex min-w-0 flex-1 flex-col">
          <DropShade land={land} />
          <Review s={s} />
          <div className="flex min-h-0 flex-1">
            {shown.map((id) => {
              const w = workspaceOf(s, id);
              return (
                w && (
                  <div key={id} className="min-w-0 flex-1 border-base-300 not-first:border-l">
                    <WorkspaceView s={s} workspace={w} />
                  </div>
                )
              );
            })}
            {shown.length === 0 && (
              <div className="grid flex-1 place-items-center">
                <EmptyState
                  icon={<FolderOpen className="size-10" />}
                  title={s.workspaces.length > 0 ? 'Pick a workspace' : 'Open a project'}
                  description={
                    s.workspaces.length > 0
                      ? `Your workspaces are at the left.${atComputer ? ' You can also open another project.' : ''}`
                      : atComputer
                        ? 'A project is a folder on this computer. It can have as many agents as you like.'
                        : 'This computer has no projects yet. Open one in AgenticPane on the computer.'
                  }
                  actions={
                    atComputer && (
                      <Button color="primary" onClick={() => void openProject()}>
                        Open a project
                      </Button>
                    )
                  }
                />
              </div>
            )}
          </div>
          {touch && <TabletDock s={s} shown={shown} />}
        </main>
      </div>
      <StatusBar s={s} win={win} />
      <KeepAgentTokens />
      <NewAgent />
      <Search s={s} />
      <Quit />
      <Settings />
      {ap.windowId === 'main' && atComputer && <PairQuestion />}
      {ap.windowId === 'main' && atComputer && <UpdateBox />}
      {atComputer && (
        <>
          <LandDialog s={s} />
          <RemoveCopy />
          <Leftovers atStart={win.id === 'main'} />
        </>
      )}
      <Problems />
    </div>
  );
}
