/** The row at the top, with the settings. The other bars are in SideBar.tsx and StatusBar.tsx. */
import { type AppState, MAIN_WINDOW, type WindowLayout } from '@agenticpane/protocol';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Tooltip,
} from '@wizeworks/silicaui-react';
import {
  CodeXml,
  Columns2,
  Ellipsis,
  LayoutGrid,
  type LucideIcon,
  PictureInPicture2,
  Plus,
  Search,
  Settings,
} from 'lucide-react';
import type { ComponentProps } from 'react';
import wordmarkDark from '../../../../../images/AgenticPane-Logo-Pack/logos/svg/wordmark-color-dark.svg';
import wordmarkLight from '../../../../../images/AgenticPane-Logo-Pack/logos/svg/wordmark-color-light.svg';
import mark from '../../../../../images/AgenticPane-Logo-Pack/marks/svg/mark-amber.svg';
import { grid } from '../../shared/panes.ts';
import { fleetOpen, showFleet } from './Fleet.tsx';
import { newAgentFor } from './NewAgent.tsx';
import {
  agentsIn,
  ap,
  atComputer,
  cell,
  editorTarget,
  isDark,
  isMac,
  layout,
  NOT_ALLOWED,
  openInEditor,
  ownWindow,
  prefs,
  remote,
  settingsAt,
  shownIn,
  useCan,
  useEditorLabel,
  workspaceOf,
  workspacesHere,
  zoomed,
} from './store.ts';
import { TabStrip } from './Tabs.tsx';
import { ViewSwitch } from './ViewSwitch.tsx';

export const searchOpen = cell(false);
export const askQuit = cell(false);

/** Opens the project, or the worktree of the pane that you type in, in the code editor of the user. */
function EditorButton({ off }: { off: boolean }) {
  const label = useEditorLabel();
  return (
    <Tooltip content={`${label} (${isMac ? '⌘E' : 'Ctrl+Shift+E'})`}>
      <Button
        variant="ghost"
        color="neutral"
        shape="square"
        size="sm"
        aria-label={label}
        data-editor
        disabled={off}
        onClick={() => {
          const id = editorTarget();
          if (id) openInEditor(id);
        }}
      >
        <CodeXml className="size-5" />
      </Button>
    </Tooltip>
  );
}

function SettingsButton() {
  return (
    <Tooltip content={`Settings (${isMac ? '⌘,' : 'Ctrl+,'})`}>
      <Button
        variant="ghost"
        color="neutral"
        shape="square"
        size="sm"
        aria-label="Settings"
        onClick={() => settingsAt.set('look')}
      >
        <Settings className="size-5" />
      </Button>
    </Tooltip>
  );
}

interface Tool {
  name: string;
  tip: string;
  icon: LucideIcon;
  off: boolean;
  pressed?: boolean;
  run: () => void;
}
function toolsFor(s: AppState, win: WindowLayout): Tool[] {
  const { active, split } = win;
  const other = workspacesHere(s, win).find((id) => id !== active);
  return [
    {
      name: 'Grid',
      tip: 'Make all panes the same size',
      icon: LayoutGrid,
      off: !active,
      run() {
        for (const id of [active, split?.workspaceId]) {
          if (id) void layout({ kind: 'panes', workspaceId: id, panes: grid(agentsIn(s, id).map((a) => a.id)) });
        }
        zoomed.set(null);
      },
    },
    {
      name: 'Side by side',
      tip: split ? 'Show one workspace' : 'Show two workspaces side by side',
      icon: Columns2,
      off: !split && !(active && other),
      pressed: !!split,
      run() {
        if (split) void layout({ kind: 'unsplit', windowId: win.id });
        else if (other) void layout({ kind: 'split', workspaceId: other, windowId: win.id, side: 'right' });
      },
    },
    ...(atComputer
      ? [
          {
            name: 'New window',
            tip: 'Move this workspace to a new window',
            icon: PictureInPicture2,
            off: !active || (win.id !== MAIN_WINDOW && win.tabs.length < 2),
            run: () => active && ownWindow(active),
          },
        ]
      : []),
  ];
}

/** In a narrow window, the tools are in one menu. */
function Tools({ list }: { list: Tool[] }) {
  return (
    <>
      <span className="hidden items-center gap-1 @3xl:flex">
        {list.map((t) => (
          <Tooltip key={t.name} content={t.tip}>
            <Button
              variant="ghost"
              color="neutral"
              shape="square"
              size="sm"
              aria-label={t.name}
              aria-pressed={t.pressed}
              disabled={t.off}
              onClick={t.run}
            >
              <t.icon className="size-5" />
            </Button>
          </Tooltip>
        ))}
      </span>
      <span className="@3xl:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger>
            <Button variant="ghost" color="neutral" shape="square" size="sm" aria-label="More tools">
              <Ellipsis className="size-5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {list.map((t) => (
              <DropdownMenuItem key={t.name} disabled={t.off} onClick={t.run}>
                <t.icon className="size-4" aria-hidden />
                {t.tip}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </>
  );
}

