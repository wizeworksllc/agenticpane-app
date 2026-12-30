/** The conversation with an agent: what you said, what it answered, and in small letters what it did. */
import type { Agent, Talk, TalkItem } from '@agenticpane/protocol';
import { isRunning } from '@agenticpane/protocol';
import { ChevronRight, CircleAlert, LoaderCircle } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Link } from './connect.ts';
import { Notice } from './ui.tsx';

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

/** Tools that follow each other are one line. */
type Part = { id: string; tools: TalkItem[] } | { id: string; item: TalkItem };
function partsOf(items: TalkItem[]): Part[] {
  const out: Part[] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (item.kind !== 'tool') out.push({ id: item.id, item });
    else if (last && 'tools' in last) last.tools.push(item);
    else out.push({ id: item.id, tools: [item] });
  }
  return out;
}

const ToolLine = ({ t }: { t: TalkItem }) => (
  <span className="flex min-w-0 items-center gap-1.5">
    <span className="truncate font-mono">{t.text}</span>
    {t.failed && (
      <span className="flex shrink-0 items-center gap-1 ink-error">
        <CircleAlert className="size-3.5" aria-hidden /> failed
      </span>
    )}
  </span>
);

function Tools({ tools }: { tools: TalkItem[] }) {
  if (tools.length === 1)
    return (
      <div className="text-sm ink-idle" data-chat="tool">
        <ToolLine t={tools[0]!} />
      </div>
    );
  const failed = tools.filter((t) => t.failed).length;
  return (
    <details className="group text-sm ink-idle" data-chat="tool">
      <summary className="flex min-h-8 cursor-pointer list-none items-center gap-1">
        <ChevronRight className="size-4 shrink-0 group-open:rotate-90" aria-hidden />
        {tools.length} steps{failed > 0 && `, ${failed} failed`}
      </summary>
      <div className="flex flex-col gap-1 border-l border-base-300 pl-3">
        {tools.map((t) => (
          <ToolLine key={t.id} t={t} />
        ))}
      </div>
    </details>
  );
}

function Item({ item }: { item: TalkItem }) {
  if (item.kind === 'note') return <p className="py-1 text-center text-sm ink-idle">{item.text}</p>;
  if (item.kind === 'you')
    return (
      <div
        className="ml-8 max-w-full self-end rounded-box bg-base-300 px-3.5 py-2 break-words whitespace-pre-wrap select-text sm:ml-16"
        data-chat="you"
      >
        {item.text}
      </div>
    );
  return (
    <div data-chat="agent">
      <Words text={item.text} />
    </div>
  );
}

const EVERY_MS = 1500;

export default function Chat({ link, a, up, onOld }: { link: Link; a: Agent; up: boolean; onOld: () => void }) {
  const [talk, setTalk] = useState<Talk | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const busy = isRunning(a.status);
  const old = useRef(onOld);
  old.current = onOld;

  useEffect(() => {
    if (!up) return;
    let on = true;
    let timer = 0;
    let have: string | null = null;
    setTalk((t) => {
      have = t?.tag ?? null;
      return t;
    });
    const look = async () => {
      try {
        // Nobody sees a page in the background.
        const next = document.hidden ? null : await link.call<Talk | null>('agent.talk', { id: a.id, have });
        if (!on) return;
        if (next) {
          have = next.tag;
          setTalk(next);
        }
        setError(null);
      } catch (e) {
        if (!on) return;
        const { message } = e as Error;
        // An older AgenticPane does not know this question, and says it so.
        if (/not allowed to do that/.test(message)) return old.current();
        setError(message);
      }
      timer = window.setTimeout(look, busy ? EVERY_MS : EVERY_MS * 4);
    };
    void look();
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, [link, a.id, a.status, up, busy]);

  // Stay at the newest words, but never pull away somebody who reads further up.
  useLayoutEffect(() => {
    const el = box.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [talk, a.status, a.activity]);

  return (
    <div
      ref={box}
      className="h-full overflow-y-auto"
      onScroll={(e) => {
        const el = e.currentTarget;
        atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
      data-chat-box
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-3 p-4">
        {error && <Notice tone="error">{error}</Notice>}
        {talk?.more && <p className="text-center text-sm ink-idle">What came before this is only on the computer.</p>}
        {talk &&
          partsOf(talk.items).map((p) =>
            'tools' in p ? <Tools key={p.id} tools={p.tools} /> : <Item key={p.id} item={p.item} />,
          )}
        {talk && !talk.items.length && <p className="py-8 text-center ink-idle">Nothing is said yet.</p>}
        {!talk && !error && <p className="ink-idle">Loading…</p>}
        {a.status === 'working' && (
          <p className="flex items-center gap-2 text-sm ink-idle" role="status">
            <LoaderCircle className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden />
            <span className="truncate">{a.activity ?? 'Works'}</span>
          </p>
        )}
      </div>
    </div>
  );
}
