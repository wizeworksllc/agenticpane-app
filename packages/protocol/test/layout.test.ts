import { describe, expect, it } from 'vitest';
import {
  closeTab,
  closeWindow,
  emptyLayout,
  forgetWorkspace,
  type Layout,
  moveToWindow,
  onScreen,
  setPanes,
  showWorkspace,
  splitWith,
  tearOff,
} from '../src/index.ts';

const B = { x: 0, y: 0, width: 800, height: 600 };
const three = (): Layout => ['a', 'b', 'c'].reduce(showWorkspace, emptyLayout());
const tabs = (l: Layout) =>
  l.windows.map(
    (w) => `${w.id}:${w.tabs.join('')}:${w.active ?? '-'}${w.split ? `|${w.split.side} ${w.split.workspaceId}` : ''}`,
  );
const all = (l: Layout) =>
  l.windows
    .flatMap((w) => w.tabs)
    .sort()
    .join('');

describe('layout', () => {
  it('tears a workspace off and docks it back', () => {
    const torn = tearOff(three(), 'b', 'w2', B);
    expect(tabs(torn)).toEqual(['main:ac:c', 'w2:b:b']);
    expect(tabs(moveToWindow(torn, 'b', 'main', 1))).toEqual(['main:abc:b']);
  });

  it('keeps the main window when its last tab leaves', () => {
    expect(tabs(tearOff(showWorkspace(emptyLayout(), 'a'), 'a', 'w2', B))).toEqual(['main::-', 'w2:a:a']);
  });

  it('reorders in the same window, in both directions', () => {
    expect(tabs(moveToWindow(three(), 'a', 'main', 2))).toEqual(['main:bac:a']);
    expect(tabs(moveToWindow(three(), 'a', 'main', 3))).toEqual(['main:bca:a']);
    expect(tabs(moveToWindow(three(), 'c', 'main', 0))).toEqual(['main:cab:c']);
    expect(tabs(moveToWindow(three(), 'b', 'main', 1))).toEqual(['main:abc:b']);
  });

  it('splits, also when you drop the workspace that is on screen', () => {
    expect(tabs(splitWith(three(), 'a', 'main', 'right'))).toEqual(['main:bca:c|right a']);
    expect(tabs(splitWith(three(), 'c', 'main', 'left'))).toEqual(['main:abc:a|left c']);
    expect(tabs(splitWith(showWorkspace(emptyLayout(), 'a'), 'a', 'main', 'left'))).toEqual(['main:a:a']);
  });

  it('lets the two halves of a split trade sides', () => {
    const s = splitWith(three(), 'a', 'main', 'right');
    expect(tabs(splitWith(s, 'c', 'main', 'right'))).toEqual(['main:bac:a|right c']);
    expect(tabs(splitWith(s, 'a', 'main', 'left'))).toEqual(['main:bca:c|left a']);
  });

  it('shows the other half when one half of a split leaves', () => {
    const s = splitWith(three(), 'a', 'main', 'right');
    expect(tabs(tearOff(s, 'c', 'w2', B))).toEqual(['main:ba:a', 'w2:c:c']);
    expect(tabs(closeTab(s, 'a'))).toEqual(['main:bc:c']);
  });

  it('gives the workspaces back when a second window closes', () => {
    const l = moveToWindow(tearOff(three(), 'b', 'w2', B), 'c', 'w2');
    expect(tabs(closeWindow(l, 'w2'))).toEqual(['main:abc:a']);
    expect(closeWindow(l, 'main')).toBe(l);
  });

  it('never loses or doubles a workspace in 5,000 random moves', () => {
    let l = three();
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    for (let i = 0; i < 5000; i++) {
      const ws = 'abc'[rnd(3)]!;
      const w = l.windows[rnd(l.windows.length)]!.id;
      const pick = rnd(4);
      if (pick === 0) l = tearOff(l, ws, `n${i}`, B);
      if (pick === 1) l = moveToWindow(l, ws, w, rnd(4));
      if (pick === 2) l = splitWith(l, ws, w, rnd(2) ? 'left' : 'right');
      if (pick === 3) l = closeWindow(l, w);
      expect(all(l)).toBe('abc');
      for (const x of l.windows) {
        if (x.tabs.length === 0) expect(x.active).toBeNull();
        else expect(x.tabs).toContain(x.active);
        if (x.split) {
          expect(x.tabs).toContain(x.split.workspaceId);
          expect(x.split.workspaceId).not.toBe(x.active);
        }
      }
    }
  });

  it('forgets the panes of a removed workspace', () => {
    expect(forgetWorkspace(setPanes(three(), 'a', { x: 1 }), 'a').panes).toEqual({});
  });

  it('drops a place that is on a screen that is gone', () => {
    const s = [{ x: 0, y: 0, width: 1920, height: 1080 }];
    expect(onScreen({ x: 100, y: 100, width: 800, height: 600 }, s)).not.toBeNull();
    expect(onScreen({ x: 2500, y: 100, width: 800, height: 600 }, s)).toBeNull();
    expect(onScreen({ x: 100, y: -400, width: 800, height: 600 }, s)).toBeNull();
  });
});

describe('wheel turns only', () => {
  it('lets through mouse wheel reports, and nothing else', async () => {
    const { WHEEL_ONLY } = await import('../src/model.ts');
    expect(WHEEL_ONLY.test('\x1b[<64;10;5M')).toBe(true);
    expect(WHEEL_ONLY.test('\x1b[<65;1;1M\x1b[<65;1;1M')).toBe(true);
    expect(WHEEL_ONLY.test('\x1b[M`!!')).toBe(true);
    // A click, a key, or text after a wheel turn is typing, not scrolling.
    expect(WHEEL_ONLY.test('\x1b[<0;10;5M')).toBe(false);
    expect(WHEEL_ONLY.test('\x1b[A')).toBe(false);
    expect(WHEEL_ONLY.test('\x1b[<64;10;5Mrm -rf /\r')).toBe(false);
    expect(WHEEL_ONLY.test('')).toBe(false);
  });

  it('a browser that may only read may scroll, but not type', async () => {
    const { allowed } = await import('../../remote/src/messages.ts');
    const look = { see: true, answer: false, type: false, start: false, stop: false, manage: false };
    expect(allowed(look, 'term.scroll')).toBe(true);
    expect(allowed(look, 'term.write')).toBe(false);
  });
});

describe('the size of a terminal', () => {
  it('only a browser that may type changes it, or gives it back', async () => {
    const { allowed } = await import('../../remote/src/messages.ts');
    const look = { see: true, answer: true, type: false, start: false, stop: false, manage: false };
    expect(allowed(look, 'term.resize')).toBe(false);
    expect(allowed(look, 'term.release')).toBe(false);
    expect(allowed({ ...look, type: true }, 'term.resize')).toBe(true);
  });
});
