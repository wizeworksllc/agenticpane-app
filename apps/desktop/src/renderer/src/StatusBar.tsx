/**
 * The thin bar at the bottom. It follows the pane that you type in: its computer, its folder, its branch,
 * what its agent does now, the tokens, and the states of all agents in the window. Each part is a button.
 */
import {
  type Agent,
  type AppState,
  type Branch,
  type FolderStatus,
  isRunning,
  STATUS_WORDS,
  type Status,
  type WindowLayout,
  type Workspace,
} from '@agenticpane/protocol';
import {
  Button,
  Status as Dot,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '@wizeworks/silicaui-react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CodeXml,
  Copy,
  FileDiff,
  Folder,
  FolderOpen,
  GitBranch,
  GitMerge,
  Laptop,
  LoaderCircle,
  Plus,
  TriangleAlert,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { landing } from './Land.tsx';
import { newAgentFor } from './NewAgent.tsx';
import { reviewing } from './Review.tsx';
import { AgentBadge, nameOf, StateLine } from './status.tsx';
import {
  ap,
  atComputer,
  copyText,
  focused,
  goTo,
  linkUp,
  openFolder,
  openInEditor,
  prefs,
  remote,
  settingsAt,
  useCan,
  useEditorLabel,
  workspaceOf,
} from './store.ts';
import { UsageButton } from './Usage.tsx';

const BUTTON =
  'flex h-full min-w-0 items-center gap-1.5 px-2 hover:bg-base-300 aria-expanded:bg-base-300 whitespace-nowrap';
const Line = () => <span aria-hidden className="h-3 w-px shrink-0 bg-base-content/20" />;
const lastPart = (p: string) => p.split(/[\\/]/).filter(Boolean).at(-1) ?? p;
const labelOf = (s: AppState, a: Agent) => s.clis.find((c) => c.id === a.cli)?.label ?? a.cli;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** A number that changed shows a short flash, so the eye sees that something happened. */
const Live = ({ value, children }: { value: unknown; children: ReactNode }) => (
  <span key={String(value)} className="live-flash flex items-center rounded-sm">
    {children}
  </span>
);

// ---------- the computer

function Computer({ s }: { s: AppState }) {
  const up = linkUp.use();
  const here = s.machines.find((m) => m.here);
  const running = s.agents.filter((a) => isRunning(a.status)).length;
  const dot = <Dot color={up ? 'success' : 'warning'} size="sm" aria-hidden />;
  return (
    <Popover>
      <PopoverTrigger>
        <button type="button" data-machines className={`${BUTTON} shrink-0`} title="The computer that runs the agents">
          {up ? dot : <LoaderCircle className="size-3.5 motion-safe:animate-spin ink-attention" aria-hidden />}
          {up ? here?.name : 'Connecting…'}
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-80 p-3 text-sm">
        <PopoverTitle className="text-sm font-bold">Computers</PopoverTitle>
        <ul className="mt-2 space-y-2">
          {s.machines.map((m) => (
            <li key={m.id} className="flex items-center gap-2">
              <Laptop className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">
                <strong className="block truncate">{m.name}</strong>
                <span className="text-xs ink-idle">
                  {m.here && (remote ? 'Through agenticpane.com, end-to-end encrypted. ' : 'This computer, ')}
                  {running} {running === 1 ? 'agent runs' : 'agents run'}
                </span>
              </span>
              {dot}
              <span className="text-xs">{up ? 'Connected' : 'Connecting'}</span>
            </li>
          ))}
        </ul>
        <ul className="mt-3 space-y-1.5 border-t border-base-300 pt-3 text-xs" aria-label="Tools">
          {s.clis
            .filter((c) => c.id !== 'shell')
            .map((c) => (
              <li key={c.id} className="flex items-center gap-2">
                <span className="size-2 rounded-full" style={{ background: `var(--tool-${c.id})` }} aria-hidden />
                <span className="flex-1">{c.label}</span>
                <span className={c.found && c.signedIn === false ? 'ink-attention' : 'ink-idle'}>
                  {!c.found ? 'Not installed' : c.signedIn === false ? 'Not signed in' : (c.version ?? 'Ready')}
                </span>
              </li>
            ))}
        </ul>
        {remote ? (
          <div className="mt-3 flex gap-1.5 border-t border-base-300 pt-3">
            <Button size="xs" color="primary" onClick={() => remote?.computers()}>
              Your computers
            </Button>
            <Button size="xs" variant="ghost" color="neutral" onClick={() => settingsAt.set('remote')}>
              This browser
            </Button>
          </div>
        ) : (
          <Button size="xs" variant="ghost" color="neutral" className="mt-2" onClick={() => settingsAt.set('agents')}>
            Agent settings
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

// ---------- the folder and the branch

/** What git says, again every few seconds while the window is in view. */
function useGit(folder: string, branch: string): FolderStatus | null {
  const [got, setGot] = useState<{ folder: string; s: FolderStatus | null } | null>(null);
  // A new branch is a reason to ask again at once, so it is in the list too.
  useEffect(() => {
    let on = true;
    const read = () => {
      if (document.visibilityState !== 'visible') return;
      ap.call('folder.status', { folder }).then(
        (s) => on && setGot({ folder, s }),
        () => on && setGot({ folder, s: null }),
      );
    };
    read();
    const t = setInterval(read, 4_000);
    document.addEventListener('visibilitychange', read);
    return () => {
      on = false;
      clearInterval(t);
      document.removeEventListener('visibilitychange', read);
    };
  }, [folder, branch]);
  return got?.folder === folder ? got.s : null;
}

function Place({ w, agent, folder }: { w: Workspace; agent: Agent | undefined; folder: string | null }) {
  const editorLabel = useEditorLabel();
  const canStart = useCan('agent.start');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>
        <button
          type="button"
          data-project
          className={`${BUTTON} shrink`}
          title={folder ? `${w.name}, in the worktree ${folder}` : w.path}
        >
          <Folder className="size-3.5 shrink-0" aria-hidden />
          <span className={`truncate ${folder ? 'max-w-28' : ''}`}>{w.name}</span>
          {folder && (
            <>
              <span className="ink-idle" aria-hidden>
                ›
              </span>
              <span className="truncate" data-worktree>
                {lastPart(folder)}
              </span>
            </>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="min-w-64">
        {atComputer && (
          <>
            <DropdownMenuItem onClick={() => openInEditor(agent?.folder ? agent.id : w.id)}>
              <CodeXml className="size-4" aria-hidden />
              {editorLabel}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void openFolder(agent?.folder ? agent.id : w.id)}>
              <FolderOpen className="size-4" aria-hidden />
              Open the folder
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuItem onClick={() => void copyText(folder ?? w.path)}>
          <Copy className="size-4" aria-hidden />
          Copy the path
        </DropdownMenuItem>
        {folder && atComputer && (
          <DropdownMenuItem onClick={() => void openFolder(w.id)}>
            <FolderOpen className="size-4" aria-hidden />
            Open the project folder
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!canStart} onClick={() => newAgentFor.set(w.id)}>
          <Plus className="size-4" aria-hidden />
          New pane in {w.name}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function gitWords(git: FolderStatus) {
  const files = [
    git.changed > 0 && plural(git.changed, 'changed file'),
    git.untracked > 0 && plural(git.untracked, 'new file'),
  ].filter(Boolean);
  const commits = [
    git.ahead > 0 && `${plural(git.ahead, 'commit')} to push`,
    git.behind > 0 && `${plural(git.behind, 'commit')} to pull`,
  ].filter(Boolean);
  return {
    files: files.length ? files.join(', ') : 'No changes. All is committed.',
    server: !git.upstream
      ? 'Not on a server yet.'
      : commits.length
        ? `${commits.join(', ')} (${git.upstream})`
        : `The same as ${git.upstream}.`,
  };
}

function BranchButton({
  s,
  w,
  agent,
  folder,
  branch,
}: {
  s: AppState;
  w: Workspace;
  agent: Agent | undefined;
  folder: string | null;
  branch: string;
}) {
  const git = useGit(folder ?? w.path, branch);
  const [list, setList] = useState<Branch[] | null>(null);
  const [isOpen, setOpen] = useState(false);
  const open = (is: boolean) => {
    setOpen(is);
    if (!is) return;
    setList(null);
    ap.call('workspace.branches', { id: w.id, ...(folder ? { folder } : {}) }).then(setList, () => setList([]));
  };
  const mine = s.agents.filter((a) => a.workspaceId === w.id);
  const on = (b: string) => mine.filter((a) => (a.branch ?? w.branch) === b);
  const dirty = (git?.changed ?? 0) + (git?.untracked ?? 0);
  const words = git && gitWords(git);
  return (
    <Popover open={isOpen} onOpenChange={open}>
      <PopoverTrigger>
        <button
          type="button"
          data-branch
          className={`${BUTTON} shrink-0`}
          aria-label={`Branch ${branch}${words ? `. ${words.files}` : ''}`}
          title={words ? `${words.files}\n${words.server}` : `The branch of ${folder ? lastPart(folder) : w.name}`}
        >
          <GitBranch className="size-3.5 shrink-0" aria-hidden />
          <span className="max-w-56 truncate">{branch}</span>
          {dirty > 0 && (
            <Live value={dirty}>
              <span className="ink-attention tabular-nums" data-changes>
                ●{dirty}
              </span>
            </Live>
          )}
          {git && git.ahead > 0 && (
            <Live value={git.ahead}>
              <ArrowUp className="size-3" aria-hidden />
              <span className="tabular-nums">{git.ahead}</span>
            </Live>
          )}
          {git && git.behind > 0 && (
            <Live value={git.behind}>
              <ArrowDown className="size-3" aria-hidden />
              <span className="tabular-nums">{git.behind}</span>
            </Live>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-96 p-0 text-sm">
        <div className="border-b border-base-300 p-3">
          <div className="flex items-center gap-2">
            <GitBranch className="size-4 shrink-0" aria-hidden />
            <PopoverTitle className="min-w-0 flex-1 truncate text-base font-bold">{branch}</PopoverTitle>
            <Button size="xs" variant="ghost" color="neutral" onClick={() => void copyText(branch)}>
              <Copy className="size-3.5" aria-hidden />
              Copy
            </Button>
          </div>
          <p className="mt-0.5 truncate text-xs ink-idle" title={folder ?? w.path}>
            {folder ?? w.path}
          </p>
          <ul className="mt-2 space-y-1" data-git>
            {words ? (
              <>
                <li className={dirty ? 'ink-attention' : ''}>{words.files}</li>
                <li className="ink-idle">{words.server}</li>
              </>
            ) : (
              <li className="ink-idle">Asking git…</li>
            )}
            {agent?.worktree && (
              <li className="ink-idle" data-own-copy>
                Its own copy. It started from {agent.worktree.base}.
              </li>
            )}
          </ul>
          {agent && (
            <div className="mt-2.5 flex gap-1.5">
              <Button
                size="xs"
                color="primary"
                onClick={() => {
                  setOpen(false);
                  reviewing.set(agent.id);
                }}
              >
                <FileDiff className="size-3.5" aria-hidden />
                Review changes
              </Button>
              {agent.worktree && atComputer && (
                <Button
                  size="xs"
                  variant="outline"
                  color="neutral"
                  onClick={() => {
                    setOpen(false);
                    landing.set(agent.id);
                  }}
                >
                  <GitMerge className="size-3.5" aria-hidden />
                  Land on {agent.worktree.base}…
                </Button>
              )}
            </div>
          )}
        </div>
        <div className="p-3">
          <h4 className="mb-1 text-xs font-bold ink-idle">ALL BRANCHES</h4>
          <ul className="max-h-64 overflow-y-auto" data-branches>
            {list?.map((b) => {
              const here = on(b.name);
              return (
                <li key={b.name} className={`flex items-center gap-2 py-1 ${b.current ? 'font-bold' : ''}`}>
                  <span className="w-4 shrink-0">{b.current && <Check className="size-4" aria-label="In use" />}</span>
                  <span className="min-w-0 flex-1 truncate" title={b.name}>
                    {b.name}
                  </span>
                  {here.length > 0 && (
                    <span
                      className="shrink-0 text-xs font-normal"
                      title={here.map((a) => nameOf(a, labelOf(s, a)) ?? labelOf(s, a)).join('\n')}
                    >
                      {plural(here.length, 'agent')}
                    </span>
                  )}
                  {b.folder && !b.current && (
                    <span className="max-w-28 shrink-0 truncate text-xs font-normal ink-idle" title={b.folder}>
                      in {lastPart(b.folder)}
                    </span>
                  )}
                </li>
              );
            })}
            {list?.length === 0 && <li className="ink-idle">Git gave no list.</li>}
            {!list && <li className="ink-idle">Looking…</li>}
          </ul>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ---------- what the agent does now

function Activity({ s, a }: { s: AppState; a: Agent }) {
  const label = labelOf(s, a);
  const go = () => void goTo(a);
  if (a.status === 'needs')
    return (
      <button type="button" data-activity className={`${BUTTON} ink-attention`} onClick={go}>
        <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate">{a.question?.title ?? 'Needs input'}</span>
      </button>
    );
  if (a.status !== 'working') return null;
  return (
    <button
      type="button"
      data-activity
      className={BUTTON}
      title={`${nameOf(a, label) ?? label}: ${a.activity ?? 'Works'}`}
      onClick={go}
    >
      <LoaderCircle className="size-3.5 shrink-0 motion-safe:animate-spin ink-running" aria-hidden />
      {/* Commands keep their two dashes: no joined letters. */}
      <span className="truncate [font-variant-ligatures:none] [font-feature-settings:'calt'_0]">
        {a.activity ?? 'Works'}
      </span>
    </button>
  );
}

// ---------- the agents and their states

const ORDER: Status[] = ['needs', 'failed', 'working', 'starting', 'done', 'idle', 'stopped'];

function AgentList({ s, agents, onPick }: { s: AppState; agents: Agent[]; onPick: () => void }) {
  return (
    <ul className="max-h-80 overflow-y-auto">
      {agents.map((a) => {
        const label = labelOf(s, a);
        return (
          <li key={a.id}>
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-field px-2 py-1.5 text-left hover:bg-base-300"
              onClick={() => {
                onPick();
                void goTo(a);
              }}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{nameOf(a, label) ?? 'New session'}</span>
                {(a.question || a.activity) && (
                  <span className={`block truncate text-xs ${a.question ? 'ink-attention' : 'ink-idle'}`}>
                    {a.question?.title ?? a.activity}
                  </span>
                )}
              </span>
              <AgentBadge cli={a.cli} label={label} small />
              <span className="w-24 shrink-0 text-xs">
                <StateLine status={a.status} />
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function StateButton({ s, st, agents }: { s: AppState; st: Status | null; agents: Agent[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger>
        <button type="button" data-state={st ?? 'all'} className={`${BUTTON} shrink-0`}>
          <Live value={agents.length}>
            {st ? <StateLine status={st} count={agents.length} /> : plural(agents.length, 'pane')}
          </Live>
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-[26rem] p-2 text-sm">
        <PopoverTitle className="px-2 pt-1 pb-2 text-sm font-bold">
          {st ? STATUS_WORDS[st] : 'All panes in this window'}
        </PopoverTitle>
        <AgentList s={s} agents={agents} onPick={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

// ---------- the bar

export function StatusBar({ s, win }: { s: AppState; win: WindowLayout }) {
  const now = focused.use();
  const { bar: show } = prefs.use();
  const shown = [win.active, win.split?.workspaceId];
  const mine = s.agents.filter((a) => shown.includes(a.workspaceId));
  // The pane that you type in, and its project. With two projects side by side, that is the one.
  const agent = mine.find((a) => a.id === now);
  const w = workspaceOf(s, agent?.workspaceId ?? win.active);
  const folder = agent?.folder ?? null;
  const branch = (agent?.branch ?? w?.branch) || null;
  return (
    <footer className="@container shrink-0 border-t border-base-300 bg-base-200 text-xs">
      <div className="flex h-7 items-center gap-0.5 overflow-hidden px-1">
        {show.computer && <Computer s={s} />}
        {w && show.place && (
          <>
            <Line />
            <Place w={w} agent={agent} folder={folder} />
          </>
        )}
        {w && show.branch && branch && (
          <BranchButton key={`${w.id} ${folder}`} s={s} w={w} agent={agent} folder={folder} branch={branch} />
        )}
        {agent && show.activity && (
          <span className="flex h-full min-w-0 shrink items-center">
            <Activity s={s} a={agent} />
          </span>
        )}
        <span className="ml-auto" />
        {show.usage && (
          <>
            <UsageButton />
            <Line />
          </>
        )}
        {show.states &&
          ORDER.map((st) => {
            const these = mine.filter((a) => a.status === st);
            return these.length > 0 && <StateButton key={st} s={s} st={st} agents={these} />;
          })}
        {show.states && <StateButton s={s} st={null} agents={mine} />}
      </div>
    </footer>
  );
}
