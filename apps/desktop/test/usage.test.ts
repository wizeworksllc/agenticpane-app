import type { UsageReport } from '@agenticpane/protocol';
import { expect, it } from 'vitest';
import { barsOf, dayOf, dayText, limitName, rangeOf, short, topOf } from '../src/shared/usage.ts';

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const now = at(2026, 12, 21, 15, 20);
const report = (buckets: UsageReport['buckets'] = []): UsageReport => ({
  since: null,
  buckets,
  limits: [],
  credits: null,
  reading: null,
});

it('knows what a period means', () => {
  expect(rangeOf({ kind: 'hours', n: 5 }, now)).toEqual({ from: at(2026, 12, 21, 10, 20), to: null, step: 'hour' });
  expect(rangeOf({ kind: 'days', n: 1 }, now)).toEqual({ from: at(2026, 12, 21), to: null, step: 'hour' });
  expect(rangeOf({ kind: 'days', n: 5 }, now)).toEqual({ from: at(2026, 12, 17), to: null, step: 'day' });
  expect(rangeOf({ kind: 'month' }, now)).toEqual({ from: at(2026, 12, 1), to: null, step: 'day' });
  // The last day counts too.
  expect(rangeOf({ kind: 'dates', from: '2026-11-30', to: '2026-12-02' }, now)).toEqual({
    from: at(2026, 11, 30),
    to: at(2026, 12, 3),
    step: 'day',
  });
  expect(rangeOf({ kind: 'total' }, now, at(2025, 9, 20)).step).toBe('week');
});

it('makes a bar for each day, also when nothing happened, and when the clock changes', () => {
  const tokens = { claude: { fresh: 1, cached: 2 } };
  const five = barsOf(rangeOf({ kind: 'days', n: 5 }, now), report([{ at: at(2026, 12, 18), tokens }]), now);
  expect(five.map((b) => dayText(new Date(b.at)))).toEqual([
    '2026-12-17',
    '2026-12-18',
    '2026-12-19',
    '2026-12-20',
    '2026-12-21',
  ]);
  expect(five[1]!.tokens).toEqual(tokens);
  for (const [from, to, n] of [
    ['2026-03-01', '2026-03-31', 31],
    ['2026-10-20', '2026-11-05', 17],
  ] as const) {
    const bars = barsOf(rangeOf({ kind: 'dates', from, to }, now), report(), now);
    expect(bars).toHaveLength(n);
    expect(bars.every((b) => new Date(b.at).getHours() === 0)).toBe(true);
  }
  // No bars for the future.
  expect(barsOf(rangeOf({ kind: 'dates', from: '2026-12-20', to: '2026-12-31' }, now), report(), now)).toHaveLength(2);
  // Weeks begin on Monday, as in the counter.
  const weeks = barsOf(rangeOf({ kind: 'dates', from: '2026-09-02', to: '2026-12-20' }, now), report(), now);
  expect(dayText(new Date(weeks[0]!.at))).toBe('2026-08-31');
});

it('writes numbers short', () => {
  const all = [0, 950, 1234, 12_345, 999_400, 999_960, 3_440_000, 99_960_000, 222_422_331, 21_360_588_290].map(short);
  expect(all).toEqual(['0', '950', '1,234', '12K', '999K', '1.0M', '3.4M', '100M', '222M', '21.4B']);
  expect([0, 7, 1000, 3_700_000, 4_100_000].map(topOf)).toEqual([2, 8, 1000, 4_000_000, 5_000_000]);
  expect([300, 10080, 90].map(limitName)).toEqual(['5-hour limit', '7-day limit', '90-minute limit']);
  expect(dayText(dayOf('2026-02-03'))).toBe('2026-02-03');
});
