/** Small parts that many screens use. */
// Only the model: the checks of the protocol need zod, and zod tries code from strings, which the page forbids.
import { type Agent, STATUS_WORDS, type Status } from '@agenticpane/protocol/model';
import { Badge, Button } from '@wizeworks/silicaui-react';
import {
  ArrowLeft,
  Check,
  CircleAlert,
  LoaderCircle,
  type LucideIcon,
  Minus,
  Square,
  TriangleAlert,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { go, signOut, user } from './api.ts';

const LOOKS: Record<Status, { badge: string; icon: LucideIcon }> = {
  starting: { badge: 'idle', icon: LoaderCircle },
  working: { badge: 'running', icon: LoaderCircle },
  needs: { badge: 'attention', icon: TriangleAlert },
  done: { badge: 'completed', icon: Check },
  idle: { badge: 'idle', icon: Minus },
  stopped: { badge: 'idle', icon: Square },
  failed: { badge: 'failed', icon: CircleAlert },
};

export function StateBadge({ status }: { status: Status }) {
  const l = LOOKS[status];
  const Icon = l.icon;
  const spins = status === 'working' || status === 'starting';
  return (
    <Badge color={l.badge} size="sm" className="shrink-0 gap-1.5 whitespace-nowrap">
      <Icon className={`size-3.5 ${spins ? 'motion-safe:animate-spin' : ''}`} strokeWidth={2.5} aria-hidden />
      {STATUS_WORDS[status]}
    </Badge>
  );
}

export const TOOL_NAMES: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  copilot: 'Copilot',
  shell: 'Terminal',
};

export function ToolBadge({ cli }: { cli: string }) {
  return (
    <Badge variant="soft" color="neutral" size="sm" className="shrink-0 gap-1.5 whitespace-nowrap">
      <svg viewBox="0 0 8 8" className="!size-2" style={{ color: `var(--tool-${cli}, currentColor)` }} aria-hidden>
        <circle cx="4" cy="4" r="4" fill="currentColor" />
      </svg>
      {TOOL_NAMES[cli] ?? cli}
    </Badge>
  );
}

/** The name of a session. Until the agent has its own name, it is a new session. */
export const titleOf = (a: Agent) => (a.title && a.title !== TOOL_NAMES[a.cli] ? a.title : 'New session');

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
