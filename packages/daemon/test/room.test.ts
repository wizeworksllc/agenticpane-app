import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RoomItem } from '@agenticpane/protocol';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Room } from '../src/room.ts';
import { Store } from '../src/store.ts';

let dir = '';
let store: Store;
let told: RoomItem[] = [];
let room: Room;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-room-'));
  store = new Store(dir);
  told = [];
  room = new Room(store, (i) => told.push(i));
});
afterEach(() => {
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
const words = () => room.read(0).items.map((i) => `${i.kind}: ${i.text}`);

it('keeps what was said, in order, and tells it at once', () => {
  room.sent('a', 'What time is it?');
  room.heard('a', 'What time is it?');
  room.add('a', 'agent', 'Ten.');
  expect(words()).toEqual(['you: What time is it?', 'agent: Ten.']);
  expect(told).toEqual(room.read(0).items);
  expect(room.read(told[0]!.n).items).toEqual([told[1]]);
});

it('hears what somebody types in the terminal, but writes our own message only once', () => {
  room.sent('a', 'first\nline');
  room.sent('a', 'second');
  room.heard('a', 'first line\nsecond');
  room.heard('a', 'typed there');
  room.heard('a', 'second');
  room.heard('a', '<task-notification>done</task-notification>');
  expect(words()).toEqual(['you: first\nline', 'you: second', 'you: typed there', 'you: second']);
});

it('gives the newest part, and says that there is more', () => {
  for (let i = 0; i < 301; i++) room.add('a', 'agent', `${i}`);
  const page = room.read(0);
  expect([page.items.length, page.items[0]!.text, page.items.at(-1)!.text, page.more]).toEqual([300, '1', '300', true]);
  expect(room.read(page.items.at(-2)!.n)).toMatchObject({ items: [{ text: '300' }], more: false });
  room.add('a', 'agent', 'x'.repeat(50_000));
  expect(told.at(-1)!.text.length).toBe(20_001);
});

it('forgets an agent that is removed', () => {
  room.add('a', 'agent', 'one');
  room.add('b', 'agent', 'two');
  store.removeAgent('a');
  expect(words()).toEqual(['agent: two']);
});
