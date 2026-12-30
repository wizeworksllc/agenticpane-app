/** One open line to one computer, with its state. It connects again when the line breaks. */
import type { AppState, DaemonEvent } from '@agenticpane/protocol';
import { ComputerLine, fromHex, type ManageStatus, RELAY_PATHS, type Rights, type Socket } from '@agenticpane/remote';
import { type Computer, cell } from './api.ts';
import { browserKey } from './key.ts';

export interface Conn {
  computer: Computer;
  status: ComputerLine['status'] | 'waiting';
  line: ComputerLine | null;
  state: AppState | null;
  reason: string | null;
  /** What the person allowed this browser to do. They can change it on the computer at any time. */
  rights: Rights | null;
  /** Only when this browser manages the computer: the other browsers, and the ones that ask. */
  manage: ManageStatus | null;
  /** When the next try starts, while it waits. */
  retryAt: number | null;
}

type TermEvent = Extract<DaemonEvent, { ev: 'term.data' | 'term.snapshot' | 'term.size' }>;

export const conn = cell<Conn | null>(null);
const termWatchers = new Map<string, Set<(e: TermEvent) => void>>();
const eventWatchers = new Set<(e: DaemonEvent) => void>();

/** Gets every event of the computer that is open now. */
export function watchEvents(f: (e: DaemonEvent) => void) {
  eventWatchers.add(f);
  return () => {
    eventWatchers.delete(f);
  };
}
let stopCurrent: (() => void) | null = null;

/** Gets every message for one terminal. The caller attaches it. */
export function watchTerm(id: string, f: (e: TermEvent) => void) {
  const s = termWatchers.get(id) ?? new Set();
  termWatchers.set(id, s);
  s.add(f);
  return () => {
    s.delete(f);
    if (!s.size) termWatchers.delete(id);
  };
}

const socketTo = (id: string) => () => {
  const url = new URL(RELAY_PATHS.browser(id), location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return new WebSocket(url) as unknown as Socket;
};

/** Opens the line to a computer. Only one is open at a time. */
export function open(computer: Computer) {
  const now = conn.get();
  if (now && now.computer.id === computer.id && now.status !== 'closed') return;
  stopCurrent?.();
  let stopped = false;
  let timer: number | null = null;
  let wait = 1_000;
  const set = (p: Partial<Conn>) => {
    if (!stopped) conn.set({ ...(conn.get() as Conn), ...p });
  };
  conn.set({
    computer,
    status: 'connecting',
    line: null,
    state: null,
    reason: null,
    rights: null,
    manage: null,
    retryAt: null,
  });

  const tryOnce = async () => {
    const key = await browserKey();
    const line = new ComputerLine({
      key,
      computerKey: fromHex(computer.publicKey),
      socket: socketTo(computer.id),
      onChange: () => {
        set({ status: line.status, reason: line.reason, rights: line.rights, manage: line.manage });
        if (line.status === 'ready' && !conn.get()?.state) void load(line);
        if (line.status === 'closed' && !stopped) later();
      },
      onEvent: (ev) => {
        const m = ev as DaemonEvent;
        if (m.ev === 'state') set({ state: m.state });
        else if (m.ev === 'term.data' || m.ev === 'term.snapshot' || m.ev === 'term.size')
          for (const f of termWatchers.get(m.id) ?? []) f(m);
        for (const f of eventWatchers) f(m);
      },
    });
    set({ line, status: 'connecting', reason: null, retryAt: null });
    try {
      await line.connect();
      wait = 1_000;
      set({ rights: line.rights });
      if (line.status === 'ready') await load(line);
    } catch (e) {
      set({ reason: line.reason ?? (e as Error).message });
      if (line.status !== 'refused') later();
    }
  };
  const load = async (line: ComputerLine) => {
    const state = await line.call<AppState>('state').catch(() => null);
    if (state) set({ state });
  };
  const later = () => {
    if (stopped || timer !== null) return;
    set({ status: 'waiting', retryAt: Date.now() + wait });
    timer = window.setTimeout(() => {
      timer = null;
      void tryOnce();
    }, wait);
    wait = Math.min(wait * 2, 30_000);
  };
  stopCurrent = () => {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    conn.get()?.line?.close();
  };
  void tryOnce();
}

export function close() {
  stopCurrent?.();
  stopCurrent = null;
  conn.set(null);
}

/** Calls the computer. Throws in words for the person. */
export async function call<T = unknown>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  const c = conn.get();
  if (!c?.line || c.status !== 'ready') throw new Error('The computer is not connected.');
  return c.line.call<T>(op, args);
}
