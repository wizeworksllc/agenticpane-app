/**
 * The live terminal of an agent, in a window over the grid. With the right to type it is a full terminal. A terminal
 * has one size, and the screen that the person types on sets it. So this one only follows the size (the letters get
 * smaller until every column fits) until the person types here, and it gives the size back when the window closes.
 */
import type { DaemonEvent } from '@agenticpane/protocol';
import { WHEEL_ONLY } from '@agenticpane/protocol';
import { resizeTerminal } from '@agenticpane/protocol/resize';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import { useEffect, useRef } from 'react';
import { fingerScroll } from '../../desktop/src/renderer/src/fingerScroll.ts';
import { onlyMoves, stayQuiet, withMouse } from '../../desktop/src/renderer/src/quiet.ts';
import type { Link } from './connect.ts';

const MAX_FONT = 14;
const MIN_FONT = 6;
const touch = matchMedia('(pointer: coarse)').matches;
const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function keys(t: Terminal, shell: boolean, write: (d: string) => void) {
  t.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown') return true;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const key = e.key.toLowerCase();
    // Shift+Enter makes a new line in the agent's text box, and does not send it.
    if (key === 'enter' && e.shiftKey && !mod && !e.altKey && !shell) {
      write('\x1b\r');
      e.preventDefault();
      return false;
    }
    if (mod && key === 'c' && t.hasSelection()) {
      void navigator.clipboard.writeText(t.getSelection());
      t.clearSelection();
      e.preventDefault();
      return false;
    }
    // Let the browser paste. The terminal then gets the text in one safe piece.
    return !(mod && key === 'v');
  });
}

