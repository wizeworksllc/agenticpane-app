/** The workspace tabs. A tab can move in the row, to the side, to another window, or out into its own window. */
import type { AppState, WindowLayout, Workspace } from '@agenticpane/protocol';
import { Badge, Button, Tooltip } from '@wizeworks/silicaui-react';
import { Columns2, LayoutGrid, PictureInPicture2, Plus, X } from 'lucide-react';
import { type PointerEvent, type RefObject, useEffect, useRef, useState } from 'react';
import type { DragOver } from '../../shared/bridge.ts';
import { grid } from '../../shared/panes.ts';
import { newAgentFor } from './NewAgent.tsx';
import { agentsIn, ap, layout, openProject, workspaceOf, zoomed } from './store.ts';

function Tab({ s, w, active, shown }: { s: AppState; w: Workspace; active: boolean; shown: boolean }) {
  const waiting = agentsIn(s, w.id).filter((a) => a.status === 'needs').length;
  const drag = useRef<{ x: number; y: number; on: boolean } | null>(null);
  const [moving, setMoving] = useState(false);

  const stop = (phase: 'end' | 'cancel') => {
    if (drag.current?.on) ap.tabDrag(phase);
    drag.current = null;
    setMoving(false);
  };
  useEffect(() => {
    if (!moving) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && stop('cancel');
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  });
  const down = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('[data-close]')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, on: false };
    void layout({ kind: 'show', workspaceId: w.id });
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.on) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
      d.on = true;
      setMoving(true);
      ap.tabDrag('start', { workspaceId: w.id, name: w.name });
    }
    ap.tabDrag('move');
  };

  return (
    <div
      role="tab"
      tabIndex={0}
      aria-selected={active}
      data-tab={w.id}
      className={`group relative flex h-full shrink-0 cursor-default items-center gap-2 pr-1.5 pl-4 ${
        shown ? 'text-base-content' : 'ink-idle hover:text-base-content'
      } ${active ? 'font-bold' : ''} ${moving ? 'opacity-50' : ''}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => stop('end')}
      onPointerCancel={() => stop('cancel')}
      onKeyDown={(e) => e.key === 'Enter' && void layout({ kind: 'show', workspaceId: w.id })}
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
        title="Close the tab. The agents keep running."
        className="grid size-5 place-items-center rounded-field opacity-0 group-hover:opacity-70 hover:bg-base-300 focus-visible:opacity-100"
        onClick={() => void layout({ kind: 'closeTab', workspaceId: w.id })}
      >
        <X className="size-3.5" />
      </button>
      {shown && (
        <span className={`absolute inset-x-2 bottom-0 h-1 rounded-t-sm ${active ? 'bg-primary' : 'bg-primary/40'}`} />
      )}
    </div>
  );
}

/** Where a tab would land if the user lets go now. */
type Landing = { kind: 'tab'; index: number; x: number } | { kind: 'left' | 'right' | 'here' };

function landing(strip: HTMLElement, body: HTMLElement, x: number, y: number): Landing {
  const s = strip.getBoundingClientRect();
  if (y < s.bottom) {
    const tabs = [...strip.querySelectorAll('[data-tab]')].map((t) => t.getBoundingClientRect());
    const index = tabs.filter((t) => x > t.left + t.width / 2).length;
    return { kind: 'tab', index, x: (tabs[index]?.left ?? tabs.at(-1)?.right ?? s.left) - s.left };
  }
  const b = body.getBoundingClientRect();
  const f = (x - b.left) / b.width;
  return { kind: f < 0.3 ? 'left' : f > 0.7 ? 'right' : 'here' };
}

function useTabDrops(strip: RefObject<HTMLElement | null>, body: RefObject<HTMLElement | null>): Landing | null {
  const [land, setLand] = useState<Landing | null>(null);
  useEffect(() => {
    const at = (d: { x: number; y: number }) =>
      strip.current && body.current ? landing(strip.current, body.current, d.x, d.y) : null;
    const off = [
      ap.on('dragOver', (d: DragOver) => setLand(d && at(d))),
      ap.on('drop', (d) => {
        setLand(null);
        const l = at(d);
        if (!l) return;
        const { workspaceId } = d;
        const { windowId } = ap;
        if (l.kind === 'tab') void layout({ kind: 'move', workspaceId, windowId, index: l.index });
        else if (l.kind === 'here') void layout({ kind: 'move', workspaceId, windowId });
        else void layout({ kind: 'split', workspaceId, windowId, side: l.kind });
      }),
    ];
    return () => {
      for (const f of off) f();
    };
  }, [strip, body]);
  return land;
}

export function DropShade({ land }: { land: Landing | null }) {
  if (!land || land.kind === 'tab') return null;
  const place = land.kind === 'left' ? 'left-0 w-1/2' : land.kind === 'right' ? 'right-0 w-1/2' : 'inset-x-0';
  return (
    <div
      className={`pointer-events-none absolute top-14 bottom-0 z-30 m-1.5 grid place-items-center rounded-box border-2 border-primary bg-primary/20 ${place}`}
    >
      <span className="rounded-box bg-base-200 px-4 py-2 font-bold">
        {land.kind === 'here' ? 'Open it here' : 'Side by side'}
      </span>
    </div>
  );
}

export function TabRow({ s, win, body }: { s: AppState; win: WindowLayout; body: RefObject<HTMLElement | null> }) {
  const strip = useRef<HTMLDivElement>(null);
  const land = useTabDrops(strip, body);
  const active = workspaceOf(s, win.active);
  const next = win.tabs.find((t) => t !== win.active);

  const even = () => {
    for (const id of [win.active, win.split?.workspaceId]) {
      if (id) void layout({ kind: 'panes', workspaceId: id, panes: grid(agentsIn(s, id).map((a) => a.id)) });
    }
    zoomed.set(null);
  };
  const split = () => {
    if (win.split) void layout({ kind: 'unsplit', windowId: win.id });
    else if (next) void layout({ kind: 'split', workspaceId: next, windowId: win.id, side: 'right' });
  };
  const popOut = () => {
    if (!active) return;
    const bounds = {
      x: window.screenX + 60,
      y: window.screenY + 60,
      width: window.outerWidth,
      height: window.outerHeight,
    };
    void layout({ kind: 'tearOff', workspaceId: active.id, windowId: crypto.randomUUID(), bounds });
  };
  const tool = 'size-5';

  return (
    <>
      <div className="flex h-14 shrink-0 items-center border-b border-base-300 pr-3 pl-1.5">
        <div ref={strip} role="tablist" className="relative flex h-full min-w-0 items-center overflow-hidden">
          {win.tabs.map((id) => {
            const w = workspaceOf(s, id);
            if (!w) return null;
            const isActive = id === win.active;
            return <Tab key={id} s={s} w={w} active={isActive} shown={isActive || id === win.split?.workspaceId} />;
          })}
          {land?.kind === 'tab' && (
            <span
              className="absolute inset-y-2 w-1 rounded-full bg-primary"
              style={{ left: Math.max(0, land.x - 2) }}
            />
          )}
        </div>
        <Button
          variant="ghost"
          color="neutral"
          shape="square"
          size="sm"
          className="ml-1"
          aria-label="Open a project"
          title="Open a project"
          onClick={() => void openProject()}
        >
          <Plus className={tool} />
        </Button>
        <div className="ml-auto flex shrink-0 items-center gap-1 pl-4">
          <Tooltip content="Make all panes the same size">
            <Button
              variant="ghost"
              color="neutral"
              shape="square"
              size="sm"
              aria-label="Grid"
              disabled={!active}
              onClick={even}
            >
              <LayoutGrid className={tool} />
            </Button>
          </Tooltip>
          <Tooltip content={win.split ? 'Show one workspace' : 'Show two workspaces side by side'}>
            <Button
              variant="ghost"
              color="neutral"
              shape="square"
              size="sm"
              aria-label="Side by side"
              aria-pressed={!!win.split}
              disabled={!win.split && !next}
              onClick={split}
            >
              <Columns2 className={tool} />
            </Button>
          </Tooltip>
          <Tooltip content="Move this workspace to a new window">
            <Button
              variant="ghost"
              color="neutral"
              shape="square"
              size="sm"
              aria-label="New window"
              disabled={!active || (win.id !== 'main' && win.tabs.length < 2)}
              onClick={popOut}
            >
              <PictureInPicture2 className={tool} />
            </Button>
          </Tooltip>
          <Button
            color="primary"
            className="ml-2 font-bold"
            iconStart={<Plus className="size-4" />}
            disabled={!active}
            onClick={() => active && newAgentFor.set(active.id)}
          >
            New pane
          </Button>
        </div>
      </div>
      <DropShade land={land} />
    </>
  );
}
