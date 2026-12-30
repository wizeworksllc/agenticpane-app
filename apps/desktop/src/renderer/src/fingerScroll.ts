import type { Terminal } from '@xterm/xterm';

/**
 * A finger scrolls the terminal. A drag up or down moves the text line by line. In a full-screen program, which has no
 * lines to scroll back to, it turns into wheel turns, and the terminal tells the program to scroll.
 * After a fast flick it goes on for a moment, and slows down.
 */
export function fingerScroll(el: HTMLElement, t: Terminal): () => void {
  let last: { x: number; y: number; t: number } | null = null;
  let speed = 0;
  let flick = 0;
  let rest = 0;
  const move = (px: number, x: number, y: number) => {
    const screen = el.querySelector<HTMLElement>('.xterm-screen');
    const cell = screen && t.rows ? screen.offsetHeight / t.rows : 16;
    rest += px;
    const lines = Math.trunc(rest / cell);
    if (!lines) return;
    rest -= lines * cell;
    if (t.buffer.active.type === 'normal') return t.scrollLines(lines);
    // A full-screen program, such as Claude Code: one wheel turn for each line, at the place of the finger. The
    // terminal tells the program (or presses the arrow keys for one that does not read the mouse).
    const target = screen ?? t.element;
    for (let i = 0; i < Math.abs(lines); i++)
      target?.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: Math.sign(lines),
          deltaMode: WheelEvent.DOM_DELTA_LINE,
          clientX: x,
          clientY: y,
          bubbles: true,
          cancelable: true,
        }),
      );
  };
  el.addEventListener(
    'touchstart',
    (e) => {
      cancelAnimationFrame(flick);
      const p = e.touches[0];
      last = p && e.touches.length === 1 ? { x: p.clientX, y: p.clientY, t: e.timeStamp } : null;
      speed = 0;
      rest = 0;
    },
    { passive: true },
  );
  el.addEventListener(
    'touchmove',
    (e) => {
      const p = e.touches[0];
      if (!last || !p) return;
      const dy = last.y - p.clientY;
      speed = dy / Math.max(1, e.timeStamp - last.t);
      last = { x: p.clientX, y: p.clientY, t: e.timeStamp };
      move(dy, p.clientX, p.clientY);
    },
    { passive: true },
  );
  el.addEventListener('touchend', () => {
    const at = last;
    last = null;
    if (!at) return;
    let v = speed * 16;
    const go = () => {
      if (Math.abs(v) < 0.5) return;
      move(v, at.x, at.y);
      v *= 0.94;
      flick = requestAnimationFrame(go);
    };
    if (Math.abs(v) > 4) flick = requestAnimationFrame(go);
  });
  return () => cancelAnimationFrame(flick);
}
