/** One message to all the agents that you picked. */
import { useState } from 'react';
import { say } from './AgentWindow.tsx';
import type { Item } from './agents.ts';

export function Several({
  targets,
  hint,
  pickAll,
  keep,
  close,
}: {
  targets: Item[];
  hint: string | null;
  pickAll: () => void;
  /** Only these stay picked. */
  keep: (ids: string[]) => void;
  close: () => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = targets.length;
  const send = async () => {
    if (busy || !n || !text.trim()) return;
    setBusy(true);
    setError(null);
    const to = targets;
    const done = await Promise.allSettled(to.map((i) => say(i.c, i.a.id, text.trim())));
    setBusy(false);
    const bad = to.flatMap((i, at) => {
      const r = done[at]!;
      return r.status === 'rejected' ? [{ i, why: (r.reason as Error).message }] : [];
    });
    if (!bad.length) return close();
    // The words stay, and only the ones that did not get them stay picked. So a second try sends nothing twice.
    keep(bad.map((b) => b.i.id));
    const rest = bad.length > 1 ? ` And ${bad.length - 1} more did not get it.` : '';
    setError(`${bad[0]!.i.name} did not get it: ${bad[0]!.why}${rest}`);
  };
  return (
    <section className="g-several" aria-label="Message several agents" data-several>
      <p role="status" className="min-h-5 text-sm font-bold">
        {error ?? hint ?? (n ? `${n} ${n === 1 ? 'agent' : 'agents'} picked` : 'Tap the agents you want to message.')}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          rows={Math.min(5, text.split('\n').length)}
          aria-label="Message to the picked agents"
          placeholder="One message for all of them"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            void send();
          }}
        />
        <button type="button" className="g-btn" disabled={busy} onClick={pickAll}>
          Pick all shown
        </button>
        <button type="button" className="g-btn" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button type="submit" className="g-btn g-go" disabled={busy || !n || !text.trim()}>
          Send
        </button>
      </form>
    </section>
  );
}
