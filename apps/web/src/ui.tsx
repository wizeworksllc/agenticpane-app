/** Small parts that many screens use. */
import { Button } from '@wizeworks/silicaui-react';
import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { go, signOut, user } from './api.ts';

export function Logo() {
  return (
    <a
      href="/"
      className="flex items-center gap-2 font-bold"
      onClick={(e) => {
        e.preventDefault();
        go('/');
      }}
    >
      <img src="/favicon.svg" alt="" className="size-7" />
      <span>AgenticPane</span>
    </a>
  );
}

export function Shell({ back, title, children }: { back?: string; title?: ReactNode; children: ReactNode }) {
  const u = user.use();
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col px-4 pb-10">
      <header className="flex h-14 items-center gap-3">
        {back ? (
          <Button size="sm" shape="square" variant="ghost" color="neutral" aria-label="Back" onClick={() => go(back)}>
            <ArrowLeft className="size-5" aria-hidden />
          </Button>
        ) : (
          <Logo />
        )}
        <div className="min-w-0 flex-1 truncate font-bold">{title}</div>
        {u && (
          <Button size="sm" variant="ghost" color="neutral" onClick={() => void signOut().then(() => go('/'))}>
            Sign out
          </Button>
        )}
      </header>
      <main className="flex-1">{children}</main>
    </div>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'error'; children: ReactNode }) {
  return (
    <p
      role={tone === 'error' ? 'alert' : undefined}
      className={`rounded-box p-3 text-sm ${tone === 'error' ? 'bg-error/10 ink-error' : 'bg-base-200'}`}
    >
      {children}
    </p>
  );
}

export const ago = (iso: string | number | null) => {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : new Date(iso).toLocaleDateString();
};
