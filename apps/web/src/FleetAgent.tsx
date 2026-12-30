/** One agent on the Fleet screen: its question, its changes, its live terminal, and a box to write to it. */
import type { Agent, ChangedFile, FileDiff, Review } from '@agenticpane/protocol';
import { isRunning } from '@agenticpane/protocol';
import { Button, Textarea } from '@wizeworks/silicaui-react';
import { Maximize2, RefreshCw, Square } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Counts, KIND, OneColumn, plural } from '../../desktop/src/renderer/src/Diff.tsx';
import { AgentBadge, StateBadge, WorkTime } from '../../desktop/src/renderer/src/status.tsx';
import { go, user } from './api.ts';
import type { Conn, Link } from './connect.ts';
import { useDo } from './Manage.tsx';
import { manage } from './passkey.ts';
import { moved, steady, useMoves } from './steady.ts';
import { Notice } from './ui.tsx';

const FleetTerm = lazy(() => import('./FleetTerm.tsx'));
const Chat = lazy(() => import('./Chat.tsx'));

const TABS = { chat: 'Chat', live: 'Terminal', changes: 'Changes' };
type Tab = keyof typeof TABS;

async function answer(link: Link, a: Agent, yes: boolean) {
  if (!a.question || !steady.get()) return;
  moved();
  await link.call('agent.answer', { id: a.id, questionId: a.question.id, yes });
}

export function QuestionBox({ c, a, children }: { c: Conn; a: Agent; children?: React.ReactNode }) {
  const d = useDo();
  const q = a.question;
  const still = steady.use();
  useMoves(q?.id ?? '');
  const can = c.status === 'ready' && !!c.rights?.answer && still;
  return (
    <div
      className="flex flex-col gap-2 rounded-box border border-attention bg-attention/10 p-3"
      data-fleet-question={a.id}
    >
      {children}
      <strong>{q?.title ?? 'It waits for you.'}</strong>
      {q?.detail && (
        <code className="max-h-60 overflow-y-auto rounded-field bg-base-100 px-2.5 py-1.5 text-sm break-all whitespace-pre-wrap">
          {q.detail}
        </code>
      )}
      {q?.answerable ? (
        <div className="flex gap-2">
          <Button color="primary" disabled={!can || d.busy} onClick={() => void d.run(() => answer(c.link, a, true))}>
            Yes
          </Button>
          <Button
            variant="outline"
            color="neutral"
            disabled={!can || d.busy}
            onClick={() => void d.run(() => answer(c.link, a, false))}
          >
            No
          </Button>
        </div>
      ) : (
        <Button className="self-start" variant="outline" color="neutral" onClick={() => go(deskOf(c, a))}>
          Answer in the terminal
        </Button>
      )}
      {d.error && <p className="text-sm ink-error">{d.error}</p>}
    </div>
  );
}

export const deskOf = (c: Conn, a?: Agent) =>
  `/c/${encodeURIComponent(c.computer.id)}${a ? `/a/${encodeURIComponent(a.id)}` : ''}`;

// ---------- what it changed

function File({ c, a, f, first }: { c: Conn; a: Agent; f: ChangedFile; first: boolean }) {
  const [open, setOpen] = useState(first);
  const [d, setD] = useState<FileDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { link } = c;
  useEffect(() => {
    if (!open || d) return;
    let on = true;
    link.call<FileDiff>('review.file', { id: a.id, path: f.path }).then(
      (x) => on && setD(x),
      (e: Error) => on && setError(e.message),
    );
    return () => {
      on = false;
    };
  }, [open, d, link, a.id, f.path]);
  const k = KIND[f.kind];
  const say = (text: string) => <p className="p-3 text-sm ink-idle">{text}</p>;
  return (
    <details
      className="overflow-hidden rounded-box border border-base-300"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      data-fleet-file={f.path}
    >
      <summary className="flex min-h-12 cursor-pointer items-center gap-3 bg-base-200 px-3">
        <span className={`font-mono text-xs font-bold ${k.ink}`} title={k.word}>
          {k.mark}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-sm">{f.path}</span>
        <Counts added={f.added} removed={f.removed} />
      </summary>
      <div className="overflow-x-auto select-text">
        {error ? (
          say(error)
        ) : !d ? (
          say('Asking git…')
        ) : f.binary || d.binary ? (
          say('This file is not text.')
        ) : d.tooBig ? (
          say('This change is too big to show here.')
        ) : d.hunks.length ? (
          <OneColumn d={d} />
        ) : (
          say('Only the file mode or the name changed.')
        )}
      </div>
    </details>
  );
}

