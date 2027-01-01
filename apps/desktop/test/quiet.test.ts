import { describe, expect, it } from 'vitest';
import { onlyMoves, withMouse } from '../src/renderer/src/quiet.ts';

describe('the mouse in a terminal that somebody only looks at', () => {
  it('sends no move, and still sends clicks, drags, wheel turns and text', () => {
    for (const d of ['\x1b[<35;40;12M', '\x1b[<35;1;1M\x1b[<39;2;2M', '\x1b[MC±"', '\x1b[MC\x1bH'])
      expect(onlyMoves(d), JSON.stringify(d)).toBe(true);
    for (const d of [
      '\x1b[<0;4;2M',
      '\x1b[<0;4;2m',
      '\x1b[<32;4;2M',
      '\x1b[<64;4;2M',
      '\x1b[M !!',
      '\x1b[M`!!',
      'a',
      '',
      '\x1b[A',
    ])
      expect(onlyMoves(d), JSON.stringify(d)).toBe(false);
  });

  it('uses the usual form when an older computer does not say which', () => {
    expect(withMouse('x\x1b[?1003h')).toBe('x\x1b[?1003h\x1b[?1006h');
    for (const d of ['x', 'x\x1b[?1003h\x1b[?1006l', 'x\x1b[?1000h\x1b[?1016h']) expect(withMouse(d)).toBe(d);
  });
});
