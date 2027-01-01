import { EventEmitter } from 'node:events';
import type { Msg, Peer } from '@agenticpane/wire';
import headless from '@xterm/headless';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Host } from '../src/index.ts';

/** A window that joins a terminal. It draws what the host sends, as the real one does. */
class Window extends EventEmitter {
  waiting = 0;
  got: Msg[] = [];
  vt = new headless.Terminal({ cols: 100, rows: 30, scrollback: 5000, allowProposedApi: true });
  send(m: Msg) {
    if (m.ev !== 'term.snapshot' && m.ev !== 'term.data' && m.ev !== 'term.size') return true;
    this.got.push(m);
    if (m.ev === 'term.size') {
      this.vt.write('', () => this.vt.resize(m.cols, m.rows));
      return true;
    }
    if (m.ev === 'term.snapshot') this.vt.resize(m.cols, m.rows);
    this.vt.write(m.data);
    return true;
  }
  async lines() {
    await new Promise<void>((r) => this.vt.write('', r));
    const b = this.vt.buffer.active;
    return Array.from({ length: b.length }, (_, i) => b.getLine(i)!.translateToString(true));
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let host: Host;
afterEach(() => host.handle('quit', {}, null as unknown as Peer));
const start = (script: string) => {
  host = new Host(() => {});
  host.handle('create', { id: 't', file: process.execPath, args: ['-e', script], cwd: process.cwd() }, null!);
};
const join = () => {
  const w = new Window();
  return { w, ready: host.handle('attach', { id: 't' }, w as unknown as Peer) as Promise<unknown> };
};
/** Text from the program, at one exact moment. */
const print = (data: string) => {
  const inside = host as unknown as { terms: Map<string, unknown>; output(t: unknown, data: string): void };
  inside.output(inside.terms.get('t'), data);
};
const QUIET = 'setInterval(() => {}, 1000)';

describe('the terminal host', () => {
  it('tells a new window in which form the program reads the mouse', async () => {
    start(QUIET);
    const form = async () => {
      const { w, ready } = join();
      await ready;
      return /\x1b\[\?10\d6[hl]$/.exec(w.got[0]!.data)?.[0];
    };
    expect(await form()).toBe('\x1b[?1006l');
    print('\x1b[?1000h\x1b[?1003;1006h');
    expect(await form()).toBe('\x1b[?1006h');
    print('\x1b[?1006l');
    expect(await form()).toBe('\x1b[?1006l');
  });

  it('gives a new window each piece of text once, also when text comes while the window joins', async () => {
    start(QUIET);
    await sleep(500);
    print('before|');
    const { w, ready } = join();
    print('during|');
    await ready;
    print('after|');
    const all = w.got.map((m) => m.data).join('');
    expect(all.match(/before|during|after/g)).toEqual(['before', 'during', 'after']);
    expect((await w.lines()).join('\n')).toContain('before|during|after|');
  });

  it('gives 150 windows the right lines of a program that prints all the time', async () => {
    start('let n = 0; setInterval(() => { for (let i = 0; i < 5; i++) console.log("line " + ++n + "."); }, 1)');
    // On a busy computer the program needs a while before it prints.
    const first = join();
    await first.ready;
    await vi.waitFor(async () => expect((await first.w.lines()).join('\n')).toContain('line 20.'), 15_000);
    host.handle('detach', { id: 't' }, first.w as unknown as Peer);
    const windows: Window[] = [];
    for (let i = 0; i < 150; i++) {
      const { w, ready } = join();
      windows.push(w);
      await ready;
      await sleep(i % 5);
      host.handle('detach', { id: 't' }, w as unknown as Peer);
    }
    for (const w of windows) {
      const n = (await w.lines()).flatMap((l) => /^line (\d+)\.$/.exec(l)?.[1] ?? []).map(Number);
      expect(n.length).toBeGreaterThan(10);
      expect(n).toEqual(n.map((_, i) => n[0]! + i));
    }
  }, 30_000);

  it('tells a window that does not set the size about a new size, between the old and the new text', async () => {
    start(QUIET);
    await sleep(500);
    const { w, ready } = join();
    await ready;
    print('old|');
    host.handle('resize', { id: 't', cols: 40, rows: 12 }, null!);
    print('new|');
    expect(w.got.map((m) => (m.ev === 'term.size' ? `size ${m.cols}x${m.rows}` : m.ev))).toEqual([
      'term.snapshot',
      'term.data',
      'size 40x12',
      'term.data',
    ]);
    await w.lines();
    expect([w.vt.cols, w.vt.rows]).toEqual([40, 12]);
  });

  it('draws the text that waits before it changes the size', async () => {
    start(QUIET);
    await sleep(500);
    // The cursor goes to the next line: outside Windows, the line with the cursor belongs to the program.
    print('\x1b[2J\x1b[3;80Hfar right\r\n');
    host.handle('resize', { id: 't', cols: 60, rows: 20 }, null!);
    // The right end of the line goes to the next line. It is not pushed together at the edge.
    expect(await host.handle('screen', { id: 't' }, null!)).toMatch(/^ +far right$/m);
    // Back to a size that it had before, faster than it can draw.
    host.handle('resize', { id: 't', cols: 70, rows: 20 }, null!);
    host.handle('resize', { id: 't', cols: 60, rows: 20 }, null!);
    const { w, ready } = join();
    await ready;
    expect(w.got[0]).toMatchObject({ cols: 60, rows: 20 });
  });
});
