/** How many sub-agents work for an agent now. Always there, also for none. */
import type { Agent } from '@agenticpane/protocol';
import { Network } from 'lucide-react';
import { helpersOf } from './agents.ts';

export function Helpers({ a, size = 16 }: { a: Agent; size?: number }) {
  const { n, words } = helpersOf(a);
  return (
    <span className={`g-helpers ${a.helpers ? 'g-has' : ''}`} title={words} data-helpers={n}>
      <Network size={size} strokeWidth={2.4} aria-hidden />
      <span aria-hidden>{n}</span>
      <span className="sr-only">{words}</span>
    </span>
  );
}