function Changes({ c, a }: { c: Conn; a: Agent }) {
  const [r, setR] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  const { link } = c;
  const up = c.status === 'ready';
  const load = useCallback(() => {
    link.call<Review>('review.files', { id: a.id }).then(
      (x) => {
        setR(x);
        setError(null);
        setN((v) => v + 1);
      },
      (e: Error) => setError(e.message),
    );
  }, [link, a.id]);
  // Read again when the agent ends a piece of work.
  useEffect(() => {
    if (up) load();
  }, [up, load, a.status]);
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-3 p-4">
      {error && <Notice tone="error">{error}</Notice>}
      {!r && !error && <p className="ink-idle">Asking git…</p>}
      {r && (
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1">
            <strong>{r.files.length ? `${plural(r.files.length, 'file')} changed` : 'No changes yet'}</strong>{' '}
            <span className="text-sm ink-idle">compared with {r.base === 'HEAD' ? 'the last commit' : r.base}</span>
          </p>
          <Button size="sm" shape="square" variant="ghost" color="neutral" aria-label="Read again" onClick={load}>
            <RefreshCw className="size-4" aria-hidden />
          </Button>
        </div>
      )}
      {r?.files.map((f, i) => (
        <File key={`${n} ${f.path}`} c={c} a={a} f={f} first={i === 0} />
      ))}
    </div>
  );
}

// ---------- writing to it

const drafts = new Map<string, string>();
user.watch(() => {
  if (!user.get()) drafts.clear();
});

async function say(c: Conn, id: string, text: string) {
  await c.link.call('agent.say', { id, text }).catch((e: Error) => {
    // An older AgenticPane does not know this message, and says it so.
    if (c.rights?.type && /not allowed to do that/.test(e.message))
      throw new Error('Update AgenticPane on that computer to send messages from here.');
    throw e;
  });
}

function MessageBox({ c, a, tool }: { c: Conn; a: Agent; tool: string }) {
  const [text, setText] = useState(drafts.get(a.id) ?? '');
  const d = useDo();
  const set = (v: string) => {
    setText(v);
    drafts.set(a.id, v);
  };
  const up = c.status === 'ready';
  const name = c.line?.computerName ?? c.computer.name;
  const me = c.manage?.browsers.find((b) => b.you);
  const bar = 'shrink-0 border-t border-base-300 bg-base-200 p-3';
  if (!isRunning(a.status))
    return (
      <div className={`${bar} flex items-center gap-3`}>
        <p className="min-w-0 flex-1 text-sm ink-idle">{d.error ?? a.note ?? 'This agent is not running.'}</p>
        {c.rights?.start && (
          <Button
            color="primary"
            disabled={!up || d.busy}
            onClick={() => void d.run(() => c.link.call('agent.resume', { id: a.id }))}
          >
            Resume
          </Button>
        )}
      </div>
    );
  if (!c.rights?.type)
    return (
      <div className={`${bar} flex flex-wrap items-center gap-3`}>
        <p className="min-w-48 flex-1 text-sm ink-idle">
          {d.error ?? `This browser may not send messages to ${name}. That needs the right to type.`}
        </p>
        {c.manage?.ready && me && (
          <Button
            variant="outline"
            color="neutral"
            disabled={!up || d.busy}
            onClick={() =>
              void d.run(() =>
                manage([
                  {
                    link: c.link,
                    action: { do: 'rights', key: me.key, was: me.rights, rights: { ...me.rights, type: true } },
                  },
                ]),
              )
            }
          >
            Allow messages
          </Button>
        )}
      </div>
    );
  // The words would go into the question, and could answer it.
  const asks = a.status === 'needs';
  const starts = a.status === 'starting';
  const send = () => {
    if (!text.trim() || asks || starts || !up || d.busy) return;
    void d.run(() => say(c, a.id, text.trim())).then((ok) => ok && set(''));
  };
  return (
    <form
      className={bar}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      {d.error && <p className="mb-2 text-sm ink-error">{d.error}</p>}
      <div className="mx-auto flex max-w-4xl items-end gap-2">
        <Textarea
          className="min-h-11 min-w-0 flex-1 resize-none text-base"
          rows={Math.min(6, text.split('\n').length)}
          aria-label="Message"
          placeholder={asks ? 'Answer its question first' : `Message ${tool}`}
          value={text}
          disabled={asks}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send();
          }}
        />
        <Button
          type="submit"
          color="primary"
          className="h-11"
          disabled={asks || starts || !up || d.busy || !text.trim()}
        >
          Send
        </Button>
      </div>
    </form>
  );
}

