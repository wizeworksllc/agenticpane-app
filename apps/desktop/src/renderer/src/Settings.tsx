/** All choices of the user, in one window. The gear opens it, and so does Ctrl+, (⌘, on a Mac). */
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Kbd,
  RadioGroup,
  RadioOption,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
} from '@wizeworks/silicaui-react';
import {
  Bot,
  ChartColumn,
  CodeXml,
  FolderOpen,
  Globe,
  Keyboard,
  type LucideIcon,
  Minus,
  Palette,
  PanelBottom,
  Plus,
  RefreshCw,
  SquareTerminal,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { askQuit } from './chrome.tsx';
import { RemotePage } from './Remote.tsx';
import { SIDE_BAR_KEY } from './SideBar.tsx';
import {
  ap,
  atComputer,
  BAR_PARTS,
  type BarPart,
  editors,
  isMac,
  loadEditors,
  prefs,
  remote,
  type SettingsPage,
  setPrefs,
  settingsAt,
  state,
} from './store.ts';
import { UpdatesPage } from './Update.tsx';
import { UsageBarChoice, UsageSettings } from './Usage.tsx';

export const SETTINGS_KEY = isMac ? '⌘,' : 'Ctrl+,';
const ALL_PAGES: { id: SettingsPage; name: string; icon: LucideIcon; about: string }[] = [
  { id: 'look', name: 'Look', icon: Palette, about: 'The colors of the app and the size of the sidebar.' },
  { id: 'terminals', name: 'Terminals', icon: SquareTerminal, about: 'The colors and the text size of all terminals.' },
  {
    id: 'editor',
    name: 'Code editor',
    icon: CodeXml,
    about: 'The code button opens the project in it. A pane in a worktree opens that worktree.',
  },
  { id: 'bar', name: 'Status bar', icon: PanelBottom, about: 'What the bar at the bottom of the window shows.' },
  {
    id: 'usage',
    name: 'Token usage',
    icon: ChartColumn,
    about: 'Which periods, tools and tokens the usage window counts.',
  },
  { id: 'agents', name: 'Agents', icon: Bot, about: 'The tools on this computer, and how to stop all agents.' },
  {
    id: 'remote',
    name: 'Remote access',
    icon: Globe,
    about: 'See and answer your agents from a browser, on any computer or phone.',
  },
  { id: 'updates', name: 'Updates', icon: RefreshCw, about: 'New versions of AgenticPane, and when to look for them.' },
  { id: 'keys', name: 'Keys', icon: Keyboard, about: 'The keys for the app. All other keys go to the terminal.' },
];
/** A browser has no code editor and no tools of its own. Its own page is about itself and the account. */
const WEB_PAGES: SettingsPage[] = ['look', 'terminals', 'bar', 'usage', 'remote', 'keys'];
const PAGES = atComputer
  ? ALL_PAGES
  : ALL_PAGES.filter((p) => WEB_PAGES.includes(p.id)).map((p) =>
      p.id === 'remote'
        ? { ...p, name: 'This browser', about: 'What this browser may do on the computer, and your account.' }
        : p,
    );

/** One choice: its name and a short help at the left, the control at the right. */
function Choice({ name, help, children }: { name: string; help?: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-6 border-t border-base-300 py-4 first:border-t-0 first:pt-0">
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{name}</div>
        {help && <p className="mt-0.5 text-sm ink-idle">{help}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

function Pick<T extends string>({
  label,
  value,
  set,
  options,
}: {
  label: string;
  value: T;
  set: (v: T) => void;
  options: [T, string][];
}) {
  return (
    <ToggleGroup size="sm" aria-label={label} value={[value]} onValueChange={(v: string[]) => v[0] && set(v[0] as T)}>
      {options.map(([v, name]) => (
        <ToggleGroupItem key={v} value={v}>
          {name}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function Look() {
  const p = prefs.use();
  return (
    <>
      <Choice name="Theme" help="“System” follows the setting of Windows or macOS.">
        <Pick
          label="Theme"
          value={p.theme}
          set={(theme) => setPrefs({ theme })}
          options={[
            ['system', 'System'],
            ['light', 'Light'],
            ['dark', 'Dark'],
          ]}
        />
      </Choice>
      <Choice name="Sidebar" help={`A small sidebar gives the panes more room. Key: ${SIDE_BAR_KEY}.`}>
        <Pick
          label="Sidebar"
          value={p.smallSideBar ? 'small' : 'wide'}
          set={(v) => setPrefs({ smallSideBar: v === 'small' })}
          options={[
            ['wide', 'Wide'],
            ['small', 'Small'],
          ]}
        />
      </Choice>
    </>
  );
}

function Terminals() {
  const { fontSize, lightTerminals } = prefs.use();
  return (
    <>
      <Choice name="Colors" help="The terminals do not follow the theme of the app.">
        <Pick
          label="Terminal colors"
          value={lightTerminals ? 'light' : 'dark'}
          set={(v) => setPrefs({ lightTerminals: v === 'light' })}
          options={[
            ['dark', 'Dark'],
            ['light', 'White'],
          ]}
        />
      </Choice>
      <Choice
        name="Text size"
        help={`In a terminal: ${isMac ? '⌘' : 'Ctrl'} and + or −. ${isMac ? '⌘' : 'Ctrl'}+0 goes back to 13.`}
      >
        <Button
          size="sm"
          shape="square"
          variant="outline"
          color="neutral"
          aria-label="Smaller text"
          disabled={fontSize <= 8}
          onClick={() => setPrefs({ fontSize: fontSize - 1 })}
        >
          <Minus className="size-4" />
        </Button>
        <output className="w-10 text-center font-semibold tabular-nums" aria-label="Text size">
          {fontSize}
        </output>
        <Button
          size="sm"
          shape="square"
          variant="outline"
          color="neutral"
          aria-label="Bigger text"
          disabled={fontSize >= 28}
          onClick={() => setPrefs({ fontSize: fontSize + 1 })}
        >
          <Plus className="size-4" />
        </Button>
      </Choice>
      <div
        className="mt-2 overflow-hidden rounded-box border border-base-300 p-3 font-mono leading-snug"
        style={{
          background: 'var(--terminal-background)',
          color: 'var(--terminal-foreground)',
          fontSize: `${fontSize}px`,
        }}
        role="img"
        aria-label="Example of a terminal"
      >
        <div>&gt; Add tests for the workspace store</div>
        <div className="opacity-70">Reading src/workspace/store.ts …</div>
        <div>✓ 12 tests pass</div>
      </div>
    </>
  );
}

function EditorPage() {
  const c = editors.use();
  const pick = async () => {
    if (await ap.pickEditor()) await loadEditors();
  };
  return (
    <>
      {c && c.list.length > 0 ? (
        <RadioGroup
          size="sm"
          color="primary"
          aria-label="Code editor"
          value={c.chosen ?? ''}
          onValueChange={(id) => void ap.setEditor(String(id)).then(loadEditors)}
          className="divide-y divide-base-300 rounded-box border border-base-300"
        >
          {c.list.map((e) => (
            <RadioOption key={e.id} value={e.id} className="w-full px-4 py-3">
              <span className="block font-semibold">{e.name}</span>
              <span className="block truncate text-xs font-normal ink-idle" title={e.file}>
                {e.file}
              </span>
            </RadioOption>
          ))}
        </RadioGroup>
      ) : (
        <p className="rounded-box border border-base-300 p-4">
          {c ? 'We found no code editor on this computer. Choose its program below.' : 'Looking…'}
        </p>
      )}
      <div className="mt-4 flex items-center gap-3">
        <Button size="sm" variant="outline" color="neutral" onClick={() => void pick()}>
          <FolderOpen className="size-4" aria-hidden />
          Choose another program…
        </Button>
        <span className="text-sm ink-idle">For example Notepad++, or any program that opens a folder.</span>
      </div>
      <p className="mt-6 text-sm ink-idle">
        Open it with the <CodeXml className="inline size-4" aria-label="code" /> button at the top, with{' '}
        <Kbd size="xs">{isMac ? '⌘E' : 'Ctrl+Shift+E'}</Kbd>, or from the menu of a workspace, a pane or the folder in
        the status bar.
      </p>
    </>
  );
}

function Bar() {
  const { bar } = prefs.use();
  const set = (k: BarPart, on: boolean) => setPrefs({ bar: { ...prefs.get().bar, [k]: on } });
  return (
    <>
      {(Object.keys(BAR_PARTS) as BarPart[]).map((k) => (
        <Choice key={k} name={BAR_PARTS[k]} help={BAR_HELP[k]}>
          {k === 'usage' && bar.usage && <UsageBarChoice />}
          <Switch color="primary" aria-label={BAR_PARTS[k]} checked={bar[k]} onCheckedChange={(on) => set(k, on)} />
        </Choice>
      ))}
    </>
  );
}
const BAR_HELP: Record<BarPart, string> = {
  computer: 'Where the agents run, and if the app is connected.',
  place: 'The project of the pane that you type in. A worktree shows after it.',
  branch: 'Live: changed files, and commits to push or to pull.',
  activity: 'Live: what the agent in front does, such as “Runs pnpm test”.',
  usage: 'Click it for the chart.',
  states: 'Click a state to see its agents and go to one.',
};

function Agents() {
  const clis = state.use()?.clis.filter((c) => c.id !== 'shell') ?? [];
  const version = state.use()?.version;
  return (
    <>
      <ul className="divide-y divide-base-300 rounded-box border border-base-300">
        {clis.map((c) => (
          <li key={c.id} className="flex items-center gap-3 px-4 py-3">
            <span
              className="size-2.5 shrink-0 rounded-full"
              style={{ background: `var(--tool-${c.id})` }}
              aria-hidden
            />
            <span className="min-w-0 flex-1">
              <strong className="block">{c.label}</strong>
              <span className="text-sm ink-idle">
                {c.found ? (c.version ? `Version ${c.version}` : 'Installed') : 'Not installed on this computer'}
              </span>
            </span>
            {c.found && (
              <span className={`text-sm ${c.signedIn === false ? 'ink-attention' : 'ink-idle'}`}>
                {c.signedIn === null ? '' : c.signedIn ? 'Signed in' : 'Not signed in'}
              </span>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm ink-idle">
        AgenticPane uses your own logins. It never asks for a key, and it never reads your chats.
      </p>
      <div className="mt-6 rounded-box border border-error/40 p-4">
        <Choice
          name="Stop all agents and quit"
          help="You can resume them later. To let them go on in the background, just close the window."
        >
          <Button
            size="sm"
            color="error"
            variant="outline"
            onClick={() => {
              settingsAt.set(null);
              askQuit.set(true);
            }}
          >
            Stop all and quit
          </Button>
        </Choice>
      </div>
      {version && <p className="mt-4 text-xs ink-idle">AgenticPane {version}</p>}
    </>
  );
}

const app = isMac ? ['⌘'] : ['Ctrl', 'Shift'];
const KEYS: [string, string[]][] = [
  ['Search for a session, a workspace or a command', [...app, 'K']],
  ['New pane', [...app, 'N']],
  ...(atComputer ? ([['Open a project', [...app, 'O']]] as [string, string[]][]) : []),
  ['Go to the next agent that needs input', [...app, 'U']],
  ['Make the pane big, or small again', [...app, 'Enter']],
  ...(atComputer ? ([['Open in the code editor', [...app, 'E']]] as [string, string[]][]) : []),
  ['Small or wide sidebar', [...app, 'B']],
  ['Next workspace', ['Ctrl', 'Tab']],
  ['Workspace before', ['Ctrl', 'Shift', 'Tab']],
  ['Settings', [isMac ? '⌘' : 'Ctrl', ',']],
  ['Bigger or smaller terminal text', [isMac ? '⌘' : 'Ctrl', '+ / −']],
  ['Copy the text that you selected', [isMac ? '⌘' : 'Ctrl', 'C']],
  ['A new line in the text of an agent', ['Shift', 'Enter']],
];
function Keys() {
  return (
    <ul className="divide-y divide-base-300">
      {KEYS.map(([what, keys]) => (
        <li key={what} className="flex items-center gap-4 py-2.5 first:pt-0">
          <span className="min-w-0 flex-1">{what}</span>
          <span className="flex shrink-0 items-center gap-1">
            {keys.map((k) => (
              <Kbd key={k} size="sm">
                {k}
              </Kbd>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

const BODY: Record<SettingsPage, () => ReactNode> = {
  look: Look,
  terminals: Terminals,
  editor: EditorPage,
  bar: Bar,
  usage: UsageSettings,
  agents: Agents,
  remote: remote ? remote.Page : RemotePage,
  updates: UpdatesPage,
  keys: Keys,
};

export function Settings() {
  const at = settingsAt.use();
  const page = PAGES.find((p) => p.id === at) ?? PAGES[0]!;
  const Body = BODY[page.id];
  return (
    <Dialog open={at !== null} onOpenChange={(open) => !open && settingsAt.set(null)}>
      <DialogContent
        className="flex h-[min(640px,88vh)] w-[54rem] max-w-[94vw] gap-0 overflow-hidden p-0"
        data-settings
      >
        <nav
          aria-label="Settings pages"
          className="flex w-52 shrink-0 flex-col gap-0.5 border-r border-base-300 bg-base-200 p-3"
        >
          <DialogTitle className="px-2 pt-1 pb-3 text-lg font-bold">Settings</DialogTitle>
          {PAGES.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-current={p.id === page.id ? 'page' : undefined}
              className={`flex items-center gap-2.5 rounded-field px-2.5 py-2 text-left ${
                p.id === page.id ? 'bg-base-300 font-semibold' : 'hover:bg-base-300/60'
              }`}
              onClick={() => settingsAt.set(p.id)}
            >
              <p.icon className={`size-4 shrink-0 ${p.id === page.id ? 'ink-brand' : 'opacity-80'}`} aria-hidden />
              {p.name}
            </button>
          ))}
          <span className="mt-auto px-2 text-xs ink-idle">
            Open with <Kbd size="xs">{SETTINGS_KEY}</Kbd>
          </span>
        </nav>
        <section className="flex min-w-0 flex-1 flex-col" aria-label={page.name}>
          <header className="flex items-start gap-3 border-b border-base-300 px-6 pt-5 pb-4">
            <div className="min-w-0 flex-1">
              <h3 className="text-lg font-bold">{page.name}</h3>
              <DialogDescription className="text-sm ink-idle">{page.about}</DialogDescription>
            </div>
            <Button
              size="sm"
              shape="square"
              variant="ghost"
              color="neutral"
              aria-label="Close"
              onClick={() => settingsAt.set(null)}
            >
              <X className="size-4" />
            </Button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            <Body />
          </div>
        </section>
      </DialogContent>
    </Dialog>
  );
}
