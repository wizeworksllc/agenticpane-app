/**
 * The desk on a phone, in a browser. One pane fills the screen. The dock at the bottom holds the panes of the
 * workspace: tap one, or swipe the terminal to the side. "All" shows every pane as a card, and the name at the top
 * opens a sheet with the computer and the workspaces. See docs/mockups/mobile.html.
 */
import { type Agent, type AppState, isRunning, STATUS_WORDS, type WindowLayout } from '@agenticpane/protocol';
import {
  Button,
  Status as Dot,
  Drawer,
  DrawerContent,
  DrawerTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
} from '@wizeworks/silicaui-react';
import {
  ChevronDown,
  Ellipsis,
  FileDiff,
  Folder,
  GitBranch,
  LayoutGrid,
  Lock,
  Maximize2,
  Minimize2,
  Monitor,
  Plus,
  Search,
  Settings,
  SquareTerminal,
  TriangleAlert,
} from 'lucide-react';
import { type ReactNode, type TouchEvent, useEffect, useRef, useState } from 'react';
import { initials } from '../../shared/names.ts';
import { searchOpen } from './chrome.tsx';
import { newAgentFor } from './NewAgent.tsx';
import { Review, reviewing } from './Review.tsx';
import { AgentBadge, nameOf, StateBadge, StateMark, WorkTime } from './status.tsx';
import {
  agentsIn,
  answerQuestion,
  ask,
  cell,
  focused,
  goTo,
  linkUp,
  NOT_ALLOWED,
  remote,
  settingsAt,
  showWorkspace,
  useCan,
  workspaceOf,
} from './store.ts';
import { Term } from './Term.tsx';
import { TypeArea } from './Typing.tsx';
import { ViewSwitch } from './ViewSwitch.tsx';

const labelOf = (s: AppState, a: Agent) => s.clis.find((c) => c.id === a.cli)?.label ?? a.cli;
const toolColor = (a: Agent) => `var(--tool-${a.cli}, var(--color-base-content))`;
const waits = (a: Agent) => a.status === 'needs';

/**
 * The workspace on the phone. A phone shows one workspace, but the browser may remember two side by side from a
 * wide screen. Then the layout alone does not say which one the phone shows, so the phone keeps its own choice.
 */
const phoneAt = cell<string | null>(null);

/**
 * The size of the part of the page that you see. On a phone the keyboard covers the bottom of the page, and the page
 * does not get shorter. So the desk takes the size of what is left, and the text box stays above the keyboard.
 */
function useSeen() {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    const read = () => setBox({ top: v.offsetTop, height: v.height });
    read();
    v.addEventListener('resize', read);
    v.addEventListener('scroll', read);
    return () => {
      v.removeEventListener('resize', read);
      v.removeEventListener('scroll', read);
    };
  }, []);
  return box;
}

/** What an agent does now, in one line, for its card. */
function lineOf(a: Agent) {
  return a.question?.detail || a.question?.title || a.activity || a.note || STATUS_WORDS[a.status];
}

// ---------- the bar at the top

