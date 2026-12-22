import { type Agent, isRunning } from '@agenticpane/protocol';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Tooltip,
} from '@wizeworks/silicaui-react';
import {
  CircleAlert,
  CodeXml,
  Ellipsis,
  FileDiff,
  GitBranch,
  GitMerge,
  Lock,
  Maximize2,
  Minimize2,
  SquareTerminal,
  Trash,
} from 'lucide-react';
import { type MouseEvent, type PointerEvent, useState } from 'react';
import { landing, removing } from './Land.tsx';
import { reviewing } from './Review.tsx';
import { AgentBadge, nameOf, StateBadge, WorkTime } from './status.tsx';
import {
  ask,
  atComputer,
  focused,
  NOT_ALLOWED,
  narrow,
  openInEditor,
  remote,
  state,
  touch,
  useCan,
  useEditorLabel,
  zoomed,
} from './store.ts';
import { Term } from './Term.tsx';
import { PaneTokens } from './Usage.tsx';

/** React also sends us the presses in the open menu, although the menu is not inside the bar on the screen. */
const onBar = (e: MouseEvent) => e.currentTarget.contains(e.target as Node) && !(e.target as Element).closest('button');

function Question({ agent }: { agent: Agent }) {
  const q = agent.question;
  const canAnswer = useCan('agent.answer');
  if (!q) return null;
  const answer = (yes: boolean) => void ask('agent.answer', { id: agent.id, questionId: q.id, yes });
  return (
    <div
      role="alert"
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 bg-attention px-4 py-2 text-sm text-attention-content @md:flex-nowrap"
      data-question={agent.id}
    >
      <CircleAlert className="size-5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 font-bold @md:flex-none @md:shrink-0">{q.title}</span>
      {/* In a narrow pane the command gets its own line, under the buttons. */}
      <span
        className="order-last w-full min-w-0 truncate font-mono @md:order-none @md:w-auto @md:flex-1"
        title={q.detail}
      >
        {q.detail}
      </span>
      {q.answerable && !canAnswer ? (
        <span className="shrink-0" title={NOT_ALLOWED}>
          Answer on the computer
        </span>
      ) : q.answerable ? (
        <span className="flex shrink-0 gap-2">
          <Button size="sm" color="secondary" onClick={() => answer(false)}>
            No
          </Button>
          <Button size="sm" color="primary" onClick={() => answer(true)}>
            Yes
          </Button>
        </span>
      ) : (
        <span className="shrink-0">Answer in the terminal</span>
      )}
    </div>
  );
}

/** The keys that a phone keyboard does not have. */
const KEYS: [string, string][] = [
  ['Esc', '\x1b'],
  ['Tab', '\t'],
  ['↑', '\x1b[A'],
  ['↓', '\x1b[B'],
  ['←', '\x1b[D'],
  ['→', '\x1b[C'],
  ['Ctrl+C', '\x03'],
  ['Enter', '\r'],
];

/** Only in a browser on a phone: a box to type in, and the keys. Typing in the terminal itself is hard there. */
function TypeBar({ agent }: { agent: Agent }) {
  const [text, setText] = useState('');
  const canType = useCan('term.write');
  const send = (data: string) => void ask('term.write', { id: agent.id, data });
  if (!canType)
    return (
      <p className="flex shrink-0 items-center gap-2 border-t border-base-300 bg-base-200 px-3 py-2 text-xs ink-idle">
        <Lock className="size-3.5 shrink-0" aria-hidden />
        This browser can only read. You can allow typing on the computer.
      </p>
    );
  return (
    <div className="shrink-0 border-t border-base-300 bg-base-200 p-2" data-type-bar>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send(`${text}\r`);
          setText('');
        }}
      >
        <Input
          size="sm"
          className="min-w-0 flex-1 font-mono"
          placeholder="Type to the agent…"
          aria-label="Type to the agent"
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        <Button type="submit" size="sm" color="primary">
          Send
        </Button>
      </form>
      <div className="mt-2 flex gap-1 overflow-x-auto">
        {KEYS.map(([name, data]) => (
          <Button
            key={name}
            size="xs"
            variant="soft"
            color="neutral"
            className="shrink-0 font-mono"
            onClick={() => send(data)}
          >
            {name}
          </Button>
        ))}
      </div>
    </div>
  );
}

function Ended({ agent }: { agent: Agent }) {
  const canStart = useCan('agent.resume');
  if (isRunning(agent.status)) return null;
  return (
    <div className="flex shrink-0 items-center gap-3 border-t border-base-300 bg-base-200 px-4 py-2 text-sm">
      <span className="min-w-0 flex-1">{agent.note ?? 'This agent is stopped.'}</span>
      {atComputer && (
        <Button size="sm" variant="ghost" color="neutral" onClick={() => void ask('agent.remove', { id: agent.id })}>
          Close
        </Button>
      )}
      <Button
        size="sm"
        color="primary"
        disabled={!canStart}
        title={canStart ? undefined : NOT_ALLOWED}
        onClick={() => void ask('agent.resume', { id: agent.id })}
      >
        {agent.cli === 'shell' ? 'Start again' : 'Resume'}
      </Button>
    </div>
  );
}

