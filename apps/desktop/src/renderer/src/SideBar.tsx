/** The bar at the left: the projects and all agents. It can be wide, or a small strip that shows its details on hover. */
import { type Agent, type AppState, isRunning, type WindowLayout, type Workspace } from '@agenticpane/protocol';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Badge,
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  PreviewCard,
} from '@wizeworks/silicaui-react';
import {
  CircleStop,
  CodeXml,
  Columns2,
  Copy,
  Folder,
  FolderOpen,
  GitBranch,
  PanelLeftClose,
  PanelLeftOpen,
  PanelTop,
  PictureInPicture2,
  Plus,
  Square,
  SquareTerminal,
  X,
} from 'lucide-react';
import { type FC, Fragment, type ReactElement, type ReactNode, type RefObject, useEffect, useState } from 'react';
import { initials } from '../../shared/names.ts';
import { amount, short } from '../../shared/usage.ts';
import { type Landing, useWorkspaceDrag } from './drag.tsx';
import { newAgentFor } from './NewAgent.tsx';
import { AgentBadge, nameOf, StateBadge, StateLine, StateMark, WorkTime, worst } from './status.tsx';
import {
  agentsIn,
  ask,
  atComputer,
  cell,
  compact,
  focused,
  goTo,
  homeOf,
  isMac,
  layout,
  NOT_ALLOWED,
  narrow,
  openFolder,
  openInEditor,
  openProject,
  ownWindow,
  prefs,
  setPrefs,
  shownIn,
  showWorkspace,
  useCan,
  useEditorLabel,
  useFront,
  workspaceOf,
} from './store.ts';
import { agentTokens } from './Usage.tsx';

export const toggleSideBar = () => setPrefs({ smallSideBar: !prefs.get().smallSideBar });
export const SIDE_BAR_KEY = isMac ? '⌘B' : 'Ctrl+Shift+B';

const labelOf = (s: AppState, a: Agent) => s.clis.find((c) => c.id === a.cli)?.label ?? a.cli;

