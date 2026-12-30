/** One terminal on the screen. It is only a view: the real terminal lives in the terminal host. */
import type { Agent } from '@agenticpane/protocol';
import { isRunning, WHEEL_ONLY } from '@agenticpane/protocol';
import { resizeTerminal } from '@agenticpane/protocol/resize';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import { useEffect, useRef } from 'react';
import { ap, focused, isMac, linkUp, prefs, remote, setPrefs, touch, wantFocus } from './store.ts';

/** The smallest letters that a browser uses before it scrolls to the side. */
const MIN_FONT = 6;

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/**
 * The program in the terminal asks questions, such as "which colors do you have?".
 * The terminal host already answers them. A second answer from here would look like typed text.
 */
function stayQuiet(t: Terminal) {
  const yes = () => true;
  t.parser.registerCsiHandler({ final: 'c' }, yes);
  t.parser.registerCsiHandler({ prefix: '>', final: 'c' }, yes);
  t.parser.registerCsiHandler({ final: 'n' }, yes);
  t.parser.registerCsiHandler({ prefix: '?', final: 'n' }, yes);
  t.parser.registerCsiHandler({ intermediates: '$', final: 'p' }, yes);
  t.parser.registerCsiHandler({ prefix: '?', intermediates: '$', final: 'p' }, yes);
  t.parser.registerDcsHandler({ intermediates: '$', final: 'q' }, yes);
  for (const n of [4, 10, 11, 12]) t.parser.registerOscHandler(n, (d) => d.includes('?'));
}

function keys(t: Terminal, cli: () => Agent['cli'], write: (d: string) => void) {
  t.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown') return true;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const key = e.key.toLowerCase();
    // Shift+Enter makes a new line in the agent's text box, and does not send it.
    if (key === 'enter' && e.shiftKey && !mod && !e.altKey && cli() !== 'shell') {
      write('\x1b\r');
      e.preventDefault();
      return false;
    }
    if (mod && key === 'c' && (t.hasSelection() || e.shiftKey)) {
      void navigator.clipboard.writeText(t.getSelection());
      t.clearSelection();
      e.preventDefault();
      return false;
    }
    // Let the browser paste. The terminal then gets the text in one safe piece.
    if (mod && key === 'v') return false;
    if (mod && !e.altKey && ['=', '+', '-', '0'].includes(key)) {
      setPrefs({ fontSize: key === '0' ? 13 : prefs.get().fontSize + (key === '-' ? -1 : 1) });
      e.preventDefault();
      return false;
    }
    // Keys with Ctrl+Shift are for the app.
    return !(mod && (e.shiftKey || key === 'tab'));
  });
}

export const PICTURE = /^image\/(png|jpeg|gif|webp)$/;
export const base64 = (f: Blob) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).slice(String(r.result).indexOf(',') + 1));
    r.onerror = () => fail(r.error);
    r.readAsDataURL(f);
  });

/**
 * A picture that is pasted or dropped on a terminal. The terminal itself only takes text, so the computer keeps the
 * picture as a file, and the terminal pastes its path. Claude Code shows it as [Image #1].
 */
function pictures(el: HTMLElement, t: Terminal, id: string) {
  const send = async (files: File[]) => {
    for (const f of files) {
      try {
        const { path } = await ap.call('term.image', { id, type: f.type as 'image/png', data: await base64(f) });
        t.paste(`${/\s/.test(path) ? `"${path}"` : path} `);
      } catch {
        // No right to type, or the computer is gone. The text box of the agent stays as it was.
      }
    }
  };
  const picked = (list: DataTransfer | null) => [...(list?.files ?? [])].filter((f) => PICTURE.test(f.type));
  // Before the terminal sees it: text goes on as text, and a picture without text becomes a file.
  el.addEventListener(
    'paste',
    (e) => {
      const files = picked(e.clipboardData);
      if (!files.length || e.clipboardData?.getData('text/plain')) return;
      e.preventDefault();
      e.stopPropagation();
      void send(files);
    },
    true,
  );
  el.addEventListener('dragover', (e) => {
    if ([...(e.dataTransfer?.items ?? [])].some((i) => i.kind === 'file')) e.preventDefault();
  });
  el.addEventListener('drop', (e) => {
    const files = picked(e.dataTransfer);
    if (!files.length) return;
    e.preventDefault();
    void send(files);
  });
}

/**
 * A finger scrolls the terminal. A drag up or down moves the text line by line. In a full-screen program, which has no
 * lines to scroll back to, it turns into wheel turns, and the terminal tells the program to scroll.
 * After a fast flick it goes on for a moment, and slows down.
 */
