/** The one chat with every agent on every computer. You tag who you talk to: `@computer:agent`. */
import type { RoomItem, Status } from '@agenticpane/protocol';
import { isRunning } from '@agenticpane/protocol';
import { Button, Textarea } from '@wizeworks/silicaui-react';
import { AtSign, Bot, LoaderCircle, Monitor, X } from 'lucide-react';
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { StateLine } from '../../desktop/src/renderer/src/status.tsx';
import { go } from './api.ts';
import type { Conn } from './connect.ts';
import { QuestionBox, say } from './FleetAgent.tsx';
import { addressTo, draft, room } from './room.ts';
import { useMoves } from './steady.ts';
import { type Hint, hints, type Machine, parse, type Target, targetsOf, typing } from './tags.ts';

const PLUGINS = [remarkGfm];
// The words come from an agent, which reads files and pages of others. So no pictures, and links open outside.
const PARTS: Components = {
  // An address that is not safe comes here empty.
  a: ({ href, children }) =>
    href ? (
      <a href={href} target="_blank" rel="noreferrer noopener" className="underline" title={href}>
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: ({ alt }) => <span className="ink-idle">[Picture{alt ? `: ${alt}` : ''}]</span>,
  table: ({ children }) => (
    <div className="overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
};

const Words = memo(({ text }: { text: string }) => (
  <div className="chat-words min-w-0 select-text">
    <Markdown remarkPlugins={PLUGINS} components={PARTS}>
      {text}
    </Markdown>
  </div>
));

// ---------- what was said

interface Said {
  key: string;
  computer: string;
  item: RoomItem;
  at: number;
  /** One message of yours can go to more agents. */
  to: Target[];
}
/** The same words to more agents at once are one message. */
const TOGETHER_MS = 10_000;

function saidOf(parts: ReturnType<typeof room.get>, targets: Target[]): Said[] {
  const by = new Map(targets.map((t) => [`${t.computer} ${t.agent.id}`, t]));
  const all: Said[] = [];
  for (const [computer, p] of parts)
    for (const item of p.items) {
      const t = by.get(`${computer} ${item.agentId}`);
      // Its agent was removed.
      if (t) all.push({ key: `${computer} ${item.n}`, computer, item, at: item.at - p.ahead, to: [t] });
    }
  all.sort((a, b) => a.at - b.at);
  const out: Said[] = [];
  for (const s of all) {
    const same =
      s.item.kind === 'you' &&
      out.findLast(
        (o) =>
          o.item.kind === 'you' &&
          o.item.text === s.item.text &&
          s.at - o.at < TOGETHER_MS &&
          !o.to.some((t) => t.agent.id === s.item.agentId),
      );
    if (same) same.to.push(...s.to);
    else out.push(s);
  }
  return out;
}

const toAgent = (t: Target) => `/m/${encodeURIComponent(t.computer)}/a/${encodeURIComponent(t.agent.id)}`;
const clock = (at: number) => {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString()
    ? time
    : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
};

function Tag({ t, onTag }: { t: Target; onTag: (t: Target) => void }) {
  return (
    <button
      type="button"
      className="max-w-full truncate rounded-field font-semibold hover:underline"
      title={`Write to ${t.agent.title}`}
      onClick={() => onTag(t)}
    >
      @{t.tag}
    </button>
  );
}

const LONG = 1600;
function Long({ text }: { text: string }) {
  const [all, setAll] = useState(text.length <= LONG && text.split('\n').length <= 30);
  return (
    <>
      <div className={all ? '' : 'relative max-h-80 overflow-hidden'}>
        <Words text={text} />
        {!all && <div className="absolute inset-x-0 bottom-0 h-16 bg-linear-to-t from-base-100" aria-hidden />}
      </div>
      {!all && (
        <Button className="mt-1" size="sm" variant="outline" color="neutral" onClick={() => setAll(true)}>
          Show all
        </Button>
      )}
    </>
  );
}

const Row = memo(({ s, onTag }: { s: Said; onTag: (t: Target) => void }) => {
  const { kind, text } = s.item;
  const [t] = s.to;
  if (kind === 'you')
    return (
      <div className="flex max-w-full flex-col items-end gap-1 self-end pl-8 sm:pl-16" data-chat="you">
        <div className="flex max-w-full flex-wrap justify-end gap-x-2 text-sm ink-idle">
          {s.to.map((x) => (
            <Tag key={`${x.computer} ${x.agent.id}`} t={x} onTag={onTag} />
          ))}
          <span>{clock(s.at)}</span>
        </div>
        <div className="max-h-96 max-w-full overflow-y-auto rounded-box bg-base-300 px-3.5 py-2 break-words whitespace-pre-wrap select-text">
          {text}
        </div>
      </div>
    );
  if (kind === 'agent')
    return (
      <article className="flex min-w-0 flex-col gap-1" data-chat="agent" data-chat-from={t!.tag}>
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <Bot className="size-4 shrink-0 ink-idle" aria-hidden />
          <Tag t={t!} onTag={onTag} />
          <span className="shrink-0 ink-idle">{clock(s.at)}</span>
          <button type="button" className="shrink-0 underline ink-idle" onClick={() => go(toAgent(t!))}>
            Open
          </button>
        </div>
        <Long text={text} />
      </article>
    );
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm ink-idle" data-chat={kind}>
      <Tag t={t!} onTag={onTag} />
      <span className="min-w-0 break-words whitespace-pre-wrap">{kind === 'answer' ? `You said ${text}` : text}</span>
    </div>
  );
});

// ---------- writing

const CAN_READ: Partial<Record<Status, string>> = {
  starting: 'It is still starting.',
  needs: 'It asks something. Answer that first.',
};

/** Why this agent cannot get a message now, or null. */
function whyNot(t: Target, c: Conn | undefined): string | null {
  if (c?.status !== 'ready') return 'Its computer is not connected.';
  if (!c.rights?.type) return 'This browser may not send messages to its computer.';
  if (!isRunning(t.agent.status)) return 'It is not running. Open it to resume it.';
  return CAN_READ[t.agent.status] ?? null;
}

function HintRow({ h, on, id, pick }: { h: Hint; on: boolean; id: string; pick: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (on) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [on]);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the text box keeps the focus and has the keys
    <div
      ref={ref}
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={on}
      className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-field px-3 py-1.5 ${on ? 'bg-primary/25' : 'hover:bg-base-300'}`}
      // The box must keep the focus, or the keyboard of a tablet goes away.
      onPointerDown={(e) => e.preventDefault()}
      onClick={pick}
      data-hint={h.kind === 'agent' ? h.target.tag : h.tag}
    >
      {h.kind === 'machine' ? (
        <>
          <Monitor className="size-4 shrink-0 ink-idle" aria-hidden />
          <strong className="min-w-0 flex-1 truncate">@{h.tag}:</strong>
          <span className="shrink-0 text-sm ink-idle">{h.agents === 1 ? '1 agent' : `${h.agents} agents`}</span>
        </>
      ) : (
        <>
          <Bot className="size-4 shrink-0 ink-idle" aria-hidden />
          <span className="min-w-0 flex-1">
            <strong className="block truncate">@{h.target.tag}</strong>
            <span className="block truncate text-sm ink-idle">
              {[h.target.agent.title, h.target.project].filter(Boolean).join(' · ')}
            </span>
          </span>
          <span className="shrink-0 text-sm">
            <StateLine status={h.target.agent.status} />
          </span>
        </>
      )}
    </div>
  );
}

function Composer({ machines, targets, all }: { machines: Machine[]; targets: Target[]; all: Conn[] }) {
  const text = draft.use();
  const box = useRef<HTMLTextAreaElement>(null);
  const list = useId();
  const [caret, setCaret] = useState(0);
  const [at, setAt] = useState(0);
  const [shut, setShut] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  // An agent can get another title while you write. The tag that you picked still means that agent.
  const picked = useRef(new Map<string, { computer: string; agent: string }>());
  const find = (tag: string) => {
    const p = picked.current.get(tag.toLowerCase());
    return (
      (p && targets.find((t) => t.computer === p.computer && t.agent.id === p.agent)) ??
      targets.find((t) => t.tag.toLowerCase() === tag.toLowerCase())
    );
  };
  const connOf = (t: Target) => all.find((c) => c.computer.id === t.computer);
  const { to, unknown, body } = parse(text, find);
  const now = shut ? null : typing(text, caret);
  const found = now ? hints(now.query, machines, targets) : [];
  const open = !!now && found.length > 0;
  const sel = Math.min(at, found.length - 1);
  // A half tag at the caret is not wrong yet.
  const wrong = unknown.filter((u) => !now || !u.toLowerCase().startsWith(now.query.toLowerCase()));

  const write = (next: string, pos: number) => {
    draft.set(next);
    setCaret(pos);
    setAt(0);
    setShut(false);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(pos, pos);
    });
  };
  const pick = (h: Hint) => {
    if (!now) return;
    const tag = h.kind === 'agent' ? h.target.tag : `${h.tag}:`;
    if (h.kind === 'agent')
      picked.current.set(tag.toLowerCase(), { computer: h.target.computer, agent: h.target.agent.id });
    const before = `${text.slice(0, now.from)}@${tag}${h.kind === 'agent' ? ' ' : ''}`;
    write(before + text.slice(caret).replace(/^[\p{L}\p{N}._:-]*[ ]?/u, ''), before.length);
  };
  const add = (t: Target) => {
    const has = parse(draft.get(), find).to.some((x) => x.agent.id === t.agent.id);
    picked.current.set(t.tag.toLowerCase(), { computer: t.computer, agent: t.agent.id });
    const next = has ? draft.get() : `@${t.tag} ${draft.get()}`;
    write(next, next.length);
  };
  const drop = (t: Target) => {
    const next = draft
      .get()
      .replace(/(^|\s)@([\p{L}\p{N}._-]+:[\p{L}\p{N}._-]+)[,:]?[ ]?/gu, (all, space, tag) =>
        find(tag)?.agent.id === t.agent.id ? space : all,
      );
    write(next, next.length);
  };
  tagger.now = add;

  // The agent that you just started: its computer tells its name a moment later.
  const next = addressTo.use();
  const fresh = next && targets.find((t) => t.computer === next.computer && t.agent.id === next.agent);
  useEffect(() => {
    if (!fresh) return;
    addressTo.set(null);
    tagger.now?.(fresh);
  }, [fresh]);

  const send = async () => {
    if (busy || !body || !to.length) return;
    if (wrong.length) return;
    setBusy(true);
    setErrors([]);
    const results = await Promise.all(
      to.map(async (t) => {
        const c = connOf(t);
        try {
          const no = whyNot(t, c);
          if (no) throw new Error(no);
          await say(c!, t.agent.id, body);
          return { t, error: null };
        } catch (e) {
          return { t, error: (e as Error).message };
        }
      }),
    );
    setBusy(false);
    const failed = results.filter((r) => r.error);
    setErrors(failed.map((r) => `@${r.t.tag}: ${r.error}`));
    // What did not arrive stays in the box, only for the ones that did not get it. Else the next message goes to the
    // same agents, and the box shows it.
    const left = failed.length ? failed.map((r) => r.t) : to;
    for (const t of left) picked.current.set(t.tag.toLowerCase(), { computer: t.computer, agent: t.agent.id });
    const rest = `${left.map((t) => `@${t.tag} `).join('')}${failed.length ? body : ''}`;
    write(rest, rest.length);
  };

  return (
    <form
      className="relative shrink-0 border-t border-base-300 bg-base-200 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      data-chat-form
    >
      <div className="relative mx-auto max-w-3xl">
        {open && (
          <div
            id={list}
            role="listbox"
            aria-label="Agents"
            className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-[min(22rem,45dvh)] overflow-y-auto rounded-box border border-base-300 bg-base-200 p-1.5 shadow-xl"
          >
            {found.map((h, i) => (
              <HintRow key={h.key} id={`${list}-${i}`} h={h} on={i === sel} pick={() => pick(h)} />
            ))}
          </div>
        )}
        {errors.length > 0 && (
          <div role="alert" className="mb-2 text-sm ink-error">
            {errors.map((e) => (
              <p key={e}>{e}</p>
            ))}
          </div>
        )}
        {(to.length > 0 || wrong.length > 0) && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5 text-sm" data-chat-to>
            <span className="ink-idle">To</span>
            {to.map((t) => {
              const no = whyNot(t, connOf(t));
              return (
                <span
                  key={`${t.computer} ${t.agent.id}`}
                  className={`flex max-w-full items-center gap-1 rounded-full py-0.5 pr-1 pl-3 ${no ? 'bg-warning/20' : 'bg-primary/20'}`}
                  title={no ?? t.agent.title}
                >
                  <span className="truncate">{t.tag}</span>
                  <button
                    type="button"
                    className="grid size-7 shrink-0 place-items-center rounded-full hover:bg-base-300"
                    aria-label={`Remove ${t.tag}`}
                    onClick={() => drop(t)}
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                </span>
              );
            })}
            {wrong.map((u) => (
              <span key={u} className="ink-error">
                No agent is called @{u}
              </span>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <Button
            type="button"
            shape="square"
            variant="outline"
            color="neutral"
            className="size-11 shrink-0"
            aria-label="Pick an agent"
            title="Pick an agent"
            onPointerDown={(e: React.PointerEvent) => e.preventDefault()}
            onClick={() => {
              const pos = box.current?.selectionStart ?? text.length;
              const space = pos > 0 && !/\s/.test(text[pos - 1]!) ? ' ' : '';
              const before = `${text.slice(0, pos)}${space}@`;
              write(before + text.slice(pos), before.length);
            }}
          >
            <AtSign className="size-5" aria-hidden />
          </Button>
          <Textarea
            ref={box}
            className="min-h-11 min-w-0 flex-1 resize-none text-base"
            rows={Math.min(8, text.split('\n').length)}
            role="combobox"
            aria-label="Message"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? list : undefined}
            aria-activedescendant={open ? `${list}-${sel}` : undefined}
            autoComplete="off"
            placeholder="Type @ to pick an agent, then your message"
            value={text}
            onChange={(e) => {
              draft.set(e.target.value);
              setErrors([]);
              setCaret(e.target.selectionStart);
              setAt(0);
              setShut(false);
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onBlur={() => setShut(true)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (open) {
                const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
                if (step) {
                  e.preventDefault();
                  setAt((sel + step + found.length) % found.length);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setShut(true);
                  return;
                }
                const h = found[sel]!;
                // A tag that is complete already: Enter sends.
                const whole = h.kind === 'agent' && h.target.tag.toLowerCase() === now!.query.toLowerCase();
                if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !(whole && body))) {
                  e.preventDefault();
                  pick(h);
                  return;
                }
              }
              if (e.key !== 'Enter' || e.shiftKey) return;
              e.preventDefault();
              void send();
            }}
          />
          <Button
            type="submit"
            color="primary"
            className="h-11"
            disabled={busy || !body || !to.length || wrong.length > 0}
          >
            Send
          </Button>
        </div>
      </div>
    </form>
  );
}
/** A tap on a name in the chat writes its tag in the box. */
const tagger: { now: ((t: Target) => void) | null } = { now: null };
const onTag = (t: Target) => tagger.now?.(t);

// ---------- the chat

export default function Chat({ all, start }: { all: Conn[]; start: () => void }) {
  const parts = room.use();
  const machines = useMemo<Machine[]>(
    () => all.map((c) => ({ id: c.computer.id, name: c.line?.computerName ?? c.computer.name, state: c.state })),
    [all],
  );
  const targets = useMemo(() => targetsOf(machines), [machines]);
  const said = useMemo(() => saidOf(parts, targets), [parts, targets]);
  const working = targets.filter((t) => t.agent.status === 'working');
  const asks = targets.flatMap((t) => {
    const c = all.find((x) => x.computer.id === t.computer);
    return t.agent.status === 'needs' && c?.status === 'ready' ? [{ t, c }] : [];
  });
  const notes = all.flatMap((c) => {
    const p = parts.get(c.computer.id);
    const name = c.line?.computerName ?? c.computer.name;
    if (p?.old) return [`Update AgenticPane on ${name} to see its messages here.`];
    return p?.error ? [`${name}: ${p.error}`] : [];
  });
  useMoves(asks.map((x) => `${x.t.agent.id} ${x.t.agent.question?.id}`).join('|'));

  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  // Stay at the newest words, but never pull away somebody who reads further up.
  useLayoutEffect(() => {
    const el = box.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [said, working.length, asks.length, notes.length]);

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Chat" data-chat-page>
      <div
        ref={box}
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        data-chat-box
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4">
          {notes.map((n) => (
            <p key={n} className="rounded-field bg-base-200 px-3 py-2 text-sm" role="status">
              {n}
            </p>
          ))}
          {[...parts.values()].some((p) => p.more) && (
            <p className="text-center text-sm ink-idle">Older messages are not shown.</p>
          )}
          {said.map((s) => (
            <Row key={s.key} s={s} onTag={onTag} />
          ))}
          {!said.length && (
            <div className="flex flex-col items-center gap-3 py-12 text-center">
              <h1 className="text-lg font-bold">One chat for all your agents</h1>
              <p className="max-w-md ink-idle">
                {targets.length
                  ? 'Type @ and pick an agent on any computer. Its answers come back here.'
                  : 'Start an agent on one of your computers. Then write to it here.'}
              </p>
              {!targets.length && all.length > 0 && (
                <Button color="primary" onClick={start}>
                  New agent
                </Button>
              )}
            </div>
          )}
          {working.length > 0 && (
            <ul className="flex flex-col gap-1 text-sm ink-idle" aria-label="Agents at work">
              {working.map((t) => (
                <li key={`${t.computer} ${t.agent.id}`} className="flex min-w-0 items-center gap-2">
                  <LoaderCircle className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden />
                  <Tag t={t} onTag={onTag} />
                  <span className="min-w-0 truncate">{t.agent.activity ?? 'Works'}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {asks.length > 0 && (
        // On a wide screen they are in the list, next to the chat.
        <div className="max-h-[40dvh] shrink-0 overflow-y-auto border-t border-base-300 p-3 md:hidden" data-chat-asks>
          <div className="mx-auto flex max-w-3xl flex-col gap-2">
            {asks.map(({ t, c }) => (
              <QuestionBox key={`${t.agent.id} ${t.agent.question?.id}`} c={c} a={t.agent}>
                <button
                  type="button"
                  className="truncate text-left text-sm font-semibold"
                  onClick={() => go(toAgent(t))}
                >
                  @{t.tag}
                </button>
              </QuestionBox>
            ))}
          </div>
        </div>
      )}
      <Composer machines={machines} targets={targets} all={all} />
    </section>
  );
}
