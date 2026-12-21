/** Which time the user wants to see, and how it is cut into bars. */
import type { CliId, TokenCount, UsageReport, UsageStep } from '@agenticpane/protocol';

export type Period =
  | { kind: 'hours' | 'days'; n: number }
  /** Whole days, such as 2026-12-01. The last day counts too. */
  | { kind: 'dates'; from: string; to: string }
  | { kind: 'month' }
  | { kind: 'total' };

export interface UsagePrefs {
  periods: { period: Period; on: boolean }[];
  /** The one that the usage window shows, as `idOf` writes it. */
  picked: string;
  hidden: CliId[];
  /** `fresh` leaves out the text that a model read again. */
  count: 'all' | 'fresh';
  /** What the bar at the bottom shows: a period, the plan limits, or no numbers. */
  bar: string;
  inPanes: boolean;
}

export const idOf = (p: Period) =>
  p.kind === 'dates' ? `${p.from}/${p.to}` : 'n' in p ? `${p.n}${p.kind[0]}` : p.kind;

const start = (period: Period, on = true) => ({ period, on });
export const USAGE_START: UsagePrefs = {
  periods: [
    start({ kind: 'hours', n: 5 }),
    start({ kind: 'days', n: 1 }),
    start({ kind: 'days', n: 5 }),
    start({ kind: 'days', n: 7 }, false),
    start({ kind: 'days', n: 30 }),
    start({ kind: 'month' }, false),
    start({ kind: 'total' }),
  ],
  picked: '5d',
  hidden: [],
  count: 'all',
  bar: '5d',
  inPanes: true,
};
/** The user can turn these off, but not remove them. */
export const isBuiltIn = (p: Period) => USAGE_START.periods.some((x) => idOf(x.period) === idOf(p));

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const midnight = (at: number, plusDays = 0) => {
  const d = new Date(at);
  // Not "plus 24 hours": the clock change makes a day of 23 or 25 hours.
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + plusDays).getTime();
};
export const dayText = (d: Date) =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
export const dayOf = (text: string) => {
  const [y, m, d] = text.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
};

export interface Range {
  from: number | null;
  to: number | null;
  step: UsageStep;
}
/** "5 days" is today and the 4 days before it. "5 hours" is the last 5 hours. */
export function rangeOf(p: Period, now: number, since: number | null = null): Range {
  const stepFor = (from: number, to: number): UsageStep =>
    to - from <= 2 * DAY ? 'hour' : to - from <= 45 * DAY ? 'day' : 'week';
  switch (p.kind) {
    case 'hours':
      return { from: now - p.n * HOUR, to: null, step: stepFor(now - p.n * HOUR, now) };
    case 'days': {
      const from = midnight(now, 1 - p.n);
      return { from, to: null, step: stepFor(from, now) };
    }
    case 'month': {
      const d = new Date(now);
      const from = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
      return { from, to: null, step: stepFor(from, now) };
    }
    case 'dates': {
      const from = dayOf(p.from).getTime();
      const to = midnight(dayOf(p.to).getTime(), 1);
      return { from, to, step: stepFor(from, to) };
    }
    case 'total':
      return { from: null, to: null, step: stepFor(since ?? now, now) };
  }
}

const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const dayYear = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
export function nameOf(p: Period): string {
  switch (p.kind) {
    case 'hours':
      return p.n === 1 ? '1 hour' : `${p.n} hours`;
    case 'days':
      return p.n === 1 ? 'Today' : `${p.n} days`;
    case 'month':
      return 'This month';
    case 'total':
      return 'Total';
    case 'dates': {
      const [from, to] = [dayOf(p.from), dayOf(p.to)];
      const f =
        from.getFullYear() === new Date().getFullYear() && to.getFullYear() === from.getFullYear() ? day : dayYear;
      return p.from === p.to ? f.format(from) : f.formatRange(from, to);
    }
  }
}

export interface Bar {
  at: number;
  /** For the axis. */
  tick: string;
  name: string;
  tokens: Partial<Record<CliId, TokenCount>>;
}
/** One bar for each hour, day or week, also for those with nothing in them. */
export function barsOf(r: Range, report: UsageReport, now: number): Bar[] {
  const first = r.from ?? report.buckets[0]?.at;
  if (first === undefined) return [];
  const last = Math.min(r.to ?? now, now);
  const has = new Map(report.buckets.map((b) => [b.at, b.tokens]));
  const out: Bar[] = [];
  let at = new Date(first).setMinutes(0, 0, 0);
  if (r.step !== 'hour') at = midnight(at);
  if (r.step === 'week') at = midnight(at, -((new Date(at).getDay() + 6) % 7));
  while (at <= last && out.length < 2000 && (r.to === null || at < r.to)) {
    const d = new Date(at);
    const tick = r.step === 'hour' ? `${d.getHours()}:00` : day.format(d);
    const name =
      r.step === 'hour' ? `${day.format(d)}, ${tick}` : r.step === 'week' ? `Week of ${dayYear.format(d)}` : tick;
    out.push({ at, tick, name, tokens: has.get(at) ?? {} });
    at = r.step === 'hour' ? at + HOUR : midnight(at, r.step === 'week' ? 7 : 1);
  }
  return out;
}

export const amount = (t: TokenCount | undefined, count: UsagePrefs['count']) =>
  t ? t.fresh + (count === 'all' ? t.cached : 0) : 0;

/** 1,234, 12K, 3.4M, 21.0B */
export function short(n: number): string {
  for (const [size, sign] of [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ] as const) {
    // 999,960 must be 1.0M and not 1000K.
    if (n < size * 0.9995) continue;
    if (sign === 'K' && n < 10_000) break;
    const v = n / size;
    return `${v < 99.95 && sign !== 'K' ? v.toFixed(1) : Math.round(v)}${sign}`;
  }
  return n.toLocaleString('en');
}

/** A round number for the top of the chart. Half of it is round too. */
export function topOf(max: number): number {
  if (max <= 0) return 2;
  const size = 10 ** Math.floor(Math.log10(max / 2));
  return 2 * ([1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10].find((m) => m * size * 2 >= max) ?? 10) * size;
}

export function limitName(minutes: number): string {
  if (minutes % 1440 === 0) return `${minutes / 1440}-day limit`;
  return minutes % 60 === 0 ? `${minutes / 60}-hour limit` : `${minutes}-minute limit`;
}