function fingerScroll(el: HTMLElement, t: Terminal): () => void {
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

const colors = () => ({
  theme: {
    background: css('--terminal-background'),
    foreground: css('--terminal-foreground'),
    cursor: css('--terminal-foreground'),
    cursorAccent: css('--terminal-background'),
    selectionBackground: css('--terminal-selection'),
  },
  // Most tools pick their colors for a dark terminal. On white, make the pale ones dark enough to read.
  minimumContrastRatio: prefs.get().lightTerminals ? 4.5 : 1,
});

export function Term({ agent }: { agent: Agent }) {
  const box = useRef<HTMLDivElement>(null);
  const cli = useRef(agent.cli);
  cli.current = agent.cli;
  const running = isRunning(agent.status);
  const up = linkUp.use();
  const { id } = agent;
  const term = useRef<{ t: Terminal; fit: () => void } | null>(null);

  useEffect(() => {
    const el = box.current!;
    const t = new Terminal({
      allowProposedApi: true,
      fontFamily: css('--font-mono'),
      fontSize: prefs.get().fontSize,
      fontWeight: 400,
      fontWeightBold: 700,
      lineHeight: 1.15,
      scrollback: 5000,
      cursorBlink: true,
      macOptionIsMeta: true,
      ...colors(),
    });
    const fitter = new FitAddon();
    t.loadAddon(fitter);
    t.loadAddon(new WebLinksAddon((_e, url) => ap.openLink(url)));
    stayQuiet(t);
    // A wheel turn for a full-screen program goes as a scroll, which also a browser that may only read can send.
    const write = (data: string) =>
      void ap.call(WHEEL_ONLY.test(data) ? 'term.scroll' : 'term.write', { id, data }).catch(() => {});
    keys(t, () => cli.current, write);
    t.open(el);
    // On a touch screen a tap scrolls or picks the pane. It does not open the keyboard: typing goes in the box below.
    if (touch) t.textarea?.setAttribute('inputmode', 'none');
    pictures(el, t, id);
    const stopScroll = fingerScroll(el, t);
    // A browser draws the normal way: graphics on phones and in some browsers lose their context too often.
    if (!remote)
      try {
        const gl = new WebglAddon();
        gl.onContextLoss(() => gl.dispose());
        t.loadAddon(gl);
      } catch {
        // No graphics card help. The normal way of drawing is slower, but it works.
      }

    /** The size that the terminal has now, as far as we know. Another screen can change it. */
    let size = '';
    /**
     * True while this screen is the one in use, so its size counts. A pane can change its size without the person,
     * such as when a question bar goes away on both screens at once. Then only the screen in use takes the size.
     */
    // A browser starts as a guest: opening the page must not change the terminals on the computer.
    let mine = !remote;
    /** The sizes that this screen asked for last. Their echo from the computer can come after a newer one. */
    const sent: string[] = [];
    let gone = false;
    /**
     * A terminal has one size, and the screen that the person uses last sets it: it opens, clicks, types or changes
     * the size of the pane. The other screens follow that size. In a browser the letters then get smaller until every
     * column fits. Only below MIN_FONT does the pane scroll to the side. A pane that is too short for all rows shows
     * the bottom, where the agent talks and asks.
     */
    const fitLetters = () => {
      const screen = el.querySelector<HTMLElement>('.xterm-screen');
      if (!screen || gone) return;
      const max = prefs.get().fontSize;
      const now = t.options.fontSize ?? max;
      const w = screen.offsetWidth;
      if (!w || !el.clientWidth) return;
      const scale = el.clientWidth / w;
      const next = Math.max(MIN_FONT, Math.min(max, Math.floor(now * scale * 2) / 2));
      if (next === now) return keepBottom();
      t.options.fontSize = next;
      // Cells round to whole pixels, so measure once more.
      requestAnimationFrame(fitLetters);
    };
    /** True while the person has not scrolled up to read. */
    let atBottom = true;
    const keepBottom = () => {
      if (remote && atBottom) el.scrollTop = el.scrollHeight;
    };
    if (remote)
      el.addEventListener('scroll', () => {
        atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 8;
      });
    const fit = (take = mine) => {
      if (gone) return;
      // A browser that may only look at the terminal never changes it.
      if (remote && !remote.can('term.resize')) return fitLetters();
      // Measure with the letters at their full size.
      if (remote) t.options.fontSize = prefs.get().fontSize;
      const d = fitter.proposeDimensions();
      if (!d || !(d.cols > 1) || !(d.rows > 1)) return fitLetters();
      if (!take) return remote ? fitLetters() : undefined;
      const next = `${d.cols}x${d.rows}`;
      if (next === size) return remote ? fitLetters() : undefined;
      size = next;
      sent.push(next);
      if (sent.length > 6) sent.shift();
      // Text that waits was made for the old size, so it must be drawn first.
      t.write('', () => gone || resizeTerminal(t, d.cols, d.rows));
      ap.call('term.resize', { id, cols: d.cols, rows: d.rows }).catch(() => {
        size = ''; // not ready yet, so try again at the next chance
      });
    };
    let timer = 0;
    const later = () => {
      clearTimeout(timer);
      timer = window.setTimeout(fit, 40);
    };
    const watcher = new ResizeObserver(later);
    watcher.observe(el);

    // The person is back on this screen: it takes the size again.
    const use = () => {
      if (document.visibilityState !== 'visible') return;
      mine = true;
      fit();
    };
    // On the computer any press or key in the window counts. In a browser only typing into this terminal counts: a
    // key in it, or a line from the typing box (ap-use). A tap or a scroll never changes the size: a size change
    // reaches the agent, and a full-screen program such as Claude Code draws again and may stop what it shows.
    const global = !remote;
    /** A browser is done with this terminal: the computer gets its own size back. */
    const giveBack = () => {
      if (!remote || !mine) return;
      mine = false;
      size = '';
      ap.call('term.release', { id }).catch(() => {});
      fitLetters();
    };
    const hidden = () => {
      if (document.visibilityState === 'hidden') giveBack();
    };
    if (global) {
      window.addEventListener('focus', use);
      document.addEventListener('visibilitychange', use);
      window.addEventListener('pointerdown', use, true);
      window.addEventListener('keydown', use, true);
      el.addEventListener('pointerdown', use);
    } else {
      el.addEventListener('keydown', use, true);
      el.addEventListener('ap-release', giveBack);
      document.addEventListener('visibilitychange', hidden);
      window.addEventListener('pagehide', giveBack);
    }
    el.addEventListener('ap-use', use);

    const off = ap.on('daemon', (m) => {
      if (m.ev === 'term.size' && m.id === id) {
        const theirs = `${m.cols}x${m.rows}`;
        // Another screen took the size. It keeps it until the person uses this screen again. When a browser gives
        // the size back, it is the one that this screen asked for last: then it is this screen's again.
        if (!remote && theirs === sent.at(-1)) mine = true;
        else if (theirs !== size && !sent.includes(theirs)) mine = false;
        size = theirs;
        // Text that came before was for the old size, so draw it first.
        t.write('', () => {
          if (gone) return;
          if (t.cols !== m.cols || t.rows !== m.rows) resizeTerminal(t, m.cols, m.rows);
          if (remote) fitLetters();
        });
        return;
      }
      if ((m.ev !== 'term.data' && m.ev !== 'term.snapshot') || m.id !== id) return;
      const done = () => {
        ap.shown(m.data.length);
        keepBottom();
      };
      if (m.ev === 'term.data') {
        t.write(m.data, done);
        return;
      }
      // Older text that still waits is also in this picture of the screen. Draw it first, then clear it all.
      t.write('', () => {
        if (gone) return;
        t.reset();
        // The computer of the terminal counts, not the one with this screen.
        t.options.windowsPty = m.windowsPty;
        t.options.reflowCursorLine = !!m.windowsPty;
        t.resize(m.cols, m.rows);
      });
      t.write(m.data, () => {
        done();
        if (gone) return;
        size = '';
        fit();
      });
    });
    t.onData(write);
    t.onBinary(write);
    const onFocus = () => focused.set(id);
    el.addEventListener('focusin', onFocus);
    const offPrefs = prefs.watch(() => {
      // In a browser this is the biggest size. The fit makes it smaller again where it must.
      Object.assign(t.options, { fontSize: prefs.get().fontSize, ...colors() });
      later();
    });
    const takeFocus = () => {
      if (wantFocus.get()?.id === id) t.focus();
    };
    const offFocus = wantFocus.watch(takeFocus);
    takeFocus();
    term.current = { t, fit };
    Object.assign(el, { terminal: t }); // for our tests, which read what the user sees
    // The letters must be there before we measure them.
    void Promise.all([400, 500, 700].map((w) => document.fonts.load(`${w} 13px "JetBrains Mono"`))).then(() => {
      t.options.fontFamily = `${css('--font-mono')}, monospace`;
      later();
    });
    return () => {
      gone = true;
      stopScroll();
      clearTimeout(timer);
      if (global) {
        window.removeEventListener('focus', use);
        document.removeEventListener('visibilitychange', use);
        window.removeEventListener('pointerdown', use, true);
        window.removeEventListener('keydown', use, true);
      } else {
        giveBack();
        document.removeEventListener('visibilitychange', hidden);
        window.removeEventListener('pagehide', giveBack);
      }
      watcher.disconnect();
      off();
      offPrefs();
      offFocus();
      term.current = null;
      void ap.call('term.detach', { id }).catch(() => {});
      // The browser allows about 16 graphics contexts, and frees one only when it cleans its memory. So give ours back
      // now, or a terminal that is still open loses its own.
      const drawn = [...el.querySelectorAll('canvas')].map((c) => c.getContext('webgl2'));
      t.dispose();
      for (const gl of drawn) gl?.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, [id]);

  // Join the terminal when it starts, and again when the daemon was away.
  useEffect(() => {
    if (!up) return;
    let stop = false;
    void (async () => {
      for (let i = 0; !stop && i < 100; i++) {
        try {
          term.current?.fit();
          await ap.call('term.attach', { id });
          return;
        } catch {
          // An agent that just starts has no terminal yet. An agent that ended long ago never gets one.
          if (!running) return;
          await new Promise((r) => setTimeout(r, 200));
        }
      }
    })();
    return () => {
      stop = true;
    };
  }, [id, running, up]);

  return (
    <div
      ref={box}
      data-term={id}
      className="term absolute inset-0 m-2 mr-0.5 overflow-hidden"
      // No scrollbars: one that comes and goes makes the pane narrower and wider, and the text jumps.
      style={remote ? { overflow: 'auto', scrollbarWidth: 'none' } : undefined}
    />
  );
}