export default function FleetTerm({
  link,
  id,
  up,
  running,
  type,
  shell,
}: {
  link: Link;
  id: string;
  up: boolean;
  running: boolean;
  /** This browser may type here. */
  type: boolean;
  shell: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const may = useRef(type);
  may.current = type && running;
  const term = useRef<Terminal | null>(null);
  useEffect(() => {
    const el = box.current!;
    let gone = false;
    const t = new Terminal({
      allowProposedApi: true,
      fontFamily: `${css('--font-mono')}, monospace`,
      fontSize: MAX_FONT,
      fontWeight: 400,
      fontWeightBold: 700,
      lineHeight: 1.15,
      scrollback: 5000,
      macOptionIsMeta: true,
      theme: {
        background: css('--terminal-background'),
        foreground: css('--terminal-foreground'),
        cursor: css('--terminal-foreground'),
        cursorAccent: css('--terminal-background'),
        selectionBackground: css('--terminal-selection'),
      },
    });
    const fitter = new FitAddon();
    t.loadAddon(fitter);
    t.loadAddon(
      new WebLinksAddon((_e, url) => {
        if (/^https?:\/\//.test(url)) window.open(url, '_blank', 'noopener,noreferrer');
      }),
    );
    stayQuiet(t);
    const write = (data: string) => {
      if (onlyMoves(data)) return;
      // Wheel turns only read, so they go out without the right to type.
      if (WHEEL_ONLY.test(data)) void link.call('term.scroll', { id, data }).catch(() => {});
      else if (may.current) void link.call('term.write', { id, data }).catch(() => {});
    };
    keys(t, shell, write);
    t.open(el);
    // On a touch screen a tap must not open the keyboard. The box below is for typing there.
    if (touch) t.textarea?.setAttribute('inputmode', 'none');
    t.onData(write);
    t.onBinary(write);
    const stopScroll = fingerScroll(el, t);

    let atBottom = true;
    const keepBottom = () => {
      if (atBottom) el.scrollTop = el.scrollHeight;
    };
    el.addEventListener('scroll', () => {
      atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 8;
    });
    const fit = () => {
      const screen = el.querySelector<HTMLElement>('.xterm-screen');
      if (gone || !screen?.offsetWidth || !el.clientWidth) return;
      const now = t.options.fontSize ?? MAX_FONT;
      const next = Math.floor(now * (el.clientWidth / screen.offsetWidth) * 2) / 2;
      const size = Math.max(MIN_FONT, Math.min(MAX_FONT, next));
      if (size === now) return keepBottom();
      t.options.fontSize = size;
      requestAnimationFrame(fit);
    };

    /** The size that this window asked for, while the terminal is ours. */
    let mine: string | null = null;
    /** What it asked for last. The echo of an older one can come after a newer one, and is not another screen. */
    const sent: string[] = [];
    let unheard = 0;
    /** The size for which we asked the screen again. Once is enough: an agent that ended keeps its old size. */
    let asked = '';
    const claim = () => {
      if (gone || !may.current || document.visibilityState !== 'visible') return;
      t.options.fontSize = MAX_FONT;
      const d = fitter.proposeDimensions();
      if (!d || !(d.cols > 1) || !(d.rows > 1)) return;
      const next = `${d.cols}x${d.rows}`;
      if (next === mine) return;
      mine = next;
      sent.push(next);
      if (sent.length > 6) sent.shift();
      link.call('term.resize', { id, cols: d.cols, rows: d.rows }).then(
        () => {
          // A terminal from before 22 December 2026 does not tell its new size. Then we ask for the screen again, or the
          // lines of the new size land on a screen of the old one.
          clearTimeout(unheard);
          unheard = window.setTimeout(() => {
            if (gone || mine !== next || next === asked || (t.cols === d.cols && t.rows === d.rows)) return;
            asked = next;
            void link.call('term.attach', { id }).catch(() => {});
          }, 400);
        },
        () => {
          mine = null;
        },
      );
    };
    const giveBack = () => {
      if (mine === null) return;
      const had = mine;
      mine = null;
      link.call('term.release', { id }).then(
        () => {
          clearTimeout(unheard);
          unheard = window.setTimeout(() => {
            if (!gone && mine === null && `${t.cols}x${t.rows}` === had)
              void link.call('term.attach', { id }).catch(() => {});
          }, 400);
        },
        () => {},
      );
    };
    const hidden = () => {
      if (document.visibilityState === 'hidden') giveBack();
    };
    el.addEventListener('keydown', claim, true);
    el.addEventListener('ap-use', claim);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', giveBack);

    let timer = 0;
    const watcher = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (mine !== null) return claim();
        // Start from the full size, so that a wider window gets bigger letters again.
        t.options.fontSize = MAX_FONT;
        requestAnimationFrame(fit);
      }, 40);
    });
    watcher.observe(el);
    const off = link.watchEvents((m: DaemonEvent) => {
      if (m.ev === 'term.size' && m.id === id) {
        // Another screen took it. It keeps it until the person types here again.
        if (mine !== null && !sent.includes(`${m.cols}x${m.rows}`)) mine = null;
        t.write('', () => {
          if (gone) return;
          resizeTerminal(t, m.cols, m.rows);
          fit();
        });
      } else if (m.ev === 'term.data' && m.id === id) t.write(m.data, keepBottom);
      else if (m.ev === 'term.snapshot' && m.id === id) {
        t.write('', () => {
          if (gone) return;
          t.reset();
          t.options.windowsPty = m.windowsPty;
          t.options.reflowCursorLine = !!m.windowsPty;
          t.resize(m.cols, m.rows);
        });
        t.write(withMouse(m.data), () => {
          if (mine === null) return fit();
          // The line was gone for a moment, and the computer took its size back.
          mine = '';
          claim();
        });
      }
    });
    term.current = t;
    Object.assign(el, { terminal: t }); // for our tests, which read what the person sees
    return () => {
      gone = true;
      term.current = null;
      stopScroll();
      clearTimeout(timer);
      clearTimeout(unheard);
      watcher.disconnect();
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', giveBack);
      giveBack();
      off();
      void link.call('term.detach', { id }).catch(() => {});
      t.dispose();
    };
  }, [link, id, shell]);
  useEffect(() => {
    if (term.current) term.current.options.cursorBlink = type && running;
  }, [type, running, link, id]);
  useEffect(() => {
    if (!up) return;
    let stop = false;
    void (async () => {
      // An agent that just starts has no terminal yet.
      for (let i = 0; !stop && i < 50; i++) {
        try {
          await link.call('term.attach', { id });
          return;
        } catch {
          if (!running) return;
          await new Promise((r) => setTimeout(r, 300));
        }
      }
    })();
    return () => {
      stop = true;
    };
  }, [link, id, up, running]);
  return (
    <div
      ref={box}
      data-term={id}
      className="term absolute inset-0 m-2 overflow-auto"
      style={{ scrollbarWidth: 'none' }}
    />
  );
}
