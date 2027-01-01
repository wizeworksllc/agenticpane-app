/** The place in the main window where all computers show. The main process draws the web app there: see main/fleet.ts. */
import { Button, EmptyState } from '@wizeworks/silicaui-react';
import { Laptop, Network, WifiOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FleetPhase } from '../../shared/bridge.ts';
import { PairQuestion, useAsked } from './Remote.tsx';
import { ap, atComputer, cell } from './store.ts';
import { useUpdateBox } from './Update.tsx';

const KEY = 'fleet-open';
/** True while the window shows all computers, and not the workspaces of this one. */
export const fleetOpen = cell(atComputer && ap.windowId === 'main' && localStorage.getItem(KEY) === '1');
export function showFleet(on: boolean) {
  localStorage.setItem(KEY, on ? '1' : '0');
  fleetOpen.set(on);
}

export function FleetTabs() {
  const on = fleetOpen.use();
  const tab = (fleet: boolean, label: string, Icon: typeof Laptop) => (
    <button
      type="button"
      role="tab"
      aria-selected={on === fleet}
      aria-label={label}
      title={fleet ? 'The agents on all your computers' : 'The agents on this computer'}
      className={`flex h-7 items-center gap-1.5 rounded-field px-2 text-sm @2xl:px-2.5 font-bold ${
        on === fleet ? 'bg-base-100 shadow-sm' : 'ink-idle hover:text-base-content'
      }`}
      onClick={() => showFleet(fleet)}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className="hidden whitespace-nowrap @2xl:inline">{label}</span>
    </button>
  );
  return (
    <div
      role="tablist"
      aria-label="Computers"
      className="app-still flex shrink-0 gap-0.5 rounded-box bg-base-300 p-0.5"
    >
      {tab(false, 'This computer', Laptop)}
      {tab(true, 'Fleet', Network)}
    </div>
  );
}

export function FleetPlace() {
  const at = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<FleetPhase>('loading');
  // The page lies on top of this window. So what this computer asks gets a place beside it, and both codes show.
  const asked = useAsked();
  const update = useUpdateBox();
  useEffect(() => ap.on('fleet', setPhase), []);
  useEffect(() => {
    const el = at.current!;
    const tell = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) ap.fleet?.({ x: r.x, y: r.y, width: r.width, height: r.height });
    };
    const watcher = new ResizeObserver(tell);
    watcher.observe(el);
    tell();
    return () => {
      watcher.disconnect();
      ap.fleet?.(null);
    };
  }, []);
  return (
    <div className="flex min-h-0 flex-1">
      <div ref={at} data-fleet={phase} className="grid min-w-0 flex-1 place-items-center">
        {phase === 'loading' && <p className="ink-idle">Opening your computers…</p>}
        {phase === 'failed' && (
          <EmptyState
            icon={<WifiOff className="size-10" />}
            title="Your computers did not load"
            description="AgenticPane could not reach its server. The agents on this computer go on."
            actions={
              <Button color="primary" onClick={() => ap.fleetAgain?.()}>
                Try again
              </Button>
            }
          />
        )}
      </div>
      {(asked || update) && (
        <aside className="w-[min(22.5rem,50%)] shrink-0 overflow-y-auto border-l border-base-300 bg-base-200 p-4">
          <PairQuestion beside />
        </aside>
      )}
    </div>
  );
}
