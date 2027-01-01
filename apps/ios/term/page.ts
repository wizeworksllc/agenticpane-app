/**
 * The terminal of an agent in the iPhone and iPad app. It is the same code as on the web (apps/web/src/term.ts), in a
 * page without a network. The app holds the line to the computer: what this page asks goes there, and comes back.
 * After a change here or there: node apps/ios/make-term.mjs
 */
import type { DaemonEvent } from '@agenticpane/protocol';
import { openTerm, type TermLine } from '../../web/src/term.ts';

interface Native {
  postMessage(m: { op: string; args: Record<string, unknown> }): Promise<unknown>;
}
const native = (window as unknown as { webkit: { messageHandlers: { line: Native } } }).webkit.messageHandlers.line;
const el = document.getElementById('term')!;
const listeners = new Set<(m: DaemonEvent) => void>();
const link: TermLine = {
  call: (op, args) => native.postMessage({ op, args }),
  watchEvents(f) {
    listeners.add(f);
    return () => listeners.delete(f);
  },
};
let now = { type: false, running: false, up: false };
/** The person may type here now. */
const may = () => now.type && now.running && now.up;
let term: ReturnType<typeof openTerm> | null = null;
let id = '';
let tries = 0;

async function attach() {
  const mine = ++tries;
  // An agent that just starts has no terminal yet.
  for (let i = 0; i < 50 && mine === tries && now.up; i++) {
    try {
      await link.call('term.attach', { id });
      return;
    } catch {
      if (!now.running) return;
      await new Promise((r) => setTimeout(r, 300));
    }
  }
}

Object.assign(window, {
  ap: {
    open(agent: string, shell: boolean) {
      id = agent;
      term = openTerm(el, { link, id, shell, may, tapTypes: true });
      // Without the right to type, a tap opens no keyboard.
      term.t.textarea?.addEventListener('focus', (e) => {
        if (!may()) (e.target as HTMLElement).blur();
      });
      // A tap opens the keyboard, also when the program in the terminal reads the mouse. A drag scrolls and does not.
      el.addEventListener('click', () => {
        if (may()) term?.t.focus();
      });
    },
    set(next: typeof now) {
      const again = (next.up && !now.up) || (next.up && next.running !== now.running);
      const could = may();
      now = next;
      if (!term) return;
      term.t.options.cursorBlink = may();
      term.t.options.disableStdin = !may();
      const box = term.t.textarea;
      if (box) {
        box.readOnly = !may();
        // iOS opens the keyboard only for a text box that gets the cursor now, so it must not have it from before.
        if (could !== may()) box.blur();
      }
      if (again) void attach();
    },
    event(m: { ev: DaemonEvent }) {
      for (const f of listeners) f(m.ev);
    },
    /** A key that the keyboard of an iPad or iPhone does not have. */
    key(data: string) {
      if (!may()) return;
      el.dispatchEvent(new Event('ap-use'));
      void link.call('term.write', { id, data }).catch(() => {});
    },
    /** What the person sees, for our tests. */
    text() {
      const b = term?.t.buffer.active;
      if (!b) return '';
      return Array.from({ length: term!.t.rows }, (_, y) => b.getLine(b.viewportY + y)?.translateToString(true)).join(
        '\n',
      );
    },
  },
});
