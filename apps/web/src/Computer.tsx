/** One computer: pairing, then what needs you, and the agents by workspace. */
import type { Agent, AppState } from '@agenticpane/protocol';
import { Button, Input, Textarea } from '@wizeworks/silicaui-react';
import { KeyRound, LoaderCircle, Plus, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type Computer, computers, go } from './api.ts';
import { list } from './Computers.tsx';
import { type Conn, call, conn, open } from './connect.ts';
import { Notice, Shell, StateBadge, TOOL_NAMES, ToolBadge, titleOf } from './ui.tsx';

/** The computer of the address, from the list we have, or from the cloud. */
export function useComputer(id: string): Computer | null | undefined {
  const [c, setC] = useState<Computer | null | undefined>(() => list.now.find((x) => x.id === id));
  useEffect(() => {
    if (c) return;
    computers().then(
      (r) => {
        list.now = r;
        setC(r.find((x) => x.id === id) ?? null);
      },
      () => setC(null),
    );
  }, [id, c]);
  useEffect(() => {
    if (c) open(c);
  }, [c]);
  return c;
}

function Waiting({ c }: { c: Conn }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = c.retryAt ? Math.max(0, Math.ceil((c.retryAt - Date.now()) / 1000)) : null;
  return (
    <div className="mt-10 text-center">
      <LoaderCircle className="mx-auto size-8 motion-safe:animate-spin ink-idle" aria-hidden />
      <p className="mt-3 font-semibold">{c.status === 'waiting' ? 'Not connected' : 'Connecting…'}</p>
      {c.reason && <p className="mt-1 text-sm ink-idle">{c.reason}</p>}
      {secs !== null && c.status === 'waiting' && <p className="mt-1 text-sm ink-idle">Next try in {secs} s.</p>}
    </div>
  );
}