// ---------- the pane

export function AgentPane({ c, a, back }: { c: Conn; a: Agent; back: React.ReactNode }) {
  const [picked, setTab] = useState<Tab | null>(null);
  // The computer runs an AgenticPane from before the chat.
  const [old, setOld] = useState(false);
  const talks = a.cli === 'claude' && !old;
  const tab = picked && (picked !== 'chat' || talks) ? picked : talks ? 'chat' : 'live';
  const d = useDo();
  const w = c.state?.workspaces.find((x) => x.id === a.workspaceId);
  const tool = c.state?.clis.find((x) => x.id === a.cli)?.label ?? a.cli;
  const up = c.status === 'ready';
  const branch = a.branch ?? w?.branch;
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label={a.title} data-fleet-agent={a.id}>
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-base-300 px-3 py-2">
        {back}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg leading-tight font-bold">{a.title || tool}</h1>
          <p className="truncate text-sm ink-idle">
            {[c.line?.computerName ?? c.computer.name, w?.name, branch].filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 xl:w-auto">
          <StateBadge status={a.status} />
          <span className="hidden lg:inline-flex">
            <AgentBadge cli={a.cli} label={tool} />
          </span>
          <span className="max-sm:hidden">
            <WorkTime agent={a} />
          </span>
          <span className="flex-1" />
          <fieldset
            className="flex rounded-field bg-base-300 p-0.5 max-sm:order-last max-sm:w-full"
            aria-label="What to show"
          >
            {(talks ? (['chat', 'live', 'changes'] as const) : (['live', 'changes'] as const)).map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={tab === t}
                className={`h-9 rounded-field px-3 text-sm font-bold max-sm:flex-1 ${tab === t ? 'bg-base-100' : 'ink-idle'}`}
                onClick={() => setTab(t)}
              >
                {TABS[t]}
              </button>
            ))}
          </fieldset>
          {c.rights?.stop && isRunning(a.status) && (
            <Button
              size="sm"
              shape="square"
              variant="ghost"
              color="error"
              aria-label="Stop this agent"
              title="Stop this agent"
              disabled={!up || d.busy}
              onClick={() => {
                if (confirm(`Stop "${a.title || tool}"? You can resume it later.`))
                  void d.run(() => c.link.call('agent.stop', { id: a.id }));
              }}
            >
              <Square className="size-4" aria-hidden />
            </Button>
          )}
          <Button
            size="sm"
            shape="square"
            variant="ghost"
            color="neutral"
            aria-label="Open the full terminal"
            title="Open the full terminal"
            onClick={() => go(deskOf(c, a))}
          >
            <Maximize2 className="size-4" aria-hidden />
          </Button>
        </div>
      </header>
      {!up && (
        <p className="shrink-0 bg-warning/15 px-3 py-2 text-sm" role="status">
          Not connected{c.reason ? `: ${c.reason}` : ''} This is what it showed last.
        </p>
      )}
      {d.error && <p className="shrink-0 px-3 py-2 text-sm ink-error">{d.error}</p>}
      {a.status === 'needs' && (
        <div className="shrink-0 p-3">
          <QuestionBox key={a.question?.id} c={c} a={a} />
        </div>
      )}
      {old && (
        <p className="shrink-0 bg-base-200 px-3 py-2 text-sm" role="status">
          Update AgenticPane on this computer to see the chat here.
        </p>
      )}
      {tab === 'chat' ? (
        <div className="min-h-0 flex-1">
          <Suspense>
            <Chat link={c.link} a={a} up={up} onOld={() => setOld(true)} />
          </Suspense>
        </div>
      ) : tab === 'live' ? (
        <div className="relative min-h-0 flex-1" style={{ background: 'var(--terminal-background)' }}>
          <Suspense>
            <FleetTerm link={c.link} id={a.id} up={up} running={isRunning(a.status)} />
          </Suspense>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Changes c={c} a={a} />
        </div>
      )}
      <MessageBox c={c} a={a} tool={tool} />
    </section>
  );
}
