import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { UsageReport } from '@agenticpane/protocol';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { runtimeHere } from '../src/index.ts';
import { Usage } from '../src/usage.ts';

let root: string;
let usage: Usage;
let changes = 0;
const old = { ...process.env };
const whole = { from: null, to: null, step: 'day' } as const;
const put = (file: string, rows: unknown[], end = '\n') => {
  const at = path.join(root, file);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.appendFileSync(at, rows.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + end);
};
const until = async <T>(f: () => Promise<T | false | null | undefined>, what: string) => {
  for (const end = Date.now() + 8000; Date.now() < end; await new Promise((r) => setTimeout(r, 30))) {
    usage.look(0);
    const v = await f();
    if (v) return v;
  }
  throw new Error(`never happened: ${what}`);
};
const sums = (r: UsageReport) => {
  const out: Record<string, [number, number]> = {};
  for (const b of r.buckets)
    for (const [cli, t] of Object.entries(b.tokens)) {
      out[cli] ??= [0, 0];
      out[cli][0] += t.fresh;
      out[cli][1] += t.cached;
    }
  return out;
};
const becomes = (want: Record<string, [number, number]>) =>
  until(async () => {
    const r = await usage.read(whole);
    return JSON.stringify(sums(r)) === JSON.stringify(want) && r;
  }, JSON.stringify(want));

const T = '2026-12-20T10:00:00.000Z';
const claude = (id: string, at: string, n: number[], session = 'c1') => ({
  type: 'assistant',
  timestamp: at,
  sessionId: session,
  message: {
    id,
    usage: {
      input_tokens: n[0],
      cache_creation_input_tokens: n[1],
      cache_read_input_tokens: n[2],
      output_tokens: n[3],
    },
  },
});
const codex = (at: string, total: number, last: number[], limit?: object) => ({
  timestamp: at,
  type: 'event_msg',
  payload: {
    type: 'token_count',
    info: {
      total_token_usage: { total_tokens: total },
      last_token_usage: {
        input_tokens: last[0],
        cached_input_tokens: last[1],
        output_tokens: last[2],
        total_tokens: last[0]! + last[2]!,
      },
    },
    rate_limits: limit && { limit_id: 'codex', primary: limit, secondary: null },
  },
});
const meta = (id: string, parent?: string) => ({
  type: 'session_meta',
  payload: { id, cwd: '/p', parent_thread_id: parent },
});

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-usage-'));
  for (const k of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'COPILOT_HOME']) delete process.env[k];
  process.env.AGENTICPANE_USAGE_HOME = root;
  changes = 0;
  usage = new Usage({
    dataDir: root,
    program: runtimeHere().usage,
    onChange: () => changes++,
    log: (e) => console.error(e),
  });
});
afterEach(async () => {
  await usage.close();
  process.env = { ...old };
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

it('counts each call of Claude Code once, and goes on where it stopped', async () => {
  const a = claude('m1', T, [2, 100, 1000, 30]);
  put('.claude/projects/p/c1.jsonl', [
    { type: 'user', message: 'the words "assistant" and "usage" are here' },
    a,
    a,
    '{"type":"assistant","usage" broken',
  ]);
  // A copy of the conversation, as after a fork.
  put('.claude/projects/p/c2.jsonl', [a]);
  await becomes({ claude: [132, 1000] });
  // Half a line is not a line yet.
  const next = JSON.stringify(claude('m2', T, [1, 0, 5, 1]));
  put('.claude/projects/p/c1.jsonl', [next.slice(0, 50)], '');
  usage.look(0);
  put('.claude/projects/p/c1.jsonl', [next.slice(50)]);
  await becomes({ claude: [134, 1005] });
  // The CLI deletes old files. We keep the numbers.
  fs.rmSync(path.join(root, '.claude'), { recursive: true });
  usage.look(0);
  await becomes({ claude: [134, 1005] });
  expect(await usage.sessions(['c1', 'nobody'])).toEqual({ c1: { fresh: 134, cached: 1005 } });
  expect(changes).toBeGreaterThan(0);
});

it('counts Codex: no double entries, no copied first entry, and the plan limit', async () => {
  const resets = Math.floor(Date.now() / 1000) + 3600;
  put('.codex/sessions/2026/12/20/a.jsonl', [
    meta('t1'),
    codex(T, 110, [100, 40, 10]),
    codex(T, 110, [100, 40, 10]),
    codex('2026-12-20T10:01:00.000Z', 330, [200, 150, 20], {
      used_percent: 36,
      window_minutes: 10080,
      resets_at: resets,
    }),
  ]);
  // The reviewer of t1. It goes on from the file above, so its first entry is not new.
  put('.codex/sessions/2026/12/20/b.jsonl', [
    meta('t2', 't1'),
    codex('2026-12-20T10:02:00.000Z', 330, [200, 150, 20]),
    codex('2026-12-20T10:03:00.000Z', 335, [4, 0, 1]),
  ]);
  const r = await becomes({ codex: [145, 190] });
  expect(r.limits).toEqual([{ cli: 'codex', minutes: 10080, percent: 36, resetsAt: resets * 1000 }]);
  expect(await usage.sessions(['t1'])).toEqual({ t1: { fresh: 145, cached: 190 } });
});

it('counts Copilot, with its credits', async () => {
  const now = new Date().toISOString();
  put('.copilot/session-state/s1/events.jsonl', [
    { type: 'session.start', data: { context: { cwd: '/p' } } },
    {
      type: 'session.usage_record',
      timestamp: now,
      data: {
        usage: {
          accounting: { sourceSessionId: 's1', sequence: 1 },
          inputTokens: 20053,
          cacheReadTokens: 6656,
          outputTokens: 30,
          copilotUsage: { totalNanoAiu: 142126000 },
        },
      },
    },
  ]);
  const r = await becomes({ copilot: [13427, 6656] });
  expect(r.credits).toBeCloseTo(0.142);
});

it('gives the hours and days of this computer, and only the asked time', async () => {
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute);
  const one = (id: string, d: Date) => claude(id, d.toISOString(), [1, 0, 0, 0]);
  put('.claude/projects/p/c1.jsonl', [
    one('a', at(2, 0)),
    one('b', at(2, 23, 59)),
    one('c', at(3, 0)),
    one('d', at(8, 12)),
    one('e', at(9, 0)),
  ]);
  await becomes({ claude: [5, 0] });
  const read = async (step: 'hour' | 'day' | 'week', from: Date | null = null, to: Date | null = null) =>
    (await usage.read({ from: from && +from, to: to && +to, step })).buckets.map((b) => [b.at, b.tokens.claude!.fresh]);
  expect(await read('day')).toEqual([
    [+at(2, 0), 2],
    [+at(3, 0), 1],
    [+at(8, 0), 1],
    [+at(9, 0), 1],
  ]);
  // Monday 2 November is the begin of a week.
  expect(await read('week')).toEqual([
    [+at(2, 0), 4],
    [+at(9, 0), 1],
  ]);
  expect(await read('hour', at(2, 1), at(3, 0))).toEqual([[+at(2, 23), 1]]);
});

it('forgets a plan limit after its reset', async () => {
  const seenAt = Date.now();
  usage.limits('claude', [
    { minutes: 300, percent: 62, resetsAt: seenAt - 1, seenAt },
    { minutes: 10080, percent: 41, resetsAt: seenAt + 60_000, seenAt },
  ]);
  const { limits } = await usage.read(whole);
  expect(limits.map((l) => l.percent)).toEqual([41]);
});
