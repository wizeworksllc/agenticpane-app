/**
 * Is this computer really yours? The list of computers comes from the account. Somebody with your password could add
 * one, and give it a familiar name. So this browser shows nothing of a computer, and sends it nothing, until you said
 * that it is yours. It then remembers the key of the computer.
 */
import { Button } from '@wizeworks/silicaui-react';
import { ShieldQuestion } from 'lucide-react';
import { go } from './api.ts';
import type { Conn } from './connect.ts';

export function Verify({ all }: { all: Conn[] }) {
  const l = all.filter((c) => c.status === 'unverified');
  if (!l.length) return null;
  return (
    <div className="flex flex-col gap-3 rounded-box border border-base-300 bg-base-100 p-3 text-left" data-verify>
      <strong className="flex items-center gap-2">
        <ShieldQuestion className="size-5 ink-brand" aria-hidden />
        {l.length === 1 ? 'Is this your computer?' : 'Are these your computers?'}
      </strong>
      <p className="text-sm">
        Say yes only if you allowed this browser yourself, on that computer or on a device that manages it, and saw the
        same code there.
      </p>
      {l.map((c) => (
        <div key={c.computer.id} className="flex flex-col gap-2 border-t border-base-300 pt-3" data-verify-one>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="min-w-0 truncate font-semibold">{c.computer.name}</span>
            {c.code && <span className="font-mono text-lg font-bold tracking-widest">{c.code}</span>}
          </div>
          <p className={`text-sm ${c.changed ? 'ink-error' : 'ink-idle'}`}>
            {c.changed
              ? 'Its key is not the one that this browser knows. If you did not install AgenticPane again there, this can be somebody else.'
              : `Added to your account ${new Date(c.computer.createdAt).toLocaleString()}.`}
          </p>
          <div className="flex gap-2">
            <Button size="sm" color="primary" onClick={() => c.link.trust()}>
              Yes, it is mine
            </Button>
            <Button size="sm" variant="ghost" color="neutral" onClick={() => go('/computers')}>
              No, remove it
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
