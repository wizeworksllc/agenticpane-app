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
