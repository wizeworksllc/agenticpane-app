/** The changed lines of a file, in one column. The review of the desktop app and the grid of the web app both show them. */
import type { ChangedFile, DiffLine, FileDiff } from '@agenticpane/protocol';

export const KIND: Record<ChangedFile['kind'], { mark: string; word: string; ink: string }> = {
  added: { mark: 'A', word: 'New file', ink: 'text-success' },
  changed: { mark: 'M', word: 'Changed', ink: 'text-info' },
  deleted: { mark: 'D', word: 'Deleted', ink: 'text-error' },
  renamed: { mark: 'R', word: 'Moved', ink: 'text-info' },
};
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function Counts({ added, removed }: { added: number; removed: number }) {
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

export const ROW = 'grid min-w-max font-mono text-[12.5px] leading-[19px] whitespace-pre';
export const NUM = 'select-none px-2 text-right ink-idle';
export const tint = (k: DiffLine['kind'] | 'none') =>
  k === 'add' ? 'bg-success/15' : k === 'del' ? 'bg-error/15' : k === 'none' ? 'bg-base-200' : '';
export const gutter = (k: DiffLine['kind'] | 'none') =>
  k === 'add' ? 'bg-success/25' : k === 'del' ? 'bg-error/25' : '';
const SIGN = { add: '+', del: '-', same: ' ' } as const;

export function OneColumn({ d }: { d: FileDiff }) {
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
