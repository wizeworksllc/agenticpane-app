/** The tabs of a second window. The main window has none: its side bar already lists all workspaces. */
import type { AppState, WindowLayout, Workspace } from '@agenticpane/protocol';
import { Badge } from '@wizeworks/silicaui-react';
import { X } from 'lucide-react';
import type { RefObject } from 'react';
import { type Landing, useWorkspaceDrag } from './drag.tsx';
import { agentsIn, layout, workspaceOf } from './store.ts';

function Tab({ s, w, active, shown }: { s: AppState; w: Workspace; active: boolean; shown: boolean }) {
  const waiting = agentsIn(s, w.id).filter((a) => a.status === 'needs').length;
  const { moving, grab } = useWorkspaceDrag(w);
  const show = () => void layout({ kind: 'show', workspaceId: w.id });
  return (
    <div
      role="tab"
      tabIndex={0}
      aria-selected={active}
      data-tab={w.id}
      className={`group relative flex h-full min-w-16 cursor-default items-center gap-2 pr-1 pl-3 ${
        shown ? 'text-base-content' : 'ink-idle hover:text-base-content'
      } ${active ? 'font-bold' : ''} ${moving ? 'opacity-50' : ''}`}
      {...grab}
      onClick={(e) => !(e.target as Element).closest('[data-close]') && show()}
      onKeyDown={(e) => e.key === 'Enter' && show()}
      onAuxClick={(e) => e.button === 1 && void layout({ kind: 'closeTab', workspaceId: w.id })}
    >
      <span className="max-w-48 truncate" title={w.path}>
        {w.name}
      </span>
      {waiting > 0 && (
        <Badge color="attention" size="sm" title={`${waiting} need input`}>
          {waiting}
        </Badge>
      )}
      <button
        type="button"
        data-close
        aria-label={`Close the tab ${w.name}`}
        title="Close the tab. The agents keep running, and the workspace stays in the main window."
        className="grid size-5 shrink-0 place-items-center rounded-field opacity-0 group-hover:opacity-70 hover:bg-base-300 focus-visible:opacity-100"
        onClick={() => void layout({ kind: 'closeTab', workspaceId: w.id })}
      >
        <X className="size-3.5" />
      </button>
      {shown && (
        <span
          className={`absolute inset-x-2 bottom-0 h-[3px] rounded-t-sm ${active ? 'bg-primary' : 'bg-primary/40'}`}
        />
      )}
    </div>
  );
}

interface Props {
  s: AppState;
  win: WindowLayout;
  land: Landing | null;
  strip: RefObject<HTMLDivElement | null>;
}
export function TabStrip({ s, win, land, strip }: Props) {
  return (
    <div ref={strip} role="tablist" className="app-still relative flex h-full min-w-0 items-center">
      {win.tabs.map((id) => {
        const w = workspaceOf(s, id);
        if (!w) return null;
        const isActive = id === win.active;
        return <Tab key={id} s={s} w={w} active={isActive} shown={isActive || id === win.split?.workspaceId} />;
      })}
      {land?.kind === 'tab' && (
        <span className="absolute inset-y-2 w-1 rounded-full bg-primary" style={{ left: Math.max(0, land.x - 2) }} />
      )}
    </div>
  );
}
