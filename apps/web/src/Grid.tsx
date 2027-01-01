/**
 * The first screen: every agent on every computer, as a grid of cards. The color of a card is its state, and what waits
 * for you comes first. The agents run on the computers; this screen only holds an encrypted line to each of them.
 */
import { Settings2, Terminal } from 'lucide-react';
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { ViewSwitch } from '../../desktop/src/renderer/src/ViewSwitch.tsx';
import { Answer } from './Answer.tsx';
import {
  type By,
  type Filter,
  filterItems,
  GROUPS,
  type Group,
  groupItems,
  type Item,
  itemsOf,
  KIND_LIST,
  KINDS,
  type Kind,
  kindOfMachine,
  type Machine,
  nameOfMachine,
  type Project,
  projectsOf,
  since,
  toolName,
  whyNoMessage,
  wordsOf,
} from './agents.ts';
import { ApiError, type Computer, computers, go, user } from './api.ts';
import { list, terminalsAt } from './Computers.tsx';
import { type Conn, conns, openAll } from './connect.ts';
import { DownloadCards } from './Download.tsx';
import { Approvals, AskAccess, SetUpCard } from './FleetAccess.tsx';
import { NewAgent, whyNot } from './FleetNew.tsx';
import { NewProject } from './FleetProject.tsx';
import { Helpers } from './Helpers.tsx';
import { follow, latest } from './latest.ts';
import { LogoInk, TOOL_NAMES, ToolLogo } from './logos.tsx';
import { MachineIcon, ProjectTile, Sign } from './looks.tsx';
import { MachineDialog } from './Machine.tsx';
import { EditProject, ProjectList } from './Projects.tsx';
import { Several } from './Several.tsx';
import { useMoves } from './steady.ts';
import { ago, Logo, Notice } from './ui.tsx';
import { Verify } from './Verify.tsx';

const AgentWindow = lazy(() => import('./AgentWindow.tsx').then((m) => ({ default: m.AgentWindow })));

const toMachine = (id: string) => `/m/${encodeURIComponent(id)}`;
const toAgent = (i: Item) => `${toMachine(i.m.computer.id)}/a/${encodeURIComponent(i.a.id)}`;
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

// ---------- a card

interface CardProps {
  i: Item;
  /** Everything that the card shows, as one text. The same text: nothing to draw again. */
  sig: string;
  words: string;
  time: string;
  picking: boolean;
  picked: boolean;
  /** Why it cannot be picked. */
  no: string | null;
  pick: (i: Item) => void;
}

const Card = memo(
  function Card({ i, words, time, picking, picked, no, pick }: CardProps) {
    const top = (
      <>
        <span className="flex items-center gap-2">
          <ProjectTile p={i.p} />
          <span className="min-w-0 flex-1">
            <span className="g-name">{i.name}</span>
            <span className="g-soft block truncate">{i.p.name}</span>
          </span>
          <ToolLogo cli={i.a.cli} />
        </span>
        <span className="g-say">{words}</span>
      </>
    );
    return (
      <article
        className={`g-card g-${i.kind} ${picked ? 'g-picked' : ''} ${picking && no ? 'g-no' : ''}`}
        data-card={i.a.id}
        data-kind={i.kind}
      >
        {picking ? (
          <button type="button" className="g-main" aria-pressed={picked} onClick={() => pick(i)}>
            {top}
          </button>
        ) : (
          <div className="g-main">{top}</div>
        )}
        {picking && !no && (
          <span className="g-box" aria-hidden>
            {picked ? '✓' : ''}
          </span>
        )}
        {i.kind === 'needs' && <Answer i={i} />}
        <div className="g-foot">
          <span className="g-at" title={nameOfMachine(i.m)}>
            <MachineIcon kind={kindOfMachine(i.m)} size={17} />
            <span className="truncate">{nameOfMachine(i.m)}</span>
          </span>
          <Helpers a={i.a} />
          <span className="g-state" title={KINDS[i.kind]}>
            <Sign kind={i.kind} />
            <span className="sr-only">{KINDS[i.kind]}</span>
            <span className="max-sm:hidden">{time}</span>
          </span>
          <button
            type="button"
            className="g-open"
            aria-label={`Open ${i.name}`}
            title="Open the terminal"
            onClick={() => go(toAgent(i))}
          >
            <Terminal size={20} strokeWidth={2.6} aria-hidden />
          </button>
        </div>
      </article>
    );
  },
  (a, b) =>
    a.sig === b.sig &&
    a.words === b.words &&
    a.time === b.time &&
    a.picking === b.picking &&
    a.picked === b.picked &&
    a.no === b.no &&
    a.i.c.link === b.i.c.link,
);

