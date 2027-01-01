import { type ChildProcess, execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { resizeTerminal } from '@agenticpane/protocol/resize';
import type { Msg, Peer } from '@agenticpane/wire';
import serialize from '@xterm/addon-serialize';
import headless from '@xterm/headless';
import * as pty from 'node-pty';

export interface SidecarSpec {
  file: string;
  args: string[];
  env?: Record<string, string>;
  cwd?: string;
}
export interface CreateTerm {
  id: string;
  file: string;
  args?: string[];
  cwd: string;
  cols?: number;
  rows?: number;
  env?: Record<string, string>;
}
export interface TermInfo {
  id: string;
  pid: number;
  title: string;
  exitCode: number | null;
}

interface View {
  peer: Peer;
  /** Output that arrives while the first screen is being made. */
  held: Msg[] | null;
  /** Too slow to follow. It gets a fresh screen when it catches up. */
  behind: boolean;
}
interface Term {
  id: string;
  p: pty.IPty;
  /** The size of the program. The screen follows a moment later, after the text that still waits. */
  cols: number;
  rows: number;
  vt: InstanceType<typeof headless.Terminal>;
  ser: InstanceType<typeof serialize.SerializeAddon>;
  /** The mode that says how the program wants to read the mouse: 1006, 1016, or 0 for the old form. */
  mouse: number;
  seq: number;
  title: string;
  exitCode: number | null;
  views: Map<Peer, View>;
  busyAt: number;
}

/**
 * Windows moves lines in its own way when the size changes. The views must copy that, or lines get lost.
 * We bring our own, newer engine (useConptyDll), so an old Windows 10 also breaks long lines again. xterm.js looks at
 * the number of the Windows version, and does that from this one on.
 */
const windowsPty =
  process.platform === 'win32'
    ? { backend: 'conpty' as const, buildNumber: Math.max(21376, Number(os.release().split('.')[2])) }
    : undefined;
const BEHIND_BYTES = 4 * 1024 * 1024;

const PARENT_MARKS =
  /^(CLAUDECODE$|CLAUDE_CODE_|CLAUDE_AGENT|CLAUDE_PID$|CLAUDE_EFFORT$|AI_AGENT$|ELECTRON_RUN_AS_NODE$|AGENTICPANE|CODEX_(?!HOME$))/;

/** A CLI that starts inside another agent's session behaves in another way, so the marks of that session go. */
export function cleanEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !PARENT_MARKS.test(k)) env[k] = v;
  return { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'AgenticPane', ...extra };
}

/** node-pty comes with a small Mac program that starts each terminal, but its package does not mark it as a program. */
function allowHelper() {
  if (process.platform !== 'darwin') return;
  const from = path.dirname(createRequire(import.meta.url).resolve('node-pty/package.json'));
  const helper = path.join(from, 'prebuilds', `darwin-${process.arch}`, 'spawn-helper');
  const mode = fs.statSync(helper, { throwIfNoEntry: false })?.mode;
  if (mode !== undefined && !(mode & 0o100)) fs.chmodSync(helper, 0o755);
}

function killTree(pid: number) {
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // It already ended.
  }
}

/** The picture of a screen says that the program reads the mouse, but not in which form. So we follow that ourselves. */
function followMouse(t: Term) {
  const ours = (p: (number | number[])[]) => p.find((x) => x === 1006 || x === 1016) as number | undefined;
  t.vt.parser.registerCsiHandler({ prefix: '?', final: 'h' }, (p) => {
    t.mouse = ours(p) ?? t.mouse;
    return false;
  });
  t.vt.parser.registerCsiHandler({ prefix: '?', final: 'l' }, (p) => {
    if (ours(p)) t.mouse = 0;
    return false;
  });
  t.vt.parser.registerEscHandler({ final: 'c' }, () => {
    t.mouse = 0;
    return false;
  });
}
/** Always says something: a view that hears nothing knows that this host is an older one. */
const mouseForm = (t: Term) => (t.mouse ? `\x1b[?${t.mouse}h` : '\x1b[?1006l');

export class Host {
  private terms = new Map<string, Term>();
  private sidecars = new Map<string, ChildProcess>();
  private watchers = new Set<Peer>();
  private onQuit: () => void;
  constructor(onQuit: () => void) {
    this.onQuit = onQuit;
    allowHelper();
  }

  handle(op: string, a: Msg, peer: Peer): unknown {
    switch (op) {
      case 'list':
        return [...this.terms.values()].map(
          (t): TermInfo => ({ id: t.id, pid: t.p.pid, title: t.title, exitCode: t.exitCode }),
        );
      case 'watch':
        this.watchers.add(peer);
        peer.once('close', () => this.watchers.delete(peer));
        return null;
      case 'create':
        return this.create(a as CreateTerm);
      case 'sidecar':
        return this.startSidecar(a.id, a.spec);
      case 'write':
        this.get(a.id).p.write(a.data);
        return null;
      case 'resize':
        return this.resize(this.get(a.id), a.cols, a.rows);
      case 'screen':
        return this.screen(this.get(a.id));
      case 'attach':
        return this.attach(this.get(a.id), peer);
      case 'detach':
        this.terms.get(a.id)?.views.delete(peer);
        return null;
      case 'kill':
        return this.kill(a.id);
      case 'remove':
        this.kill(a.id);
        this.terms.get(a.id)?.vt.dispose();
        this.terms.delete(a.id);
        return null;
      case 'quit':
        for (const id of new Set([...this.terms.keys(), ...this.sidecars.keys()])) this.kill(id);
        this.onQuit();
        return null;
      default:
        throw new Error(`The terminal host does not know "${op}".`);
    }
  }

  private get(id: string): Term {
    const t = this.terms.get(id);
    if (!t) throw new Error('This terminal is gone.');
    return t;
  }

