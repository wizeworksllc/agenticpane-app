import type { Agent, AppState } from '@agenticpane/protocol';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Machine } from '../src/agents.ts';

// The page's modules read the address bar when they load.
let g: typeof import('../src/agents.ts');
let looks: typeof import('../src/looks.tsx');
beforeAll(async () => {
  Object.assign(globalThis, {
    location: { pathname: '/', search: '' },
    window: { addEventListener() {} },
  });
  g = await import('../src/agents.ts');
  looks = await import('../src/looks.tsx');
});

const agent = (id: string, p: Partial<Agent> = {}) =>
  ({
    id,
    workspaceId: 'w',
    cli: 'claude',
    title: id,
    status: 'working',
    question: null,
    note: null,
    turnAt: null,
    turnMs: null,
    createdAt: 0,
    ...p,
  }) as Agent;
const machine = (id: string, agents: Agent[], p: { status?: string; type?: boolean; name?: string } = {}) =>
  ({
    computer: { id, name: id },
    c: {
      computer: { id, name: id },
      status: p.status ?? 'ready',
      rights: { type: p.type ?? true },
      state: {
        machines: [],
        workspaces: [{ id: 'w', name: p.name ?? 'shop', path: `/x/${p.name ?? 'shop'}` }],
        agents,
      },
    } as unknown as AppState,
  }) as unknown as Machine;
const itemsOf = (l: Machine[]) => g.itemsOf(l, g.projectsOf(l));

describe('the grid', () => {
  it('puts what waits first, and never moves a card for another reason than its state', () => {
    const l = [
      machine('a', [agent('1', { status: 'done' }), agent('2', { status: 'needs' }), agent('3', { createdAt: 5 })]),
      machine('b', [agent('4', { status: 'failed' }), agent('5', { createdAt: 9, turnAt: 1 })]),
      machine('c', [agent('6', { status: 'needs' })], { status: 'waiting' }),
    ];
    expect(itemsOf(l).map((i) => [i.a.id, i.kind])).toEqual([
      ['2', 'needs'],
      ['4', 'failed'],
      ['5', 'working'],
      ['3', 'working'],
      ['1', 'done'],
      ['6', 'off'],
    ]);
  });

  it('keeps two projects of one computer apart, and does not believe the name of a computer nobody checked', () => {
    const l = [
      machine('a', [agent('1'), agent('2', { workspaceId: 'v' })], { name: 'api' }),
      machine('b', [], { name: 'api' }),
    ];
    l[0]!.c!.state!.workspaces.push({ id: 'v', name: 'API', path: '/y/api', branch: null });
    const p = [...g.projectsOf(l).values()];
    expect(p.map((x) => x.at.map((y) => y.m.computer.id + y.w.id))).toEqual([['aw', 'bw'], ['av']]);
    expect(new Set(itemsOf(l).map((i) => i.p.key)).size).toBe(2);
    const c = { computer: { name: 'Mini' }, line: { computerName: 'Your bank' } };
    expect(g.nameOfMachine({ computer: { name: 'Mini' }, c: { ...c, rights: null } } as never)).toBe('Mini');
    expect(g.nameOfMachine({ computer: { name: 'Mini' }, c: { ...c, rights: {} } } as never)).toBe('Your bank');
  });

  it('joins one project on more computers by its name, and takes the look that somebody chose', () => {
    const l = [machine('a', [agent('1')], { name: 'WizeLens' }), machine('b', [agent('1')], { name: 'wizelens ' })];
    const look = { ...looks.lookOf('x'), color: '#123456' };
    l[1]!.c!.state!.workspaces[0]!.look = look;
    const p = g.projectsOf(l);
    expect([...p.values()].map((x) => [x.name, x.at.length, x.look])).toEqual([['WizeLens', 2, look]]);
    expect(new Set(itemsOf(l).map((i) => i.id)).size).toBe(2);
  });

  it('shows a free computer as a group, but not while a filter is on', () => {
    const l = [machine('a', [agent('1')]), machine('b', [])];
    const items = itemsOf(l);
    expect(g.groupItems('machine', items, l, true).map((x) => x.items.length)).toEqual([1, 0]);
    expect(g.groupItems('machine', items, l, false)).toHaveLength(1);
    expect(g.filterItems(items, { kind: '', tool: 'codex', words: '' })).toEqual([]);
    expect(g.filterItems(items, { kind: 'working', tool: 'claude', words: ' SHOP' })).toHaveLength(1);
  });

  it('says why an agent cannot take a message', () => {
    const why = (p: Partial<Agent>, m = {}) => g.whyNoMessage(itemsOf([machine('mini', [agent('bug', p)], m)])[0]!);
    expect(why({})).toBeNull();
    expect(why({ status: 'idle' })).toBeNull();
    expect(why({ status: 'needs' })).toContain('Answer it first');
    expect(why({ status: 'stopped' })).toContain('not running');
    expect(why({ status: 'starting' })).toContain('starting');
    expect(why({ cli: 'shell' })).toContain('plain terminal');
    expect(why({}, { type: false })).toBe('This browser may not type on mini.');
    expect(why({}, { status: 'closed' })).toBe('mini is offline.');
  });

  it('turns Markdown into plain words, and minutes into short ones', () => {
    expect(g.plain('## Done\n\n- **Fixed** `a.ts`, see [the file](http://x)\n```ts\nx\n```')).toBe(
      'Done - Fixed a.ts, see the file x',
    );
    const at = (min: number) => g.since(agent('1', { turnAt: 0 }), min * 60_000);
    expect([at(0.5), at(59), at(60), at(47 * 60), at(72 * 60)]).toEqual(['0m', '59m', '1h', '47h', '3d']);
    expect(g.since(agent('1'), 9)).toBe('');
  });

  it('gives a project the same look on every device, and lets no other picture in', () => {
    expect(looks.lookOf('Profiler ')).toEqual({ ...looks.lookOf('profiler'), text: 'PR' });
    expect(['mobile-app', 'WizeLens', 'x', 'my cool app'].map(looks.lettersOf)).toEqual(['MA', 'WI', 'X', 'MC']);
    expect(looks.dataUrl({ type: 'image/png', data: 'aGk=' })).toBe('data:image/png;base64,aGk=');
    expect(looks.dataUrl({ type: 'image/svg+xml' as 'image/png', data: 'aGk=' })).toBeNull();
    expect(looks.dataUrl({ type: 'image/png', data: '"><script>' })).toBeNull();
  });
});
