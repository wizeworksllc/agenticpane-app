/** One agent in a window over the grid: its live terminal, its question, what it changed, and a box to write to it. */
import type { ChangedFile, FileDiff, Review } from '@agenticpane/protocol';
import { isRunning } from '@agenticpane/protocol';
import { Button, Dialog, DialogContent, DialogTitle, Textarea } from '@wizeworks/silicaui-react';
import { ArrowDown, ArrowUp, RefreshCw, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Counts, KIND, OneColumn, plural } from '../../desktop/src/renderer/src/Diff.tsx';
import { Answer, answerable } from './Answer.tsx';
import { type Item, KINDS, kindOfMachine, nameOfMachine, toolName } from './agents.ts';
import { user } from './api.ts';
import type { Conn } from './connect.ts';
import { Helpers } from './Helpers.tsx';
import { ToolLogo } from './logos.tsx';
import { MachineIcon, ProjectTile, Sign } from './looks.tsx';
import { useDo } from './Manage.tsx';
import { manage } from './passkey.ts';
import { Notice } from './ui.tsx';

const FleetTerm = lazy(() => import('./FleetTerm.tsx'));

/** A finger, not a mouse. A tap on the terminal does not open the keyboard, so typing needs a box there. */
const touch = matchMedia('(pointer: coarse)').matches;

const TABS = { live: 'Terminal', changes: 'Changes' };
type Tab = keyof typeof TABS;

// ---------- what it changed

function File({ c, a, f, first }: { c: Conn; a: Item['a']; f: ChangedFile; first: boolean }) {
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
      data-file={f.path}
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

function Changes({ c, a }: { c: Conn; a: Item['a'] }) {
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

/** Gives an agent a message. */
export async function say(c: Conn, id: string, text: string) {
  await c.link.call('agent.say', { id, text }).catch((e: Error) => {
    // An older AgenticPane does not know this message, and says it so.
    if (c.rights?.type && /not allowed to do that/.test(e.message))
      throw new Error('Update AgenticPane on that computer to send messages from here.');
    throw e;
  });
}

/** This screen is in use for the terminal now, so the agent wraps its text for this screen. */
const use = (id: string) => document.querySelector(`[data-term="${id}"]`)?.dispatchEvent(new Event('ap-use'));

const KEYS: { name: string; label: React.ReactNode; data: string }[] = [
  { name: 'Up', label: <ArrowUp className="size-4" aria-hidden />, data: '\x1b[A' },
  { name: 'Down', label: <ArrowDown className="size-4" aria-hidden />, data: '\x1b[B' },
  { name: 'Enter', label: 'Enter', data: '\r' },
  { name: 'Space', label: 'Space', data: ' ' },
  { name: 'Tab', label: 'Tab', data: '\t' },
  { name: 'Esc', label: 'Esc', data: '\x1b' },
];
/** The keys that a touch keyboard does not have. They also pick an answer from a list. */
function Keys({ c, id }: { c: Conn; id: string }) {
  return (
    <div role="toolbar" aria-label="Keys" className="win-keys" data-keys>
      {KEYS.map((k) => (
        <button
          key={k.name}
          type="button"
          aria-label={k.name}
          // The press must not take the focus from the text box, or the keyboard of the phone closes.
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            use(id);
            void c.link.call('term.write', { id, data: k.data }).catch(() => {});
          }}
        >
          {k.label}
        </button>
      ))}
    </div>
  );
}

function Foot({ i }: { i: Item }) {
  const { c, a } = i;
  const [text, setText] = useState(drafts.get(i.id) ?? '');
  const d = useDo();
  const set = (v: string) => {
    setText(v);
    drafts.set(i.id, v);
  };
  const at = nameOfMachine(i.m);
  if (i.kind === 'off')
    return (
      <p>
        {at} is not connected{c.reason ? `: ${c.reason}` : '.'} This is the last thing that it showed.
      </p>
    );
  if (!isRunning(a.status))
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-48 flex-1">{d.error ?? a.note ?? 'This agent is not running.'}</p>
        {c.rights?.start && (
          <Button
            color="primary"
            disabled={d.busy}
            onClick={() => void d.run(() => c.link.call('agent.resume', { id: a.id }))}
          >
            Resume
          </Button>
        )}
      </div>
    );
  const me = c.manage?.browsers.find((b) => b.you);
  if (!c.rights?.type)
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-48 flex-1">
          {d.error ??
            `This browser can watch${c.rights?.answer ? ' and answer' : ''} on ${at}, but not type.${
              c.manage?.ready ? '' : ' You can allow it on a device that manages that computer.'
            }`}
        </p>
        {c.manage?.ready && me && (
          <Button
            variant="outline"
            color="neutral"
            disabled={d.busy}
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
            Allow typing
          </Button>
        )}
      </div>
    );
  // With a mouse and a keyboard, the person types in the terminal itself.
  if (!touch) return null;
  // The words would go into the question, and could answer it.
  const asks = a.status === 'needs';
  const starts = a.status === 'starting';
  const shell = a.cli === 'shell';
  const list = asks && !answerable(i);
  const no = asks || starts || d.busy;
  const send = () => {
    if (!text.trim() || no) return;
    use(a.id);
    void d
      .run(() => (shell ? c.link.call('term.write', { id: a.id, data: `${text}\r` }) : say(c, a.id, text.trim())))
      .then((ok) => ok && set(''));
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      {d.error && (
        <p role="alert" className="mb-2 text-sm">
          {d.error}
        </p>
      )}
      <div className={list ? '' : 'win-keys-touch'}>
        <Keys c={c} id={a.id} />
      </div>
      <div className="flex items-end gap-2">
        <Textarea
          className="min-h-11 min-w-0 flex-1 resize-none text-base"
          rows={Math.min(6, text.split('\n').length)}
          aria-label={`Type to ${i.name}`}
          placeholder={
            list
              ? 'Pick an answer in the terminal, with the keys'
              : asks
                ? 'Answer its question first'
                : starts
                  ? 'It is starting'
                  : shell
                    ? 'Type a command'
                    : `Type to ${i.name}`
          }
          autoCapitalize={shell ? 'off' : 'sentences'}
          value={text}
          disabled={asks}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send();
          }}
        />
        <Button type="submit" color="primary" className="h-11" disabled={no || !text.trim()}>
          Send
        </Button>
      </div>
    </form>
  );
}

