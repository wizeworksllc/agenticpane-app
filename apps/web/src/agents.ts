/** Every agent on every computer, as the grid shows them: which state, which project, which order, which group. */
import type { Agent, MachineKind, ProjectLook, Workspace } from '@agenticpane/protocol';
import type { Computer } from './api.ts';
import { type Conn, nameOfConn } from './connect.ts';
import { TOOL_NAMES } from './logos.tsx';
import { lookOf } from './looks.tsx';

export interface Machine {
  computer: Computer;
  c: Conn | null;
}
/** The state as the grid colors it. `off`: its computer has no line to us now. */
export type Kind = 'needs' | 'failed' | 'working' | 'done' | 'stopped' | 'off';
/** Also the order: what waits for the person comes first. */
export const KINDS: Record<Kind, string> = {
  needs: 'Needs you',
  failed: 'Failed',
  working: 'Working',
  done: 'Done',
  stopped: 'Stopped',
  off: 'Offline',
};
export const KIND_LIST = Object.keys(KINDS) as Kind[];
const RANK = new Map(KIND_LIST.map((k, i) => [k, i]));

/** The same project on more computers is one project here. Its name joins them, but never two of one computer. */
export interface Project {
  key: string;
  name: string;
  look: ProjectLook;
  at: { m: Machine; w: Workspace }[];
}
export interface Item {
  /** Unique over all computers. */
  id: string;
  m: Machine;
  c: Conn;
  a: Agent;
  kind: Kind;
  p: Project;
  name: string;
}

/** A Mac adds `.local` to its name, which says nothing here. */
export const nameOfMachine = (m: Machine) => (m.c ? nameOfConn(m.c) : m.computer.name).replace(/\.(local|lan)$/i, '');
export const kindOfMachine = (m: Machine): MachineKind => m.c?.state?.machines[0]?.kind ?? 'desktop';
export const toolName = (cli: string) => TOOL_NAMES[cli] ?? cli;

export function kindOf(c: Conn, a: Agent): Kind {
  if (c.status !== 'ready') return 'off';
  if (a.status === 'needs' || a.status === 'failed' || a.status === 'stopped') return a.status;
  return a.status === 'working' || a.status === 'starting' ? 'working' : 'done';
}

const keyOf = (name: string) => name.trim().toLowerCase();
export function projectsOf(machines: Machine[]): Map<string, Project> {
  const all = new Map<string, Project>();
  for (const m of machines)
    for (const w of m.c?.state?.workspaces ?? []) {
      let key = keyOf(w.name);
      if (all.get(key)?.at.some((x) => x.m === m)) key = `${key} ${m.computer.id} ${w.id}`;
      const p = all.get(key) ?? { key, name: w.name, look: lookOf(w.name), at: [] };
      if (w.look && !p.at.some((x) => x.w.look)) p.look = w.look;
      p.at.push({ m, w });
      all.set(key, p);
    }
  return new Map([...all].sort(([, a], [, b]) => a.name.localeCompare(b.name)));
}

export function itemsOf(machines: Machine[], projects: Map<string, Project>): Item[] {
  const items: Item[] = [];
  const projectOf = new Map([...projects.values()].flatMap((p) => p.at.map((x) => [x.w, p] as const)));
  for (const m of machines) {
    const { c } = m;
    if (!c?.state) continue;
    for (const a of c.state.agents) {
      const w = c.state.workspaces.find((x) => x.id === a.workspaceId);
      const p = w && projectOf.get(w);
      if (!p) continue;
      items.push({ id: `${m.computer.id} ${a.id}`, m, c, a, kind: kindOf(c, a), p, name: a.title || toolName(a.cli) });
    }
  }
  // Within a state the order never changes by itself, so a card does not jump while you look at it.
  return items.sort(
    (x, y) => RANK.get(x.kind)! - RANK.get(y.kind)! || y.a.createdAt - x.a.createdAt || (x.id < y.id ? -1 : 1),
  );
}

