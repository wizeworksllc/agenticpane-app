/** One computer: connecting and pairing, then the desk. */
import { Button } from '@wizeworks/silicaui-react';
import { KeyRound, LoaderCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type Computer, computers } from './api.ts';
import { keepLast, list } from './Computers.tsx';
import { type Conn, conn, open } from './connect.ts';
import { Desk } from './Desk.tsx';
import { Notice, Shell } from './ui.tsx';
import { Verify } from './Verify.tsx';

/** The computer of the address, from the list we have, or from the cloud. */
export function useComputer(id: string): Computer | null | undefined {
  const [c, setC] = useState<Computer | null | undefined>(() => list.now.find((x) => x.id === id));
  useEffect(() => {
    if (c) return;
    computers().then(
      (r) => {
        list.now = r;
        setC(r.find((x) => x.id === id) ?? null);
      },
      () => setC(null),
    );
  }, [id, c]);
  useEffect(() => {
    if (!c) return;
    keepLast(c.id);
    open(c);
  }, [c]);
  return c;
}

function Waiting({ c }: { c: Conn }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = c.retryAt ? Math.max(0, Math.ceil((c.retryAt - Date.now()) / 1000)) : null;
  return (
    <div className="mt-10 text-center">
      <LoaderCircle className="mx-auto size-8 motion-safe:animate-spin ink-idle" aria-hidden />
      <p className="mt-3 font-semibold">{c.status === 'waiting' ? 'Not connected' : 'Connecting…'}</p>
      {c.reason && <p className="mt-1 text-sm ink-idle">{c.reason}</p>}
      {secs !== null && c.status === 'waiting' && <p className="mt-1 text-sm ink-idle">Next try in {secs} s.</p>}
    </div>
  );
}

export function Pairing({ c }: { c: Conn }) {
  const [error, setError] = useState<string | null>(null);
  const name = c.line?.computerName ?? c.computer.name;
  if (c.status === 'asking')
    return (
      <div className="mx-auto mt-8 max-w-md text-center" data-pair-code>
        <KeyRound className="mx-auto size-10 ink-brand" aria-hidden />
        <p className="mt-4">Check that {name} shows this code:</p>
        <p className="my-5 font-mono text-5xl font-bold tracking-widest" data-code>
          {c.line?.code}
        </p>
        <p className="text-sm ink-idle">
          Then click <strong>Allow</strong> on {name}, or on a device that manages it. If the codes are not the same,
          click Deny there: someone may be in the middle.
        </p>
      </div>
    );
  return (
    <div className="mx-auto mt-8 max-w-md text-center">
      <KeyRound className="mx-auto size-10 ink-brand" aria-hidden />
      {c.status === 'refused' ? (
        <>
          <p className="mt-4 font-semibold">No access.</p>
          <p className="mt-1 text-sm ink-idle">{c.reason}</p>
          <Button
            className="mt-5"
            color="primary"
            onClick={() => void c.link.ask().catch((e) => setError((e as Error).message))}
          >
            Ask again
          </Button>
        </>
      ) : (
        <>
          <p className="mt-4 font-semibold">This browser is new to {name}.</p>
          <p className="mt-1 text-sm ink-idle">
            {name} must allow it once. Both screens then show the same code, so you know that nobody is in the middle.
          </p>
          <Button
            className="mt-5"
            color="primary"
            onClick={() => {
              setError(null);
              c.link.ask().catch((e) => setError((e as Error).message));
            }}
          >
            Ask {name} for access
          </Button>
        </>
      )}
      {error && (
        <div className="mt-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
    </div>
  );
}

/**
 * One computer. Before the line is ready: connecting, or pairing. Then the desk, the same window as the desktop app.
 * Once the desk is there, it stays while the line comes back, and its status bar says so.
 */
export function ComputerScreen({ id, agentId }: { id: string; agentId?: string }) {
  const computer = useComputer(id);
  const c = conn.use();
  const here = c && c.computer.id === id ? c : null;
  const ready = here?.status === 'ready' && !!here.state;
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (ready) setSeen(true);
  }, [ready]);
  if (computer === null)
    return (
      <Shell back="/">
        <Notice tone="error">This computer is not in your account.</Notice>
      </Shell>
    );
  const unverified = here?.status === 'unverified';
  const pairing = here && (here.status === 'unpaired' || here.status === 'asking' || here.status === 'refused');
  if (here && !pairing && !unverified && (ready || seen)) return <Desk agentId={agentId} />;
  return (
    <Shell back="/" title={here?.line?.computerName ?? computer?.name}>
      {unverified ? <Verify all={[here]} /> : pairing ? <Pairing c={here} /> : here ? <Waiting c={here} /> : null}
    </Shell>
  );
}
