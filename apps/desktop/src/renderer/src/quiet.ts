import type { Terminal } from '@xterm/xterm';

/**
 * The program in the terminal asks questions, such as "which colors do you have?".
 * The terminal host already answers them. A second answer from here would look like typed text.
 */
export function stayQuiet(t: Terminal) {
  const yes = () => true;
  t.parser.registerCsiHandler({ final: 'c' }, yes);
  t.parser.registerCsiHandler({ prefix: '>', final: 'c' }, yes);
  t.parser.registerCsiHandler({ final: 'n' }, yes);
  t.parser.registerCsiHandler({ prefix: '?', final: 'n' }, yes);
  t.parser.registerCsiHandler({ intermediates: '$', final: 'p' }, yes);
  t.parser.registerCsiHandler({ prefix: '?', intermediates: '$', final: 'p' }, yes);
  t.parser.registerDcsHandler({ intermediates: '$', final: 'q' }, yes);
  for (const n of [4, 10, 11, 12]) t.parser.registerOscHandler(n, (d) => d.includes('?'));
}

/**
 * An older computer does not say in which form a program reads the mouse. In the wrong form each move of the mouse
 * becomes text in the program. Every program of today uses the form of 1006.
 */
export const withMouse = (screen: string) =>
  /\x1b\[\?100[023]h/.test(screen) && !/\x1b\[\?10[01]6[hl]/.test(screen) ? `${screen}\x1b[?1006h` : screen;

/** True when this only says that the mouse moved, with no button down. Looking at a terminal must send nothing. */
export function onlyMoves(data: string): boolean {
  const parts = data.match(/\x1b\[<\d+;\d+;\d+[Mm]|\x1b\[M[\s\S]{3}/g);
  if (!parts || parts.join('') !== data) return false;
  return parts.every((p) => {
    const b = p[2] === '<' ? Number.parseInt(p.slice(3), 10) : p.charCodeAt(3) - 32;
    return b < 64 && (b & 35) === 35;
  });
}