  private tell(m: Msg) {
    for (const w of this.watchers) w.send(m);
  }

  private create(o: CreateTerm) {
    const old = this.terms.get(o.id);
    if (old && old.exitCode === null) throw new Error('This terminal is already running.');
    const cols = old?.cols ?? o.cols ?? 100;
    const rows = old?.rows ?? o.rows ?? 30;
    const p = pty.spawn(o.file, o.args ?? [], {
      cols,
      rows,
      cwd: o.cwd,
      env: cleanEnv(o.env),
      name: 'xterm-256color',
      // The newer engine that comes with node-pty. The one inside Windows flashes a window when a terminal closes.
      useConptyDll: true,
    });
    const vt = new headless.Terminal({
      cols,
      rows,
      scrollback: 5000,
      allowProposedApi: true,
      windowsPty,
      // Windows also moves the line that the user types in, so we must do the same.
      reflowCursorLine: !!windowsPty,
    });
    const ser = new serialize.SerializeAddon();
    vt.loadAddon(ser);
    const views = old?.views ?? new Map<Peer, View>();
    old?.vt.dispose();
    const t: Term = { id: o.id, p, cols, rows, vt, ser, seq: 0, title: '', exitCode: null, views, busyAt: 0, mouse: 0 };
    followMouse(t);
    this.terms.set(o.id, t);

    p.onData((data) => this.output(t, data));
    p.onExit(({ exitCode }) => {
      t.exitCode = exitCode;
      this.stopSidecar(t.id);
      if (this.terms.get(t.id) === t) this.tell({ ev: 'exit', id: t.id, exitCode });
    });
    // The program asks its terminal questions, such as "where is the cursor?". Only the host answers, never a view.
    vt.onData((d) => {
      if (t.exitCode === null) p.write(d);
    });
    vt.onTitleChange((title) => {
      t.title = title;
      this.tell({ ev: 'title', id: t.id, title });
    });
    for (const peer of [...views.keys()]) void this.attach(t, peer);
    return { pid: p.pid };
  }

  private output(t: Term, data: string) {
    t.seq += data.length;
    t.vt.write(data);
    this.toViews(t, { ev: 'term.data', id: t.id, seq: t.seq, data });
    const now = Date.now();
    if (now - t.busyAt > 500) {
      t.busyAt = now;
      this.tell({ ev: 'busy', id: t.id });
    }
  }

  /** Sends to every view in the same order as the text, so a view that waits for its screen gets it later. */
  private toViews(t: Term, m: Msg) {
    for (const v of t.views.values()) {
      if (v.behind) continue;
      if (v.held) {
        v.held.push(m);
        continue;
      }
      v.peer.send(m);
      if (v.peer.waiting > BEHIND_BYTES) this.fallBehind(t, v);
    }
  }

  private fallBehind(t: Term, v: View) {
    v.behind = true;
    v.peer.sock.once('drain', () => {
      if (t.views.get(v.peer) === v) void this.attach(t, v.peer);
    });
  }

  /** A new view gets the screen at one exact point, and then every byte after that point. */
  private async attach(t: Term, peer: Peer) {
    const v: View = { peer, held: [], behind: false };
    if (!t.views.has(peer)) peer.once('close', () => t.views.delete(peer));
    t.views.set(peer, v);
    const seq = t.seq;
    // The screen is read inside the callback. A moment later, it could already show text that is also in `held`,
    // and the view would draw that text two times.
    await new Promise<void>((done) => {
      t.vt.write('', () => {
        if (t.views.get(peer) === v) {
          peer.send({
            ev: 'term.snapshot',
            id: t.id,
            seq,
            cols: t.vt.cols,
            rows: t.vt.rows,
            windowsPty,
            data: t.ser.serialize({ scrollback: 2000 }) + mouseForm(t),
          });
          for (const m of v.held ?? []) peer.send(m);
          v.held = null;
        }
        done();
      });
    });
    return null;
  }

  private resize(t: Term, cols: number, rows: number) {
    if ((t.cols === cols && t.rows === rows) || t.exitCode !== null) return null;
    t.p.resize(cols, rows);
    t.cols = cols;
    t.rows = rows;
    // The text that waits was made for the old size, so it must be drawn first.
    t.vt.write('', () => resizeTerminal(t.vt, cols, rows));
    // A view that does not set the size (a browser) must follow it. Text after this point is for the new size.
    this.toViews(t, { ev: 'term.size', id: t.id, seq: t.seq, cols, rows });
    return null;
  }

  private async screen(t: Term) {
    await new Promise<void>((r) => t.vt.write('', r));
    const b = t.vt.buffer.active;
    return Array.from({ length: t.vt.rows }, (_, i) => b.getLine(b.baseY + i)?.translateToString(true) ?? '').join(
      '\n',
    );
  }

  private kill(id: string) {
    const t = this.terms.get(id);
    if (t && t.exitCode === null) t.p.kill();
    this.stopSidecar(id);
    return null;
  }

  /** A helper program that lives as long as its terminal. It must survive a restart of the daemon. */
  private startSidecar(id: string, s: SidecarSpec) {
    this.stopSidecar(id);
    const child = spawn(s.file, s.args, {
      cwd: s.cwd,
      env: cleanEnv(s.env),
      windowsHide: true,
      stdio: 'ignore',
      detached: process.platform !== 'win32',
    });
    const forget = () => {
      if (this.sidecars.get(id) === child) this.sidecars.delete(id);
    };
    child.on('error', forget);
    child.on('exit', forget);
    this.sidecars.set(id, child);
    return null;
  }

  private stopSidecar(id: string) {
    const c = this.sidecars.get(id);
    this.sidecars.delete(id);
    if (c?.pid && c.exitCode === null) killTree(c.pid);
  }
}
