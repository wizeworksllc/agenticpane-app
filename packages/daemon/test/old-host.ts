/** A terminal host from before 22 December 2026: it does not tell the views about a new size. */
import { Host } from '../../pty-host/src/host.ts';

// biome-ignore lint/suspicious/noExplicitAny: a private part, changed for this test
const p = Host.prototype as any;
const now = p.toViews;
p.toViews = function (t: unknown, m: { ev: string }) {
  if (m.ev !== 'term.size') now.call(this, t, m);
};
await import('../../pty-host/src/main.ts');
