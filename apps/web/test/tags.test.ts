import type { Agent, AppState } from '@agenticpane/protocol';
import { describe, expect, it } from 'vitest';
import { hints, type Machine, machineTags, parse, targetsOf, typing } from '../src/tags.ts';

const agent = (id: string, title: string, at: number, more: Partial<Agent> = {}) =>
  ({ id, workspaceId: 'w', cli: 'claude', title, status: 'done', turnAt: null, createdAt: at, ...more }) as Agent;
const machine = (id: string, name: string, agents: Agent[]): Machine => ({
  id,
  name,
  state: { agents, workspaces: [{ id: 'w', name: 'storefront' }] } as unknown as AppState,
});
const all = [
  machine('a', 'daNZXT', [
    agent('a1', 'Fix the footer!', 1),
    agent('a2', 'Fix the footer', 2, { status: 'working' }),
    agent('a3', 'Terminal', 3, { cli: 'shell' }),
  ]),
  machine('b', "Brandon's Mac mini", [agent('b1', 'Speed up checkout', 1), agent('b2', '日本語の仕事', 2)]),
  machine('c', 'daNZXT.local', []),
];
const targets = targetsOf(all);
const find = (tag: string) => targets.find((t) => t.tag.toLowerCase() === tag.toLowerCase());
const ids = (text: string) => parse(text, find).to.map((t) => t.agent.id);

describe('the names', () => {
  it('gives every computer and agent its own tag, and none to a plain terminal', () => {
    expect([...machineTags(all).values()]).toEqual(['daNZXT', 'Brandon-s-Mac-mini', 'daNZXT-2']);
    expect(targets.map((t) => t.tag)).toEqual([
      'daNZXT:fix-the-footer',
      'daNZXT:fix-the-footer-2',
      'Brandon-s-Mac-mini:speed-up-checkout',
      'Brandon-s-Mac-mini:日本語の仕事',
    ]);
  });
});

describe('who gets a message', () => {
  it('takes the tag away from the words', () => {
    const p = parse('@daNZXT:fix-the-footer i want you to tell me the time', find);
    expect(p.to.map((t) => t.agent.id)).toEqual(['a1']);
    expect(p.body).toBe('i want you to tell me the time');
  });
  it('sends to all tags at the start, once each, and a later tag is only a mention', () => {
    const p = parse(
      '@danzxt:fix-the-footer, @daNZXT:fix-the-footer @brandon-s-mac-mini:speed-up-checkout see @daNZXT:fix-the-footer-2',
      find,
    );
    expect(p.to.map((t) => t.agent.id)).toEqual(['a1', 'b1']);
    expect(p.body).toBe('see @daNZXT:fix-the-footer-2');
  });
  it('finds a tag in the middle when none is at the start', () => {
    expect(ids('hey @daNZXT:fix-the-footer-2. How is it?')).toEqual(['a2']);
    expect(ids('日本 @Brandon-s-Mac-mini:日本語の仕事 です')).toEqual(['b2']);
  });
  it('says which tag is of nobody, and leaves other words with @ alone', () => {
    const p = parse('@daNZXT:fix-the-foot go', find);
    expect([p.to, p.unknown]).toEqual([[], ['daNZXT:fix-the-foot']]);
    expect(parse('mail me@x.com:80 about @wizeworks/silicaui', find)).toMatchObject({ to: [], unknown: [] });
  });
});

describe('the suggestions', () => {
  const tags = (q: string) => hints(q, all, targets).map((h) => (h.kind === 'agent' ? h.target.tag : `${h.tag}:`));
  it('knows when a tag is being typed', () => {
    expect(typing('hi @da', 6)).toEqual({ from: 3, query: 'da' });
    expect(typing('@daNZXT:fix x', 11)).toEqual({ from: 0, query: 'daNZXT:fix' });
    expect(typing('a@b', 3)).toBeNull();
    expect(typing('@a:b done', 9)).toBeNull();
  });
  it('shows the agents at work first, and then the computers', () => {
    expect(tags('')[0]).toBe('daNZXT:fix-the-footer-2');
    expect(tags('')).toHaveLength(7);
  });
  it('finds an agent by a part of its name, its project or its computer', () => {
    expect(tags('check')).toEqual(['Brandon-s-Mac-mini:speed-up-checkout']);
    expect(tags('storefront')).toHaveLength(4);
    expect(tags('mini')[0]).toBe('Brandon-s-Mac-mini:');
    expect(tags('daNZXT:foot')).toEqual(['daNZXT:fix-the-footer-2', 'daNZXT:fix-the-footer']);
    expect(tags('nothing')).toEqual([]);
  });
});
