/** The panes of one workspace. All panes are placed by numbers, so a terminal is never made again when panes move. */
import type { AppState, Workspace } from '@agenticpane/protocol';
import { Button, EmptyState } from '@wizeworks/silicaui-react';
import { Plus, SquareTerminal } from 'lucide-react';
import { type PointerEvent, useMemo, useRef, useState } from 'react';
import { arrange, type Bar, bars, boxes, movePane, resize, type Tree, type Zone } from '../../shared/panes.ts';
import { newAgentFor } from './NewAgent.tsx';
import { Pane } from './Pane.tsx';
import { agentsIn, ap, focused, layout, narrow, zoomed } from './store.ts';

const GAP = 5;
const pct = (n: number) => `${n * 100}%`;

function zoneAt(r: DOMRect, x: number, y: number): Zone {
  const fx = (x - r.left) / r.width;
  const fy = (y - r.top) / r.height;
  const edge = Math.min(fx, 1 - fx, fy, 1 - fy);
  if (edge > 0.28) return 'center';
  if (edge === fx) return 'left';
  if (edge === 1 - fx) return 'right';
  return edge === fy ? 'top' : 'bottom';
}
const SHADE: Record<Zone, string> = {
  left: 'inset-y-0 left-0 w-1/2',
  right: 'inset-y-0 right-0 w-1/2',
  top: 'inset-x-0 top-0 h-1/2',
  bottom: 'inset-x-0 bottom-0 h-1/2',
  center: 'inset-0',
};

