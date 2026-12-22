import { type CliId, type CliInfo, slugOf } from '@agenticpane/protocol';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Kbd,
  SelectableCard,
  Textarea,
} from '@wizeworks/silicaui-react';
import { Folder, Info } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ask, atComputer, cell, focused, isMac, state, wantFocus, workspaceOf, zoomed } from './store.ts';

/** The workspace that the new pane is for. Null when the sheet is closed. */
export const newAgentFor = cell<string | null>(null);

function note(c: CliInfo) {
  if (c.id === 'shell') return 'For any other tool, such as Gemini CLI';
  if (!c.found) return 'Not installed on this computer';
  if (c.signedIn === false) return 'Not signed in. It asks you in its terminal';
  return c.version ? `Version ${c.version}` : 'Ready';
}

export function NewAgent() {
  const forWorkspace = newAgentFor.use();
  const s = state.use();
  const workspace = s && workspaceOf(s, forWorkspace);
  const [task, setTask] = useState('');
  const [command, setCommand] = useState('');
  const [cli, setCli] = useState<CliId | null>(null);
  const [busy, setBusy] = useState(false);
  const [place, setPlace] = useState<'project' | 'worktree'>(() =>
    localStorage.getItem('lastPlace') === 'worktree' ? 'worktree' : 'project',
  );
  /** Null until the user types a branch name. Until then it follows the task. */
  const [branch, setBranch] = useState<string | null>(null);
  // A browser starts only the agent tools, never a plain terminal with any command.
  const clis = (s?.clis ?? []).filter((c) => atComputer || c.id !== 'shell');
  const last = localStorage.getItem('lastCli');
  const usable = clis.filter((c) => c.found);
  const chosen = cli ?? usable.find((c) => c.id === last)?.id ?? usable[0]?.id ?? 'shell';

  // The user can install or sign in to a tool while the app is open.
  useEffect(() => {
    if (forWorkspace && atComputer) void ask('clis.check', {});
  }, [forWorkspace]);

  const close = () => newAgentFor.set(null);
  // A copy needs git. A folder without a branch is not in git.
  const inGit = !!workspace?.branch;
  const own = inGit && place === 'worktree';
  const words = chosen === 'shell' ? command : task;
  const slug = slugOf(words);
  const autoBranch = slug ? `ap/${slug}` : '';
  const start = async () => {
    if (!workspace || busy) return;
    setBusy(true);
    localStorage.setItem('lastCli', chosen);
    if (inGit) localStorage.setItem('lastPlace', place);
    const agent = await ask('agent.start', {
      workspaceId: workspace.id,
      cli: chosen,
      task: words,
      place: own ? 'worktree' : 'project',
      branch: own ? (branch ?? autoBranch).trim() : '',
    });
    setBusy(false);
    if (!agent) return;
    setTask('');
    setCommand('');
    setCli(null);
    setBranch(null);
    zoomed.set(null);
    focused.set(agent.id);
    wantFocus.set({ id: agent.id });
    close();
  };

  return (
    <Dialog open={!!workspace} onOpenChange={(open) => !open && close()}>
      <DialogContent className="w-[34rem] max-w-[92vw]">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void start();
            }
          }}
        >
          <DialogTitle>New pane</DialogTitle>
          <DialogDescription>
            In {workspace?.name}
            {workspace?.branch ? `, on branch ${workspace.branch}` : ''}
          </DialogDescription>
          <div className="mt-4 grid gap-2" role="radiogroup" aria-label="Agent">
            {clis.map((c) => (
              <SelectableCard
                key={c.id}
                name="cli"
                value={c.id}
                checked={chosen === c.id}
                disabled={!c.found}
                onChange={() => setCli(c.id)}
                className={`px-4 py-3 ${c.found ? '' : 'opacity-60'}`}
              >
                <span className="flex items-baseline justify-between gap-4">
                  <strong className="font-bold">{c.label}</strong>
                  <span className={`text-sm ${c.signedIn === false && c.found ? 'ink-attention' : 'ink-idle'}`}>
                    {note(c)}
                  </span>
                </span>
              </SelectableCard>
            ))}
          </div>
          {chosen === 'shell' ? (
            <label className="mt-4 block" htmlFor="command">
              <span className="mb-1.5 block font-semibold">Command to run</span>
              <Input
                id="command"
                className="w-full font-mono"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="gemini"
                spellCheck={false}
              />
              <span className="mt-1.5 block text-sm ink-idle">You can leave this empty and get a plain terminal.</span>
            </label>
          ) : (
            <label className="mt-4 block" htmlFor="task">
              <span className="mb-1.5 block font-semibold">What should it do?</span>
              <Textarea
                id="task"
                autoFocus
                rows={own ? 2 : 4}
                className="w-full"
                value={task}
                onChange={(e) => setTask(e.target.value)}
                placeholder="You can leave this empty and type in the terminal"
              />
            </label>
          )}
          {inGit && (
            <fieldset className="mt-4">
              <legend className="mb-1.5 font-semibold">Where does it work?</legend>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Where does it work?">
                <SelectableCard
                  name="place"
                  value="project"
                  checked={!own}
                  onChange={() => setPlace('project')}
                  className="px-4 py-2.5"
                >
                  <strong className="block font-bold">In the project</strong>
                  <span className="text-sm ink-idle">It changes your project folder</span>
                </SelectableCard>
                <SelectableCard
                  name="place"
                  value="worktree"
                  checked={own}
                  onChange={() => setPlace('worktree')}
                  className="px-4 py-2.5"
                  data-own-copy
                >
                  <strong className="block font-bold">In its own copy</strong>
                  <span className="text-sm ink-idle">A git worktree on a new branch</span>
                </SelectableCard>
              </div>
            </fieldset>
          )}
          {own && (
            <label className="mt-4 block" htmlFor="branch">
              <span className="mb-1.5 block font-semibold">Branch</span>
              <Input
                id="branch"
                className="w-full font-mono"
                value={branch ?? autoBranch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="ap/made-from-the-task"
                spellCheck={false}
              />
              <span className="mt-1.5 flex items-center gap-1.5 text-sm ink-idle">
                <Folder className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate font-mono">
                  Next to the project: {workspace?.name}.worktrees/{(branch ?? autoBranch).replace(/^ap\//, '') || '…'}
                </span>
              </span>
              <span className="mt-1 flex items-center gap-1.5 text-sm ink-idle">
                <Info className="size-3.5 shrink-0" aria-hidden />
                Starts from {workspace?.branch}. A copy keeps the files apart. It is not a security wall.
              </span>
            </label>
          )}
          <div className="mt-5 flex items-center justify-end gap-2">
            <span className="mr-auto text-sm ink-idle">
              <Kbd size="sm">{isMac ? '⌘' : 'Ctrl'}</Kbd> <Kbd size="sm">Enter</Kbd> starts it
            </span>
            <Button type="button" variant="ghost" color="neutral" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" color="primary" loading={busy} disabled={!atComputer && chosen === 'shell'}>
              Start
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
