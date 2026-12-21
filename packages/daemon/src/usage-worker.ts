/**
 * Reads the numbers from the files of the CLIs into our own small database. It has its own thread, because there can be
 * gigabytes of files. It reads each file once, and later only what is new. The CLIs delete old files; we keep the numbers.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import zlib from 'node:zlib';
import { type FileState, type PlanLimit, USAGE_SOURCES, type UsageSource, type UsageTool } from '@agenticpane/adapters';
import type { CliId, TokenCount, UsageReport, UsageStep } from '@agenticpane/protocol';

const { dataDir, home } = workerData as { dataDir: string; home: string };
const db = new DatabaseSync(path.join(dataDir, 'usage.db'));
db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS calls (tool TEXT, key TEXT, at INTEGER, session TEXT, project TEXT, model TEXT,
    input INTEGER, cached INTEGER, output INTEGER, credits REAL, PRIMARY KEY (tool, key)) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS calls_at ON calls (at);
  CREATE INDEX IF NOT EXISTS calls_session ON calls (session);
  CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, size INTEGER, read_to INTEGER, state TEXT);
  CREATE TABLE IF NOT EXISTS limits (tool TEXT, minutes INTEGER, percent REAL, resets_at INTEGER, seen_at INTEGER,
    PRIMARY KEY (tool, minutes));`);
const putCall = db.prepare(`INSERT INTO calls VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET
  input = max(input, excluded.input), cached = max(cached, excluded.cached), output = max(output, excluded.output)`);
const putFile = db.prepare('INSERT OR REPLACE INTO files VALUES (?, ?, ?, ?)');
const getFile = db.prepare('SELECT size, read_to AS readTo, state FROM files WHERE path = ?');
const putLimit = db.prepare(`INSERT INTO limits VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET
  percent = excluded.percent, resets_at = excluded.resets_at, seen_at = excluded.seen_at
  WHERE excluded.seen_at >= seen_at`);

interface FileRow {
  size: number;
  readTo: number;
  state: string;
}
const rowOf = (file: string) => getFile.get(file) as unknown as FileRow | undefined;

const CHUNK = 4 * 1024 * 1024;
/** Below this, reading takes less than a moment, and nobody needs to know. */
const MUCH = 50_000_000;
let changed = false;
let todo = 0;
let done = 0;

function limits(tool: UsageTool, list: PlanLimit[]) {
  for (const l of list) putLimit.run(tool, l.minutes, l.percent, l.resetsAt, l.seenAt);
  if (list.length > 0) changed = true;
}

/** Takes all whole lines out of a piece. Returns what is left: the begin of a line. */
function lines(s: UsageSource, file: string, state: FileState, piece: Buffer): Buffer {
  let from = 0;
  for (let end = piece.indexOf(10); end >= 0; end = piece.indexOf(10, from)) {
    const line = piece.subarray(from, end);
    from = end + 1;
    if (!s.wants(line)) continue;
    try {
      const got = s.read(JSON.parse(line.toString()), state, file);
      if (got?.limits) limits(s.tool, got.limits);
      const c = got?.call;
      if (!c?.at || c.input + c.cached + c.output === 0) continue;
      putCall.run(s.tool, c.key, c.at, c.session, c.project, c.model, c.input, c.cached, c.output, c.credits);
      changed = true;
    } catch {
      // A line that we cannot read. The next one can be fine.
    }
  }
  return piece.subarray(from);
}