/** The full logo is as wide as the wide side bar. In all other cases there is only room for the mark. */
function Brand({ full, main }: { full: boolean; main: boolean }) {
  const dark = isDark.use();
  // The tabs need its place in the narrowest window. On a Mac the system draws its window buttons here.
  const narrow = main ? 'w-2 @md:w-[60px]' : 'w-[60px]';
  return (
    <span
      className={`flex shrink-0 items-center justify-center ${isMac ? 'w-[124px] pl-20' : narrow} ${
        full ? '@4xl:w-[268px] @4xl:justify-start' : ''
      } ${full && !isMac ? '@4xl:pl-3' : ''}`}
    >
      <img
        src={mark}
        alt="AgenticPane"
        className={`size-7.5 shrink-0 ${main && !isMac ? 'hidden @md:block' : ''} ${full ? '@4xl:hidden' : ''}`}
        draggable={false}
      />
      {full && (
        <img
          src={dark ? wordmarkDark : wordmarkLight}
          alt="AgenticPane"
          className="hidden w-[178px] shrink-0 @4xl:block"
          draggable={false}
        />
      )}
    </span>
  );
}

function Title({ s, win }: { s: AppState; win: WindowLayout }) {
  const shown = shownIn(win).flatMap((id) => workspaceOf(s, id) ?? []);
  return (
    <h1 className="flex min-w-0 items-center gap-2.5 pl-2.5 text-base font-bold">
      {shown.map((w, i) => (
        <span key={w.id} title={w.path} className={`truncate ${i ? 'border-l border-base-content/25 pl-2.5' : ''}`}>
          {w.name}
        </span>
      ))}
      {shown.length === 0 && <span className="truncate">AgenticPane</span>}
    </h1>
  );
}

/** The only row at the top. An empty part always stays, so that the user can move the window. */
export function TopRow({ s, win, land, strip }: ComponentProps<typeof TabStrip>) {
  const main = win.id === MAIN_WINDOW;
  const active = workspaceOf(s, win.active);
  const canStart = useCan('agent.start');
  const fleet = fleetOpen.use();
  return (
    <header
      className="app-drag @container h-11 shrink-0 border-b border-base-300 bg-base-200"
      // The system draws its window buttons in the rest of the row.
      style={{ paddingRight: isMac ? 8 : 'calc(100vw - env(titlebar-area-width, 100vw) + 4px)' }}
    >
      <div className="flex h-full items-center">
        <Brand full={main && !prefs.use().smallSideBar} main={main} />
        {main && (
          <ViewSwitch
            now={fleet ? 'fleet' : 'terminals'}
            pick={(v) => (remote ? remote.leave() : showFleet(v === 'fleet'))}
          />
        )}
        {remote && <remote.Computer />}
        {main ? !fleet && <Title s={s} win={win} /> : <TabStrip s={s} win={win} land={land} strip={strip} />}
        <span className="min-w-10 flex-1" />
        {/* These are for this computer. What they open would also be behind the page with all computers. */}
        <div className={`app-still shrink-0 items-center gap-1 ${fleet ? 'hidden' : 'flex'}`}>
          {atComputer && <EditorButton off={!win.active} />}
          <Tooltip content={`Search (${isMac ? '⌘K' : 'Ctrl+Shift+K'})`}>
            <Button
              variant="ghost"
              color="neutral"
              shape="square"
              size="sm"
              aria-label="Search"
              onClick={() => searchOpen.set(true)}
            >
              <Search className="size-5" />
            </Button>
          </Tooltip>
          <Tools list={toolsFor(s, win)} />
          <Button
            color="primary"
            size="sm"
            className="mx-1 font-bold"
            aria-label="New pane"
            title={canStart ? undefined : NOT_ALLOWED}
            iconStart={<Plus className="size-4" />}
            disabled={!active || !canStart}
            onClick={() => active && newAgentFor.set(active.id)}
          >
            <span className="hidden @xl:inline">New pane</span>
          </Button>
          <SettingsButton />
        </div>
      </div>
    </header>
  );
}

export const quit = (stopAgents: boolean) => ap.quit(stopAgents);