export function Pairing({ c }: { c: Conn }) {
  const [error, setError] = useState<string | null>(null);
  const name = c.line?.computerName ?? c.computer.name;
  if (c.status === 'asking')
    return (
      <div className="mx-auto mt-8 max-w-md text-center" data-pair-code>
        <KeyRound className="mx-auto size-10 ink-brand" aria-hidden />
        <p className="mt-4">Check that {name} shows this code:</p>
        <p className="my-5 font-mono text-5xl font-bold tracking-widest" data-code>
          {c.line?.code}
        </p>
        <p className="text-sm ink-idle">
          Then click <strong>Allow</strong> on {name}. If the codes are not the same, click Deny there: someone may be
          in the middle.
        </p>
      </div>
    );
  return (
    <div className="mx-auto mt-8 max-w-md text-center">
      <KeyRound className="mx-auto size-10 ink-brand" aria-hidden />
      {c.status === 'refused' ? (
        <>
          <p className="mt-4 font-semibold">No access.</p>
          <p className="mt-1 text-sm ink-idle">{c.reason}</p>
          <Button className="mt-5" color="primary" onClick={() => open({ ...c.computer })}>
            Ask again
          </Button>
        </>
      ) : (
        <>
          <p className="mt-4 font-semibold">This browser is new to {name}.</p>
          <p className="mt-1 text-sm ink-idle">
            {name} must allow it once. Both screens then show the same code, so you know that nobody is in the middle.
          </p>
          <Button
            className="mt-5"
            color="primary"
            onClick={() => {
              setError(null);
              c.line?.pair('').catch((e) => setError((e as Error).message));
            }}
          >
            Ask {name} for access
          </Button>
        </>
      )}
      {error && (
        <div className="mt-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
    </div>
  );
}

export function Answer({ a, can }: { a: Agent; can: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = a.question;
  if (!q) return null;
  const answer = async (yes: boolean) => {
    setBusy(true);
    setError(null);
    await call('agent.answer', { id: a.id, questionId: q.id, yes }).catch((e) => setError((e as Error).message));
    setBusy(false);
  };
  return (
    <div className="rounded-box border border-attention/50 bg-attention/10 p-3" data-question={a.id}>
      <div className="flex items-start gap-2">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 ink-attention" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{q.title}</p>
          {q.detail && <pre className="mt-1 overflow-x-auto font-mono text-xs whitespace-pre-wrap">{q.detail}</pre>}
        </div>
      </div>
      {q.answerable && can ? (
        <div className="mt-3 flex gap-2">
          <Button size="sm" color="primary" disabled={busy} onClick={() => void answer(true)}>
            Yes
          </Button>
          <Button size="sm" variant="outline" color="neutral" disabled={busy} onClick={() => void answer(false)}>
            No
          </Button>
        </div>
      ) : (
        <p className="mt-2 text-xs ink-idle">
          {q.answerable ? 'This browser may not answer.' : 'Answer this in the terminal.'}
        </p>
      )}
      {error && <p className="mt-2 text-sm ink-error">{error}</p>}
    </div>
  );
}

function AgentRow({ a, computerId }: { a: Agent; computerId: string }) {
  return (
    <li>
      <button
        type="button"
        className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-base-200"
        onClick={() => go(`/c/${encodeURIComponent(computerId)}/a/${encodeURIComponent(a.id)}`)}
        data-agent={a.id}
      >
        <span className="min-w-0 flex-1">
          <strong className="block truncate">{titleOf(a)}</strong>
          <span className="mt-1 flex min-w-0 items-center gap-2 text-xs ink-idle">
            <ToolBadge cli={a.cli} />
            {a.branch && <span className="truncate font-mono">{a.branch}</span>}
            {a.activity && <span className="truncate">{a.activity}</span>}
          </span>
        </span>
        <StateBadge status={a.status} />
      </button>
    </li>
  );
}

function NewAgent({ s, done }: { s: AppState; done: () => void }) {
  const tools = s.clis.filter((x) => x.found && x.id !== 'shell');
  const [workspaceId, setWorkspace] = useState(s.workspaces[0]?.id ?? '');
  const [cli, setCli] = useState(tools[0]?.id ?? 'claude');
  const [task, setTask] = useState('');
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="mb-6 flex flex-col gap-3 rounded-box border border-base-300 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        call('agent.start', { workspaceId, cli, task, title }).then(done, (x) => setError((x as Error).message));
      }}
    >
      <h2 className="font-bold">New agent</h2>
      <label className="text-sm font-semibold">
        Workspace
        <select
          className="mt-1 block w-full rounded-field border border-base-300 bg-base-100 p-2 font-normal"
          value={workspaceId}
          onChange={(e) => setWorkspace(e.target.value)}
        >
          {s.workspaces.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm font-semibold">
        Tool
        <select
          className="mt-1 block w-full rounded-field border border-base-300 bg-base-100 p-2 font-normal"
          value={cli}
          onChange={(e) => setCli(e.target.value as typeof cli)}
        >
          {tools.map((t) => (
            <option key={t.id} value={t.id}>
              {TOOL_NAMES[t.id] ?? t.label}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm font-semibold" htmlFor="new-title">
        Name
        <Input id="new-title" className="mt-1 w-full" value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="text-sm font-semibold" htmlFor="new-task">
        What should it do?
        <Textarea
          id="new-task"
          className="mt-1 w-full"
          rows={3}
          value={task}
          onChange={(e) => setTask(e.target.value)}
        />
      </label>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" color="neutral" onClick={done}>
          Cancel
        </Button>
        <Button type="submit" color="primary" disabled={!workspaceId}>
          Start
        </Button>
      </div>
    </form>
  );
}

function Agents({ c }: { c: Conn }) {
  const s = c.state;
  const [adding, setAdding] = useState(false);
  if (!s) return <Waiting c={c} />;
  const rights = c.line?.rights;
  const needs = s.agents.filter((a) => a.status === 'needs');
  return (
    <>
      {needs.length > 0 && (
        <section className="mb-6" aria-label="Needs you">
          <h2 className="mb-2 text-lg font-bold">Needs you ({needs.length})</h2>
          <ul className="flex flex-col gap-2">
            {needs.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  className="mb-1 text-left text-sm font-semibold underline"
                  onClick={() => go(`/c/${encodeURIComponent(c.computer.id)}/a/${encodeURIComponent(a.id)}`)}
                >
                  {titleOf(a)}
                </button>
                <Answer a={a} can={!!rights?.answer} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {rights?.start && !adding && s.workspaces.length > 0 && (
        <Button className="mb-4" size="sm" variant="outline" color="neutral" onClick={() => setAdding(true)}>
          <Plus className="size-4" aria-hidden />
          New agent
        </Button>
      )}
      {adding && <NewAgent s={s} done={() => setAdding(false)} />}
      {s.workspaces.map((w) => {
        const mine = s.agents.filter((a) => a.workspaceId === w.id);
        return (
          <section key={w.id} className="mb-5" aria-label={w.name}>
            <h2 className="mb-2 flex items-baseline gap-2">
              <span className="text-lg font-bold">{w.name}</span>
              {w.branch && <span className="truncate font-mono text-xs ink-idle">{w.branch}</span>}
            </h2>
            {mine.length ? (
              <ul className="divide-y divide-base-300 overflow-hidden rounded-box border border-base-300">
                {mine.map((a) => (
                  <AgentRow key={a.id} a={a} computerId={c.computer.id} />
                ))}
              </ul>
            ) : (
              <p className="text-sm ink-idle">No agents here.</p>
            )}
          </section>
        );
      })}
      {s.workspaces.length === 0 && <p className="ink-idle">This computer has no workspaces yet.</p>}
    </>
  );
}

export function ComputerScreen({ id }: { id: string }) {
  const computer = useComputer(id);
  const c = conn.use();
  if (computer === null)
    return (
      <Shell back="/">
        <Notice tone="error">This computer is not in your account.</Notice>
      </Shell>
    );
  const here = c && c.computer.id === id ? c : null;
  return (
    <Shell back="/" title={here?.line?.computerName ?? computer?.name}>
      {!here || here.status === 'connecting' || here.status === 'waiting' || here.status === 'closed' ? (
        here ? (
          <Waiting c={here} />
        ) : null
      ) : here.status === 'ready' ? (
        <Agents c={here} />
      ) : (
        <Pairing c={here} />
      )}
    </Shell>
  );
}
