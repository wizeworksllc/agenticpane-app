import { type Agent, STATUS_WORDS, type Status } from '@agenticpane/protocol';
import { Badge, Status as Dot } from '@wizeworks/silicaui-react';
import { Check, CircleAlert, LoaderCircle, type LucideIcon, Minus, Square, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';

interface Look {
  badge: string;
  dot: string;
  ink: string;
  icon: LucideIcon;
}
/** Each state has a color, a sign and a word, so nobody has to know the colors. */
const LOOKS: Record<Status, Look> = {
  starting: { badge: 'idle', dot: 'info', ink: 'ink-idle', icon: LoaderCircle },
  working: { badge: 'running', dot: 'info', ink: 'ink-running', icon: LoaderCircle },
  needs: { badge: 'attention', dot: 'warning', ink: 'ink-attention', icon: TriangleAlert },
  done: { badge: 'completed', dot: 'success', ink: 'ink-completed', icon: Check },
  idle: { badge: 'idle', dot: 'idle', ink: 'ink-idle', icon: Minus },
  stopped: { badge: 'idle', dot: 'idle', ink: 'ink-idle', icon: Square },
  failed: { badge: 'failed', dot: 'error', ink: 'ink-failed', icon: CircleAlert },
};
const spins = (s: Status) => s === 'working' || s === 'starting';

export function StateBadge({ status, small }: { status: Status; small?: boolean }) {
  const l = LOOKS[status];
  const Icon = l.icon;
  return (
    <Badge color={l.badge} size="sm" className="shrink-0 gap-1.5 whitespace-nowrap" title={STATUS_WORDS[status]}>
      <Icon className={`size-3.5 ${spins(status) ? 'motion-safe:animate-spin' : ''}`} strokeWidth={2.5} aria-hidden />
      <span className={small ? 'sr-only' : ''}>{STATUS_WORDS[status]}</span>
    </Badge>
  );
}

/** The agent's tool, as a small badge. The dot has the same color as the tool in the usage chart. */
export function AgentBadge({ cli, label, small }: { cli: string; label: string; small?: boolean }) {
  return (
    <Badge
      variant="soft"
      color="neutral"
      size={small ? 'xs' : 'sm'}
      className="shrink-0 gap-1.5 whitespace-nowrap"
      data-tool={cli}
    >
      <svg viewBox="0 0 8 8" className="!size-2" style={{ color: `var(--tool-${cli}, currentColor)` }} aria-hidden>
        <circle cx="4" cy="4" r="4" fill="currentColor" />
      </svg>
      {label}
    </Badge>
  );
}

/** The name of a session. Until the agent has its own name, it is a new session. */
export const nameOf = (a: Agent, label: string) => (a.title && a.title !== label ? a.title : null);

export function StateLine({ status, count }: { status: Status; count?: number }) {
  const l = LOOKS[status];
  const word = STATUS_WORDS[status];
  return (
    <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
      <Dot color={l.dot} size="sm" aria-hidden />
      {count === undefined ? word : `${count} ${word.toLowerCase()}`}
    </span>
  );
}

/** What needs a look first. An idle or stopped agent is no news. */
const URGENT: Status[] = ['needs', 'failed', 'working', 'starting', 'done'];
export const worst = (agents: Agent[]) => URGENT.find((st) => agents.some((a) => a.status === st));

const FILL: Partial<Record<Status, string>> = {
  starting: 'bg-idle text-idle-content',
  working: 'bg-running text-running-content',
  needs: 'bg-attention text-attention-content',
  done: 'bg-completed text-completed-content',
  failed: 'bg-failed text-failed-content',
};
/** A small sign on the corner of an icon. */
export function StateMark({ status, count = 0 }: { status: Status; count?: number }) {
  const fill = FILL[status];
  if (!fill) return <span className="sr-only">{STATUS_WORDS[status]}</span>;
  const Icon = LOOKS[status].icon;
  return (
    <span
      data-mark={status}
      className={`absolute -top-1.5 -right-2 grid size-4 place-items-center rounded-full text-[11px] leading-none font-bold ring-2 ring-base-200 ${fill}`}
    >
      {count > 0 ? (
        count
      ) : (
        <Icon className={`size-2.5 ${spins(status) ? 'motion-safe:animate-spin' : ''}`} strokeWidth={3} aria-hidden />
      )}
      <span className="sr-only">{STATUS_WORDS[status]}</span>
    </span>
  );
}

const two = (n: number) => String(n).padStart(2, '0');
export function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

/** How long the agent works on this, or how long the last work took. */
export function WorkTime({ agent }: { agent: Agent }) {
  const [now, setNow] = useState(Date.now);
  const running = agent.turnAt !== null && agent.turnMs === null;
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);
  if (agent.turnAt === null) return null;
  return (
    <span className="shrink-0 text-sm tabular-nums" title="Work time">
      {clock(agent.turnMs ?? now - agent.turnAt)}
    </span>
  );
}