/** How many sub-agents work for it, in words and as a number. */
export function helpersOf(a: Agent): { n: string; words: string } {
  const n = a.helpers;
  if (typeof n === 'number')
    return { n: String(n), words: n ? `${n} sub-agent${n === 1 ? '' : 's'} at work` : 'No sub-agents at work' };
  const why =
    a.helpers === null ? `${toolName(a.cli)} does not say` : 'update AgenticPane on that computer to see this';
  return { n: '–', words: `Sub-agents: ${why}` };
}

export interface Filter {
  kind: Kind | '';
  tool: string;
  words: string;
}
export function filterItems(items: Item[], f: Filter): Item[] {
  const words = f.words.trim().toLowerCase();
  return items.filter(
    (i) =>
      (!f.kind || i.kind === f.kind) &&
      (!f.tool || i.a.cli === f.tool) &&
      (!words ||
        [i.name, nameOfMachine(i.m), i.p.name, ...i.p.at.map((x) => x.w.path), toolName(i.a.cli), i.a.branch]
          .join(' ')
          .toLowerCase()
          .includes(words)),
  );
}

export const GROUPS = { '': 'No groups', machine: 'Computer', project: 'Project', kind: 'State', tool: 'Tool' };
export type By = keyof typeof GROUPS;
export interface Group {
  key: string;
  name: string;
  items: Item[];
  /** What the group is about, for its picture. */
  of: Machine | Project | Kind | string;
}
/** `all`: also the groups with nothing in them. That is for computers: a free one is good to know. */
export function groupItems(by: Exclude<By, ''>, items: Item[], machines: Machine[], all: boolean): Group[] {
  if (by === 'machine')
    return machines
      .map((m) => ({ key: m.computer.id, name: nameOfMachine(m), of: m, items: items.filter((i) => i.m === m) }))
      .filter((g) => all || g.items.length);
  const keys = new Map<string, Group>();
  for (const i of items) {
    const [key, name, of] =
      by === 'project'
        ? ([i.p.key, i.p.name, i.p] as const)
        : by === 'kind'
          ? ([i.kind, KINDS[i.kind], i.kind] as const)
          : ([i.a.cli, toolName(i.a.cli), i.a.cli] as const);
    const g = keys.get(key) ?? { key, name, of, items: [] };
    g.items.push(i);
    keys.set(key, g);
  }
  // The states have their own order, and the items are already in it.
  return by === 'kind' ? [...keys.values()] : [...keys.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Why this agent cannot take a message now, or null. */
export function whyNoMessage(i: Item): string | null {
  const at = nameOfMachine(i.m);
  if (i.kind === 'off') return `${at} is offline.`;
  if (!i.c.rights?.type) return `This browser may not type on ${at}.`;
  if (i.a.cli === 'shell') return `${i.name} is a plain terminal, not an agent.`;
  if (i.kind === 'needs') return `${i.name} waits for an answer. Answer it first.`;
  if (i.kind === 'failed' || i.kind === 'stopped') return `${i.name} is not running.`;
  if (i.a.status === 'starting') return `${i.name} is still starting.`;
  return null;
}

/** Agents write Markdown. A card has room for two plain lines. */
export const plain = (t: string) =>
  t
    .slice(0, 600)
    .replace(/```[^\n]*|[*`#>|]+|^\s*[-=]{3,}\s*$/gm, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/ (?=[.,;:!?](?:\s|$))/g, '')
    .trim()
    .slice(0, 220);

export function wordsOf(i: Item, said: string | undefined): string {
  const { a } = i;
  if (i.kind === 'needs') return a.question?.title ?? 'It waits for you.';
  if (i.kind === 'failed') return a.note ?? 'It ended with an error.';
  if (a.status === 'starting') return 'Starting.';
  if (i.kind === 'working') return a.activity ?? 'Working.';
  return (said && plain(said)) || a.note || (a.status === 'idle' ? 'Ready for work.' : `${KINDS[i.kind]}.`);
}

export function since(a: Agent, now: number): string {
  if (a.turnAt === null) return '';
  const m = Math.max(0, Math.floor((now - a.turnAt - (a.turnMs ?? 0)) / 60_000));
  return m < 60 ? `${m}m` : m < 48 * 60 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
}
