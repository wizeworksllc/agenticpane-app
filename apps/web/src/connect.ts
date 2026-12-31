/**
 * The open lines to your computers, each with its state. A line connects again when it breaks.
 * The grid of the web app holds a line to every computer. The desk shows one of them: `conn` is that one.
 */
import type { AppState, DaemonEvent } from '@agenticpane/protocol';
import { ComputerLine, fromHex, type ManageStatus, RELAY_PATHS, type Rights, type Socket } from '@agenticpane/remote';
import { type Computer, cell } from './api.ts';
import { browserKey } from './key.ts';

export interface Conn {
  computer: Computer;
  link: Link;
  /** `unverified`: the line is open, but the person did not say yet that this computer is theirs. */
  status: ComputerLine['status'] | 'waiting' | 'unverified';
  line: ComputerLine | null;
  state: AppState | null;
  reason: string | null;
  /** What the person allowed this browser to do. They can change it on the computer at any time. */
  rights: Rights | null;
  /** Only when this browser manages the computer: the other browsers, and the ones that ask. */
  manage: ManageStatus | null;
  /** The last code that this browser showed for it. */
  code: string | null;
  /** This browser knows the computer by another key. */
  changed: boolean;
  /** When the next try starts, while it waits. */
  retryAt: number | null;
}

/** The keys of the computers that the person said are theirs. The account cannot change these. */
const KNOWN = 'known-computers';
function known(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(KNOWN) ?? '{}') ?? {};
  } catch {
    return {};
  }
}
const isKnown = (c: Computer) => known()[c.id] === c.publicKey;

/** A little longer than the computer waits for its person. A code must not stay up for ever. */
const ASK_MS = 330_000;
const MANAGE_MS = 15_000;

const socketTo = (id: string) => () => {
  const url = new URL(RELAY_PATHS.browser(id), location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return new WebSocket(url) as unknown as Socket;
};

export class Link {
  readonly now;
  private events = new Set<(e: DaemonEvent) => void>();
  private stopped = false;
  private timer: number | null = null;
  private wait = 1_000;

  constructor(computer: Computer) {
    this.now = cell<Conn>({
      computer,
      link: this,
      status: 'connecting',
      line: null,
      state: null,
      reason: null,
      rights: null,
      manage: null,
      code: null,
      changed: false,
      retryAt: null,
    });
    void this.tryOnce();
  }

  private set(p: Partial<Conn>) {
    if (!this.stopped) this.now.set({ ...this.now.get(), ...p });
  }

  private async tryOnce() {
    const { computer } = this.now.get();
    const key = await browserKey();
    if (this.stopped) return;
    const line = new ComputerLine({
      key,
      computerKey: fromHex(computer.publicKey),
      socket: socketTo(computer.id),
      onChange: () => {
        if (this.now.get().line !== line) return;
        this.show(line);
        if (line.status === 'closed') this.later();
      },
      onEvent: (ev) => {
        // A computer that nobody checked shows nothing here.
        if (!isKnown(computer)) return;
        const m = ev as DaemonEvent;
        if (m.ev === 'state') this.set({ state: m.state });
        for (const f of this.events) f(m);
      },
    });
    this.set({ line, status: 'connecting', reason: null, retryAt: null });
    try {
      await line.connect();
      this.wait = 1_000;
      this.show(line);
    } catch (e) {
      if (this.now.get().line !== line) return;
      this.set({ reason: line.reason ?? (e as Error).message });
      if (line.status !== 'refused') this.later();
    }
  }

  /** Copies what the line says, and holds back a computer that the person did not check. */
  private show(line: ComputerLine) {
    const { computer } = this.now.get();
    const ok = isKnown(computer);
    const ready = line.status === 'ready';
    this.set({
      status: ready && !ok ? 'unverified' : line.status,
      reason: line.reason,
      rights: ok ? line.rights : null,
      manage: ok ? line.manage : null,
      code: line.code ?? this.now.get().code,
      changed: !ok && computer.id in known(),
    });
    if (ready && ok && !this.now.get().state) void this.load(line);
  }

  /** The person says that this computer is theirs. */
  trust() {
    const { computer, line } = this.now.get();
    localStorage.setItem(KNOWN, JSON.stringify({ ...known(), [computer.id]: computer.publicKey }));
    if (line) this.show(line);
  }

  private async load(line: ComputerLine) {
    const state = await line.call<AppState>('state').catch(() => null);
    if (state) this.set({ state });
  }

  private later() {
    if (this.stopped || this.timer !== null) return;
    this.set({ status: 'waiting', retryAt: Date.now() + this.wait });
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void this.tryOnce();
    }, this.wait);
    this.wait = Math.min(this.wait * 2, 30_000);
  }

  /** The list says that this computer is there: do not wait for the next try. */
  hurry() {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.wait = 1_000;
    void this.tryOnce();
  }

  /** Asks the computer to let this browser in. Its code is then in `line.code`. */
  async ask() {
    if (this.now.get().status === 'refused') {
      this.now.get().line?.close();
      await this.tryOnce();
    }
    const { line } = this.now.get();
    await line?.pair('');
    setTimeout(() => {
      if (line?.status === 'asking') line.close();
    }, ASK_MS);
  }

  /** Calls the computer. Throws in words for the person. */
  call = <T = unknown>(op: string, args: Record<string, unknown> = {}): Promise<T> => {
    const c = this.now.get();
    if (!c.line || c.status !== 'ready') return Promise.reject(new Error('The computer is not connected.'));
    const answer = c.line.call<T>(op, args);
    if (!op.startsWith('manage.')) return answer;
    // One computer that says nothing must not hold up an approval on the others.
    return Promise.race([
      answer,
      new Promise<never>((_, no) => setTimeout(() => no(new Error('The computer did not answer.')), MANAGE_MS)),
    ]);
  };

  watchEvents(f: (e: DaemonEvent) => void) {
    this.events.add(f);
    return () => {
      this.events.delete(f);
    };
  }

  stop() {
    this.stopped = true;
    if (this.timer !== null) clearTimeout(this.timer);
    this.now.get().line?.close();
  }
}

