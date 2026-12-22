/**
 * What one agent changed, to read before you trust it. Read only: no typing, no staging.
 * A copy compares with the start of its branch. An agent in the project compares with the last commit.
 */
import type { Agent, AppState, ChangedFile, DiffLine, FileDiff, Review as ReviewData } from '@agenticpane/protocol';
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertTitle,
  Button,
  EmptyState,
  ToggleGroup,
  ToggleGroupItem,
} from '@wizeworks/silicaui-react';
import {
  ArrowLeft,
  CodeXml,
  Copy,
  FileDiff as FileDiffIcon,
  GitMerge,
  RefreshCw,
  Trash,
  TriangleAlert,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { landing, removing } from './Land.tsx';
import { nameOf } from './status.tsx';
import { ap, atComputer, cell, copyText, openInEditor, useEditorLabel } from './store.ts';

/** The agent whose changes this window shows. Null when the panes are in view. */
export const reviewing = cell<string | null>(null);

const KIND: Record<ChangedFile['kind'], { mark: string; word: string; ink: string }> = {
  added: { mark: 'A', word: 'New file', ink: 'text-success' },
  changed: { mark: 'M', word: 'Changed', ink: 'text-info' },
  deleted: { mark: 'D', word: 'Deleted', ink: 'text-error' },
  renamed: { mark: 'R', word: 'Moved', ink: 'text-info' },
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Counts({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="shrink-0 font-mono text-xs tabular-nums">
      <span className="text-success" title={`${added} added lines`}>
        +{added}
      </span>{' '}
      <span className="text-error" title={`${removed} removed lines`}>
        −{removed}
      </span>
    </span>
  );
}

// ---------- the lines

const ROW = 'grid min-w-max font-mono text-[12.5px] leading-[19px] whitespace-pre';
const NUM = 'select-none px-2 text-right ink-idle';
const tint = (k: DiffLine['kind'] | 'none') =>
  k === 'add' ? 'bg-success/15' : k === 'del' ? 'bg-error/15' : k === 'none' ? 'bg-base-200' : '';
const gutter = (k: DiffLine['kind'] | 'none') => (k === 'add' ? 'bg-success/25' : k === 'del' ? 'bg-error/25' : '');
const SIGN = { add: '+', del: '-', same: ' ' } as const;

function OneColumn({ d }: { d: FileDiff }) {
  return (
    <div className="min-w-max">
      {d.hunks.map((h) => (
        <div key={h.header}>
          <div className="bg-base-300 px-3 py-0.5 font-mono text-xs ink-idle">{h.header}</div>
          {h.lines.map((l, i) => (
            <div key={i} className={`${ROW} grid-cols-[3.5rem_3.5rem_1.25rem_1fr] ${tint(l.kind)}`} data-line={l.kind}>
              <span className={`${NUM} ${gutter(l.kind)}`}>{l.old ?? ''}</span>
              <span className={`${NUM} ${gutter(l.kind)}`}>{l.new ?? ''}</span>
              <span className={`select-none text-center ink-idle ${gutter(l.kind)}`}>{SIGN[l.kind]}</span>
              <span className="pr-4 select-text">{l.text}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

type Side = { n: number | null; text: string; kind: DiffLine['kind'] | 'none' };
/** Removed and added lines next to each other: the first removed with the first added, and so on. */
function pairs(lines: DiffLine[]): [Side, Side][] {
  const out: [Side, Side][] = [];
  const none: Side = { n: null, text: '', kind: 'none' };
  for (let i = 0; i < lines.length; ) {
    const l = lines[i]!;
    if (l.kind === 'same') {
      out.push([
        { n: l.old, text: l.text, kind: 'same' },
        { n: l.new, text: l.text, kind: 'same' },
      ]);
      i++;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (lines[i]?.kind === 'del') dels.push(lines[i++]!);
    while (lines[i]?.kind === 'add') adds.push(lines[i++]!);
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) {
      const d = dels[k];
      const a = adds[k];
      out.push([
        d ? { n: d.old, text: d.text, kind: 'del' } : none,
        a ? { n: a.new, text: a.text, kind: 'add' } : none,
      ]);
    }
  }
  return out;
}

function SideBySide({ d }: { d: FileDiff }) {
  const half = (s: Side) => (
    <span className={`grid grid-cols-[3.5rem_1.25rem_1fr] overflow-hidden ${tint(s.kind)}`}>
      <span className={`${NUM} ${gutter(s.kind)}`}>{s.n ?? ''}</span>
      <span className={`select-none text-center ink-idle ${gutter(s.kind)}`}>
        {s.kind === 'add' ? '+' : s.kind === 'del' ? '-' : ' '}
      </span>
      <span className="truncate pr-2 select-text" title={s.text.length > 80 ? s.text : undefined}>
        {s.text}
      </span>
    </span>
  );
  return (
    <div>
      {d.hunks.map((h) => (
        <div key={h.header}>
          <div className="bg-base-300 px-3 py-0.5 font-mono text-xs ink-idle">{h.header}</div>
          {pairs(h.lines).map(([l, r], i) => (
            <div
              key={i}
              className="grid grid-cols-2 divide-x divide-base-300 font-mono text-[12.5px] leading-[19px] whitespace-pre"
            >
              {half(l)}
              {half(r)}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

// ---------- the view

function FileView({ a, f, split }: { a: Agent; f: ChangedFile; split: boolean }) {
  const [d, setD] = useState<FileDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const editorLabel = useEditorLabel();
  useEffect(() => {
    let on = true;
    setD(null);
    setError(null);
    ap.call('review.file', { id: a.id, path: f.path }).then(
      (x) => on && setD(x),
      (e: Error) => on && setError(e.message),
    );
    return () => {
      on = false;
    };
  }, [a.id, f]);
  const firstLine = d?.hunks[0]?.lines.find((l) => l.kind !== 'same')?.new ?? d?.hunks[0]?.lines[0]?.new ?? null;
  const k = KIND[f.kind];
  let body: ReactNode;
  if (error) body = <p className="p-4 ink-failed">{error}</p>;
  else if (!d) body = <p className="p-4 ink-idle">Asking git…</p>;
  else if (f.binary || d.binary) body = <p className="p-4">This file is not text. It {k.word.toLowerCase()}.</p>;
  else if (d.tooBig) body = <p className="p-4">This change is too big to show here. Open the file in your editor.</p>;
  else if (d.hunks.length === 0) body = <p className="p-4 ink-idle">Only the file mode or the name changed.</p>;
  else body = split ? <SideBySide d={d} /> : <OneColumn d={d} />;
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label={`Changes in ${f.path}`}>
      <div className="flex shrink-0 items-center gap-2 border-b border-base-300 bg-base-200 px-3 py-1.5">
        <span className={`w-4 shrink-0 text-center font-mono text-xs font-bold ${k.ink}`} title={k.word}>
          {k.mark}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-sm font-semibold" title={f.path} data-file-head>
          {f.from ? `${f.from} → ` : ''}
          {f.path}
        </span>
        <Counts added={f.added} removed={f.removed} />
        {f.kind !== 'deleted' && atComputer && (
          <Button
            size="xs"
            variant="outline"
            color="neutral"
            onClick={() => openInEditor(a.id, { path: f.path, line: firstLine })}
          >
            <CodeXml className="size-3.5" aria-hidden />
            {editorLabel}
          </Button>
        )}
        <Button size="xs" variant="outline" color="neutral" onClick={() => void copyText(f.path)}>
          <Copy className="size-3.5" aria-hidden />
          Copy path
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto" data-diff>
        {body}
      </div>
    </section>
  );
}

function Overlaps({ data }: { data: ReviewData }) {
  if (data.overlaps.length === 0) return null;
  const names = [...new Map(data.overlaps.flatMap((o) => o.agents).map((x) => [x.id, x])).values()];
  return (
    <Alert color="warning" variant="soft" size="sm" className="mx-1 mt-3" data-overlaps>
      <TriangleAlert aria-hidden />
      <AlertContent>
        <AlertTitle>
          {data.overlaps.length === 1
            ? `Another agent changed ${data.overlaps[0]!.path.split('/').at(-1)}`
            : `Other agents changed ${data.overlaps.length} of these files`}
        </AlertTitle>
        <AlertDescription>
          {names.map((x) => `"${x.title}"${x.branch ? ` (${x.branch})` : ''}`).join(', ')} changed{' '}
          {data.overlaps.length === 1 ? 'it' : 'them'} too. Land one first. The other may then have a conflict.
        </AlertDescription>
      </AlertContent>
    </Alert>
  );
}

function ReviewOf({ s, a }: { s: AppState; a: Agent }) {
  const [data, setData] = useState<ReviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [split, setSplit] = useState(localStorage.getItem('reviewSplit') === '1');
  const box = useRef<HTMLDivElement>(null);
  const label = s.clis.find((c) => c.id === a.cli)?.label ?? a.cli;
  const load = useCallback(() => {
    ap.call('review.files', { id: a.id }).then(
      (r) => {
        setError(null);
        setData(r);
        setPick((p) => (p && r.files.some((f) => f.path === p) ? p : (r.files[0]?.path ?? null)));
      },
      (e: Error) => setError(e.message),
    );
  }, [a.id]);
  useEffect(load, [load]);
  // The keys belong to this view now, not to the terminal behind it.
  useEffect(() => box.current?.focus(), []);
  const close = () => reviewing.set(null);
  const f = data?.files.find((x) => x.path === pick) ?? null;
  const overlapping = new Set(data?.overlaps.map((o) => o.path));
  const total = data?.files.reduce((t, x) => ({ added: t.added + x.added, removed: t.removed + x.removed }), {
    added: 0,
    removed: 0,
  });
  const base = data && (data.base === 'HEAD' ? 'the last commit' : data.base);
  const own = a.worktree;

  return (
    <section
      ref={box}
      tabIndex={-1}
      aria-label="Review changes"
      data-review={a.id}
      className="absolute inset-0 z-20 flex flex-col bg-base-100 outline-none"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        }
      }}
    >
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-base-300 bg-base-200 px-2">
        <Button variant="ghost" color="neutral" size="sm" shape="square" aria-label="Back to the panes" onClick={close}>
          <ArrowLeft className="size-4" />
        </Button>
        <h2 className="min-w-0 shrink truncate text-base font-bold">{nameOf(a, label) ?? label}</h2>
        <span className="min-w-0 flex-1 truncate text-sm ink-idle" data-review-sum>
          {[label, a.branch, base && `compared with ${base}`].filter(Boolean).join(' · ')}
          {data && total && (
            <>
              {' · '}
              {plural(data.files.length, 'file')} <Counts {...total} />
            </>
          )}
        </span>
        <ToggleGroup
          size="sm"
          value={[split ? 'split' : 'one']}
          onValueChange={(v: string[]) => {
            if (!v[0]) return;
            setSplit(v[0] === 'split');
            localStorage.setItem('reviewSplit', v[0] === 'split' ? '1' : '0');
          }}
          aria-label="How to show the lines"
        >
          <ToggleGroupItem value="one">One column</ToggleGroupItem>
          <ToggleGroupItem value="split">Side by side</ToggleGroupItem>
        </ToggleGroup>
        <Button
          variant="ghost"
          color="neutral"
          size="sm"
          shape="square"
          aria-label="Read again"
          title="Read again"
          onClick={load}
        >
          <RefreshCw className="size-4" />
        </Button>
        {own && atComputer && (
          <>
            <Button size="sm" variant="outline" color="neutral" onClick={() => removing.set({ folder: own.folder })}>
              <Trash className="size-4" aria-hidden />
              Discard…
            </Button>
            <Button size="sm" color="primary" onClick={() => landing.set(a.id)}>
              <GitMerge className="size-4" aria-hidden />
              Land on {own.base}…
            </Button>
          </>
        )}
      </div>
      {error && !data ? (
        <div className="grid flex-1 place-items-center p-6">
          <EmptyState icon={<FileDiffIcon className="size-10" />} title="Git could not tell" description={error} />
        </div>
      ) : !data ? (
        <p className="p-6 ink-idle">Asking git…</p>
      ) : data.files.length === 0 ? (
        <div className="grid flex-1 place-items-center">
          <EmptyState
            icon={<FileDiffIcon className="size-10" />}
            title="No changes yet"
            description={`Nothing differs from ${base}.`}
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <nav
            aria-label="Changed files"
            className="flex w-80 shrink-0 flex-col overflow-x-hidden overflow-y-auto border-r border-base-300 bg-base-200 p-2"
          >
            <h3 className="mx-2 mt-1 mb-2 text-xs font-bold ink-idle">CHANGED FILES</h3>
            <ul>
              {data.files.map((x) => {
                const k = KIND[x.kind];
                const name = x.path.split('/').at(-1);
                const dir = x.path.slice(0, x.path.length - (name?.length ?? 0));
                return (
                  <li key={x.path}>
                    <button
                      type="button"
                      data-changed={x.path}
                      aria-current={x.path === pick}
                      className={`flex w-full items-center gap-2 rounded-field px-2 py-1.5 text-left text-sm hover:bg-base-300 ${
                        x.path === pick ? 'bg-base-300 font-bold' : ''
                      }`}
                      title={`${k.word}: ${x.path}`}
                      onClick={() => setPick(x.path)}
                    >
                      <span className={`w-4 shrink-0 text-center font-mono text-xs font-bold ${k.ink}`}>
                        {k.mark}
                        <span className="sr-only"> {k.word}</span>
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        {name}
                        {dir && <span className="ml-1.5 text-xs font-normal ink-idle">{dir.replace(/\/$/, '')}</span>}
                      </span>
                      {overlapping.has(x.path) && (
                        <TriangleAlert
                          className="size-3.5 shrink-0 ink-attention"
                          aria-label="Another agent changed it too"
                        />
                      )}
                      <Counts added={x.added} removed={x.removed} />
                    </button>
                  </li>
                );
              })}
            </ul>
            <Overlaps data={data} />
            <p className="mx-2 mt-3 text-xs ink-idle">
              Read only. Commits and changes that are not committed, compared with {base}.
            </p>
          </nav>
          {f && <FileView key={`${f.path} ${f.added} ${f.removed}`} a={a} f={f} split={split} />}
        </div>
      )}
    </section>
  );
}

/** Covers the panes of the window while it is open. The terminals go on behind it. */
export function Review({ s }: { s: AppState }) {
  const id = reviewing.use();
  const a = s.agents.find((x) => x.id === id);
  useEffect(() => {
    if (id && !a) reviewing.set(null);
  }, [id, a]);
  return a ? <ReviewOf key={a.id} s={s} a={a} /> : null;
}