// ---------- the window

export function AgentWindow({
  i,
  waiting,
  next,
  edit,
  close,
}: {
  i: Item;
  /** How many other agents wait for an answer. */
  waiting: number;
  next: () => void;
  edit: () => void;
  close: () => void;
}) {
  const { c, a } = i;
  const [tab, setTab] = useState<Tab>('live');
  const d = useDo();
  const up = c.status === 'ready';
  const running = isRunning(a.status);
  return (
    <Dialog
      open
      onOpenChange={(open: boolean, e?: { reason?: string }) => {
        // Esc in the terminal is for the agent.
        if (open || (e?.reason === 'escape-key' && document.activeElement?.closest('.term'))) return;
        close();
      }}
    >
      <DialogContent className="win" data-window={a.id} data-kind={i.kind}>
        <header className="win-head">
          <button type="button" onClick={edit} aria-label={`Edit project ${i.p.name}`} title="Edit project">
            <ProjectTile p={i.p} size={46} />
          </button>
          <div className="min-w-0 flex-[1_1_11rem]">
            <DialogTitle className="truncate text-lg leading-tight font-extrabold">{i.name}</DialogTitle>
            <p className="win-meta">
              <span className="truncate">{i.p.name}</span>
              <MachineIcon kind={kindOfMachine(i.m)} size={16} />
              <span className="truncate">{nameOfMachine(i.m)}</span>
              {a.branch && <span className="truncate font-mono max-md:hidden">{a.branch}</span>}
            </p>
          </div>
          <ToolLogo cli={a.cli} size={34} />
          <span className="font-bold">
            <Helpers a={a} size={20} />
          </span>
          <span className="flex items-center gap-1.5 font-bold whitespace-nowrap" data-state>
            <Sign kind={i.kind} size={22} />
            <span className="max-sm:sr-only">{KINDS[i.kind]}</span>
          </span>
          <fieldset className="win-tabs" aria-label="What to show">
            {(['live', 'changes'] as const).map((t) => (
              <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>
                {TABS[t]}
              </button>
            ))}
          </fieldset>
          {c.rights?.stop && running && up && (
            <button
              type="button"
              className="g-btn"
              disabled={d.busy}
              onClick={() => {
                if (confirm(`Stop "${i.name}"? You can resume it later.`))
                  void d.run(() => c.link.call('agent.stop', { id: a.id }));
              }}
            >
              Stop
            </button>
          )}
          {waiting > 0 && (
            <button type="button" className="g-btn" onClick={next}>
              Next question ({waiting})
            </button>
          )}
          <button type="button" className="g-btn win-close" onClick={close} aria-label="Close">
            <X className="size-5" aria-hidden />
          </button>
        </header>
        {d.error && (
          <p role="alert" className="shrink-0 px-4 py-2 text-sm">
            {d.error}
          </p>
        )}
        {i.kind === 'needs' && (
          <div className="win-ask">
            <strong>{a.question?.title ?? 'It waits for you.'}</strong>
            <Answer i={i} long />
          </div>
        )}
        {tab === 'live' ? (
          <div className="relative min-h-0 flex-1" style={{ background: 'var(--terminal-background)' }}>
            <Suspense>
              <FleetTerm
                link={c.link}
                id={a.id}
                up={up}
                running={running}
                type={!!c.rights?.type}
                shell={a.cli === 'shell'}
              />
            </Suspense>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto bg-base-100 text-base-content">
            <Changes c={c} a={a} />
          </div>
        )}
        <footer className="win-foot">
          <Foot key={`${i.id} ${toolName(a.cli)}`} i={i} />
        </footer>
      </DialogContent>
    </Dialog>
  );
}