// ---------- every open line

const pool = new Map<string, Link>();
/** Its own name counts only after the person said that this computer is theirs. */
export const nameOfConn = (c: Pick<Conn, 'rights' | 'line' | 'computer'>) =>
  (c.rights && c.line?.computerName) || c.computer.name;

/** All open lines, for the grid of the web app. */
export const conns = cell<Conn[]>([]);
const tell = () => conns.set([...pool.values()].map((l) => l.now.get()));

function linkTo(computer: Computer): Link {
  const old = pool.get(computer.id);
  if (old && old.now.get().computer.publicKey === computer.publicKey) return old;
  old?.stop();
  const l = new Link(computer);
  pool.set(computer.id, l);
  l.now.watch(tell);
  tell();
  return l;
}

/** Holds a line to each of these computers that is online, and closes the others. */
export function openAll(list: Computer[]) {
  for (const c of list) if (c.online) linkTo(c).hurry();
  keepOnly(list.map((c) => c.id));
}

function keepOnly(ids: string[]) {
  for (const [id, l] of pool)
    if (!ids.includes(id)) {
      l.stop();
      pool.delete(id);
    }
  tell();
}

// ---------- the one on the desk

export const conn = cell<Conn | null>(null);
const eventWatchers = new Set<(e: DaemonEvent) => void>();
let leave: (() => void) | null = null;

/** Gets every event of the computer that is on the desk now. */
export function watchEvents(f: (e: DaemonEvent) => void) {
  eventWatchers.add(f);
  return () => {
    eventWatchers.delete(f);
  };
}

/** Shows this computer on the desk. The lines to the others close. */
export function open(computer: Computer) {
  leave?.();
  const l = linkTo(computer);
  keepOnly([computer.id]);
  const show = () => conn.set(l.now.get());
  const offs = [
    l.now.watch(show),
    l.watchEvents((e) => {
      for (const f of eventWatchers) f(e);
    }),
  ];
  leave = () => {
    for (const off of offs) off();
    leave = null;
    conn.set(null);
  };
  show();
}

/** Leaves the desk. The grid of the web app can go on with the same line. */
export const close = () => leave?.();
export const closeAll = () => {
  close();
  keepOnly([]);
};

/** Calls the computer on the desk. */
export async function call<T = unknown>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  const c = conn.get();
  if (!c) throw new Error('The computer is not connected.');
  return c.link.call<T>(op, args);
}
