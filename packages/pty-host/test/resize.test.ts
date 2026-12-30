import { resizeTerminal } from '@agenticpane/protocol/resize';
import headless from '@xterm/headless';
import { describe, expect, it } from 'vitest';

const terminal = (cols: number, rows: number, windows = true, scrollback = 5000) =>
  new headless.Terminal({
    cols,
    rows,
    scrollback,
    allowProposedApi: true,
    ...(windows ? { windowsPty: { backend: 'conpty' as const, buildNumber: 26100 }, reflowCursorLine: true } : {}),
  });
type T = ReturnType<typeof terminal>;
const print = (t: T, s: string) => new Promise<void>((r) => t.write(s, r));
const screen = (t: T) => {
  const b = t.buffer.active;
  return Array.from({ length: t.rows }, (_, i) => b.getLine(b.baseY + i)!.translateToString(true));
};
const cursor = (t: T) => [t.buffer.active.cursorX, t.buffer.active.cursorY];

const CMD = 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\ap-probe-abcdef\\WizeWorks\\AgenticPane>';
const session = (n: number) =>
  `Microsoft Windows [Version 10.0.26100.34034]\r\n(c) Microsoft Corporation. All rights reserved.\r\n\r\n${Array.from(
    { length: n },
    (_, i) => `${CMD}echo a-longer-word-number-${i}\r\na-longer-word-number-${i}\r\n\r\n`,
  ).join('')}${CMD}`;

// The places of the cursor are measured on Windows Server 2025, with the engine that comes with node-pty 1.1.0.
describe('a new size for a terminal on Windows', () => {
  it('wider: the screen moves up, as on Windows, and new text does not land on old text', async () => {
    const t = terminal(48, 14);
    await print(t, session(4));
    expect(cursor(t)).toEqual([27, 13]);
    resizeTerminal(t, 67, 14);
    expect(cursor(t)).toEqual([8, 11]);
    // What Windows sent next.
    await print(t, '\x1b[12;9Hecho typed-later\x1b[12;25H\x1b[12;25H\r\ntyped-later\r\n');
    expect(screen(t).slice(9, 13)).toEqual(['', CMD.slice(0, 67), `${CMD.slice(67)}echo typed-later`, 'typed-later']);
    expect(t.buffer.active.length).toBe(t.buffer.active.baseY + 14);
  });

  it('narrower: the cursor stays at the bottom, and the lines that scroll away are kept', async () => {
    const t = terminal(67, 14);
    await print(t, session(4));
    expect(cursor(t)).toEqual([8, 13]);
    resizeTerminal(t, 48, 14);
    expect(cursor(t)).toEqual([27, 13]);
    const b = t.buffer.active;
    let all = '';
    for (let i = 0; i < b.length; i++)
      all += (b.getLine(i)!.isWrapped ? '' : '\n') + b.getLine(i)!.translateToString(true);
    for (let i = 0; i < 4; i++)
      expect(all).toContain(`${CMD}echo a-longer-word-number-${i}\na-longer-word-number-${i}`);
  });

  it('keeps the text below the cursor, such as the lines under the text box of an agent', async () => {
    const t = terminal(40, 8);
    await print(t, `${'a'.repeat(60)}\r\n> \r\n${'b'.repeat(35)}\r\nlast line\x1b[3;3H`);
    resizeTerminal(t, 30, 8);
    expect(screen(t)).toEqual(['a'.repeat(30), 'a'.repeat(30), '> ', 'b'.repeat(30), 'bbbbb', 'last line', '', '']);
    expect(cursor(t)).toEqual([2, 2]);
  });

  it('keeps colors and wide letters whole', async () => {
    const t = terminal(20, 6);
    await print(t, `\x1b[31m${'漢'.repeat(9)}x漢\x1b[0m`);
    resizeTerminal(t, 11, 6);
    expect(screen(t).slice(0, 2)).toEqual(['漢'.repeat(5), `${'漢'.repeat(4)}x漢`]);
    expect(t.buffer.active.getLine(1)!.getCell(0)!.getFgColor()).toBe(1);
  });

  it('works when no more lines fit in the history', async () => {
    const t = terminal(48, 8, true, 10);
    await print(t, session(9));
    for (const [cols, rows] of [
      [67, 8],
      [30, 5],
      [90, 20],
      [48, 8],
    ] as const) {
      resizeTerminal(t, cols, rows);
      const b = t.buffer.active;
      expect(b.length).toBe(b.baseY + rows);
      expect(b.length).toBeLessThanOrEqual(rows + 10);
      expect(
        b
          .getLine(b.baseY + b.cursorY)!
          .translateToString(true)
          .trimEnd(),
      ).toMatch(/AgenticPane>$|^[^ ]*>$/);
    }
  });

  it('changes nothing for a terminal on a Mac or on Linux', async () => {
    const [a, b] = [terminal(48, 14, false), terminal(48, 14, false)];
    await Promise.all([print(a, session(4)), print(b, session(4))]);
    resizeTerminal(a, 67, 14);
    b.resize(67, 14);
    expect([screen(a), cursor(a)]).toEqual([screen(b), cursor(b)]);
  });
});
