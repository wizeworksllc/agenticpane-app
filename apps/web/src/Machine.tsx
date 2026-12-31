/** One computer: whether it is there, its projects, and the devices that may use it. */
import { Button, Dialog, DialogContent, DialogTitle } from '@wizeworks/silicaui-react';
import { kindOfMachine, type Machine, nameOfMachine, type Project } from './agents.ts';
import { go } from './api.ts';
import { whyNot } from './FleetNew.tsx';
import { MachineIcon, ProjectTile } from './looks.tsx';
import { Devices } from './Manage.tsx';
import { ago, Notice } from './ui.tsx';

export function MachineDialog({
  m,
  gone,
  projects,
  start,
  newProject,
  edit,
  close,
}: {
  m: Machine | null;
  /** The address names an agent that is not there any more. */
  gone: boolean;
  projects: Map<string, Project>;
  start: () => void;
  newProject: () => void;
  edit: (p: Project) => void;
  close: () => void;
}) {
  const c = m?.c;
  const s = c?.state;
  const inside = c?.status === 'ready' && !!s;
  const may = !!c && !whyNot(c);
  const busy = s?.agents.filter((a) => a.status === 'working' || a.status === 'needs').length ?? 0;
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-h-[92dvh] w-[42rem] max-w-[94vw] overflow-y-auto" data-machine>
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-3">
            {m && <MachineIcon kind={kindOfMachine(m)} size={34} />}
            <div className="min-w-0 flex-[1_1_10rem]">
              <DialogTitle className="truncate">{m ? nameOfMachine(m) : 'Not found'}</DialogTitle>
              <p className="text-sm ink-idle">
                {!m
                  ? 'This computer is not in your account.'
                  : inside
                    ? busy
                      ? `${busy} active`
                      : 'Free'
                    : m.computer.online
                      ? 'Online'
                      : `Offline, last seen ${ago(m.computer.lastSeen)}`}
              </p>
            </div>
            {inside && (
              <Button
                variant="outline"
                color="neutral"
                onClick={() => go(`/c/${encodeURIComponent(m!.computer.id)}`)}
                title="The same screen as on the computer itself"
              >
                Open its desk
              </Button>
            )}
            {may && (
              <Button color="primary" onClick={start}>
                New agent here
              </Button>
            )}
          </div>
          {gone && <Notice>This agent is not there any more.</Notice>}
          {m && !inside && (
            <Notice>
              {!m.computer.online
                ? 'This computer is offline. It comes back by itself when it is awake and AgenticPane runs on it.'
                : c?.status === 'unpaired' || c?.status === 'refused' || c?.status === 'asking'
                  ? 'This browser has no access yet. Ask for it above the agents.'
                  : c?.status === 'unverified'
                    ? 'First say above the agents that this computer is yours.'
                    : `Connecting…${c?.reason ? ` ${c.reason}` : ''}`}
            </Notice>
          )}
          {s && (
            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <h2 className="text-lg font-bold">Projects</h2>
                {may && (
                  <Button size="sm" variant="outline" color="neutral" onClick={newProject}>
                    New project
                  </Button>
                )}
              </div>
              {!s.workspaces.length && <p className="text-sm ink-idle">No projects on this computer.</p>}
              <ul className="divide-y divide-base-300">
                {s.workspaces.map((w) => {
                  const p = projects.get(w.name.trim().toLowerCase());
                  return (
                    <li key={w.id} className="flex items-center gap-3 py-2">
                      {p && <ProjectTile p={p} />}
                      <span className="min-w-0 flex-1">
                        <strong className="block truncate">{w.name}</strong>
                        <span className="block truncate font-mono text-sm ink-idle">{w.path}</span>
                      </span>
                      {p && (
                        <Button
                          size="sm"
                          variant="outline"
                          color="neutral"
                          aria-label={`Edit ${w.name}`}
                          onClick={() => edit(p)}
                        >
                          Edit
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {inside && <Devices c={c} />}
          <Button className="self-end" variant="ghost" color="neutral" onClick={close}>
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
