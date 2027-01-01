/**
 * The switch between the two views, the same in the desktop app and on the web: the terminals of one computer, and
 * the agents of all. The grid of the web app uses it too, so it may not load the store.
 */
import { LayoutGrid, SquareTerminal } from 'lucide-react';

export type View = 'terminals' | 'fleet';
const VIEWS = [
  { id: 'terminals', name: 'Terminals', help: 'The terminals of one computer, side by side', Icon: SquareTerminal },
  { id: 'fleet', name: 'Fleet', help: 'The agents on all your computers', Icon: LayoutGrid },
] as const;

export function ViewSwitch({ now, pick, big }: { now: View; pick: (v: View) => void; big?: boolean }) {
  return (
    <div
      role="tablist"
      aria-label="View"
      data-view-switch={now}
      className="app-still flex shrink-0 gap-0.5 rounded-box bg-base-300 p-0.5"
    >
      {VIEWS.map(({ id, name, help, Icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={now === id}
          aria-label={name}
          title={help}
          className={`flex items-center gap-1.5 rounded-field font-bold ${
            big ? 'h-10 px-2.5' : 'h-7 px-2 text-sm @2xl:px-2.5'
          } ${now === id ? 'bg-base-100 shadow-sm' : 'ink-idle hover:text-base-content'}`}
          onClick={() => now !== id && pick(id)}
        >
          <Icon className={`${big ? 'size-5' : 'size-4'} shrink-0`} aria-hidden />
          <span className={`hidden whitespace-nowrap ${big ? 'lg:inline' : '@2xl:inline'}`}>{name}</span>
        </button>
      ))}
    </div>
  );
}
