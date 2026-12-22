/**
 * The desk: the same window as the desktop app, with the sidebar, the panes, the bars and the settings.
 * It runs the screens of the desktop app itself, on top of `bridge.ts`. Only this page loads them.
 */
import { Badge, Button } from '@wizeworks/silicaui-react';
import { Check, LockKeyhole, LogOut, Monitor, X } from 'lucide-react';
import { type FC, useEffect, useState } from 'react';
import { go, signOut, user } from './api.ts';
import { makeBridge, reveal } from './bridge.ts';
import { conn } from './connect.ts';

const RIGHTS = [
  { id: 'see', name: 'See', help: 'See the agents and their terminals.' },
  { id: 'answer', name: 'Answer', help: 'Click Yes or No on a question of an agent.' },
  { id: 'type', name: 'Type', help: 'Type anything into a terminal.' },
  { id: 'start', name: 'Start', help: 'Start new agents, and resume them.' },
  { id: 'stop', name: 'Stop', help: 'Stop agents.' },
] as const;

function Row({ name, help, children }: { name: string; help?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-6 border-t border-base-300 py-4 first:border-t-0 first:pt-0">
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{name}</div>
        {help && <p className="mt-0.5 text-sm ink-idle">{help}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

/** The settings page about this browser. The rights are set on the computer, so here they only show. */
function BrowserPage() {
  const c = conn.use();
  const u = user.use();
  const rights = c?.rights;
  const name = c?.line?.computerName ?? c?.computer.name ?? 'the computer';
  return (
    <>
      <Row name={name} help="The computer that runs the agents.">
        <Badge color={c?.status === 'ready' ? 'success' : 'warning'} variant="soft" size="sm">
          {c?.status === 'ready' ? 'Connected' : 'Connecting'}
        </Badge>
        <Button
          size="sm"
          variant="ghost"
          color="neutral"
          iconStart={<Monitor className="size-4" />}
          onClick={() => go('/')}
        >
          Your computers
        </Button>
      </Row>
      <div className="border-t border-base-300 py-4">
        <div className="font-semibold">What this browser may do</div>
        <p className="mt-0.5 text-sm ink-idle">
          You change this on {name}: Settings, Remote access. The change is here at once.
        </p>
        <ul className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2.5 sm:grid-cols-2" data-rights>
          {RIGHTS.map((r) => {
            const on = !!rights?.[r.id];
            return (
              <li key={r.id} className="flex items-start gap-2.5" data-right={r.id} data-on={on}>
                <span
                  className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ${
                    on ? 'bg-success text-success-content' : 'bg-base-300 ink-idle'
                  }`}
                >
                  {on ? <Check className="size-3.5" strokeWidth={3} /> : <X className="size-3.5" strokeWidth={3} />}
                </span>
                <span className="min-w-0 text-sm">
                  <strong className="block">{r.name}</strong>
                  <span className="ink-idle">{r.help}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </div>
      <Row
        name="Secret from the server"
        help="The line to the computer is end-to-end encrypted. agenticpane.com passes it on, and cannot read it."
      >
        <LockKeyhole className="size-5 ink-brand" aria-hidden />
      </Row>
      <Row name="Account" help={u?.email}>
        <Button
          size="sm"
          variant="ghost"
          color="error"
          iconStart={<LogOut className="size-4" />}
          onClick={() => void signOut().then(() => go('/'))}
        >
          Sign out
        </Button>
      </Row>
    </>
  );
}

let loaded: Promise<FC> | null = null;
/** Loads the desktop screens once. The bridge must be there first, because they read it as they load. */
function load(): Promise<FC> {
  loaded ??= (async () => {
    window.ap = makeBridge({
      Page: BrowserPage,
      leave: () => go('/'),
      signOut: () => void signOut().then(() => go('/')),
    });
    const [{ App }, { applyTheme }, { ToastProvider }] = await Promise.all([
      import('../../desktop/src/renderer/src/App.tsx'),
      import('../../desktop/src/renderer/src/store.ts'),
      import('@wizeworks/silicaui-react'),
    ]);
    // The desktop app does this as it starts: the theme, the logo and the colors of the terminals.
    applyTheme();
    return () => (
      <ToastProvider>
        <App />
      </ToastProvider>
    );
  })();
  return loaded;
}

export function Desk({ agentId }: { agentId?: string }) {
  const [Screen, setScreen] = useState<FC | null>(null);
  useEffect(() => {
    let on = true;
    void load().then((S) => on && setScreen(() => S));
    document.documentElement.classList.add('desk');
    return () => {
      on = false;
      document.documentElement.classList.remove('desk');
    };
  }, []);
  // An address with an agent in it shows that agent, once the screens and the agent are there.
  const c = conn.use();
  const ready = !!Screen && !!c?.state?.agents.some((a) => a.id === agentId);
  useEffect(() => {
    if (ready && agentId) setTimeout(() => reveal(agentId), 0);
  }, [ready, agentId]);
  return Screen ? <Screen /> : null;
}
