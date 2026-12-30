/**
 * The live terminal of an agent, to read and to scroll. It never types and never changes the size on the computer: the
 * letters get smaller until every column fits. The desk has the full terminal.
 */
import type { DaemonEvent } from '@agenticpane/protocol';
import { WHEEL_ONLY } from '@agenticpane/protocol';
import { resizeTerminal } from '@agenticpane/protocol/resize';
import { Terminal } from '@xterm/xterm';
import { useEffect, useRef } from 'react';
import { fingerScroll } from '../../desktop/src/renderer/src/fingerScroll.ts';
import type { Link } from './connect.ts';

const MAX_FONT = 14;
const MIN_FONT = 6;
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export default function FleetTerm({
  link,
  id,
  up,
  running,
}: {
  link: Link;
  id: string;
  up: boolean;
  running: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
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
      theme: {
        background: css('--terminal-background'),
        foreground: css('--terminal-foreground'),
        cursor: css('--terminal-foreground'),
        selectionBackground: css('--terminal-selection'),
      },
    });
    t.open(el);
    t.textarea?.setAttribute('inputmode', 'none');
    t.attachCustomKeyEventHandler(() => false);
    // Only wheel turns get out, so that a full-screen program such as Claude Code can scroll.
    t.onData((data) => {
      if (WHEEL_ONLY.test(data)) void link.call('term.scroll', { id, data }).catch(() => {});
    });
    t.onBinary((data) => {
      if (WHEEL_ONLY.test(data)) void link.call('term.scroll', { id, data }).catch(() => {});
    });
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
    const watcher = new ResizeObserver(() => {
      // Start from the full size, so that a wider pane gets bigger letters again.
      t.options.fontSize = MAX_FONT;
      requestAnimationFrame(fit);
    });
    watcher.observe(el);
    const off = link.watchEvents((m: DaemonEvent) => {
      if (m.ev === 'term.size' && m.id === id)
        t.write('', () => {
          if (gone) return;
          resizeTerminal(t, m.cols, m.rows);
          fit();
        });
      else if (m.ev === 'term.data' && m.id === id) t.write(m.data, keepBottom);
      else if (m.ev === 'term.snapshot' && m.id === id) {
        t.write('', () => {
          if (gone) return;
          t.reset();
          t.options.windowsPty = m.windowsPty;
          t.options.reflowCursorLine = !!m.windowsPty;
          t.resize(m.cols, m.rows);
        });
        t.write(m.data, fit);
      }
    });
    Object.assign(el, { terminal: t }); // for our tests, which read what the person sees
    return () => {
      gone = true;
      stopScroll();
      watcher.disconnect();
      off();
      void link.call('term.detach', { id }).catch(() => {});
      t.dispose();
    };
  }, [link, id]);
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
