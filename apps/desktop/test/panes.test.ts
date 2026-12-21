import { describe, expect, it } from 'vitest';
import {
  arrange,
  bars,
  boxes,
  grid,
  leaves,
  movePane,
  resize,
  swap,
  type Tree,
  type Zone,
} from '../src/shared/panes.ts';

const show = (t: Tree | null): string =>
  t === null ? '-' : typeof t === 'string' ? t : `${t.dir}(${t.kids.map(show).join(' ')})`;
const area = (t: Tree | null) => boxes(t).reduce((sum, b) => sum + b.w * b.h, 0);

describe('panes', () => {
  it('makes room for new agents in the biggest pane', () => {
    expect(show(arrange(null, []))).toBe('-');
    expect(show(arrange(null, ['a', 'b']))).toBe('row(a b)');
    const four = arrange(null, ['a', 'b', 'c', 'd']);
    expect(show(four)).toBe('row(col(a c) col(b d))');
    expect(boxes(four).every((b) => b.w === 0.5 && b.h === 0.5)).toBe(true);
  });

  it('gives the space back when an agent goes', () => {
    const t = arrange(null, ['a', 'b', 'c', 'd']);
    expect(show(arrange(t, ['a', 'b', 'd']))).toBe('row(a col(b d))');
    expect(show(arrange(t, ['d']))).toBe('d');
  });

  it('ignores a saved arrangement that is broken', () => {
    expect(show(arrange({ dir: 'row', kids: ['a'], sizes: [] }, ['a', 'b']))).toBe('row(a b)');
    expect(show(arrange({ dir: 'row', kids: ['a', 'a'], sizes: [0.5, 0.5] }, ['a']))).toBe('a');
  });

  it('moves and swaps panes', () => {
    const t = grid(['a', 'b', 'c', 'd'])!;
    expect(show(t)).toBe('col(row(a b) row(c d))');
    expect(show(swap(t, 'a', 'd'))).toBe('col(row(d b) row(c a))');
    expect(show(movePane(t, 'a', 'd', 'right'))).toBe('col(b row(c d a))');
    expect(show(movePane('a', 'a', 'a', 'left'))).toBe('a');
  });

  it('moves a line between panes, but never closes a pane', () => {
    const t = grid(['a', 'b', 'c', 'd'])!;
    const line = bars(t).find((b) => b.dir === 'row')!;
    expect(boxes(resize(t, line.path, line.index, 0.2))[0]!.w).toBeCloseTo(0.7);
    expect(boxes(resize(t, line.path, line.index, 5))[1]!.w).toBeCloseTo(0.08);
  });

  it('always fills the whole space, with each agent once, in 3,000 random moves', () => {
    let seed = 11;
    const rnd = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    let t = arrange(null, ids)!;
    for (let i = 0; i < 3000; i++) {
      const zone = (['left', 'right', 'top', 'bottom', 'center'] as Zone[])[rnd(5)]!;
      t = movePane(t, ids[rnd(6)]!, ids[rnd(6)]!, zone);
      expect(leaves(t).sort().join('')).toBe('abcdef');
      expect(area(t)).toBeCloseTo(1, 5);
    }
  });
});