function together(work: () => void) {
  db.exec('BEGIN IMMEDIATE');
  try {
    work();
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

async function readFile(s: UsageSource, file: string, size: number) {
  if (file.endsWith('.zst')) {
    const all = zlib.zstdDecompressSync(await fs.promises.readFile(file));
    together(() => {
      lines(s, file, {}, all);
      putFile.run(file, size, size, '{}');
    });
    done += size;
    return;
  }
  const old = rowOf(file);
  // Smaller than before: somebody wrote it again from the start.
  const goOn = old && old.readTo <= size ? old : null;
  const state: FileState = goOn ? JSON.parse(goOn.state) : {};
  let at = goOn?.readTo ?? 0;
  let rest: Buffer = Buffer.alloc(0);
  const f = await fs.promises.open(file, 'r');
  try {
    while (at + rest.length < size) {
      const buffer = Buffer.allocUnsafe(Math.min(CHUNK, size - at - rest.length));
      const { bytesRead } = await f.read(buffer, 0, buffer.length, at + rest.length);
      if (bytesRead === 0) break;
      const piece = Buffer.concat([rest, buffer.subarray(0, bytesRead)]);
      together(() => {
        rest = lines(s, file, state, piece);
        at += piece.length - rest.length;
        // The size stays unknown until the end, so that we come back if we stop in the middle.
        putFile.run(file, at + rest.length >= size ? size : -1, at, JSON.stringify(state));
      });
      done += bytesRead;
    }
  } finally {
    await f.close();
  }
}

function tell() {
  if (changed) parentPort!.postMessage({ changed: true });
  changed = false;
}

async function look() {
  const found: { s: UsageSource; file: string; size: number; time: number; left: number }[] = [];
  for (const s of USAGE_SOURCES)
    for (const folder of s.folders(home, process.env)) {
      const names = await fs.promises.readdir(folder, { recursive: true }).catch(() => []);
      for (const name of names) {
        if (!s.isOurs(name)) continue;
        const file = path.join(folder, name);
        const st = await fs.promises.stat(file).catch(() => null);
        const row = rowOf(file);
        if (!st?.isFile() || row?.size === st.size) continue;
        const read = row && row.readTo <= st.size ? row.readTo : 0;
        found.push({ s, file, size: st.size, time: st.mtimeMs, left: st.size - read });
      }
    }
  // The newest first, so that "today" is right after a moment.
  found.sort((a, b) => b.time - a.time);
  done = 0;
  todo = found.reduce((n, f) => n + f.left, 0);
  let told = Date.now();
  for (const f of found) {
    // A file can go away while we look.
    await readFile(f.s, f.file, f.size).catch(() => {});
    if (Date.now() - told > 1000) {
      told = Date.now();
      tell();
    }
  }
  if (todo > MUCH) changed = true; // so that the views stop to say that we read
  todo = 0;
  tell();
}

/** The begin of the hour, the day or the week, on the clock of this computer. */
function startOf(at: number, step: UsageStep) {
  const d = new Date(at);
  d.setMinutes(0, 0, 0);
  if (step !== 'hour') d.setHours(0);
  if (step === 'week') d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

/** No time zone is finer than this. */
const QUARTER = 900_000;
function read(q: { from: number | null; to: number | null; step: UsageStep }): UsageReport {
  const now = Date.now();
  const rows = db
    .prepare(`SELECT tool, at / ${QUARTER} AS q, sum(input + output) AS fresh, sum(cached) AS cached FROM calls
      WHERE at >= ? AND at < ? GROUP BY tool, q ORDER BY q`)
    .all(q.from ?? 0, q.to ?? now + 60_000) as unknown as ({ tool: CliId; q: number } & TokenCount)[];
  const buckets = new Map<number, UsageReport['buckets'][number]>();
  for (const r of rows) {
    const at = startOf(r.q * QUARTER, q.step);
    const b = buckets.get(at) ?? { at, tokens: {} };
    buckets.set(at, b);
    b.tokens[r.tool] ??= { fresh: 0, cached: 0 };
    b.tokens[r.tool]!.fresh += r.fresh;
    b.tokens[r.tool]!.cached += r.cached;
  }
  const month = new Date(now);
  month.setDate(1);
  month.setHours(0, 0, 0, 0);
  const { credits } = db
    .prepare("SELECT sum(credits) AS credits FROM calls WHERE tool = 'copilot' AND at >= ?")
    .get(month.getTime()) as { credits: number | null };
  const { since } = db.prepare('SELECT min(at) AS since FROM calls').get() as { since: number | null };
  return {
    since,
    buckets: [...buckets.values()].sort((a, b) => a.at - b.at),
    // After the reset we do not know the new number until the CLI tells us.
    limits: db
      .prepare(`SELECT tool AS cli, minutes, percent, resets_at AS resetsAt FROM limits
        WHERE resets_at IS NULL OR resets_at > ? ORDER BY tool, minutes`)
      .all(now) as unknown as UsageReport['limits'],
    credits: credits || null,
    reading: todo > MUCH ? Math.floor((done / todo) * 100) : null,
  };
}

function sessions(ids: string[]): Record<string, TokenCount> {
  const one = db.prepare('SELECT sum(input + output) AS fresh, sum(cached) AS cached FROM calls WHERE session = ?');
  const out: Record<string, TokenCount> = {};
  for (const id of ids) {
    const r = one.get(id) as { fresh: number | null; cached: number | null };
    if (r.fresh !== null) out[id] = { fresh: r.fresh, cached: r.cached ?? 0 };
  }
  return out;
}

let looking: Promise<void> | null = null;
// biome-ignore lint/suspicious/noExplicitAny: our own messages, see usage.ts
parentPort!.on('message', async (m: any) => {
  try {
    if (m.op === 'look') {
      looking ??= look().finally(() => {
        looking = null;
      });
      await looking;
    }
    if (m.op === 'limits') {
      limits(m.args.tool, m.args.list);
      tell();
    }
    const value = m.op === 'read' ? read(m.args) : m.op === 'sessions' ? sessions(m.args) : null;
    parentPort!.postMessage({ id: m.id, value });
  } catch (e) {
    parentPort!.postMessage({ id: m.id, error: e instanceof Error ? e.message : String(e) });
  }
});
