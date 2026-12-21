import type { CliId, CliInfo } from '@agenticpane/protocol';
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
import { useEffect, useState } from 'react';
import { ask, cell, focused, isMac, state, wantFocus, workspaceOf, zoomed } from './store.ts';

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
  const clis = s?.clis ?? [];
  const last = localStorage.getItem('lastCli');
  const usable = clis.filter((c) => c.found);
  const chosen = cli ?? usable.find((c) => c.id === last)?.id ?? usable[0]?.id ?? 'shell';

  // The user can install or sign in to a tool while the app is open.
  useEffect(() => {
    if (forWorkspace) void ask('clis.check', {});
  }, [forWorkspace]);

  const close = () => newAgentFor.set(null);
  const start = async () => {
    if (!workspace || busy) return;
    setBusy(true);
    localStorage.setItem('lastCli', chosen);
    const agent = await ask('agent.start', {
      workspaceId: workspace.id,
      cli: chosen,
      task: chosen === 'shell' ? command : task,
    });
    setBusy(false);
    if (!agent) return;
    setTask('');
    setCommand('');
    setCli(null);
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
                rows={4}
                className="w-full"
                value={task}
                onChange={(e) => setTask(e.target.value)}
                placeholder="You can leave this empty and type in the terminal"
              />
            </label>
          )}
          <div className="mt-5 flex items-center justify-end gap-2">
            <span className="mr-auto text-sm ink-idle">
              <Kbd size="sm">{isMac ? '⌘' : 'Ctrl'}</Kbd> <Kbd size="sm">Enter</Kbd> starts it
            </span>
            <Button type="button" variant="ghost" color="neutral" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" color="primary" loading={busy}>
              Start
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
