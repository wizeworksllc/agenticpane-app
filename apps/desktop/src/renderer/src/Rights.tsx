/** The rights of a browser, as switches. The desktop app and the web app both show them. */
import type { RemoteRights } from '@agenticpane/protocol';
import { Switch } from '@wizeworks/silicaui-react';
import { useEffect, useState } from 'react';

/** The rights that a person turns on or off. "See" is always on: every other right needs it. */
export const RIGHTS: { id: keyof RemoteRights; name: string; help: string }[] = [
  { id: 'answer', name: 'Answer', help: 'Click Yes or No on a question of an agent.' },
  { id: 'type', name: 'Type', help: 'Type anything into a terminal.' },
  { id: 'start', name: 'Start', help: 'Start new agents, and resume them.' },
  { id: 'stop', name: 'Stop', help: 'Stop agents.' },
  {
    id: 'manage',
    name: 'Manage',
    help: 'Allow other browsers and change what they may do. Needs Face ID or a passcode.',
  },
];
export const NEW_RIGHTS: RemoteRights = {
  see: true,
  answer: true,
  type: false,
  start: false,
  stop: false,
  manage: false,
};

export function RightSwitches({ rights, set }: { rights: RemoteRights; set: (r: RemoteRights) => void }) {
  return (
    <ul className="grid grid-cols-2 gap-x-6 gap-y-2">
      {RIGHTS.map((r) => (
        <li key={r.id} className="flex items-start gap-2.5">
          <Switch
            size="sm"
            color="primary"
            aria-label={r.name}
            checked={!!rights[r.id]}
            onCheckedChange={(on) => set({ ...rights, see: true, [r.id]: on })}
          />
          <span className="min-w-0 text-sm">
            <strong className="block">{r.name}</strong>
            <span className="ink-idle">{r.help}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The question on the screen stays the same one until it is over. Otherwise the next browser that asks could take its
 * place just as the person clicks Allow.
 */
export function useQuestion<T extends { id: string }>(asking: T[]) {
  const [held, setHeld] = useState<T | null>(null);
  const [sure, setSure] = useState(false);
  const gone = !!held && !asking.some((r) => r.id === held.id);
  const first = asking[0] ?? null;
  // When it is gone and nobody else asks, there is nothing that a click could hit by mistake.
  useEffect(() => {
    if (!held ? first : gone && !first) setHeld(held ? null : first);
  }, [held, gone, first]);
  const id = held?.id;
  useEffect(() => {
    setSure(false);
    if (!id) return;
    const t = setTimeout(() => setSure(true), 700);
    return () => clearTimeout(t);
  }, [id]);
  return {
    request: held,
    /** It stopped asking, or it got its answer on another device. */
    gone,
    /** False for a moment after a question came up. */
    sure,
    others: asking.filter((r) => r.id !== id).length,
    next: () => setHeld(null),
  };
}
