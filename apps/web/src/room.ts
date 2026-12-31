/** The one chat: what you and all agents said, on every computer. Each computer keeps its own part. */
import type { RoomItem, RoomPage } from '@agenticpane/protocol';
import { cell, user } from './api.ts';
import type { Conn, Link } from './connect.ts';

export interface Part {
  items: RoomItem[];
  more: boolean;
  /** How far the clock of that computer is ahead of ours. */
  ahead: number;
  /** It runs an AgenticPane from before the one chat. */
  old: boolean;
  error: string | null;
}
const EMPTY: Part = { items: [], more: false, ahead: 0, old: false, error: null };

/** By the id of the computer. */
export const room = cell<ReadonlyMap<string, Part>>(new Map());
user.watch(() => {
  if (!user.get()) room.set(new Map());
});

const partOf = (id: string) => room.get().get(id) ?? EMPTY;
const put = (id: string, p: Partial<Part>) => room.set(new Map(room.get()).set(id, { ...partOf(id), ...p }));

function join(a: RoomItem[], b: RoomItem[]): RoomItem[] {
  const all = new Map([...a, ...b].map((i) => [i.n, i]));
  return [...all.values()].sort((x, y) => x.n - y.n);
}

/** Follows the chat of one computer, from the last message that we have. Call it each time its line opens. */
export function follow(c: Conn): () => void {
  const { link } = c;
  const { id } = c.computer;
  let on = true;
  const off = link.watchEvents((e) => {
    if (e.ev === 'said') put(id, { items: join(partOf(id).items, [e.item]) });
  });
  void (async (l: Link) => {
    try {
      const have = partOf(id).items;
      const after = have.at(-1)?.n ?? 0;
      const page = await l.call<RoomPage>('room.read', { after });
      if (!on) return;
      const now = partOf(id);
      // With a gap in between, the old part would look as if nothing is missing.
      const keep = after && page.more ? now.items.filter((i) => i.n > after) : now.items;
      const more = after && !page.more ? now.more : page.more;
      put(id, { items: join(keep, page.items), more, ahead: page.now - Date.now(), old: false, error: null });
    } catch (e) {
      const { message } = e as Error;
      // An older AgenticPane does not know this question, and says it so.
      if (on) put(id, /not allowed to do that/.test(message) ? { old: true } : { error: message });
    }
  })(link);
  return () => {
    on = false;
    off();
  };
}

// ---------- what you write

/** Kept here, so that it is still there when you come back from another page. */
export const draft = cell('');
/** The agent that you just started. The chat puts its tag in the box when its computer tells its name. */
export const addressTo = cell<{ computer: string; agent: string } | null>(null);
user.watch(() => {
  if (user.get()) return;
  draft.set('');
  addressTo.set(null);
});