export function Pane({ agent, onGrab }: { agent: Agent; onGrab?: (e: PointerEvent) => void }) {
  const isFocused = focused.use() === agent.id;
  const isBig = zoomed.use() === agent.id;
  const [name, setName] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const label = state.use()?.clis.find((c) => c.id === agent.cli)?.label ?? agent.cli;
  const running = isRunning(agent.status);
  const title = nameOf(agent, label);
  const editorLabel = useEditorLabel();
  const canStart = useCan('agent.restart');
  const canStop = useCan('agent.stop');
  const canType = useCan('term.write');
  const phone = narrow.use();
  const rename = () => {
    if (name?.trim() && name !== agent.title) void ask('agent.rename', { id: agent.id, title: name });
    setName(null);
  };

  return (
    <section
      aria-label={`${title ?? 'New session'} (${label})`}
      data-pane={agent.id}
      className={`@container absolute inset-0 flex flex-col overflow-hidden rounded-box border-2 bg-base-100 ${
        isFocused ? 'border-primary' : 'border-base-300'
      }`}
    >
      <header
        role="toolbar"
        aria-label={`${label} pane`}
        className="flex h-11 shrink-0 cursor-grab items-center gap-2.5 border-b border-base-300 bg-base-200 pr-1.5 pl-2.5"
        onPointerDown={(e) => {
          if (name === null && onBar(e)) onGrab?.(e);
        }}
        onDoubleClick={(e) => {
          if (name === null && onBar(e)) zoomed.set(isBig ? null : agent.id);
        }}
      >
        <SquareTerminal
          className="size-5 shrink-0"
          style={{ color: `var(--tool-${agent.cli}, currentColor)` }}
          aria-hidden
        />
        {name === null ? (
          <strong
            className={`min-w-0 flex-1 truncate font-bold ${title ? '' : 'ink-idle'}`}
            title={title ?? undefined}
            data-title
          >
            {title ?? 'New session'}
          </strong>
        ) : (
          <Input
            size="sm"
            autoFocus
            className="min-w-0 flex-1"
            aria-label="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') rename();
              if (e.key === 'Escape') setName(null);
            }}
          />
        )}
        {agent.worktree && (
          <span
            className="hidden max-w-48 min-w-0 shrink items-center gap-1 rounded-field border border-base-300 px-1.5 text-xs leading-5 @lg:inline-flex"
            title={`Works in its own copy, on branch ${agent.branch ?? agent.worktree.branch}`}
            data-copy={agent.id}
          >
            <GitBranch className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{agent.branch ?? agent.worktree.branch}</span>
          </span>
        )}
        <span className="hidden @md:inline-flex">
          <AgentBadge cli={agent.cli} label={label} />
        </span>
        <span className="hidden @md:inline-flex">
          <StateBadge status={agent.status} />
        </span>
        <span className="@md:hidden">
          <StateBadge status={agent.status} small />
        </span>
        <span className="hidden @xl:inline">{agent.cli !== 'shell' && <WorkTime agent={agent} />}</span>
        <PaneTokens id={agent.id} />
        {remote && !canType && (
          <Tooltip content="This browser can only read. You can allow typing on the computer.">
            <span className="flex shrink-0 items-center ink-idle" role="img" aria-label="Read only" data-read-only>
              <Lock className="size-4" aria-hidden />
            </span>
          </Tooltip>
        )}
        {!phone && (
          <Button
            variant="ghost"
            color="neutral"
            size="sm"
            shape="square"
            aria-label={isBig ? 'Make it small again' : 'Make it big'}
            title={isBig ? 'Make it small again' : 'Make it big'}
            onClick={() => zoomed.set(isBig ? null : agent.id)}
          >
            {isBig ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger>
            <Button variant="ghost" color="neutral" size="sm" shape="square" aria-label="More">
              <Ellipsis className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {atComputer && (
              <>
                <DropdownMenuItem onClick={() => openInEditor(agent.id)}>
                  <CodeXml className="size-4" aria-hidden />
                  {editorLabel}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem onClick={() => reviewing.set(agent.id)}>
              <FileDiff className="size-4" aria-hidden />
              Review changes
            </DropdownMenuItem>
            {agent.worktree && atComputer && (
              <>
                <DropdownMenuItem onClick={() => landing.set(agent.id)}>
                  <GitMerge className="size-4" aria-hidden />
                  Land on {agent.worktree.base}…
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => removing.set({ folder: agent.worktree!.folder })}>
                  <Trash className="size-4" aria-hidden />
                  Discard this copy…
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            {atComputer && <DropdownMenuItem onClick={() => setName(agent.title)}>Rename</DropdownMenuItem>}
            {running ? (
              <>
                <DropdownMenuItem disabled={!canStart} onClick={() => void ask('agent.restart', { id: agent.id })}>
                  Restart
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!canStop} onClick={() => void ask('agent.stop', { id: agent.id })}>
                  Stop
                </DropdownMenuItem>
              </>
            ) : (
              <DropdownMenuItem disabled={!canStart} onClick={() => void ask('agent.resume', { id: agent.id })}>
                Resume
              </DropdownMenuItem>
            )}
            {atComputer && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => (running ? setAsking(true) : void ask('agent.remove', { id: agent.id }))}
                >
                  Close pane
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <div className="relative min-h-0 flex-1" style={{ background: 'var(--terminal-background)' }}>
        <Term agent={agent} />
      </div>
      <Question agent={agent} />
      {remote && (phone || touch) && isRunning(agent.status) && <TypeBar agent={agent} />}
      <Ended agent={agent} />
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogTitle>Close this pane?</AlertDialogTitle>
          <AlertDialogDescription>
            {label} still runs here. It stops when you close the pane. Your files stay as they are.
          </AlertDialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialogCancel>
              <Button variant="ghost" color="neutral">
                Keep it
              </Button>
            </AlertDialogCancel>
            <AlertDialogAction color="error" onClick={() => void ask('agent.remove', { id: agent.id })}>
              Stop and close
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
