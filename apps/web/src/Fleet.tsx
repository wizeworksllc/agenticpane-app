/**
 * Fleet: every computer and every agent on one screen. What waits for you is first. The agents run on the computers;
 * this screen only holds an encrypted line to each of them.
 */
import type { Agent, AppState } from '@agenticpane/protocol';
import { Button, Input } from '@wizeworks/silicaui-react';
import { ArrowLeft, ChevronRight, MessagesSquare, Monitor, PanelLeft, Plus, Settings2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { AgentBadge, StateLine } from '../../desktop/src/renderer/src/status.tsx';
import { ApiError, type Computer, computers, go, signOut, user } from './api.ts';
import { list } from './Computers.tsx';
import { type Conn, conns, openAll } from './connect.ts';
import { DownloadCards } from './Download.tsx';
import { Approvals, AskAccess, SetUpCard } from './FleetAccess.tsx';
import { AgentPane, deskOf, QuestionBox } from './FleetAgent.tsx';
import { NewAgent, whyNot } from './FleetNew.tsx';
import { NewProject } from './FleetProject.tsx';
import { Devices } from './Manage.tsx';
import { follow } from './room.ts';
import { useMoves } from './steady.ts';
import { ago, Logo, Notice } from './ui.tsx';
import { Verify } from './Verify.tsx';

const Chat = lazy(() => import('./Chat.tsx'));

interface Machine {
  computer: Computer;
  c: Conn | null;
}
const nameOf = (m: Machine) => m.c?.line?.computerName ?? m.computer.name;
const toMachine = (id: string) => `/m/${encodeURIComponent(id)}`;
const toAgent = (id: string, agent: string) => `${toMachine(id)}/a/${encodeURIComponent(agent)}`;
/** No news: done, or not at work. */
const FINISHED = new Set<Agent['status']>(['done', 'idle', 'stopped']);
const newest = (a: Agent, b: Agent) => (b.turnAt ?? b.createdAt) - (a.turnAt ?? a.createdAt);
const toolOf = (s: AppState, a: Agent) => s.clis.find((x) => x.id === a.cli)?.label ?? a.cli;
const projectOf = (s: AppState, a: Agent) => s.workspaces.find((w) => w.id === a.workspaceId)?.name ?? '';

function word(m: Machine): string {
  const s = m.c?.status;
  if (s === 'ready' && m.c?.state) {
    const n = m.c.state.agents.filter((a) => !FINISHED.has(a.status)).length;
    return n ? `${n} active` : 'Free';
  }
  if (s === 'unpaired' || s === 'refused') return 'Needs access';
  if (s === 'unverified') return 'Is it yours?';
  if (s === 'asking') return 'Waiting for approval';
  return m.computer.online ? 'Connecting…' : 'Offline';
}

function Row({ m, a, on }: { m: Machine; a: Agent; on: boolean }) {
  const s = m.c!.state!;
  return (
    <button
      type="button"
      aria-current={on}
      className={`flex min-h-14 w-full items-center gap-3 rounded-field px-3 py-1.5 text-left ${on ? 'bg-primary/25' : 'hover:bg-base-300'}`}
      onClick={() => go(toAgent(m.computer.id, a.id))}
      data-fleet-row={a.id}
    >
      <span className="min-w-0 flex-1">
        <strong className="block truncate">{a.title || toolOf(s, a)}</strong>
        <span className="flex min-w-0 items-center gap-2 text-sm ink-idle">
          <StateLine status={a.status} />
          <span className="truncate">{[projectOf(s, a), a.activity].filter(Boolean).join(' · ')}</span>
        </span>
      </span>
      <AgentBadge cli={a.cli} label={toolOf(s, a).split(' ')[0]!} small />
    </button>
  );
}

function MachineGroup({ m, sel, agent }: { m: Machine; sel: boolean; agent: string | null }) {
  const agents = [...(m.c?.state?.agents ?? [])].sort(newest);
  const old = agents.filter((a) => FINISHED.has(a.status));
  const [open, setOpen] = useState(false);
  const here = sel && old.some((a) => a.id === agent);
  const ready = m.c?.status === 'ready';
  return (
    <section data-fleet-machine={nameOf(m)}>
      <button
        type="button"
        aria-current={sel && !agent}
        className={`flex min-h-12 w-full items-center gap-2.5 rounded-field px-2 text-left font-bold ${sel && !agent ? 'bg-primary/25' : 'hover:bg-base-300'}`}
        onClick={() => go(toMachine(m.computer.id))}
      >
        <span
          className={`size-2.5 shrink-0 rounded-full ${ready ? 'bg-success' : 'border-2 border-base-content/40'}`}
          aria-hidden
        />
        <span className="min-w-0 flex-1 truncate">{nameOf(m)}</span>
        <span className="text-sm font-medium ink-idle">{word(m)}</span>
      </button>
      <div className={ready ? '' : 'opacity-60'}>
        {agents
          .filter((a) => !FINISHED.has(a.status))
          .map((a) => (
            <Row key={a.id} m={m} a={a} on={sel && a.id === agent} />
          ))}
        {old.length > 0 && (
          <button
            type="button"
            aria-expanded={open || here}
            className="flex min-h-11 w-full items-center gap-2 rounded-field px-3 text-left text-sm font-bold ink-idle hover:bg-base-300"
            onClick={() => setOpen(!open)}
          >
            <ChevronRight className={`size-4 ${open || here ? 'rotate-90' : ''}`} aria-hidden />
            {old.length} finished
          </button>
        )}
        {(open || here) && old.map((a) => <Row key={a.id} m={m} a={a} on={sel && a.id === agent} />)}
      </div>
    </section>
  );
}

/** Follows the chat of one computer while its line is open. */
function Follow({ c }: { c: Conn }) {
  const { link } = c;
  useEffect(() => follow(c), [link]);
  return null;
}

function MachinePane({
  m,
  back,
  start,
  newProject,
}: {
  m: Machine;
  back: React.ReactNode;
  start: () => void;
  newProject: () => void;
}) {
  const { c } = m;
  const s = c?.state;
  const inside = c?.status === 'ready' && !!s;
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label={nameOf(m)} data-fleet-machine-page>
      <header className="flex shrink-0 items-center gap-3 border-b border-base-300 px-3 py-2">
        {back}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg leading-tight font-bold">{nameOf(m)}</h1>
          <p className="truncate text-sm ink-idle">
            {m.computer.online || inside ? word(m) : `Offline, last seen ${ago(m.computer.lastSeen)}`}
          </p>
        </div>
        {inside && (
          <>
            <Button variant="outline" color="neutral" onClick={() => go(deskOf(c))}>
              Open
            </Button>
            {!whyNot(c) && (
              <Button color="primary" onClick={start}>
                New agent here
              </Button>
            )}
          </>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-6 p-4">
          {!inside && (
            <Notice>
              {!m.computer.online
                ? 'This computer is offline. It comes back by itself when it is awake and AgenticPane runs on it.'
                : c?.status === 'unpaired' || c?.status === 'refused' || c?.status === 'asking'
                  ? 'This browser has no access yet. Ask for it in the list.'
                  : c?.status === 'unverified'
                    ? 'First say in the list that this computer is yours.'
                    : `Connecting…${c?.reason ? ` ${c.reason}` : ''}`}
            </Notice>
          )}
          {s && (
            <>
              <div>
                <h2 className="mb-1 text-lg font-bold">Agents</h2>
                {s.agents.length ? (
                  [...s.agents].sort(newest).map((a) => <Row key={a.id} m={m} a={a} on={false} />)
                ) : (
                  <p className="text-sm ink-idle">No agents on this computer.</p>
                )}
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <h2 className="text-lg font-bold">Projects</h2>
                  {inside && !whyNot(c) && (
                    <Button size="sm" variant="outline" color="neutral" onClick={newProject}>
                      New project
                    </Button>
                  )}
                </div>
                {s.workspaces.length ? (
                  <ul className="divide-y divide-base-300">
                    {s.workspaces.map((w) => (
                      <li key={w.id} className="flex items-baseline gap-3 py-2.5">
                        <span className="min-w-0 flex-1 truncate font-semibold">{w.name}</span>
                        <span className="truncate font-mono text-sm ink-idle">{w.branch}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm ink-idle">No projects on this computer.</p>
                )}
              </div>
              {inside && <Devices c={c} />}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/** On a phone the list and the rest take turns. `list` is the address of the list. */
export function FleetScreen({
  machine,
  agent,
  list: wantsList,
}: {
  machine: string | null;
  agent: string | null;
  list: boolean;
}) {
  const [rows, setRows] = useState<Computer[] | null>(list.now.length ? list.now : null);
  const [error, setError] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const [starting, setStarting] = useState<{ first: string | null; project: string | null } | null>(null);
  const [making, setMaking] = useState<{ first: string | null } | null>(null);
  const all = conns.use();
  useEffect(() => {
    let live = true;
    const load = () =>
      computers().then(
        (r) => {
          if (!live) return;
          list.now = r;
          setRows(r);
          setError(null);
          openAll(r);
        },
        (e) => {
          if (!live) return;
          // Signed out in another tab: close the lines and show nothing more.
          if (e instanceof ApiError && e.status === 401) user.set(null);
          else setError((e as Error).message);
        },
      );
    const back = () => {
      if (document.visibilityState === 'visible') void load();
    };
    void load();
    const t = window.setInterval(load, 10_000);
    // A phone or a tablet closes the lines while the page is in the background.
    document.addEventListener('visibilitychange', back);
    document.documentElement.classList.add('desk');
    return () => {
      live = false;
      clearInterval(t);
      document.removeEventListener('visibilitychange', back);
      document.documentElement.classList.remove('desk');
    };
  }, []);

  const machines: Machine[] = (rows ?? []).map((computer) => ({
    computer,
    c: all.find((c) => c.computer.id === computer.id) ?? null,
  }));
  const agents = machines.flatMap((m) => (m.c?.state?.agents ?? []).map((a) => ({ m, a })));
  const needs = agents.filter((x) => x.a.status === 'needs' && x.m.c?.status === 'ready');
  const q = find.trim().toLowerCase();
  const found = q
    ? agents.filter(({ m, a }) => {
        const s = m.c!.state!;
        return [a.title, projectOf(s, a), a.branch, toolOf(s, a), nameOf(m)].join(' ').toLowerCase().includes(q);
      })
    : null;
  const m = machines.find((x) => x.computer.id === machine) ?? null;
  const a = (agent && m?.c?.state?.agents.find((x) => x.id === agent)) || null;
  const back = (
    <Button
      className="md:hidden"
      shape="square"
      variant="ghost"
      color="neutral"
      aria-label="Back to the list"
      onClick={() => go('/list')}
    >
      <ArrowLeft className="size-5" aria-hidden />
    </Button>
  );
  const linked = machines.flatMap((x) => (x.c ? [x.c] : []));
  const NEW = ['unpaired', 'asking', 'refused', 'unverified'];
  // Before the first computer is ready there is nobody to talk to, and the list says what to do.
  const setUp = !!rows && !linked.some((c) => !NEW.includes(c.status));
  const showList = !machine && (wantsList || setUp);
  const news = needs.length + linked.filter((c) => NEW.includes(c.status) || c.manage?.canSetUp).length;
  // Everything that can push the questions up or down.
  useMoves(
    [
      error,
      q,
      ...linked.map((c) => `${c.status} ${c.manage?.canSetUp}`),
      ...needs.map((x) => `${x.a.id} ${x.a.question?.id}`),
    ].join('|'),
  );

  return (
    <div className="flex h-full flex-col" data-fleet>
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-base-300 bg-base-200 px-3">
        {!machine && (
          <Button
            className="md:hidden"
            shape="square"
            variant="ghost"
            color="neutral"
            aria-label={showList ? 'Chat' : `Computers and agents${news ? `, ${news} need you` : ''}`}
            onClick={() => go(showList ? '/' : '/list')}
          >
            {showList ? (
              <MessagesSquare className="size-5" aria-hidden />
            ) : (
              <span className="relative">
                <PanelLeft className="size-5" aria-hidden />
                {news > 0 && <span className="absolute -top-1 -right-1 size-2.5 rounded-full bg-attention" />}
              </span>
            )}
          </Button>
        )}
        <Logo />
        <span className="flex-1" />
        <Button
          shape="square"
          variant="ghost"
          color="neutral"
          aria-label="Your computers"
          title="Your computers"
          onClick={() => go('/computers')}
        >
          <Settings2 className="size-5" aria-hidden />
        </Button>
        {/* On a phone there is no room for it here. It is also on the page with your computers. */}
        <Button
          className="max-sm:hidden"
          size="sm"
          variant="ghost"
          color="neutral"
          onClick={() => void signOut().then(() => go('/'))}
        >
          Sign out
        </Button>
        <Button
          color="primary"
          disabled={!linked.length}
          iconStart={<Plus className="size-4" aria-hidden />}
          onClick={() => setStarting({ first: machine, project: null })}
        >
          New agent
        </Button>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav
          aria-label="Computers and agents"
          className={`w-full shrink-0 flex-col gap-2 overflow-y-auto bg-base-200 p-3 md:flex md:w-80 md:border-r md:border-base-300 lg:w-96 ${showList ? 'flex' : 'hidden'}`}
        >
          {error && <Notice tone="error">{error}</Notice>}
          {rows?.length === 0 && (
            <>
              <div className="rounded-box border border-base-300 p-4">
                <p className="font-semibold">No computer yet.</p>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
                  <li>Install AgenticPane on your computer, and open it.</li>
                  <li>Go to Settings, Remote access, and click Sign in.</li>
                  <li>Type the code here, on the page that opens.</li>
                </ol>
              </div>
              <DownloadCards />
            </>
          )}
          {machines.length > 0 && (
            <button
              type="button"
              aria-current={!machine}
              className={`flex min-h-12 w-full shrink-0 items-center gap-2.5 rounded-field px-2 text-left font-bold ${machine ? 'hover:bg-base-300' : 'bg-primary/25 max-md:bg-base-300'}`}
              onClick={() => go('/')}
            >
              <MessagesSquare className="size-4 shrink-0" aria-hidden />
              Chat with all agents
            </button>
          )}
          {machines.length > 0 && (
            <Input
              type="search"
              className="w-full shrink-0 text-base"
              aria-label="Find an agent or project"
              placeholder="Find an agent or project"
              value={find}
              onChange={(e) => setFind(e.target.value)}
            />
          )}
          {found ? (
            <>
              <h2 className="px-1 text-sm font-bold ink-idle">
                {found.length ? `${found.length} found` : 'No agent matches'}
              </h2>
              {found.map((x) => (
                <Row key={`${x.m.computer.id} ${x.a.id}`} m={x.m} a={x.a} on={m === x.m && a === x.a} />
              ))}
            </>
          ) : (
            <>
              <Verify all={linked} />
              <AskAccess all={linked} />
              <SetUpCard all={linked} />
              {linked.some((c) => c.state) && (
                <h2 className="px-1 pt-1 text-sm font-bold ink-idle">
                  {needs.length ? `Needs you (${needs.length})` : 'Nothing needs you'}
                </h2>
              )}
              {needs.map((x) => (
                <QuestionBox key={`${x.a.id} ${x.a.question?.id}`} c={x.m.c!} a={x.a}>
                  <button
                    type="button"
                    className="text-left"
                    onClick={() => go(toAgent(x.m.computer.id, x.a.id))}
                    data-fleet-open={x.a.id}
                  >
                    <strong className="block truncate">{x.a.title || toolOf(x.m.c!.state!, x.a)}</strong>
                    <span className="block truncate text-sm ink-idle">
                      {nameOf(x.m)} · {projectOf(x.m.c!.state!, x.a)}
                    </span>
                  </button>
                </QuestionBox>
              ))}
              {machines.map((x) => (
                <MachineGroup key={x.computer.id} m={x} sel={x === m} agent={agent} />
              ))}
            </>
          )}
        </nav>
        <main className={`min-w-0 flex-1 md:flex ${showList ? 'hidden' : 'flex'}`}>
          {a && m?.c ? (
            <AgentPane key={`${m.computer.id} ${a.id}`} c={m.c} a={a} back={back} />
          ) : m ? (
            <MachinePane
              m={m}
              back={back}
              start={() => setStarting({ first: m.computer.id, project: null })}
              newProject={() => setMaking({ first: m.computer.id })}
            />
          ) : !machine ? (
            <Suspense>
              <Chat all={linked} start={() => setStarting({ first: null, project: null })} />
            </Suspense>
          ) : (
            <div className="grid flex-1 place-items-center p-6 text-center ink-idle">
              <div>
                {back}
                <Monitor className="mx-auto mb-3 size-10" aria-hidden />
                {rows ? 'This computer is not in your account.' : 'Loading…'}
              </div>
            </div>
          )}
        </main>
      </div>
      {linked
        .filter((c) => c.status === 'ready')
        .map((c) => (
          <Follow key={c.computer.id} c={c} />
        ))}
      {starting && (
        <NewAgent
          all={linked}
          first={starting.first}
          firstProject={starting.project}
          close={() => setStarting(null)}
          newProject={(first) => {
            setStarting(null);
            setMaking({ first });
          }}
        />
      )}
      {making && (
        <NewProject
          all={linked}
          first={making.first}
          close={() => setMaking(null)}
          done={(first, project) => {
            setMaking(null);
            setStarting({ first, project });
          }}
        />
      )}
      <Approvals all={linked} />
    </div>
  );
}
