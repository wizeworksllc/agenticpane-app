/**
 * What you and the agents of this computer said to each other, for the one chat of the web app.
 * It is a record: each message is written down when it is said, and never changes. So going back in a conversation of
 * Claude Code does not change it. Only the words of the person and the last answer of each turn are kept: never the
 * thinking, and never what a tool reads. The words of an agent go when the agent is removed.
 */
import type { RoomItem, RoomPage } from '@agenticpane/protocol';

const MAX_TEXT = 20_000;
const MAX_PAGE = 400_000;
const PAGE = 300;
/** A message that we typed, until the CLI tells us that it got it. */
const WAIT_MS = 30 * 60_000;

export interface RoomStore {
  addSaid(i: Omit<RoomItem, 'n'>): number;
  /** The newest ones after `after`, the newest first. */
  said(after: number, max: number): RoomItem[];
}

const flat = (t: string) => t.replace(/\s+/g, ' ').trim();
/** Claude Code also gives its own notes as a message of the person, inside tags. */
const isNote = (t: string) => /^<[a-z][\w-]*>/.test(t);

export class Room {
  private store: RoomStore;
  private onItem: (i: RoomItem) => void;
  private typed = new Map<string, { text: string; at: number }[]>();

  constructor(store: RoomStore, onItem: (i: RoomItem) => void) {
    this.store = store;
    this.onItem = onItem;
  }

  add(agentId: string, kind: RoomItem['kind'], words: string) {
    const all = words.trim();
    if (!all) return;
    const text = all.length > MAX_TEXT ? `${all.slice(0, MAX_TEXT)}…` : all;
    const item = { agentId, kind, text, at: Date.now() };
    this.onItem({ ...item, n: this.store.addSaid(item) });
  }

  /** A message that AgenticPane itself gives to the agent. Its CLI tells us the same words later. */
  sent(agentId: string, text: string) {
    if (!text.trim()) return;
    const list = (this.typed.get(agentId) ?? []).filter((t) => Date.now() - t.at < WAIT_MS);
    this.typed.set(agentId, [...list, { text: flat(text), at: Date.now() }]);
    this.add(agentId, 'you', text);
  }

  /** The CLI got a message: from us, or typed in its terminal. It can join messages that waited. */
  heard(agentId: string, text: string) {
    if (!text.trim() || isNote(text.trim())) return;
    const words = flat(text);
    const list = this.typed.get(agentId) ?? [];
    const ours = list.filter((t) => words.includes(t.text));
    if (!ours.length) return this.add(agentId, 'you', text);
    this.typed.set(
      agentId,
      list.filter((t) => !ours.includes(t)),
    );
  }

  read(after: number): RoomPage {
    const newest = this.store.said(after, PAGE + 1);
    let size = 0;
    let count = 0;
    for (const i of newest) {
      size += i.text.length;
      if (count === PAGE || (size > MAX_PAGE && count > 0)) break;
      count++;
    }
    return { items: newest.slice(0, count).reverse(), more: count < newest.length, now: Date.now() };
  }

  forget(agentId: string) {
    this.typed.delete(agentId);
  }
}
