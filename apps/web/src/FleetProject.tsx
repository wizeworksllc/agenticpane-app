/** Makes a project on any of your computers: an empty one, a copy of a repository, or a folder that is there. */
import type { ProjectPlaces, Workspace } from '@agenticpane/protocol';
import { Button, Dialog, DialogContent, DialogTitle, Input, SelectableCard } from '@wizeworks/silicaui-react';
import { useEffect, useState } from 'react';
import type { Conn } from './connect.ts';
import { whyNot } from './FleetNew.tsx';
import { useDo } from './Manage.tsx';
import { Notice } from './ui.tsx';

const HOW = {
  new: ['Empty', 'A new git project'],
  clone: ['Repository', 'From GitHub or another address'],
  folder: ['Already there', 'A project on that computer'],
} as const;
type How = keyof typeof HOW;

const SELECT = 'h-11 w-full min-w-0 rounded-field border border-base-300 bg-base-100 px-3 text-base';
const base = (p: string) => p.split(/[\\/]/).filter(Boolean).at(-1) ?? p;

export function NewProject({
  all,
  first,
  close,
  done,
}: {
  all: Conn[];
  first: string | null;
  close: () => void;
  done: (computer: string, project: string) => void;
}) {
  const [machine, setMachine] = useState(
    () => (all.find((c) => c.computer.id === first && !whyNot(c)) ?? all.find((c) => !whyNot(c)))?.computer.id,
  );
  const [how, setHow] = useState<How>('new');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [place, setPlace] = useState('');
  const [folder, setFolder] = useState('');
  const [offer, setOffer] = useState<ProjectPlaces | null>(null);
  const [error, setError] = useState<string | null>(null);
  const d = useDo();
  const c = all.find((x) => x.computer.id === machine && !whyNot(x));
  const link = c?.link;
  useEffect(() => {
    setOffer(null);
    setError(null);
    if (!link) return;
    let on = true;
    link.call<ProjectPlaces>('project.places').then(
      (o) => {
        if (!on) return;
        setOffer(o);
        setPlace(o.places[0] ?? '');
        setFolder(o.folders[0] ?? '');
      },
      (e: Error) => {
        if (!on) return;
        // An older AgenticPane does not know this question, and says it so.
        const old = /not allowed to do that/.test(e.message);
        setError(old ? 'Update AgenticPane on that computer to make projects from here.' : e.message);
      },
    );
    return () => {
      on = false;
    };
  }, [link]);
  const ok = !!offer && (how === 'new' ? !!name.trim() : how === 'clone' ? !!address.trim() : !!folder);
  const make = async () => {
    if (!c || !ok) return;
    const args =
      how === 'folder' ? { how, folder } : { how, place, name: name.trim(), ...(how === 'clone' && { address }) };
    const w = await c.link.call<Workspace>('project.add', args);
    done(c.computer.id, w.id);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !d.busy && close()}>
      <DialogContent className="max-h-[92dvh] w-[36rem] max-w-[94vw] overflow-y-auto" data-fleet-project>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void d.run(make);
          }}
        >
          <DialogTitle>New project</DialogTitle>
          {all.length > 1 && (
            <label htmlFor="project-machine">
              <span className="mb-1.5 block font-semibold">Computer</span>
              <select
                id="project-machine"
                className={SELECT}
                value={machine ?? ''}
                disabled={d.busy}
                onChange={(e) => setMachine(e.target.value)}
              >
                {all.map((x) => {
                  const no = whyNot(x);
                  return (
                    <option key={x.computer.id} value={x.computer.id} disabled={!!no}>
                      {x.line?.computerName ?? x.computer.name}
                      {no ? ` (${no})` : ''}
                    </option>
                  );
                })}
              </select>
            </label>
          )}
          <fieldset disabled={d.busy}>
            <legend className="mb-1.5 font-semibold">Start with</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {(Object.keys(HOW) as How[]).map((h) => (
                <SelectableCard
                  key={h}
                  name="how"
                  value={h}
                  checked={h === how}
                  onChange={() => setHow(h)}
                  className="px-3 py-2.5"
                >
                  <strong className="block">{HOW[h][0]}</strong>
                  <span className="text-sm ink-idle">{HOW[h][1]}</span>
                </SelectableCard>
              ))}
            </div>
          </fieldset>
          {how === 'clone' && (
            <label htmlFor="project-address">
              <span className="mb-1.5 block font-semibold">Repository</span>
              <Input
                id="project-address"
                className="w-full text-base"
                placeholder="owner/name or https://…"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={address}
                disabled={d.busy}
                onChange={(e) => setAddress(e.target.value)}
              />
            </label>
          )}
          {how !== 'folder' && (
            <label htmlFor="project-name">
              <span className="mb-1.5 block font-semibold">{how === 'clone' ? 'Name (optional)' : 'Name'}</span>
              <Input
                id="project-name"
                className="w-full text-base"
                placeholder={how === 'clone' ? 'The name of the repository' : 'my-project'}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={name}
                disabled={d.busy}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}
          {how !== 'folder' && offer && (
            <label htmlFor="project-place">
              <span className="mb-1.5 block font-semibold">Folder</span>
              <select
                id="project-place"
                className={SELECT}
                value={place}
                disabled={d.busy}
                onChange={(e) => setPlace(e.target.value)}
              >
                {offer.places.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
          )}
          {how === 'folder' &&
            offer &&
            (offer.folders.length ? (
              <label htmlFor="project-folder">
                <span className="mb-1.5 block font-semibold">Project</span>
                <select
                  id="project-folder"
                  className={SELECT}
                  value={folder}
                  disabled={d.busy}
                  onChange={(e) => setFolder(e.target.value)}
                >
                  {offer.folders.map((p) => (
                    <option key={p} value={p}>
                      {base(p)} ({p})
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <Notice>No other git projects are next to the ones that you have.</Notice>
            ))}
          {!c && <Notice>No computer can make a project from here now.</Notice>}
          {(error ?? d.error) && <Notice tone="error">{error ?? d.error}</Notice>}
          {d.busy && how === 'clone' && <Notice>Copying the repository. A big one can take some minutes.</Notice>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" color="neutral" disabled={d.busy} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" color="primary" disabled={!ok || d.busy}>
              {how === 'folder' ? 'Add' : 'Create'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
