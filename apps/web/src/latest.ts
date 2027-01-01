/** The last words of every agent, for its card. Each computer writes down what its agents said. */
import type { RoomItem, RoomPage } from '@agenticpane/protocol';
import { cell, user } from './api.ts';
import type { Conn } from './connect.ts';

/** By `<computer> <agent>`. */
export const latest = cell<ReadonlyMap<string, string>>(new Map());
user.watch(() => {
  if (!user.get()) latest.set(new Map());
});

/** Follows one computer. Call it each time its line opens. */
export function follow(c: Conn): () => void {
  const seen = new Map<string, number>();
  let on = true;
  const take = (items: RoomItem[]) => {
    if (!on) return;
    const next = new Map(latest.get());
    for (const i of items) {
      if (i.kind !== 'agent' || i.n < (seen.get(i.agentId) ?? 0)) continue;
      seen.set(i.agentId, i.n);
      next.set(`${c.computer.id} ${i.agentId}`, i.text.slice(0, 600));
    }
    latest.set(next);
  };
  const off = c.link.watchEvents((e) => {
    if (e.ev === 'said') take([e.item]);
  });
  // An AgenticPane from before 0.2.12 does not know this. Its cards then show only the state.
  c.link.call<RoomPage>('room.read', {}).then(
    (p) => take(p.items),
    () => {},
  );
  return () => {
    on = false;
    off();
  };
}