export function WorkspaceView({ s, workspace }: { s: AppState; workspace: Workspace }) {
  const root = useRef<HTMLDivElement>(null);
  const agents = agentsIn(s, workspace.id);
  const saved = s.layout.panes[workspace.id];
  const ids = agents.map((a) => a.id).join(' ');
  const base = useMemo(() => arrange(saved, ids ? ids.split(' ') : []), [saved, ids]);
  const [draft, setDraft] = useState<Tree | null>(null);
  const [target, setTarget] = useState<{ id: string; zone: Zone } | null>(null);
  const big = zoomed.use();
  const now = focused.use();
  // On a phone there is room for one pane: the one that you picked last.
  const phone = narrow.use();
  const pick = phone ? (agents.find((a) => a.id === now)?.id ?? agents[0]?.id ?? null) : null;
  const zoom = agents.some((a) => a.id === big) ? big : pick;
  const tree = draft ?? base;

  const save = (t: Tree) => void layout({ kind: 'panes', workspaceId: workspace.id, panes: t });

  /** Follows the pointer until the button is up. */
  const follow = (e: PointerEvent, move: (e: globalThis.PointerEvent) => void, end: (ok: boolean) => void) => {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const off = (ok: boolean) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', esc, true);
      end(ok);
    };
    const up = () => off(true);
    const cancel = () => off(false);
    const esc = (k: KeyboardEvent) => {
      if (k.key === 'Escape') {
        k.stopPropagation();
        off(false);
      }
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', esc, true);
  };

  const pullBar = (e: PointerEvent, b: Bar) => {
    if (!base || !root.current) return;
    const r = root.current.getBoundingClientRect();
    const row = b.dir === 'row';
    const from = row ? e.clientX : e.clientY;
    const whole = b.span * (row ? r.width : r.height);
    let next: Tree = base;
    follow(
      e,
      (m) => {
        next = resize(base, b.path, b.index, ((row ? m.clientX : m.clientY) - from) / whole);
        setDraft(next);
      },
      (ok) => {
        if (ok) save(next);
        // The daemon sends the new state in a moment. Keep ours until then, so that nothing jumps.
        setTimeout(() => setDraft(null), ok ? 120 : 0);
      },
    );
  };

  /**
   * A pane moves between the panes of its workspace. Outside of them it takes its workspace along, the same way as a
   * drag from the sidebar: to the other side of the screen, to its place in the list, or out into its own window.
   */
  const grabPane = (e: PointerEvent, id: string) => {
    if (e.button !== 0 || !base) return;
    const [x0, y0] = [e.clientX, e.clientY];
    const alone = agents.length < 2;
    let on = false;
    let whole = false;
    let at: { id: string; zone: Zone } | null = null;
    follow(
      e,
      (m) => {
        if (!on && Math.hypot(m.clientX - x0, m.clientY - y0) < 6) return;
        on = true;
        at = null;
        const r = root.current?.getBoundingClientRect();
        const outside = !r || m.clientX < r.left || m.clientX >= r.right || m.clientY < r.top || m.clientY >= r.bottom;
        if (alone || outside) {
          setTarget(null);
          if (!whole) ap.tabDrag('start', { workspaceId: workspace.id, name: workspace.name });
          whole = true;
          ap.tabDrag('move');
          return;
        }
        if (whole) ap.tabDrag('cancel');
        whole = false;
        for (const el of root.current?.querySelectorAll<HTMLElement>('[data-pane]') ?? []) {
          const b = el.getBoundingClientRect();
          const inside = m.clientX >= b.left && m.clientX < b.right && m.clientY >= b.top && m.clientY < b.bottom;
          if (inside && el.dataset.pane !== id) at = { id: el.dataset.pane!, zone: zoneAt(b, m.clientX, m.clientY) };
        }
        setTarget(at);
      },
      (ok) => {
        setTarget(null);
        if (whole) ap.tabDrag(ok ? 'end' : 'cancel');
        else if (ok && on && at) save(movePane(base, id, at.id, at.zone));
      },
    );
  };

  if (agents.length === 0) {
    return (
      <div className="grid h-full place-items-center" data-workspace={workspace.id}>
        <EmptyState
          icon={<SquareTerminal className="size-10" />}
          title="No agents here yet"
          description={`Start one in ${workspace.name}. It uses the tools and logins that you already have.`}
          actions={
            <Button
              color="primary"
              iconStart={<Plus className="size-4" />}
              onClick={() => newAgentFor.set(workspace.id)}
            >
              New pane
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="h-full p-1.5" data-workspace={workspace.id}>
      <div ref={root} className="relative h-full">
        {boxes(tree).map((b) => {
          const agent = agents.find((a) => a.id === b.id);
          if (!agent) return null;
          const full = zoom === b.id;
          const box = full ? { x: 0, y: 0, w: 1, h: 1 } : b;
          return (
            <div
              key={b.id}
              className={`absolute ${full ? 'z-20' : ''}`}
              // A hidden pane keeps its size, so its terminal does not have to draw everything again.
              style={{
                left: pct(box.x),
                top: pct(box.y),
                width: pct(box.w),
                height: pct(box.h),
                padding: GAP / 2,
                visibility: zoom && !full ? 'hidden' : 'visible',
              }}
            >
              <div className="relative h-full">
                <Pane agent={agent} onGrab={full ? undefined : (e) => grabPane(e, agent.id)} />
                {target?.id === b.id && (
                  <div
                    className={`pointer-events-none absolute z-10 rounded-box border-2 border-primary bg-primary/25 ${SHADE[target.zone]}`}
                  />
                )}
              </div>
            </div>
          );
        })}
        {!zoom &&
          bars(tree).map((b) => {
            const row = b.dir === 'row';
            return (
              <div
                key={`${b.path.join('.')}/${b.index}`}
                data-bar={b.dir}
                className={`absolute z-10 hover:bg-primary/60 ${row ? 'cursor-col-resize' : 'cursor-row-resize'}`}
                style={
                  row
                    ? { left: `calc(${pct(b.x)} - ${GAP / 2}px)`, top: pct(b.y), width: GAP, height: pct(b.length) }
                    : { top: `calc(${pct(b.y)} - ${GAP / 2}px)`, left: pct(b.x), height: GAP, width: pct(b.length) }
                }
                onPointerDown={(e) => pullBar(e, b)}
              />
            );
          })}
      </div>
    </div>
  );
}
