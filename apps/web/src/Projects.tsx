/** The projects: their names, their looks, and the folder of each one on each computer. */
import type { ProjectImage, ProjectLook, Workspace } from '@agenticpane/protocol';
import { Button, Dialog, DialogContent, DialogTitle, Input } from '@wizeworks/silicaui-react';
import { useState } from 'react';
import { type Item, kindOfMachine, type Machine, nameOfMachine, type Project } from './agents.ts';
import { HUES, ICONS, lettersOf, lookOf, MachineIcon, ProjectTile, pictures, Tile, toImage } from './looks.tsx';
import { Notice } from './ui.tsx';

export function ProjectList({
  projects,
  items,
  edit,
  make,
  close,
}: {
  projects: Project[];
  items: Item[];
  edit: (p: Project) => void;
  make: () => void;
  close: () => void;
}) {
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-h-[92dvh] w-[36rem] max-w-[94vw] overflow-y-auto" data-projects>
        <div className="mb-3 flex items-center gap-2">
          <DialogTitle className="flex-1">Projects</DialogTitle>
          <Button color="primary" onClick={make}>
            New project
          </Button>
          <Button variant="ghost" color="neutral" onClick={close}>
            Close
          </Button>
        </div>
        {!projects.length && <p className="ink-idle">No projects yet.</p>}
        <ul className="divide-y divide-base-300">
          {projects.map((p) => {
            const n = items.filter((i) => i.p.key === p.key).length;
            return (
              <li key={p.key} className="flex items-center gap-3 py-2" data-project={p.name}>
                <ProjectTile p={p} size={44} />
                <span className="min-w-0 flex-1">
                  <strong className="block truncate">{p.name}</strong>
                  <span className="block truncate text-sm ink-idle">
                    {[...new Set(p.at.map((x) => nameOfMachine(x.m)))].join(', ')} · {n} {n === 1 ? 'agent' : 'agents'}
                  </span>
                </span>
                <Button variant="outline" color="neutral" aria-label={`Edit ${p.name}`} onClick={() => edit(p)}>
                  Edit
                </Button>
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

const SIDE = 128;
/** Any picture becomes a small square one here, so that nothing big goes to the computers. */
async function small(f: File): Promise<string> {
  const url = await new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => no(new Error('This picture cannot be read.'));
    r.readAsDataURL(f);
  });
  const img = new Image();
  img.src = url;
  await img.decode().catch(() => {
    throw new Error('This picture cannot be read.');
  });
  const canvas = document.createElement('canvas');
  canvas.width = SIDE;
  canvas.height = SIDE;
  // A drawing (SVG) without a size of its own fills the square.
  const w = img.naturalWidth || SIDE;
  const h = img.naturalHeight || SIDE;
  const side = Math.min(w, h);
  const g = canvas.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, SIDE, SIDE);
  return canvas.toDataURL('image/png');
}

const same = (a: Machine, b: Machine) => a.computer.id === b.computer.id;
const OLD = 'Update AgenticPane there to change its projects from here.';

export function EditProject({ start, machines, close }: { start: Project; machines: Machine[]; close: () => void }) {
  // The project of the moment that the window opened. A new name must not lose it halfway.
  const [p] = useState(start);
  const [name, setName] = useState(p.name);
  const [look, setLook] = useState<ProjectLook>(p.look);
  const saved = pictures.use();
  const [chosen, setChosen] = useState<string | null>(null);
  const [paths, setPaths] = useState<Record<string, string>>({});
  /** Computers that Save leaves as they are. */
  const [skip, setSkip] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const picture = chosen ?? (p.look.image ? (saved.get(p.look.image) ?? null) : null);
  const set = (x: Partial<ProjectLook>) => setLook({ ...look, ...x });

  const at = p.at.map(({ m, w }) => {
    const live = machines.find((x) => same(x, m)) ?? m;
    const { c } = live;
    const on = c?.status === 'ready';
    const now = c?.state?.workspaces.find((x) => x.id === w.id) ?? w;
    return {
      id: `${m.computer.id} ${w.id}`,
      m: live,
      w: now,
      c,
      may: on && !!c.rights?.start,
      move: on && !!c.rights?.start && !!c.rights.type,
    };
  });
  const pathOf = (x: (typeof at)[number]) => paths[x.id] ?? x.w.path;
  const saves = at.filter((x) => x.may && !skip.includes(x.id));
  const moved = saves.filter((x) => pathOf(x).trim() !== x.w.path);
  const atWork = moved.flatMap((x) =>
    (x.c?.state?.agents ?? []).filter(
      (a) => a.workspaceId === x.w.id && (a.status === 'working' || a.status === 'needs'),
    ),
  ).length;
  const missed = at.filter((x) => !x.may);

  const save = async () => {
    setBusy(true);
    setErrors([]);
    const image: ProjectImage | null = look.kind === 'image' && picture ? toImage(picture) : null;
    const { image: _i, ...rest } = look;
    const results = await Promise.allSettled(
      saves.map(async (x) => {
        const call = (op: string, args: Record<string, unknown>) =>
          x.c!.link.call<Workspace>(op, { id: x.w.id, ...args }).catch((e: Error) => {
            throw new Error(`${nameOfMachine(x.m)}: ${/not allowed to do that/.test(e.message) ? OLD : e.message}`);
          });
        await call('project.edit', { name: name.trim(), look: rest, ...(image && { image }) });
        // After the name, so that a wrong folder does not lose the rest.
        if (moved.includes(x)) await call('project.folder', { folder: pathOf(x).trim() });
      }),
    );
    setBusy(false);
    const bad = results.flatMap((r) => (r.status === 'rejected' ? [(r.reason as Error).message] : []));
    if (bad.length) setErrors(bad);
    else close();
  };
  const ready = !!name.trim() && (look.kind !== 'image' || !!picture) && saves.length > 0 && !busy;
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent className="max-h-[92dvh] w-[36rem] max-w-[94vw] overflow-y-auto" data-edit-project>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) void save();
          }}
        >
          <div className="flex items-center gap-4">
            <Tile look={look} picture={picture} size={72} />
            <div className="min-w-0">
              <DialogTitle>Edit project</DialogTitle>
              <p className="text-sm ink-idle">It looks the same on all your devices.</p>
            </div>
          </div>
          <label htmlFor="project-title">
            <span className="mb-1.5 block font-semibold">Name</span>
            <Input
              id="project-title"
              className="w-full text-base"
              maxLength={60}
              value={name}
              onChange={(e) => {
                const v = e.target.value;
                // Letters that came from the name follow it.
                if (look.text === lettersOf(name) && v.trim()) set({ text: lettersOf(v) });
                setName(v);
              }}
            />
          </label>
          <fieldset>
            <legend className="mb-1.5 font-semibold">Color</legend>
            <div className="g-swatches">
              {HUES.map((h) => (
                <button
                  key={h}
                  type="button"
                  aria-label={`Color ${h}`}
                  aria-pressed={look.color === h}
                  style={{ background: h }}
                  onClick={() => set({ color: h })}
                />
              ))}
              <input
                type="color"
                aria-label="Another color"
                value={look.color}
                onChange={(e) => set({ color: e.target.value })}
              />
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-1.5 font-semibold">Picture</legend>
            <div className="win-tabs mb-3 inline-flex">
              {(['letters', 'icon', 'image'] as const).map((k) => (
                <button key={k} type="button" aria-pressed={look.kind === k} onClick={() => set({ kind: k })}>
                  {{ letters: 'Letters', icon: 'Icon', image: 'Image' }[k]}
                </button>
              ))}
            </div>
            {look.kind === 'letters' && (
              <div>
                <Input
                  className="w-24 text-base"
                  aria-label="Letters"
                  maxLength={2}
                  value={look.text}
                  onChange={(e) => set({ text: e.target.value.toUpperCase() })}
                />
              </div>
            )}
            {look.kind === 'icon' && (
              <div className="g-swatches">
                {Object.keys(ICONS).map((k) => (
                  <button
                    key={k}
                    type="button"
                    className="grid place-items-center bg-base-200"
                    aria-label={k}
                    aria-pressed={look.icon === k}
                    onClick={() => set({ icon: k })}
                  >
                    <svg
                      width="24"
                      height="24"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      {ICONS[k]}
                    </svg>
                  </button>
                ))}
              </div>
            )}
            {look.kind === 'image' && (
              <input
                type="file"
                className="g-file"
                aria-label="Image"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setErrors([]);
                  small(file).then(setChosen, (x: Error) => setErrors([x.message]));
                }}
              />
            )}
          </fieldset>
          <fieldset>
            <legend className="mb-1.5 font-semibold">Computers and folders</legend>
            <div className="flex flex-col gap-2">
              {at.map((x) => (
                <div key={x.id} className="g-path">
                  <label htmlFor={`use ${x.id}`} className="flex min-w-0 items-center gap-2 text-sm font-semibold">
                    {at.length > 1 && (
                      <input
                        type="checkbox"
                        id={`use ${x.id}`}
                        className="size-5 shrink-0"
                        aria-label={`Change it on ${nameOfMachine(x.m)}`}
                        disabled={!x.may || busy}
                        checked={saves.includes(x)}
                        onChange={() =>
                          setSkip(skip.includes(x.id) ? skip.filter((id) => id !== x.id) : [...skip, x.id])
                        }
                      />
                    )}
                    <MachineIcon kind={kindOfMachine(x.m)} size={18} />
                    <span className="truncate">{nameOfMachine(x.m)}</span>
                  </label>
                  <Input
                    className="w-full min-w-0 font-mono text-base"
                    spellCheck={false}
                    autoCapitalize="none"
                    autoCorrect="off"
                    aria-label={`Folder on ${nameOfMachine(x.m)}`}
                    disabled={!x.move || busy || !saves.includes(x)}
                    value={pathOf(x)}
                    onChange={(e) => setPaths({ ...paths, [x.id]: e.target.value })}
                  />
                </div>
              ))}
            </div>
            <p className="mt-2 text-sm ink-idle">
              {moved.length
                ? `New agents on ${moved.map((x) => nameOfMachine(x.m)).join(' and ')} start in the new folder. ${
                    atWork ? `${atWork} at work there now ${atWork === 1 ? 'keeps' : 'keep'} the old one. ` : ''
                  }AgenticPane does not move files: move or rename the folder yourself first.`
                : 'Change this after you move or rename the folder on that computer.'}
              {at.some((x) => x.may && !x.move) && ' To change a folder, this browser needs the right to type there.'}
            </p>
          </fieldset>
          {missed.length > 0 && (
            <Notice>
              {missed.map((x) => nameOfMachine(x.m)).join(', ')}: not connected, or this browser may not start agents
              there. The project keeps its old name and look there.
            </Notice>
          )}
          {errors.map((e) => (
            <Notice key={e} tone="error">
              {e}
            </Notice>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              color="neutral"
              disabled={busy}
              onClick={() => {
                const base = p.at[0]?.w.path.split(/[\\/]/).filter(Boolean).at(-1) ?? p.name;
                setLook({ ...lookOf(base), text: lettersOf(name.trim() || base) });
              }}
            >
              Reset look
            </Button>
            <span className="flex-1" />
            <Button type="button" variant="ghost" color="neutral" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" color="primary" disabled={!ready}>
              Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
