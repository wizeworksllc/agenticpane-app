/** The live terminal of an agent, in a window over the grid. See term.ts. */
import type { Terminal } from '@xterm/xterm';
import { useEffect, useRef } from 'react';
import type { Link } from './connect.ts';
import { openTerm } from './term.ts';

const touch = matchMedia('(pointer: coarse)').matches;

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
    const { t, close } = openTerm(box.current!, { link, id, shell, may: () => may.current, tapTypes: !touch });
    term.current = t;
    return () => {
      term.current = null;
      close();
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
