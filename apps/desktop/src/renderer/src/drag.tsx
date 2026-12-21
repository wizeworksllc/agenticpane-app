/** Dragging a workspace: from the sidebar or a tab, to another place, another window, or out into its own window. */
import type { Workspace } from '@agenticpane/protocol';
import { type MouseEvent, type PointerEvent, type RefObject, useEffect, useRef, useState } from 'react';
import type { DragOver } from '../../shared/bridge.ts';
import { ap, ask, homeOf, layout, showWorkspace, state } from './store.ts';

/** Gives an element what it needs to be dragged. A click without a move stays a click. */
export function useWorkspaceDrag(w: Workspace) {
  const drag = useRef<{ x: number; y: number; on: boolean } | null>(null);
  const moved = useRef(false);
  const [moving, setMoving] = useState(false);

  const stop = (phase: 'end' | 'cancel') => {
    if (drag.current?.on) ap.tabDrag(phase);
    drag.current = null;
    setMoving(false);
  };
  useEffect(() => {
    if (!moving) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      stop('cancel');
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  });
  const grab = {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      moved.current = false;
      if (e.button !== 0 || (e.target as Element).closest('[data-close]')) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { x: e.clientX, y: e.clientY, on: false };
    },
    onPointerMove(e: PointerEvent) {
      const d = drag.current;
      if (!d) return;
      if (!d.on) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
        d.on = true;
        moved.current = true;
        setMoving(true);
        ap.tabDrag('start', { workspaceId: w.id, name: w.name });
      }
      ap.tabDrag('move');
    },
    onPointerUp: () => stop('end'),
    onPointerCancel: () => stop('cancel'),
    /** The end of a drag is also a click for the browser. It is not one for the user. */
    onClickCapture(e: MouseEvent) {
      if (!moved.current || e.detail === 0) return;
      moved.current = false;
      e.stopPropagation();
    },
  };
  return { moving, grab };
}

/** Where a workspace would land if the user lets go now. */
export type Landing =
  { kind: 'tab'; index: number; x: number } | { kind: 'list'; index: number } | { kind: 'left' | 'right' | 'here' };

/** The parts of a window that can take a workspace. The main window has a side bar, the others have tabs. */
export interface Places {
  side: RefObject<HTMLElement | null>;
  strip: RefObject<HTMLElement | null>;
  body: RefObject<HTMLElement | null>;
}

function landing({ side, strip, body }: Places, x: number, y: number): Landing | null {
  const list = side.current;
  if (list && x < list.getBoundingClientRect().right) {
    const items = [...list.querySelectorAll('[data-open]')].map((i) => i.getBoundingClientRect());
    return { kind: 'list', index: items.filter((i) => y > i.top + i.height / 2).length };
  }
  const s = strip.current?.getBoundingClientRect();
  if (s && y < s.bottom) {
    const tabs = [...strip.current!.querySelectorAll('[data-tab]')].map((t) => t.getBoundingClientRect());
    const index = tabs.filter((t) => x > t.left + t.width / 2).length;
    return { kind: 'tab', index, x: (tabs[index]?.left ?? tabs.at(-1)?.right ?? s.left) - s.left };
  }
  const b = body.current?.getBoundingClientRect();
  if (!b) return null;
  const f = (x - b.left) / b.width;
  return { kind: y < b.top ? 'here' : f < 0.3 ? 'left' : f > 0.7 ? 'right' : 'here' };
}

async function dropInList(workspaceId: string, index: number) {
  const s = state.get();
  if (!s) return;
  const at = s.workspaces.findIndex((w) => w.id === workspaceId);
  const stays = index === at || index === at + 1;
  if (homeOf(s, workspaceId) !== ap.windowId) await layout({ kind: 'move', workspaceId, windowId: ap.windowId });
  // A click with a hand that shakes is still a click.
  else if (stays) showWorkspace(workspaceId);
  if (!stays) await ask('workspace.move', { id: workspaceId, index });
}

export function useWorkspaceDrops({ side, strip, body }: Places): Landing | null {
  const [land, setLand] = useState<Landing | null>(null);
  useEffect(() => {
    const at = (d: { x: number; y: number }) => landing({ side, strip, body }, d.x, d.y);
    const off = [
      ap.on('dragOver', (d: DragOver) => setLand(d && at(d))),
      ap.on('drop', (d) => {
        setLand(null);
        const l = at(d);
        if (!l) return;
        const { workspaceId } = d;
        const { windowId } = ap;
        if (l.kind === 'list') void dropInList(workspaceId, l.index);
        else if (l.kind === 'tab') void layout({ kind: 'move', workspaceId, windowId, index: l.index });
        else if (l.kind === 'here') void layout({ kind: 'move', workspaceId, windowId });
        else void layout({ kind: 'split', workspaceId, windowId, side: l.kind });
      }),
    ];
    return () => {
      for (const f of off) f();
    };
  }, [side, strip, body]);
  return land;
}

export function DropShade({ land }: { land: Landing | null }) {
  if (!land || land.kind === 'tab' || land.kind === 'list') return null;
  const place = land.kind === 'left' ? 'left-0 w-1/2' : land.kind === 'right' ? 'right-0 w-1/2' : 'inset-x-0';
  return (
    <div
      className={`pointer-events-none absolute inset-y-0 z-30 m-1.5 grid place-items-center rounded-box border-2 border-primary bg-primary/20 ${place}`}
    >
      <span className="rounded-box bg-base-200 px-4 py-2 font-bold">
        {land.kind === 'here' ? 'Open it here' : 'Side by side'}
      </span>
    </div>
  );
}
