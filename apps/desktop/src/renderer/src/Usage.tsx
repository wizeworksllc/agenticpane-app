/** How many tokens the agents used: the numbers in the status bar, the window with the chart, and the choices. */
import type { CliId, TokenCount, UsageReport } from '@agenticpane/protocol';
import {
  Button,
  Checkbox,
  DateRangePicker,
  Meter,
  NativeSelect,
  NumberField,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
  RadioGroup,
  RadioOption,
  ToggleGroup,
  ToggleGroupItem,
} from '@wizeworks/silicaui-react';
import { ChartColumn, Settings, X } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import {
  amount,
  type Bar,
  barsOf,
  dayText,
  idOf,
  isBuiltIn,
  limitName,
  nameOf,
  type Period,
  rangeOf,
  short,
  topOf,
  USAGE_START,
  type UsagePrefs,
} from '../../shared/usage.ts';
import { ap, cell, linkUp, prefs, setPrefs, settingsAt, state } from './store.ts';

// ---------- the numbers

/** Goes up when there are new numbers, and each minute, because "the last 5 hours" moves. */
const fresh = cell(0);
const again = () => fresh.set(fresh.get() + 1);
ap.on('daemon', (m) => m.ev === 'usage' && again());
linkUp.watch(again);
setInterval(again, 60_000);

/** Any problem here is no reason to stop the user. The old numbers stay. */
function useFresh<T>(load: () => Promise<T>, key: string): T | null {
  const [value, setValue] = useState<{ key: string; v: T } | null>(null);
  const n = fresh.use();
  useEffect(() => {
    let wanted = true;
    load().then(
      (v) => wanted && setValue({ key, v }),
      () => {},
    );
    return () => {
      wanted = false;
    };
  }, [key, n]);
  return value?.key === key ? value.v : null;
}

/** The time is part of the answer, so that the bars and the numbers are from the same moment. */
async function load(period: Period) {
  const now = Date.now();
  let r = rangeOf(period, now);
  let report = await ap.call('usage.read', r);
  if (period.kind === 'total' && report.since !== null) {
    const better = rangeOf(period, now, report.since);
    if (better.step !== r.step) report = await ap.call('usage.read', better);
    r = better;
  }
  return { report, bars: barsOf(r, report, now), step: r.step };
}
const useReport = (period: Period) => useFresh(() => load(period), idOf(period));

const setUsage = (p: Partial<UsagePrefs>) => setPrefs({ usage: { ...prefs.get().usage, ...p } });
const periodOf = (u: UsagePrefs, id: string): Period =>
  (u.periods.find((p) => idOf(p.period) === id) ?? u.periods.find((p) => p.on) ?? USAGE_START.periods[0]!).period;

const TOOLS: CliId[] = ['claude', 'codex', 'copilot'];
interface Tool {
  id: CliId;
  name: string;
}
function useTools(report?: UsageReport): Tool[] {
  const { hidden } = prefs.use().usage;
  const clis = state.use()?.clis ?? [];
  // A tool that is not on this computer shows only when it has numbers from before.
  const has = (id: CliId) => clis.some((c) => c.id === id && c.found) || report?.buckets.some((b) => b.tokens[id]);
  return TOOLS.filter((id) => !hidden.includes(id) && has(id)).map((id) => ({
    id,
    name: clis.find((c) => c.id === id)?.label ?? id,
  }));
}
const sum = (bars: Bar[], id: CliId, count: UsagePrefs['count']) =>
  bars.reduce((n, b) => n + amount(b.tokens[id], count), 0);

const Mark = ({ id }: { id: CliId }) => (
  <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: `var(--tool-${id})` }} />
);

// ---------- in a pane

const useAgentTokens = () => useFresh(() => ap.call('usage.agents', {}), 'agents');
export const agentTokens = cell<Record<string, TokenCount>>({});
/** One question for all panes of the window. */
export function KeepAgentTokens() {
  const all = useAgentTokens();
  useEffect(() => {
    if (all) agentTokens.set(all);
  }, [all]);
  return null;
}
export function PaneTokens({ id }: { id: string }) {
  const { inPanes, count } = prefs.use().usage;
  const n = amount(agentTokens.use()[id], count);
  if (!inPanes || n === 0) return null;
  return (
    <span className="hidden shrink-0 text-sm tabular-nums ink-idle @lg:inline" title="Tokens in this conversation">
      {short(n)}
      <span className="hidden @xl:inline"> tokens</span>
    </span>
  );
}

