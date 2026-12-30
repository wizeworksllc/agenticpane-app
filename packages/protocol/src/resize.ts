/**
 * Changes the size of a terminal that shows a program on Windows.
 *
 * Windows keeps its own copy of the screen, without the lines that scrolled away. When the width changes, it breaks
 * the lines on that screen again, from the top. xterm.js also counts the lines that scrolled away: it pulls some of
 * them back, or pushes more away. The two then disagree about the row of the cursor, and new text lands on old text.
 * So xterm.js only breaks the lines that scrolled away, and we lay out the screen in the way of Windows
 * (TextBuffer::Reflow in the Windows Terminal project).
 */

interface Line {
  readonly length: number;
  isWrapped: boolean;
  getWidth(x: number): number;
  getString(x: number): string;
  setCellFromCodepoint(x: number, code: number, width: number, attr: unknown): void;
  copyCellsFrom(from: Line, fromX: number, toX: number, count: number, reverse: boolean): void;
}
interface Buffer {
  x: number;
  y: number;
  ybase: number;
  ydisp: number;
  readonly lines: {
    readonly length: number;
    get(i: number): Line | undefined;
    push(l: Line): void;
    pop(): Line | undefined;
  };
  getBlankLine(attr: unknown): Line;
}
/** The parts inside xterm.js that we need. Its public side can read the screen, but not move it. */
interface Core {
  buffers: { normal: Buffer };
  _bufferService: { _onScroll: { fire(y: number): void } };
}
export interface Resizable {
  readonly cols: number;
  readonly rows: number;
  readonly options: { windowsPty?: { backend?: string } };
  resize(cols: number, rows: number): void;
}
const PLAIN = { fg: 0, bg: 0, extended: { ext: 0, urlId: 0 } };

/** Where the text of a row ends. Windows does not count the spaces at the end. */
function end(l: Line): number {
  let n = l.length;
  while (n > 0 && l.getWidth(n - 1) !== 0 && l.getString(n - 1).trim() === '') n--;
  return n;
}

/** A piece of an old row, and its place in a new row. */
interface Piece {
  from: Line;
  fromX: number;
  toX: number;
  count: number;
}
interface Row {
  wrapped: boolean;
  pieces: Piece[];
}

/** The rows of the screen after Windows breaks the lines again, and the cursor in them. */
function layout(old: Line[], at: { x: number; y: number }, cols: number, rows: number) {
  let last = old.length - 1;
  while (last > at.y && end(old[last]!) === 0) last--;
  const out: Row[] = [{ wrapped: old[0]!.isWrapped, pieces: [] }];
  const cursor = { x: 0, y: 0 };
  let x = 0;
  // Text below the cursor may not push the cursor off the screen. What does not fit is lost, also on Windows.
  let limit = Number.POSITIVE_INFINITY;
  for (let i = 0; i <= last && out.length <= limit; i++) {
    const l = old[i]!;
    const cx = Math.min(at.x, l.length - 1);
    const after = old[i + 1];
    const goesOn = !!after?.isWrapped;
    let stop = goesOn ? l.length : end(l);
    // A wide letter that did not fit leaves one empty cell at the end of the row. It is not text.
    if (goesOn && after.getWidth(0) === 2 && l.getString(stop - 1) === '') stop--;
    // Windows always keeps the cell under the cursor.
    if (i === at.y) stop = Math.max(stop, cx + 1);
    for (let from = 0; from < stop; ) {
      const w = Math.max(1, l.getWidth(from));
      if (x + w > cols) {
        x = 0;
        out.push({ wrapped: true, pieces: [] });
      }
      if (i === at.y && cx >= from && cx < from + w) {
        cursor.x = x;
        cursor.y = out.length - 1;
        limit = cursor.y + rows;
      }
      const { pieces } = out.at(-1)!;
      const p = pieces.at(-1);
      if (p && p.from === l && p.fromX + p.count === from) p.count += w;
      else pieces.push({ from: l, fromX: from, toX: x, count: w });
      x += w;
      from += w;
    }
    if (!goesOn && i < last) {
      x = 0;
      out.push({ wrapped: false, pieces: [] });
    }
  }
  return { rows: out.slice(0, limit), cursor };
}

export function resizeTerminal(t: Resizable, cols: number, rows: number) {
  if (t.options.windowsPty?.backend !== 'conpty' || (t.cols === cols && t.rows === rows)) return t.resize(cols, rows);
  const core = (t as unknown as { _core: Core })._core;
  const b = core.buffers.normal;
  const reading = b.ybase - b.ydisp;
  const old = Array.from({ length: t.rows }, (_, i) => b.lines.get(b.ybase + i)!);
  const next = layout(old, b, cols, rows);

  // An empty screen under the lines that scrolled away, so xterm.js breaks only those.
  for (const _ of old) b.lines.pop();
  for (const _ of old) b.lines.push(b.getBlankLine(PLAIN));
  b.x = 0;
  b.y = 0;
  t.resize(cols, rows);

  while (b.lines.length > b.ybase + b.y) b.lines.pop();
  // The first row can be the rest of a line that scrolled away. They stay one line only when no gap is between them.
  const above = b.lines.get(b.lines.length - 1);
  if (!above || end(above) < cols) next.rows[0]!.wrapped = false;
  for (const [i, r] of next.rows.entries()) {
    const l = b.getBlankLine(PLAIN);
    l.isWrapped = r.wrapped;
    for (const p of r.pieces) l.copyCellsFrom(p.from, p.fromX, p.toX, p.count, false);
    // A line that goes on has no empty cells, or a copy of the screen for a new window breaks it in another place.
    if (next.rows[i + 1]?.wrapped) {
      const used = r.pieces.reduce((n, p) => n + p.count, 0);
      for (let x = 0; x < used; x++)
        if (l.getString(x) === '' && l.getWidth(x) === 1) l.setCellFromCodepoint(x, 32, 1, PLAIN);
    }
    b.lines.push(l);
  }
  const gone = Math.max(0, next.rows.length - rows);
  for (let n = next.rows.length - gone; n < rows; n++) b.lines.push(b.getBlankLine(PLAIN));
  b.ybase = b.lines.length - rows;
  b.x = next.cursor.x;
  b.y = Math.max(0, next.cursor.y - gone);
  // A person who scrolled up to read stays about there.
  b.ydisp = Math.max(0, b.ybase - reading);
  core._bufferService._onScroll.fire(b.ydisp);
}
