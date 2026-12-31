/** Starts an agent on any of your computers. */
import type { CliId } from '@agenticpane/protocol';
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  Input,
  SelectableCard,
  Switch,
  Textarea,
} from '@wizeworks/silicaui-react';
import { useState } from 'react';
import { go } from './api.ts';
import type { Conn } from './connect.ts';
import { useDo } from './Manage.tsx';
import { addressTo } from './room.ts';
import { Notice } from './ui.tsx';

/** Why no agent can start there, or null. */
export function whyNot(c: Conn): string | null {
  if (c.status === 'unpaired' || c.status === 'asking' || c.status === 'refused') return 'Needs access';
  if (c.status === 'unverified') return 'Not checked yet';
  if (c.status !== 'ready' || !c.state) return 'Not connected';
  if (!c.rights?.start) return 'Not allowed to start';
  return null;
}

export function NewAgent({
  all,
  first,
  firstProject,
  close,
  newProject,
}: {
  all: Conn[];
  first: string | null;
  firstProject: string | null;
  close: () => void;
  newProject: (computer: string) => void;
}) {
  const [machine, setMachine] = useState(
    () =>
      all.find((c) => c.computer.id === first && !whyNot(c))?.computer.id ?? all.find((c) => !whyNot(c))?.computer.id,
  );
  const [project, setProject] = useState(firstProject);
  const [name, setName] = useState('');
  const [cli, setCli] = useState<CliId | null>(null);
  const [task, setTask] = useState('');
  const [own, setOwn] = useState(true);
  const d = useDo();
  const c = all.find((x) => x.computer.id === machine && !whyNot(x));
  const projects = c?.state?.workspaces ?? [];
  // Never another project than the picked one: a new one comes a moment later.
  const w = project ? projects.find((x) => x.id === project) : projects[0];
  // A browser starts only the agent tools, never a plain terminal.
  const tools = (c?.state?.clis ?? []).filter((x) => x.id !== 'shell');
  const tool = tools.find((x) => x.id === cli && x.found) ?? tools.find((x) => x.found);
  const start = async () => {
    if (!c || !w || !tool || !task.trim()) return;
    const a = await c.link.call<{ id: string }>('agent.start', {
      workspaceId: w.id,
      cli: tool.id,
      task: task.trim(),
      title: name.trim(),
      place: own && w.branch ? 'worktree' : 'project',
    });
    close();
    addressTo.set({ computer: c.computer.id, agent: a.id });
    go('/');
  };
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-h-[92dvh] w-[36rem] max-w-[94vw] overflow-y-auto" data-fleet-new>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void d.run(start);
          }}
        >
          <DialogTitle>New agent</DialogTitle>
          <fieldset>
            <legend className="mb-1.5 font-semibold">Computer</legend>
            <div className="grid grid-cols-2 gap-2">
              {all.map((x) => {
                const no = whyNot(x);
                const busy = x.state?.agents.filter((a) => a.status === 'working' || a.status === 'needs').length ?? 0;
                return (
                  <SelectableCard
                    key={x.computer.id}
                    name="machine"
                    value={x.computer.id}
                    checked={x === c}
                    disabled={!!no}
                    onChange={() => {
                      setMachine(x.computer.id);
                      setProject(null);
                    }}
                    className={`px-3 py-2.5 ${no ? 'opacity-60' : ''}`}
                  >
                    <strong className="block truncate">{x.line?.computerName ?? x.computer.name}</strong>
                    <span className="text-sm ink-idle">{no ?? (busy ? `${busy} active` : 'Free')}</span>
                  </SelectableCard>
                );
              })}
            </div>
          </fieldset>
          {c && (
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label htmlFor="fleet-project" className="font-semibold">
                  Project
                </label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  color="neutral"
                  onClick={() => newProject(c.computer.id)}
                >
                  New project
                </Button>
              </div>
              {projects.length > 0 ? (
                <select
                  id="fleet-project"
                  className="h-11 w-full rounded-field border border-base-300 bg-base-100 px-3 text-base"
                  value={w?.id ?? ''}
                  onChange={(e) => setProject(e.target.value)}
                >
                  {projects.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                      {x.branch ? ` (${x.branch})` : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <Notice>This computer has no projects yet. Make the first one.</Notice>
              )}
            </div>
          )}
          {c && w && (
            <>
              <fieldset>
                <legend className="mb-1.5 font-semibold">Tool</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {tools.map((x) => (
                    <SelectableCard
                      key={x.id}
                      name="tool"
                      value={x.id}
                      checked={x === tool}
                      disabled={!x.found}
                      onChange={() => setCli(x.id)}
                      className={`px-3 py-2.5 ${x.found ? '' : 'opacity-60'}`}
                    >
                      <strong className="block truncate">{x.label}</strong>
                      <span className="text-sm ink-idle">
                        {!x.found ? 'Not installed' : x.signedIn === false ? 'Not signed in' : 'Ready'}
                      </span>
                    </SelectableCard>
                  ))}
                </div>
              </fieldset>
              <label htmlFor="fleet-task">
                <span className="mb-1.5 block font-semibold">Task</span>
                <Textarea
                  id="fleet-task"
                  className="w-full text-base"
                  rows={3}
                  placeholder="What should it do?"
                  value={task}
                  onChange={(e) => setTask(e.target.value)}
                />
              </label>
              <label htmlFor="fleet-name">
                <span className="mb-1.5 block font-semibold">Name (optional)</span>
                <Input
                  id="fleet-name"
                  className="w-full text-base"
                  placeholder="You tag the agent by this name"
                  maxLength={60}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              {w.branch && (
                <div className="flex items-center gap-3">
                  <Switch
                    color="primary"
                    aria-label="Work in its own copy"
                    checked={own}
                    onCheckedChange={(on: boolean) => setOwn(on)}
                  />
                  <span className="text-sm">
                    <strong className="block">Work in its own copy</strong>
                    <span className="ink-idle">A new branch, so your project folder does not change.</span>
                  </span>
                </div>
              )}
            </>
          )}
          {!c && <Notice>No computer can start an agent from here now. Each one shows why.</Notice>}
          {d.error && <Notice tone="error">{d.error}</Notice>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" color="neutral" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" color="primary" disabled={!c || !w || !tool || !task.trim() || d.busy}>
              Start
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