function Top({
  s,
  workspaceId,
  agent,
  all,
  typing,
  openSheet,
  maximize,
}: {
  s: AppState;
  workspaceId: string | null;
  agent: Agent | undefined;
  all: boolean;
  typing: boolean;
  openSheet: () => void;
  maximize: (() => void) | null;
}) {
  const up = linkUp.use();
  const w = workspaceOf(s, workspaceId);
  const canRestart = useCan('agent.restart');
  const canStop = useCan('agent.stop');
  const canType = useCan('term.write');
  const label = agent ? labelOf(s, agent) : '';
  const title = agent ? nameOf(agent, label) : null;
  const running = !!agent && isRunning(agent.status);
  return (
    <header className="shrink-0 border-b border-base-300 bg-base-200 px-1.5 pb-2">
      <div className="flex h-12 items-center gap-1">
        <button
          type="button"
          data-workspaces-button
          aria-label="Workspaces"
          className="flex h-10 min-w-0 items-center gap-2 rounded-field px-2 font-bold hover:bg-base-300"
          onClick={openSheet}
        >
          <Dot color={up ? 'success' : 'warning'} size="sm" aria-hidden />
          <span className="truncate">{w?.name ?? s.machines.find((m) => m.here)?.name ?? 'AgenticPane'}</span>
          <ChevronDown className="size-4 shrink-0" aria-hidden />
        </button>
        <span className="flex-1" />
        {remote && <ViewSwitch now="terminals" pick={() => remote?.leave()} />}
        {maximize && (
          <Button
            variant="ghost"
            color="neutral"
            shape="square"
            aria-label="Terminal full screen"
            title="Terminal full screen"
            onClick={maximize}
            data-maximize
          >
            <Maximize2 className="size-5" />
          </Button>
        )}
        <Button variant="ghost" color="neutral" shape="square" aria-label="Search" onClick={() => searchOpen.set(true)}>
          <Search className="size-5" />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger>
            <Button variant="ghost" color="neutral" shape="square" aria-label="More">
              <Ellipsis className="size-5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {agent && !all && (
              <>
                <DropdownMenuItem onClick={() => reviewing.set(agent.id)}>
                  <FileDiff className="size-4" aria-hidden />
                  Review changes
                </DropdownMenuItem>
                {running ? (
                  <>
                    <DropdownMenuItem
                      disabled={!canRestart}
                      onClick={() => void ask('agent.restart', { id: agent.id })}
                    >
                      Restart
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={!canStop} onClick={() => void ask('agent.stop', { id: agent.id })}>
                      Stop
                    </DropdownMenuItem>
                  </>
                ) : (
                  <DropdownMenuItem disabled={!canRestart} onClick={() => void ask('agent.resume', { id: agent.id })}>
                    Resume
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem onClick={() => settingsAt.set('look')}>
              <Settings className="size-4" aria-hidden />
              Settings
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => remote?.computers()}>
              <Monitor className="size-4" aria-hidden />
              Your computers
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {all ? (
        <strong className="block px-2 text-base">All panes</strong>
      ) : (
        agent && (
          <div className="px-2">
            <strong
              className={`block truncate text-base ${title ? '' : 'ink-idle'}`}
              title={title ?? undefined}
              data-title
            >
              {title ?? 'New session'}
            </strong>
            {!typing && (
              <div className="mt-1.5 flex min-w-0 items-center gap-2 text-xs">
                <AgentBadge cli={agent.cli} label={label} />
                <StateBadge status={agent.status} />
                {remote && !canType && (
                  <span className="ink-idle" role="img" aria-label="Read only" title={NOT_ALLOWED} data-read-only>
                    <Lock className="size-4" aria-hidden />
                  </span>
                )}
                <span className="flex-1" />
                {agent.cli !== 'shell' && <WorkTime agent={agent} />}
                {(agent.branch ?? w?.branch) && (
                  <span className="flex min-w-0 items-center gap-1 ink-idle">
                    <GitBranch className="size-3.5 shrink-0" aria-hidden />
                    <span className="truncate">{agent.branch ?? w?.branch}</span>
                  </span>
                )}
              </div>
            )}
          </div>
        )
      )}
    </header>
  );
}

// ---------- a question, with big buttons for a thumb

function Question({ agent, onType }: { agent: Agent; onType: () => void }) {
  const q = agent.question;
  const canAnswer = useCan('agent.answer');
  const canType = useCan('term.write');
  if (!q) return null;
  const answer = (yes: boolean) => answerQuestion(agent.id, q.id, yes);
  return (
    <div role="alert" className="shrink-0 border-t-2 border-attention bg-base-200 px-3 py-3" data-question={agent.id}>
      <div className="flex items-start gap-2 font-bold">
        <TriangleAlert className="mt-0.5 size-4.5 shrink-0 ink-attention" aria-hidden />
        <span className="min-w-0">{q.title}</span>
      </div>
      {q.detail && (
        <code className="mt-2 block max-h-32 overflow-y-auto rounded-field border border-base-300 bg-base-100 px-2.5 py-1.5 font-mono text-sm break-all whitespace-pre-wrap">
          {q.detail}
        </code>
      )}
      {q.answerable && canAnswer ? (
        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <Button size="lg" color="secondary" onClick={() => answer(false)}>
            No
          </Button>
          <Button size="lg" color="primary" onClick={() => answer(true)}>
            Yes
          </Button>
        </div>
      ) : (
        <p className="mt-2 text-sm ink-idle">
          {q.answerable ? 'Answer on the computer.' : 'Answer in the terminal.'}
          {!q.answerable && canType && (
            <button type="button" className="ml-1 font-semibold underline" onClick={onType}>
              Type here
            </button>
          )}
        </p>
      )}
    </div>
  );
}

function Ended({ agent }: { agent: Agent }) {
  const canStart = useCan('agent.resume');
  if (isRunning(agent.status)) return null;
  return (
    <div className="flex shrink-0 items-center gap-3 border-t border-base-300 bg-base-200 px-3 py-2.5 text-sm">
      <span className="min-w-0 flex-1">{agent.note ?? 'This agent is stopped.'}</span>
      <Button
        color="primary"
        disabled={!canStart}
        title={canStart ? undefined : NOT_ALLOWED}
        onClick={() => void ask('agent.resume', { id: agent.id })}
      >
        {agent.cli === 'shell' ? 'Start again' : 'Resume'}
      </Button>
    </div>
  );
}

// ---------- the dock

function Avatar({ a, s }: { a: Agent; s: AppState }) {
  return (
    <span
      className="relative grid size-8 place-items-center rounded-field text-xs font-extrabold"
      style={{
        color: toolColor(a),
        background: `color-mix(in oklab, ${toolColor(a)} 22%, var(--color-base-300))`,
      }}
    >
      {a.cli === 'shell' ? (
        <SquareTerminal className="size-4.5" aria-hidden />
      ) : (
        initials(nameOf(a, labelOf(s, a)) ?? labelOf(s, a))
      )}
      <StateMark status={a.status} />
    </span>
  );
}

function DockButton({
  label,
  on,
  onClick,
  children,
  disabled,
  title,
  data,
}: {
  label: string;
  on?: boolean;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
  title?: string;
  data?: Record<string, string>;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={on ? 'true' : undefined}
      title={title}
      disabled={disabled}
      onClick={onClick}
      {...data}
      className={`relative flex h-[60px] min-w-[60px] max-w-24 flex-1 flex-col items-center justify-center gap-1 rounded-2xl px-1 text-[11px] font-semibold transition-colors disabled:opacity-40 ${
        on
          ? 'bg-base-100 text-base-content shadow-sm ring-1 ring-base-300 after:absolute after:bottom-1 after:size-1 after:rounded-full after:bg-primary'
          : 'ink-idle active:bg-base-300'
      }`}
    >
      {children}
    </button>
  );
}

function Dock({
  s,
  agents,
  current,
  all,
  workspaceId,
  showAll,
  pick,
}: {
  s: AppState;
  agents: Agent[];
  current: Agent | undefined;
  all: boolean;
  workspaceId: string | null;
  showAll: () => void;
  pick: (a: Agent) => void;
}) {
  const canStart = useCan('agent.start');
  const waiting = s.agents.filter(waits).length;
  return (
    <div className="shrink-0 bg-base-100 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <nav
        aria-label="Panes"
        data-dock
        className="flex items-center gap-1 overflow-x-auto rounded-[22px] border border-base-300 bg-base-200/95 p-1.5 shadow-[0_10px_30px_rgb(0_0_0/0.35)] backdrop-blur-md"
      >
        <DockButton label="All panes" on={all} onClick={showAll} data={{ 'data-all': '' }}>
          <span className="relative grid size-8 place-items-center rounded-field bg-base-300">
            <LayoutGrid className="size-4.5" aria-hidden />
            {waiting > 0 && <StateMark status="needs" count={waiting} />}
          </span>
          All
        </DockButton>
        <span className="h-9 w-px shrink-0 bg-base-300" aria-hidden />
        {agents.map((a) => {
          const name = nameOf(a, labelOf(s, a)) ?? labelOf(s, a);
          return (
            <DockButton
              key={a.id}
              label={`${name} (${labelOf(s, a)}, ${STATUS_WORDS[a.status]})`}
              on={!all && a.id === current?.id}
              onClick={() => pick(a)}
              data={{ 'data-dock-pane': a.id }}
            >
              <Avatar a={a} s={s} />
              <span className="w-full truncate px-0.5 text-center">{name}</span>
            </DockButton>
          );
        })}
        {agents.length > 0 && <span className="h-9 w-px shrink-0 bg-base-300" aria-hidden />}
        <DockButton
          label="New pane"
          disabled={!canStart || !workspaceId}
          title={canStart ? undefined : NOT_ALLOWED}
          onClick={() => workspaceId && newAgentFor.set(workspaceId)}
        >
          <span className="grid size-8 place-items-center rounded-field bg-primary/20 ink-brand">
            <Plus className="size-4.5" aria-hidden />
          </span>
          New
        </DockButton>
      </nav>
    </div>
  );
}

// ---------- all panes, as cards

function Card({ s, a, onPick }: { s: AppState; a: Agent; onPick: () => void }) {
  const label = labelOf(s, a);
  return (
    <button
      type="button"
      data-card={a.id}
      onClick={onPick}
      className={`flex min-h-32 flex-col gap-2 rounded-box border bg-base-200 p-3 text-left ${
        waits(a) ? 'border-attention ring-1 ring-attention' : 'border-base-300'
      }`}
    >
      <strong className={`line-clamp-2 text-sm leading-snug ${nameOf(a, label) ? '' : 'ink-idle'}`}>
        {nameOf(a, label) ?? 'New session'}
      </strong>
      <span className="flex flex-wrap items-center gap-1.5">
        <AgentBadge cli={a.cli} label={label} small />
        <StateBadge status={a.status} small />
      </span>
      <span
        className="mt-auto line-clamp-3 rounded-field px-2 py-1.5 font-mono text-[11px] leading-snug"
        style={{ background: 'var(--terminal-background)', color: 'var(--terminal-foreground)' }}
      >
        {lineOf(a)}
      </span>
    </button>
  );
}

function AllPanes({ s, workspaceId, pick }: { s: AppState; workspaceId: string | null; pick: (a: Agent) => void }) {
  const [at, setAt] = useState(workspaceId);
  const waiting = s.agents.filter(waits);
  const here = s.agents.filter((a) => a.workspaceId === at && !waits(a));
  const canStart = useCan('agent.start');
  return (
    <div className="absolute inset-0 z-10 overflow-y-auto bg-base-100 px-3 pt-3 pb-6" data-all-panes>
      <div className="-mx-3 flex gap-1.5 overflow-x-auto px-3 pb-3" role="tablist" aria-label="Workspaces">
        {s.workspaces.map((w) => {
          const n = s.agents.filter((a) => a.workspaceId === w.id && waits(a)).length;
          const on = w.id === at;
          return (
            <button
              key={w.id}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => setAt(w.id)}
              className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold ${
                on ? 'border-base-content bg-base-content text-base-100' : 'border-base-300'
              }`}
            >
              {w.name}
              {n > 0 && <span className={on ? '' : 'ink-attention'}>{n}</span>}
            </button>
          );
        })}
      </div>
      {waiting.length > 0 && (
        <>
          <h2 className="mb-2 text-xs font-bold tracking-wide uppercase ink-idle">Waits for you</h2>
          <div className="mb-4 grid grid-cols-2 gap-2">
            {waiting.map((a) => (
              <Card key={a.id} s={s} a={a} onPick={() => pick(a)} />
            ))}
          </div>
        </>
      )}
      <h2 className="mb-2 text-xs font-bold tracking-wide uppercase ink-idle">{workspaceOf(s, at)?.name ?? 'Panes'}</h2>
      <div className="grid grid-cols-2 gap-2">
        {here.map((a) => (
          <Card key={a.id} s={s} a={a} onPick={() => pick(a)} />
        ))}
        {at && (
          <button
            type="button"
            disabled={!canStart}
            title={canStart ? undefined : NOT_ALLOWED}
            onClick={() => newAgentFor.set(at)}
            className="flex min-h-32 flex-col items-center justify-center gap-1.5 rounded-box border border-dashed border-base-300 text-sm font-semibold ink-idle disabled:opacity-40"
          >
            <Plus className="size-5" aria-hidden />
            New pane
          </button>
        )}
      </div>
    </div>
  );
}

// ---------- the sheet with the computer and the workspaces

function Sheet({
  s,
  open,
  onOpenChange,
  workspaceId,
  pick,
  show,
}: {
  s: AppState;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string | null;
  pick: (a: Agent) => void;
  show: (id: string) => void;
}) {
  const up = linkUp.use();
  const machine = s.machines.find((m) => m.here);
  const waiting = s.agents.filter(waits);
  const canType = useCan('term.write');
  const canAnswer = useCan('agent.answer');
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent side="bottom" className="rounded-t-box px-0 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <DrawerTitle className="sr-only">Workspaces</DrawerTitle>
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-base-300" aria-hidden />
        <button
          type="button"
          className="mx-3 mb-3 flex w-[calc(100%-1.5rem)] items-center gap-3 rounded-box border border-base-300 bg-base-100 px-3 py-2.5 text-left"
          onClick={() => {
            onOpenChange(false);
            settingsAt.set('remote');
          }}
        >
          <Monitor className="size-5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            <strong className="block truncate">{machine?.name ?? 'Your computer'}</strong>
            <span className="block text-xs ink-idle">
              {up ? 'Online' : 'Connecting…'} ·{' '}
              {canType ? 'this browser may type' : canAnswer ? 'this browser may answer' : 'this browser may only look'}
            </span>
          </span>
          <Dot color={up ? 'success' : 'warning'} size="sm" aria-hidden />
        </button>
        {waiting.length > 0 && (
          <>
            <h3 className="mx-5 mb-1.5 text-xs font-bold tracking-wide uppercase ink-idle">Waits for you</h3>
            {waiting.map((a) => (
              <button
                key={a.id}
                type="button"
                className="mx-3 mb-1.5 flex w-[calc(100%-1.5rem)] items-center gap-3 rounded-box border border-attention bg-attention/10 px-3 py-2.5 text-left"
                onClick={() => pick(a)}
              >
                <AgentBadge cli={a.cli} label={labelOf(s, a)} small />
                <span className="min-w-0 flex-1">
                  <strong className="block truncate">{nameOf(a, labelOf(s, a)) ?? 'New session'}</strong>
                  <span className="block truncate text-xs ink-idle">
                    {workspaceOf(s, a.workspaceId)?.name} · {lineOf(a)}
                  </span>
                </span>
              </button>
            ))}
          </>
        )}
        <h3 className="mx-5 mt-3 mb-1 text-xs font-bold tracking-wide uppercase ink-idle">Workspaces</h3>
        <nav aria-label="Workspaces">
          {s.workspaces.map((w) => {
            const list = agentsIn(s, w.id);
            const on = w.id === workspaceId;
            return (
              <button
                key={w.id}
                type="button"
                data-sheet-workspace={w.id}
                aria-current={on ? 'true' : undefined}
                className={`flex w-full items-center gap-3 px-5 py-2.5 text-left ${on ? 'bg-primary/15' : ''}`}
                onClick={() => show(w.id)}
              >
                <Folder className="size-5 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">
                  <strong className="block truncate">{w.name}</strong>
                  <span className="block text-xs ink-idle">
                    {list.length === 0 ? 'No panes' : list.length === 1 ? '1 pane' : `${list.length} panes`}
                    {w.branch ? ` · ${w.branch}` : ''}
                  </span>
                </span>
                <span className="flex items-center gap-3 pr-2" aria-hidden>
                  {list.slice(0, 6).map((a) => (
                    <span key={a.id} className="relative block size-2">
                      <StateMark status={a.status} />
                    </span>
                  ))}
                </span>
              </button>
            );
          })}
        </nav>
      </DrawerContent>
    </Drawer>
  );
}

// ---------- the whole desk

export function PhoneDesk({ s, win }: { s: AppState; win: WindowLayout }) {
  const now = focused.use();
  const at = phoneAt.use();
  // The pane that has the keyboard brings its workspace, such as after a search.
  const front = s.agents.find((a) => a.id === now)?.workspaceId;
  useEffect(() => {
    if (front) phoneAt.set(front);
  }, [now]);
  const workspaceId = at && s.workspaces.some((w) => w.id === at) ? at : win.active;
  const agents = workspaceId ? agentsIn(s, workspaceId) : [];
  const current = agents.find((a) => a.id === now) ?? agents[0];
  const [all, setAll] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [typing, setTyping] = useState(false);
  /** Only the terminal on the screen, to read and scroll. A question still shows. */
  const [big, setBig] = useState(false);
  const seen = useSeen();
  const canStart = useCan('agent.start');
  // The pane that you leave gives the size back to the computer, if this phone had set it by typing.
  const inFront = !all && current ? current.id : null;
  const before = useRef<string | null>(null);
  useEffect(() => {
    const was = before.current;
    before.current = inFront;
    if (was && was !== inFront) document.querySelector(`[data-term="${was}"]`)?.dispatchEvent(new Event('ap-release'));
  }, [inFront]);
  // Full screen ends when the pane changes.
  useEffect(() => setBig(false), [inFront]);
  const swipe = useRef<{ x: number; y: number } | null>(null);

  const pick = (a: Agent) => {
    setAll(false);
    setSheet(false);
    phoneAt.set(a.workspaceId);
    void goTo(a);
  };
  const show = (id: string) => {
    setAll(false);
    setSheet(false);
    phoneAt.set(id);
    const first = agentsIn(s, id)[0];
    if (first) focused.set(first.id);
    showWorkspace(id);
  };
  const step = (by: number) => {
    if (!current || agents.length < 2) return;
    const i = agents.indexOf(current);
    const next = agents[(i + by + agents.length) % agents.length];
    if (next) void goTo(next);
  };
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0];
    swipe.current = t && e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
  };
  const onTouchEnd = (e: TouchEvent) => {
    const from = swipe.current;
    const t = e.changedTouches[0];
    swipe.current = null;
    if (!from || !t || all) return;
    const dx = t.clientX - from.x;
    const dy = t.clientY - from.y;
    if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy)) step(dx < 0 ? 1 : -1);
  };

  return (
    <div
      className="fixed inset-x-0 flex flex-col bg-base-100 pt-[env(safe-area-inset-top)] text-base-content"
      style={seen ? { top: seen.top, height: seen.height } : { top: 0, bottom: 0 }}
      data-phone
    >
      {!big && (
        <Top
          s={s}
          workspaceId={workspaceId}
          agent={current}
          all={all}
          typing={typing}
          openSheet={() => setSheet(true)}
          maximize={!all && current ? () => setBig(true) : null}
        />
      )}
      <div className="relative min-h-0 flex-1" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <Review s={s} />
        {agents.map((a) => (
          <section
            key={a.id}
            data-pane={a.id}
            aria-label={`${nameOf(a, labelOf(s, a)) ?? 'New session'} (${labelOf(s, a)})`}
            className="absolute inset-0"
            // A hidden pane keeps its size, so its terminal does not have to draw everything again.
            style={{
              visibility: a.id === current?.id && !all ? 'visible' : 'hidden',
              background: 'var(--terminal-background)',
            }}
          >
            <Term agent={a} />
          </section>
        ))}
        {big && current && !all && (
          <Button
            variant="soft"
            color="neutral"
            shape="square"
            aria-label="Leave full screen"
            title="Leave full screen"
            onClick={() => setBig(false)}
            className="absolute top-2 right-2 z-10 shadow-md"
            data-minimize
          >
            <Minimize2 className="size-5" />
          </Button>
        )}
        {all && <AllPanes s={s} workspaceId={workspaceId} pick={pick} />}
        {!all && agents.length === 0 && (
          <div className="grid h-full place-items-center p-4">
            <EmptyState
              icon={<SquareTerminal className="size-10" />}
              title={workspaceId ? 'No agents here yet' : 'Pick a workspace'}
              description={
                workspaceId
                  ? `Start one in ${workspaceOf(s, workspaceId)?.name}.`
                  : 'Tap the name at the top to see your workspaces.'
              }
              actions={
                workspaceId && (
                  <Button
                    disabled={!canStart}
                    title={canStart ? undefined : NOT_ALLOWED}
                    color="primary"
                    iconStart={<Plus className="size-4" />}
                    onClick={() => newAgentFor.set(workspaceId)}
                  >
                    New pane
                  </Button>
                )
              }
            />
          </div>
        )}
      </div>
      {!all && current && (
        <>
          <Question
            agent={current}
            onType={() => document.querySelector<HTMLInputElement>('[data-type-bar] input:not([type=file])')?.focus()}
          />
          {!big && <Ended agent={current} />}
          {!big && <TypeArea key={current.id} agent={current} onTyping={setTyping} />}
        </>
      )}
      {!typing && !big && (
        <Dock
          s={s}
          agents={agents}
          current={current}
          all={all}
          workspaceId={workspaceId}
          showAll={() => setAll(!all)}
          pick={pick}
        />
      )}
      <Sheet s={s} open={sheet} onOpenChange={setSheet} workspaceId={workspaceId} pick={pick} show={show} />
    </div>
  );
}

/** On a tablet: the panes of the workspaces on the screen, in a row under them. A tap gives a pane the keyboard. */
export function TabletDock({ s, shown }: { s: AppState; shown: string[] }) {
  const now = focused.use();
  const agents = shown.flatMap((id) => agentsIn(s, id));
  if (agents.length < 2) return null;
  return (
    <nav
      aria-label="Panes"
      data-dock
      className="flex shrink-0 justify-center gap-1.5 overflow-x-auto border-t border-base-300 bg-base-200 px-3 py-2"
    >
      {agents.map((a) => {
        const name = nameOf(a, labelOf(s, a)) ?? labelOf(s, a);
        const on = a.id === now;
        return (
          <button
            key={a.id}
            type="button"
            aria-label={`${name} (${labelOf(s, a)}, ${STATUS_WORDS[a.status]})`}
            aria-current={on ? 'true' : undefined}
            data-dock-pane={a.id}
            onClick={() => void goTo(a)}
            className={`relative flex h-11 shrink-0 items-center gap-2 rounded-box pr-3 pl-1.5 text-sm font-semibold ${
              on
                ? 'bg-base-300 before:absolute before:-top-2 before:inset-x-[20%] before:h-[3px] before:rounded-b before:bg-primary'
                : 'ink-idle'
            }`}
          >
            <Avatar a={a} s={s} />
            <span className="max-w-40 truncate">{name}</span>
          </button>
        );
      })}
    </nav>
  );
}