const sigOf = (i: Item) =>
  JSON.stringify([
    i.name,
    i.kind,
    i.a.cli,
    i.a.question,
    i.a.helpers,
    i.p.name,
    i.p.look,
    nameOfMachine(i.m),
    kindOfMachine(i.m),
    i.c.rights?.answer,
  ]);

// ---------- a group

function Mix({ items }: { items: Item[] }) {
  return (
    <span className="g-mix" aria-hidden>
      {KIND_LIST.map((k) => {
        const n = items.filter((i) => i.kind === k).length;
        return n > 0 && <i key={k} className={`g-${k}`} style={{ flex: n }} />;
      })}
    </span>
  );
}

function stateOfMachine(m: Machine): string | null {
  const s = m.c?.status;
  if (s === 'ready') return null;
  if (s === 'unpaired' || s === 'refused') return 'needs access';
  if (s === 'unverified') return 'is it yours?';
  if (s === 'asking') return 'waiting for approval';
  return m.computer.online ? 'connecting' : `offline, last seen ${ago(m.computer.lastSeen)}`;
}

function GroupHead({
  by,
  g,
  open,
  flip,
  edit,
}: {
  by: By;
  g: Group;
  open: boolean;
  flip: () => void;
  edit: (p: Project) => void;
}) {
  const needs = by === 'kind' ? 0 : g.items.filter((i) => i.kind === 'needs').length;
  const machine = by === 'machine' ? (g.of as Machine) : null;
  const more = machine && stateOfMachine(machine);
  return (
    <div className="flex items-center gap-2">
      <button type="button" className="g-head" aria-expanded={open} onClick={flip}>
        {machine ? (
          <MachineIcon kind={kindOfMachine(machine)} size={34} />
        ) : by === 'project' ? (
          <ProjectTile p={g.of as Project} size={44} />
        ) : by === 'tool' ? (
          <ToolLogo cli={g.key} size={42} />
        ) : (
          <Sign kind={g.of as Kind} size={36} />
        )}
        <span className="min-w-0">
          <strong className="block truncate text-lg leading-tight">{g.name}</strong>
          <span className="g-soft block truncate">
            {[
              g.items.length || !machine || more ? many(g.items.length, 'agent') : 'Free',
              more,
              needs ? `${needs} ${needs === 1 ? 'needs' : 'need'} you` : null,
            ]
              .filter(Boolean)
              .join(', ')}
          </span>
        </span>
        <Mix items={g.items} />
      </button>
      {by === 'project' && (
        <button type="button" className="g-btn" onClick={() => edit(g.of as Project)} aria-label={`Edit ${g.name}`}>
          Edit
        </button>
      )}
      {machine && (
        <button
          type="button"
          className="g-btn"
          onClick={() => go(toMachine(machine.computer.id))}
          aria-label={`Details of ${g.name}`}
        >
          Details
        </button>
      )}
    </div>
  );
}

// ---------- the screen

/** Follows the last words of the agents on one computer while its line is open. */
function Follow({ c }: { c: Conn }) {
  const { link } = c;
  useEffect(() => follow(c), [link]);
  return null;
}

const BY_KEY = 'grid-by';
const savedBy = (): By => {
  const v = localStorage.getItem(BY_KEY) ?? '';
  return Object.hasOwn(GROUPS, v) ? (v as By) : '';
};

type Over =
  | { do: 'start'; first: string | null; project: string | null }
  | { do: 'make'; first: string | null }
  | { do: 'projects' }
  | { do: 'edit'; p: Project; back: boolean };

function useComputers() {
  const [rows, setRows] = useState<Computer[] | null>(list.now.length ? list.now : null);
  const [error, setError] = useState<string | null>(null);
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
  return { rows, error };
}

