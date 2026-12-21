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