// ---------- the chart

const W = 562;
const H = 150;
const LEFT = 44;
const BOTTOM = 20;
const TOP = 8;
function Chart({ bars, tools, count }: { bars: Bar[]; tools: Tool[]; count: UsagePrefs['count'] }) {
  const [on, setOn] = useState<number | null>(null);
  const total = (b: Bar) => tools.reduce((n, t) => n + amount(b.tokens[t.id], count), 0);
  const top = topOf(Math.max(0, ...bars.map(total)));
  const y = (v: number) => H - BOTTOM - (v / top) * (H - BOTTOM - TOP);
  const band = (W - LEFT) / Math.max(1, bars.length);
  const width = Math.min(24, Math.max(2, band - 4));
  const every = Math.ceil(bars.length / 7);
  const now = on === null ? undefined : bars[on];
  const middle = (i: number) => LEFT + band * (i + 0.5);

  return (
    <div className="relative mt-2">
      {/* biome-ignore lint/a11y/useSemanticElements: a drawing cannot be a fieldset */}
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="group" aria-label="Tokens over time">
        {[0, top / 2, top].map((v) => (
          <g key={v}>
            <line x1={LEFT} x2={W} y1={y(v)} y2={y(v)} className="stroke-base-content/20" />
            <text x={LEFT - 6} y={y(v) + 4} textAnchor="end" className="fill-current text-xs ink-idle">
              {short(v)}
            </text>
          </g>
        ))}
        {bars.map((b, i) => {
          const x = middle(i) - width / 2;
          const parts = tools.map((t) => ({ id: t.id, v: amount(b.tokens[t.id], count) })).filter((p) => p.v > 0);
          let below = 0;
          const words = parts.map((p) => `${tools.find((t) => t.id === p.id)!.name} ${short(p.v)}`).join(', ');
          return (
            // biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: the keyboard can read each bar, as the mouse can
            <g
              key={b.at}
              role="img"
              tabIndex={0}
              aria-label={`${b.name}: ${words || 'nothing'}`}
              className={`outline-none ${on === i ? 'brightness-125' : ''}`}
              onPointerEnter={() => setOn(i)}
              onPointerLeave={() => setOn(null)}
              onFocus={() => setOn(i)}
              onBlur={() => setOn(null)}
            >
              <rect x={LEFT + band * i} y={TOP} width={band} height={H - BOTTOM - TOP} fill="transparent" />
              {parts.map((p, k) => {
                // A gap of 2 between two parts. A very small part still shows as a line.
                const y0 = y(below) - (below > 0 ? 2 : 0);
                below += p.v;
                const y1 = Math.min(y(below), y0 - 1);
                const r = k === parts.length - 1 ? Math.min(4, y0 - y1, width / 2) : 0;
                const d = `M${x} ${y0}V${y1 + r}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}V${y0}z`;
                return <path key={p.id} d={d} style={{ fill: `var(--tool-${p.id})` }} />;
              })}
            </g>
          );
        })}
        {bars.map(
          (b, i) =>
            i % every === 0 && (
              <text key={b.at} x={middle(i)} y={H - 4} textAnchor="middle" className="fill-current text-xs ink-idle">
                {b.tick}
              </text>
            ),
        )}
      </svg>
      {now && (
        <div
          className="pointer-events-none absolute bottom-full z-10 -translate-x-1/2 rounded-field border border-base-300 bg-base-100 px-3 py-2 text-xs whitespace-nowrap shadow-lg"
          style={{ left: `${Math.max(16, Math.min(84, (middle(on!) / W) * 100))}%` }}
        >
          <strong>{now.name}</strong>
          {tools.map((t) => (
            <span key={t.id} className="flex items-center gap-2">
              <span aria-hidden className="h-0.5 w-3" style={{ background: `var(--tool-${t.id})` }} />
              <strong className="tabular-nums">{short(amount(now.tokens[t.id], count))}</strong>
              <span className="ink-idle">{t.name}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function Rows({
  bars,
  tools,
  count,
  first,
}: {
  bars: Bar[];
  tools: Tool[];
  count: UsagePrefs['count'];
  first: string;
}) {
  return (
    <div className="mt-2 max-h-[150px] overflow-y-auto">
      <table className="w-full text-xs tabular-nums [&_td]:py-1 [&_td]:text-right [&_th]:py-1 [&_th]:text-right">
        <thead className="sticky top-0 bg-base-200">
          <tr>
            <th className="text-left!">{first}</th>
            {tools.map((t) => (
              <th key={t.id}>{t.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...bars].reverse().map((b) => (
            <tr key={b.at} className="border-t border-base-300">
              <td className="text-left!">{b.name}</td>
              {tools.map((t) => (
                <td key={t.id}>{amount(b.tokens[t.id], count).toLocaleString('en')}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------- the window

const resetText = (at: number | null) => {
  if (at === null) return undefined;
  const d = new Date(at);
  return `Starts again ${d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
};
const STEP_WORD = { hour: 'Hour', day: 'Day', week: 'Week' };

function Numbers({ onSettings }: { onSettings: () => void }) {
  const u = prefs.use().usage;
  const [table, setTable] = useState(false);
  const period = periodOf(u, u.picked);
  const got = useReport(period);
  const tools = useTools(got?.report);
  const { report, bars = [], step = 'day' } = got ?? {};
  const per = tools.map((t) => ({ ...t, n: sum(bars, t.id, u.count) }));
  const total = per.reduce((n, t) => n + t.n, 0);

  return (
    <>
      <div className="flex items-center gap-2">
        <PopoverTitle className="mr-auto text-lg font-bold">Usage</PopoverTitle>
        <Button size="sm" variant="ghost" color="neutral" onClick={onSettings}>
          <Settings className="size-4" aria-hidden />
          Usage settings
        </Button>
      </div>
      <ToggleGroup
        size="sm"
        className="mt-3 flex-wrap"
        aria-label="Period"
        value={[idOf(period)]}
        onValueChange={(v: string[]) => v[0] && setUsage({ picked: v[0] })}
      >
        {u.periods
          .filter((p) => p.on)
          .map(({ period: p }) => (
            <ToggleGroupItem key={idOf(p)} value={idOf(p)}>
              {nameOf(p)}
            </ToggleGroupItem>
          ))}
      </ToggleGroup>
      <p className="mt-3 flex items-baseline gap-2" data-total={got ? total : undefined}>
        <strong className="text-5xl font-bold tracking-tight">{got ? short(total) : '…'}</strong>
        <span className="text-sm ink-idle">
          {u.count === 'all' ? 'tokens' : 'new tokens'}
          {period.kind === 'total' && report?.since && ` since ${new Date(report.since).toLocaleDateString()}`}
        </span>
      </p>
      {report?.reading != null && (
        <p className="mt-1 text-sm" role="status">
          Reading your older conversations: {report.reading}%. The numbers still go up.
        </p>
      )}
      <ul className="mt-3 divide-y divide-base-300 border-y border-base-300">
        {per.map((t) => (
          <li key={t.id} className="flex min-h-11 items-center gap-3 py-2">
            <Mark id={t.id} />
            <strong className="w-28 shrink-0">{t.name}</strong>
            <strong className="w-16 shrink-0 text-right tabular-nums" title={t.n.toLocaleString('en')}>
              {short(t.n)}
            </strong>
            <span className="min-w-0 flex-1 space-y-1 pl-3 text-xs">
              {report?.limits
                .filter((l) => l.cli === t.id)
                .map((l) => (
                  <span key={l.minutes} className="flex items-center gap-2" title={resetText(l.resetsAt)}>
                    <span className="w-20 shrink-0 ink-idle">{limitName(l.minutes)}</span>
                    <Meter
                      className="flex-1"
                      size="xs"
                      value={l.percent}
                      color={l.percent >= 80 ? 'warning' : 'neutral'}
                      aria-label={`${t.name}, ${limitName(l.minutes)}`}
                    />
                    <strong className="w-9 text-right tabular-nums">{Math.round(l.percent)}%</strong>
                  </span>
                ))}
              {t.id === 'copilot' && report?.credits != null && (
                <span className="ink-idle">{report.credits.toFixed(1)} AI credits this month</span>
              )}
            </span>
          </li>
        ))}
        {got && per.length === 0 && <li className="py-3 text-sm ink-idle">No tool to show.</li>}
      </ul>
      <div className="mt-3 flex items-center gap-4 text-xs ink-idle">
        {tools.map((t) => (
          <span key={t.id} className="flex items-center gap-1.5">
            <Mark id={t.id} />
            {t.name}
          </span>
        ))}
        <span className="ml-auto">Each {STEP_WORD[step].toLowerCase()}</span>
        <Button size="xs" variant="ghost" color="neutral" onClick={() => setTable(!table)}>
          {table ? 'Show the chart' : 'Show a table'}
        </Button>
      </div>
      {table ? (
        <Rows bars={bars} tools={tools} count={u.count} first={STEP_WORD[step]} />
      ) : (
        <Chart bars={bars} tools={tools} count={u.count} />
      )}
    </>
  );
}

const Row = ({ name, children }: { name: string; children: ReactNode }) => (
  <fieldset className="flex gap-4 border-t border-base-300 py-4 first-of-type:border-t-0 first-of-type:pt-0">
    <legend className="float-left w-28 shrink-0 font-semibold">{name}</legend>
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-5 gap-y-2 text-sm">{children}</div>
  </fieldset>
);

/** What the token number in the status bar is. */
export function UsageBarChoice() {
  const u = prefs.use().usage;
  return (
    <NativeSelect
      size="sm"
      className="w-56"
      aria-label="The token number shows"
      value={u.bar}
      onChange={(e) => setUsage({ bar: e.target.value })}
    >
      {u.periods
        .filter((p) => p.on || idOf(p.period) === u.bar)
        .map(({ period }) => (
          <option key={idOf(period)} value={idOf(period)}>
            Tokens: {nameOf(period)}
          </option>
        ))}
      <option value="limit">Plan limit in %</option>
      <option value="none">No numbers</option>
    </NativeSelect>
  );
}

/** The choices for token usage. They are in the settings window, with all other choices. */
export function UsageSettings() {
  const u = prefs.use().usage;
  const clis = state.use()?.clis ?? [];
  const [n, setN] = useState<number | null>(14);
  const [unit, setUnit] = useState<'hours' | 'days'>('days');
  const shown = u.periods.filter((p) => p.on);

  const add = (period: Period) => {
    const id = idOf(period);
    const others = u.periods.filter((p) => idOf(p.period) !== id);
    const old = u.periods.find((p) => idOf(p.period) === id);
    const periods = old
      ? u.periods.map((p) => (p === old ? { ...p, on: true } : p))
      : [...others, { period, on: true }];
    setUsage({ periods, picked: id });
  };
  const change = (id: string, on: boolean | 'remove') => {
    const periods =
      on === 'remove'
        ? u.periods.filter((p) => idOf(p.period) !== id)
        : u.periods.map((p) => (idOf(p.period) === id ? { ...p, on } : p));
    // One must stay, or there is nothing to look at.
    if (!periods.some((p) => p.on)) return;
    const bar = on === 'remove' && u.bar === id ? idOf(periods.find((p) => p.on)!.period) : u.bar;
    setUsage({ periods, bar });
  };

  return (
    <>
      <Row name="Periods">
        {u.periods.map(({ period, on }) => {
          const id = idOf(period);
          return (
            <span key={id} className="flex items-center gap-1">
              <Checkbox
                size="sm"
                color="primary"
                checked={on}
                disabled={on && shown.length === 1}
                onChange={(e) => change(id, e.target.checked)}
              >
                {nameOf(period)}
              </Checkbox>
              {!isBuiltIn(period) && (
                <Button
                  size="xs"
                  shape="square"
                  variant="ghost"
                  color="neutral"
                  aria-label={`Remove ${nameOf(period)}`}
                  onClick={() => change(id, 'remove')}
                >
                  <X className="size-3.5" />
                </Button>
              )}
            </span>
          );
        })}
        <span className="flex w-full items-center gap-2">
          <span className="w-20">The last</span>
          <NumberField
            className="w-32"
            label="How many"
            min={1}
            max={999}
            value={n}
            onValueChange={(v: number | null) => setN(v)}
          />
          <NativeSelect
            size="sm"
            className="w-24"
            aria-label="Hours or days"
            value={unit}
            onChange={(e) => setUnit(e.target.value as 'hours' | 'days')}
          >
            <option value="hours">hours</option>
            <option value="days">days</option>
          </NativeSelect>
          <Button size="sm" variant="outline" color="neutral" disabled={!n} onClick={() => add({ kind: unit, n: n! })}>
            Add
          </Button>
        </span>
        <span className="flex w-full items-center gap-2">
          <span className="w-20">From – to</span>
          <DateRangePicker
            size="sm"
            className="w-64"
            side="top"
            numberOfMonths={1}
            placeholder="Pick two dates"
            aria-label="From and to"
            max={new Date()}
            onValueChange={(r) => {
              if (r.start && r.end) add({ kind: 'dates', from: dayText(r.start), to: dayText(r.end) });
            }}
          />
        </span>
      </Row>
      <Row name="Tools">
        {TOOLS.map((id) => (
          <Checkbox
            key={id}
            size="sm"
            color="primary"
            checked={!u.hidden.includes(id)}
            onChange={(e) =>
              setUsage({ hidden: e.target.checked ? u.hidden.filter((h) => h !== id) : [...u.hidden, id] })
            }
          >
            {clis.find((c) => c.id === id)?.label ?? id}
          </Checkbox>
        ))}
      </Row>
      <Row name="Count">
        <RadioGroup
          orientation="horizontal"
          size="sm"
          color="primary"
          value={u.count}
          onValueChange={(v) => setUsage({ count: v as UsagePrefs['count'] })}
        >
          <RadioOption value="all">All tokens</RadioOption>
          <RadioOption value="fresh">New tokens only</RadioOption>
        </RadioGroup>
        <p className="text-xs ink-idle">
          An agent reads the old text of a chat again and again. "New tokens only" leaves that out, so the number is
          much smaller.
        </p>
      </Row>
      <Row name="Panes">
        <Checkbox
          size="sm"
          color="primary"
          checked={u.inPanes}
          onChange={(e) => setUsage({ inPanes: e.target.checked })}
        >
          Show the tokens of each chat in its pane
        </Checkbox>
      </Row>
    </>
  );
}

function BarNumbers() {
  const u = prefs.use().usage;
  const isPeriod = u.bar !== 'limit' && u.bar !== 'none';
  const period = periodOf(u, u.bar);
  const got = useReport(isPeriod ? period : { kind: 'hours', n: 1 });
  const tools = useTools(got?.report);
  if (u.bar === 'none') return 'Usage';
  const values = tools.flatMap((t) => {
    if (isPeriod) return [{ ...t, text: got ? short(sum(got.bars, t.id, u.count)) : '…' }];
    const used = got?.report.limits.filter((l) => l.cli === t.id).map((l) => l.percent) ?? [];
    return used.length ? [{ ...t, text: `${Math.round(Math.max(...used))}%` }] : [];
  });
  if (values.length === 0) return 'Usage';
  return (
    <>
      <span className="ink-idle">{isPeriod ? nameOf(period) : 'Limit'}</span>
      {values.map((t) => (
        <span key={t.id} className="flex items-center gap-1.5" title={t.name}>
          <Mark id={t.id} />
          <span className="hidden @5xl:inline">{t.name}</span>
          <span className="tabular-nums">{t.text}</span>
        </span>
      ))}
    </>
  );
}

export function UsageButton() {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger>
        <button
          type="button"
          data-usage
          aria-label="Token usage"
          className="flex h-full shrink-0 items-center gap-3 px-2 hover:bg-base-300 aria-expanded:bg-base-300"
        >
          <ChartColumn className="size-3.5" aria-hidden />
          <BarNumbers />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        className="max-h-[calc(100vh-60px)] w-[600px] max-w-none overflow-y-auto p-4"
        data-usage-window
      >
        <Numbers
          onSettings={() => {
            setOpen(false);
            settingsAt.set('usage');
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