function Toggle({ small }: { small: boolean }) {
  const Icon = small ? PanelLeftOpen : PanelLeftClose;
  const name = small ? 'Make the sidebar wide' : 'Make the sidebar small';
  return (
    <Button
      variant="ghost"
      color="neutral"
      size="sm"
      shape="square"
      aria-label={name}
      title={`${name} (${SIDE_BAR_KEY})`}
      onClick={toggleSideBar}
    >
      <Icon className="size-5" />
    </Button>
  );
}
const Open = () => (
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
);
/** What the user can do with a workspace: right-click it. */
function Menu({
  s,
  win,
  w,
  onOpen,
  children,
}: {
  s: AppState;
  win: WindowLayout;
  w: Workspace;
  onOpen?: (open: boolean) => void;
  children: ReactNode;
}) {
  const editorLabel = useEditorLabel();
  const canStart = useCan('agent.start');
  const canStop = useCan('agent.stop');
  const away = homeOf(s, w.id) !== win.id;
  const halves = shownIn(win);
  const isHalf = halves.length > 1 && halves.includes(w.id);
  const running = agentsIn(s, w.id).filter((a) => isRunning(a.status)).length;
  const alone = async () => {
    await layout({ kind: 'unsplit', windowId: win.id });
    showWorkspace(w.id);
  };
  const beside = () => void layout({ kind: 'split', workspaceId: w.id, windowId: win.id, side: 'right' });
  const icon = 'size-4';
  return (
    <ContextMenu onOpenChange={onOpen}>
      <ContextMenuTrigger>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem disabled={!canStart} onClick={() => newAgentFor.set(w.id)}>
          <Plus className={icon} aria-hidden />
          New pane
        </ContextMenuItem>
        <ContextMenuSeparator />
        {!atComputer ? null : away ? (
          <ContextMenuItem onClick={() => void layout({ kind: 'move', workspaceId: w.id, windowId: win.id })}>
            <PanelTop className={icon} aria-hidden />
            Bring back to this window
          </ContextMenuItem>
        ) : (
          <ContextMenuItem onClick={() => ownWindow(w.id)}>
            <PictureInPicture2 className={icon} aria-hidden />
            Move to a new window
          </ContextMenuItem>
        )}
        <ContextMenuItem disabled={!isHalf && (!win.active || win.active === w.id)} onClick={isHalf ? alone : beside}>
          {isHalf ? <Square className={icon} aria-hidden /> : <Columns2 className={icon} aria-hidden />}
          {isHalf ? 'Show only this one' : 'Show side by side'}
        </ContextMenuItem>
        <ContextMenuSeparator />
        {atComputer && (
          <>
            <ContextMenuItem onClick={() => openInEditor(w.id)}>
              <CodeXml className={icon} aria-hidden />
              {editorLabel}
            </ContextMenuItem>
            <ContextMenuItem onClick={() => void openFolder(w.id)}>
              <FolderOpen className={icon} aria-hidden />
              Open the folder
            </ContextMenuItem>
          </>
        )}
        <ContextMenuItem onClick={() => void navigator.clipboard.writeText(w.path)}>
          <Copy className={icon} aria-hidden />
          Copy the path
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem disabled={running === 0 || !canStop} onClick={() => stopIn.set(w.id)}>
          <CircleStop className={icon} aria-hidden />
          Stop all agents here
        </ContextMenuItem>
        {atComputer && (
          <ContextMenuItem onClick={() => void ask('workspace.remove', { id: w.id })}>
            <X className={icon} aria-hidden />
            Remove from the list
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

const stopIn = cell<string | null>(null);
function StopAll({ s }: { s: AppState }) {
  const w = workspaceOf(s, stopIn.use());
  const running = w ? agentsIn(s, w.id).filter((a) => isRunning(a.status)) : [];
  return (
    <AlertDialog open={!!w} onOpenChange={(open) => !open && stopIn.set(null)}>
      <AlertDialogContent>
        <AlertDialogTitle>
          Stop {running.length === 1 ? 'the agent' : `all ${running.length} agents`} in {w?.name}?
        </AlertDialogTitle>
        <AlertDialogDescription>The panes stay. You can resume the agents later.</AlertDialogDescription>
        <div className="mt-4 flex justify-end gap-2">
          <AlertDialogCancel>
            <Button variant="ghost" color="neutral">
              Cancel
            </Button>
          </AlertDialogCancel>
          <AlertDialogAction
            color="error"
            onClick={() => {
              for (const a of running) void ask('agent.stop', { id: a.id });
              stopIn.set(null);
            }}
          >
            Stop
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

interface BarProps {
  s: AppState;
  win: WindowLayout;
  land: Landing | null;
  side: RefObject<HTMLElement | null>;
  sessions: Agent[];
}
interface ItemProps {
  s: AppState;
  win: WindowLayout;
  w: Workspace;
}
/** The place where a dragged workspace would land in the list. */
const Line = () => (
  <span
    data-line
    className="pointer-events-none relative z-10 -my-px block h-0.5 w-full shrink-0 rounded-full bg-primary"
  />
);
function List({ s, win, land, Item }: Omit<ItemProps, 'w'> & { land: Landing | null; Item: FC<ItemProps> }) {
  const at = land?.kind === 'list' ? land.index : -1;
  return (
    <>
      {s.workspaces.map((w, i) => (
        <Fragment key={w.id}>
          {at === i && <Line />}
          <Item s={s} win={win} w={w} />
        </Fragment>
      ))}
      {at === s.workspaces.length && <Line />}
    </>
  );
}

// ---------- wide

function Session({ s, a, active, here }: { s: AppState; a: Agent; active: boolean; here: string | null }) {
  const label = labelOf(s, a);
  const elsewhere = a.workspaceId === here ? null : workspaceOf(s, a.workspaceId);
  const title = nameOf(a, label);
  return (
    <button
      type="button"
      data-session={a.id}
      className={`w-full rounded-field px-2 py-1.5 text-left hover:bg-base-300 ${active ? 'bg-base-300' : ''}`}
      onClick={() => void goTo(a)}
    >
      <span className="flex items-center gap-2">
        <SquareTerminal className="size-5 shrink-0 opacity-80" aria-hidden />
        <span className={`min-w-0 flex-1 truncate font-semibold ${title ? '' : 'ink-idle'}`}>
          {title ?? 'New session'}
        </span>
        <span className="text-xs">
          <StateLine status={a.status} />
        </span>
      </span>
      {a.question && <span className="mt-0.5 block truncate pl-7 text-sm ink-attention">{a.question.title}</span>}
      <span className="mt-1 flex min-w-0 items-center gap-2 pl-7 text-xs ink-idle">
        <AgentBadge cli={a.cli} label={label} small />
        {a.worktree && <CopyMark a={a} />}
        {elsewhere && <span className="min-w-0 truncate">in {elsewhere.name}</span>}
      </span>
    </button>
  );
}

function WideItem({ s, win, w }: ItemProps) {
  const { moving, grab } = useWorkspaceDrag(w);
  const active = w.id === useFront(s, win);
  const beside = !active && shownIn(win).includes(w.id);
  const mine = agentsIn(s, w.id);
  const waiting = mine.filter((a) => a.status === 'needs').length;
  return (
    <Menu s={s} win={win} w={w}>
      <button
        type="button"
        data-open={w.id}
        aria-current={active ? 'true' : undefined}
        title={w.path}
        className={`flex w-full items-center gap-3 rounded-field px-2 py-2 text-left ${
          active ? 'bg-primary/25 font-semibold' : beside ? 'bg-base-300/70 hover:bg-base-300' : 'hover:bg-base-300'
        } ${moving ? 'opacity-50' : ''}`}
        {...grab}
        onClick={() => showWorkspace(w.id)}
      >
        <Folder className={`size-5 shrink-0 ${active ? 'ink-brand' : 'opacity-80'}`} aria-hidden />
        <span className="min-w-0 flex-1 truncate">{w.name}</span>
        {homeOf(s, w.id) !== win.id && (
          <PictureInPicture2 className="size-4 shrink-0 ink-idle" aria-label="In another window" />
        )}
        {waiting > 0 && (
          <Badge color="attention" size="sm" title={`${waiting} need input`}>
            {waiting}
          </Badge>
        )}
        {mine.length > 0 && <span className="text-sm ink-idle">{mine.length}</span>}
      </button>
    </Menu>
  );
}

function Wide({ s, win, land, side, sessions }: BarProps) {
  const now = focused.use();
  const front = useFront(s, win);
  return (
    <aside ref={side} className="flex w-[268px] shrink-0 flex-col border-r border-base-300 bg-base-200">
      <div className="flex items-center pt-3 pr-3 pb-1 pl-5">
        <h2 className="mr-auto text-sm font-bold">WORKSPACES</h2>
        {atComputer && <Open />}
        <Toggle small={false} />
      </div>
      <nav className="max-h-[40%] shrink-0 overflow-y-auto px-3 pb-3">
        <List s={s} win={win} land={land} Item={WideItem} />
        {s.workspaces.length === 0 && (
          <p className="px-2 py-1 text-sm ink-idle">
            {atComputer ? 'Open a project with the +.' : 'Open a project on the computer.'}
          </p>
        )}
      </nav>
      <hr className="mx-5 border-base-300" />
      <h2 className="px-5 pt-4 pb-1 text-sm font-bold">SESSIONS</h2>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {sessions.map((a) => (
          <Session key={a.id} s={s} a={a} active={a.id === now} here={front} />
        ))}
        {sessions.length === 0 && <p className="px-2 py-1 text-sm ink-idle">Your agents show here.</p>}
      </div>
    </aside>
  );
}

// ---------- small

/** The short wait is there so that nothing opens when the pointer only passes. */
function Details({ content, off = false, children }: { content: ReactNode; off?: boolean; children: ReactElement }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (off) setOpen(false);
  }, [off]);
  return (
    <PreviewCard
      content={content}
      side="right"
      align="start"
      delay={150}
      closeDelay={120}
      className="w-80 p-3 text-sm"
      open={open && !off}
      onOpenChange={setOpen}
    >
      {children}
    </PreviewCard>
  );
}
const Place = ({ w }: { w: Workspace }) =>
  w.branch && (
    <span className="flex min-w-0 items-center gap-1.5">
      <GitBranch className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">{w.branch}</span>
    </span>
  );

/** An agent that works in its own copy shows the branch of that copy. */
const CopyMark = ({ a }: { a: Agent }) => (
  <span
    className="flex min-w-0 items-center gap-1 rounded-field border border-base-300 px-1.5 leading-[18px]"
    title={`Works in its own copy, on branch ${a.branch ?? a.worktree?.branch}`}
    data-copy={a.id}
  >
    <GitBranch className="size-3 shrink-0" aria-hidden />
    <span className="truncate">{a.branch ?? a.worktree?.branch}</span>
  </span>
);

function WorkspaceDetails({ s, w }: { s: AppState; w: Workspace }) {
  const mine = agentsIn(s, w.id);
  return (
    <div data-details={w.id}>
      <strong className="block truncate text-base">{w.name}</strong>
      <span className="block text-xs break-all ink-idle">{w.path}</span>
      <span className="mt-1 block text-xs">
        <Place w={w} />
      </span>
      <ul className="mt-2 max-h-80 overflow-y-auto border-t border-base-300 pt-2">
        {mine.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-field px-2 py-1.5 text-left hover:bg-base-300"
              onClick={() => void goTo(a)}
            >
              <span className="min-w-0 flex-1 truncate">{nameOf(a, labelOf(s, a)) ?? 'New session'}</span>
              <AgentBadge cli={a.cli} label={labelOf(s, a)} small />
              <span className="text-xs">
                <StateLine status={a.status} />
              </span>
            </button>
          </li>
        ))}
        {mine.length === 0 && <li className="ink-idle">No agents here yet.</li>}
      </ul>
    </div>
  );
}

function SessionDetails({ s, a }: { s: AppState; a: Agent }) {
  const label = labelOf(s, a);
  const title = nameOf(a, label);
  const w = workspaceOf(s, a.workspaceId);
  const q = a.question;
  const tokens = amount(agentTokens.use()[a.id], prefs.use().usage.count);
  const canAnswer = useCan('agent.answer');
  const answer = (yes: boolean) => void ask('agent.answer', { id: a.id, questionId: q!.id, yes });
  return (
    <div data-details={a.id}>
      <strong className={`line-clamp-3 text-base break-words ${title ? '' : 'ink-idle'}`}>
        {title ?? 'New session'}
      </strong>
      <span className="mt-1.5 flex items-center gap-2">
        <AgentBadge cli={a.cli} label={label} />
        <StateBadge status={a.status} />
      </span>
      {q && (
        <div className="mt-2 rounded-field bg-base-200 p-2">
          <strong className="ink-attention">{q.title}</strong>
          {q.detail && <p className="mt-1 max-h-32 overflow-y-auto font-mono text-xs break-all">{q.detail}</p>}
          {q.answerable && !canAnswer ? (
            <p className="mt-1 text-xs">{NOT_ALLOWED}</p>
          ) : q.answerable ? (
            <span className="mt-2 flex justify-end gap-2">
              <Button size="sm" color="secondary" onClick={() => answer(false)}>
                No
              </Button>
              <Button size="sm" color="primary" onClick={() => answer(true)}>
                Yes
              </Button>
            </span>
          ) : (
            <p className="mt-1 text-xs">Click the icon, and answer in the terminal.</p>
          )}
        </div>
      )}
      {a.note && <p className="mt-2 text-xs">{a.note}</p>}
      <span className="mt-2 flex items-center gap-3 border-t border-base-300 pt-2 text-xs ink-idle">
        {w && <span className="max-w-32 shrink-0 truncate">{w.name}</span>}
        {a.worktree ? <CopyMark a={a} /> : w && <Place w={w} />}
        <span className="ml-auto flex shrink-0 items-center gap-3">
          {a.cli !== 'shell' && <WorkTime agent={a} />}
          {tokens > 0 && <span className="tabular-nums">{short(tokens)} tokens</span>}
        </span>
      </span>
    </div>
  );
}

function SmallItem({ s, win, w }: ItemProps) {
  const { moving, grab } = useWorkspaceDrag(w);
  const [menu, setMenu] = useState(false);
  const active = w.id === useFront(s, win);
  const beside = !active && shownIn(win).includes(w.id);
  const mine = agentsIn(s, w.id);
  const waiting = mine.filter((a) => a.status === 'needs').length;
  const status = worst(mine);
  return (
    <Menu s={s} win={win} w={w} onOpen={setMenu}>
      <Details content={<WorkspaceDetails s={s} w={w} />} off={menu || moving}>
        <button
          type="button"
          data-open={w.id}
          aria-current={active ? 'true' : undefined}
          aria-label={waiting ? `${w.name}, ${waiting} need input` : w.name}
          className={`flex w-[52px] justify-center py-1 ${moving ? 'opacity-50' : ''}`}
          {...grab}
          onClick={() => showWorkspace(w.id)}
        >
          <span
            className={`relative grid size-9 place-items-center rounded-field text-sm font-bold ${
              active
                ? 'bg-primary text-primary-content'
                : beside
                  ? 'bg-base-300 ring-2 ring-primary/50'
                  : 'bg-base-300 hover:brightness-110'
            }`}
          >
            {initials(w.name)}
            {status && <StateMark status={status} count={waiting} />}
            {homeOf(s, w.id) !== win.id && (
              <span className="absolute -right-2 -bottom-1.5 rounded-sm bg-base-200 p-0.5 text-base-content">
                <PictureInPicture2 className="size-3.5" aria-label="In another window" />
              </span>
            )}
          </span>
        </button>
      </Details>
    </Menu>
  );
}

function Small({ s, win, land, side, sessions }: BarProps) {
  const now = focused.use();
  return (
    <aside
      ref={side}
      data-small
      className="flex w-[60px] shrink-0 flex-col items-center border-r border-base-300 bg-base-200 text-xs"
    >
      <div className="flex flex-col items-center gap-1 pt-3 pb-1">
        {!narrow.get() && <Toggle small />}
        {atComputer && <Open />}
      </div>
      <nav
        aria-label="Workspaces"
        className="flex max-h-[40%] w-full shrink-0 flex-col items-center overflow-y-auto pt-1"
      >
        <List s={s} win={win} land={land} Item={SmallItem} />
      </nav>
      <hr className="my-2 w-9 shrink-0 border-base-300" />
      <nav
        aria-label="Sessions"
        className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto pb-3"
      >
        {sessions.map((a) => (
          <Details key={a.id} content={<SessionDetails s={s} a={a} />}>
            <button
              type="button"
              data-session={a.id}
              aria-label={`${nameOf(a, labelOf(s, a)) ?? 'New session'} (${labelOf(s, a)})`}
              className={`flex w-[52px] shrink-0 flex-col items-center gap-0.5 rounded-field px-1 pt-2 pb-1 hover:bg-base-300 ${
                a.id === now ? 'bg-base-300' : ''
              } ${a.status === 'stopped' ? 'opacity-60' : ''}`}
              onClick={() => void goTo(a)}
            >
              <span className="relative">
                <SquareTerminal
                  className="size-6"
                  style={{ color: `var(--tool-${a.cli}, currentColor)` }}
                  aria-hidden
                />
                <StateMark status={a.status} />
              </span>
              <span className="w-full truncate text-center text-[11px]">
                {nameOf(a, labelOf(s, a)) ?? labelOf(s, a)}
              </span>
            </button>
          </Details>
        ))}
      </nav>
    </aside>
  );
}

export function SideBar({ s, win, land, side }: Omit<BarProps, 'sessions'>) {
  const phone = narrow.use();
  const tall = compact.use();
  const small = prefs.use().smallSideBar || phone || tall;
  // An agent that waits for the user is always at the top.
  const sessions = [...s.agents].sort((a, b) => Number(b.status === 'needs') - Number(a.status === 'needs'));
  const Bar = small ? Small : Wide;
  return (
    <>
      <Bar s={s} win={win} land={land} side={side} sessions={sessions} />
      <StopAll s={s} />
    </>
  );
}