export function GridScreen({ machine, agent }: { machine: string | null; agent: string | null }) {
  const { rows, error } = useComputers();
  const all = conns.use();
  const said = latest.use();
  const [by, setBy] = useState<By>(savedBy);
  const [f, setF] = useState<Filter>({ kind: '', tool: '', words: '' });
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [hint, setHint] = useState<string | null>(null);
  const [over, setOver] = useState<Over | null>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(t);
  }, []);

  const machines = useMemo<Machine[]>(
    () => (rows ?? []).map((computer) => ({ computer, c: all.find((c) => c.computer.id === computer.id) ?? null })),
    [rows, all],
  );
  const projects = useMemo(() => projectsOf(machines), [machines]);
  const items = useMemo(() => itemsOf(machines, projects), [machines, projects]);
  const shown = useMemo(() => filterItems(items, f), [items, f]);
  const filtered = !!(f.kind || f.tool || f.words.trim());
  const groups = useMemo(
    () => (by ? groupItems(by, shown, machines, !filtered) : null),
    [by, shown, machines, filtered],
  );
  const linked = machines.flatMap((m) => (m.c ? [m.c] : []));
  const count = (k: Kind) => items.filter((i) => i.kind === k).length;
  const tools = Object.keys(TOOL_NAMES).filter((t) => f.tool === t || items.some((i) => i.a.cli === t));

  // An agent that got a question, or that ended, falls out of the picked ones.
  const targets = items.filter((i) => picked.has(i.id) && !whyNoMessage(i));
  const pick = useCallback((i: Item) => {
    const no = whyNoMessage(i);
    setHint(no);
    if (no) return;
    setPicked((old) => {
      const next = new Set(old);
      if (!next.delete(i.id)) next.add(i.id);
      return next;
    });
  }, []);
  const stopPicking = () => {
    setPicking(false);
    setPicked(new Set());
    setHint(null);
  };

  const m = machines.find((x) => x.computer.id === machine) ?? null;
  const open = (agent && items.find((i) => i.m === m && i.a.id === agent)) || null;
  const waiting = items.filter((i) => i.kind === 'needs');
  const next = () => {
    const at = waiting.findIndex((i) => i.id === open?.id);
    const to = waiting[(at + 1) % waiting.length];
    if (to) go(toAgent(to), true);
  };

  // Everything that can push a question to another place. Then no Yes or No works for a moment.
  useMoves(
    [
      error,
      by,
      // The window has a Yes and a No of its own.
      open?.id,
      open?.a.question?.id,
      ...linked.map((c) => `${c.status} ${c.manage?.canSetUp}`),
      ...(groups
        ? groups.map((g) => `${g.key} ${folded.has(g.key)} ${g.items.length} ${asks(g.items)}`)
        : [asks(shown)]),
    ].join('|'),
  );

  const cards = (l: Item[]) => (
    <div className="g-cards">
      {l.map((i) => (
        <Card
          key={i.id}
          i={i}
          sig={sigOf(i)}
          words={wordsOf(i, said.get(i.id))}
          time={i.kind === 'off' ? '' : since(i.a, now)}
          picking={picking}
          picked={picking && picked.has(i.id)}
          no={picking ? whyNoMessage(i) : null}
          pick={pick}
        />
      ))}
    </div>
  );
  const chip = (k: Kind | '', word: string, n: number) => (
    <button
      key={k}
      type="button"
      className={`g-chip g-${k || 'all'}`}
      aria-pressed={f.kind === k}
      onClick={() => setF({ ...f, kind: k })}
    >
      {k && <Sign kind={k} size={20} />}
      {word} <b>{n}</b>
    </button>
  );
  const canStart = linked.some((c) => !whyNot(c));
  const editNow = over?.do === 'edit' ? over : null;

  return (
    <div className="flex h-full flex-col bg-base-100" data-fleet>
      <LogoInk />
      <header className="g-top">
        <div className="g-bar">
          <Logo />
          <ViewSwitch big now="fleet" pick={() => go(terminalsAt(rows ?? []))} />
          <span className="flex-1" />
          <label className="g-by">
            <span className="max-lg:hidden">Group by</span>
            <select
              aria-label="Group by"
              value={by}
              onChange={(e) => {
                const v = e.target.value as By;
                localStorage.setItem(BY_KEY, v);
                setFolded(new Set());
                setBy(v);
              }}
            >
              {Object.entries(GROUPS).map(([k, word]) => (
                <option key={k} value={k}>
                  {word}
                </option>
              ))}
            </select>
          </label>
          <input
            type="search"
            className="g-find"
            aria-label="Find an agent"
            placeholder="Find an agent"
            value={f.words}
            onChange={(e) => setF({ ...f, words: e.target.value })}
          />
          <button
            type="button"
            className={`g-btn g-sel ${picking ? 'g-go' : ''}`}
            aria-pressed={picking}
            onClick={() => (picking ? stopPicking() : setPicking(true))}
          >
            Select
          </button>
          <button type="button" className="g-btn g-projects" onClick={() => setOver({ do: 'projects' })}>
            Projects
          </button>
          <button
            type="button"
            className="g-btn g-go g-new"
            disabled={!linked.length}
            onClick={() => setOver({ do: 'start', first: null, project: null })}
          >
            New agent
          </button>
          <button
            type="button"
            className="g-btn g-gear"
            aria-label="Your computers"
            title="Your computers"
            onClick={() => go('/computers')}
          >
            <Settings2 className="size-5" aria-hidden />
          </button>
        </div>
        <fieldset className="g-chips" aria-label="Filter">
          {chip('', 'All', items.length)}
          {KIND_LIST.map((k) => {
            const n = count(k);
            // A failed or stopped agent is rare, so its button shows only when there is one.
            return ((k !== 'failed' && k !== 'stopped') || n > 0 || f.kind === k) && chip(k, KINDS[k], n);
          })}
          {tools.length > 1 && <span className="g-gap" />}
          {tools.length > 1 &&
            tools.map((t) => (
              <button
                key={t}
                type="button"
                className="g-chip"
                aria-pressed={f.tool === t}
                onClick={() => setF({ ...f, tool: f.tool === t ? '' : t })}
              >
                <ToolLogo cli={t} size={26} />
                {toolName(t)}
              </button>
            ))}
        </fieldset>
      </header>
      <main className={`g-grid ${picking ? 'g-picking' : ''}`} aria-label="All agents">
        {error && <Notice tone="error">{error}</Notice>}
        <div className="g-access">
          <Verify all={linked} />
          <AskAccess all={linked} />
          <SetUpCard all={linked} />
        </div>
        {!rows && !error && <p className="g-soft">Loading…</p>}
        {rows?.length === 0 && (
          <div className="mx-auto flex max-w-xl flex-col gap-3">
            <div className="rounded-box border border-base-300 p-4">
              <p className="font-semibold">No computer yet.</p>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
                <li>Install AgenticPane on your computer, and open it.</li>
                <li>Go to Settings, Remote access, and click Sign in.</li>
                <li>Type the code here, on the page that opens.</li>
              </ol>
            </div>
            <DownloadCards />
          </div>
        )}
        {!!rows?.length && !shown.length && (
          <div className="mb-4 flex flex-col items-start gap-3" data-no-agents>
            <p>
              {filtered
                ? 'No agent matches.'
                : linked.some((c) => c.state)
                  ? 'No agents yet.'
                  : linked.some((c) => c.status === 'connecting' || c.status === 'waiting')
                    ? 'Connecting…'
                    : 'No computer is connected yet.'}
            </p>
            {!filtered && canStart && (
              <button
                type="button"
                className="g-btn g-go"
                onClick={() => setOver({ do: 'start', first: null, project: null })}
              >
                Start the first agent
              </button>
            )}
          </div>
        )}
        {groups
          ? groups.map((g) => {
              const isOpen = !folded.has(g.key);
              return (
                <section key={g.key} className="mb-5" data-group={g.name}>
                  <GroupHead
                    by={by}
                    g={g}
                    open={isOpen}
                    flip={() => {
                      const n = new Set(folded);
                      if (!n.delete(g.key)) n.add(g.key);
                      setFolded(n);
                    }}
                    edit={(p) => setOver({ do: 'edit', p, back: false })}
                  />
                  {isOpen && cards(g.items)}
                </section>
              );
            })
          : cards(shown)}
      </main>
      {picking && (
        <Several
          targets={targets}
          hint={hint}
          pickAll={() => {
            setHint(null);
            setPicked(new Set([...picked, ...shown.filter((i) => !whyNoMessage(i)).map((i) => i.id)]));
          }}
          keep={(ids) => setPicked(new Set(ids))}
          close={stopPicking}
        />
      )}
      {linked
        .filter((c) => c.status === 'ready')
        .map((c) => (
          <Follow key={c.computer.id} c={c} />
        ))}
      {open && (
        <Suspense>
          <AgentWindow
            key={open.id}
            i={open}
            waiting={waiting.filter((i) => i !== open).length}
            next={next}
            edit={() => setOver({ do: 'edit', p: open.p, back: false })}
            close={() => go('/')}
          />
        </Suspense>
      )}
      {machine && !open && rows && (agent === null || (m?.c?.status === 'ready' && m.c.state)) && (
        <MachineDialog
          m={m}
          gone={agent !== null}
          projects={projects}
          start={() => setOver({ do: 'start', first: machine, project: null })}
          newProject={() => setOver({ do: 'make', first: machine })}
          edit={(p) => setOver({ do: 'edit', p, back: false })}
          close={() => go('/')}
        />
      )}
      {over?.do === 'start' && (
        <NewAgent
          all={linked}
          first={over.first}
          firstProject={over.project}
          close={() => setOver(null)}
          newProject={(first) => setOver({ do: 'make', first })}
        />
      )}
      {over?.do === 'make' && (
        <NewProject
          all={linked}
          first={over.first}
          close={() => setOver(null)}
          done={(first, project) => setOver({ do: 'start', first, project })}
        />
      )}
      {over?.do === 'projects' && (
        <ProjectList
          projects={[...projects.values()]}
          items={items}
          edit={(p) => setOver({ do: 'edit', p, back: true })}
          make={() => setOver({ do: 'make', first: null })}
          close={() => setOver(null)}
        />
      )}
      {editNow && (
        <EditProject
          key={editNow.p.key}
          start={editNow.p}
          machines={machines}
          close={() => setOver(editNow.back ? { do: 'projects' } : null)}
        />
      )}
      <Approvals all={linked} />
    </div>
  );
}

/** The questions in a list, in their order. */
const asks = (l: Item[]) =>
  l
    .filter((i) => i.kind === 'needs')
    .map((i) => `${i.id} ${i.a.question?.id}`)
    .join();
