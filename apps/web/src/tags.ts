/** The names that you tag in the chat: `@computer:agent`. Only plain functions, so that a test can check them. */
import type { Agent, AppState, Status } from '@agenticpane/protocol';

export interface Machine {
  id: string;
  name: string;
  state: AppState | null;
}
export interface Target {
  computer: string;
  agent: Agent;
  /** Without the `@`. */
  tag: string;
  project: string;
}

const clean = (t: string) =>
  t
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '');

function short(title: string, max = 32): string {
  let out = '';
  for (const w of clean(title.split('\n')[0]!.replace(/['’.]/g, '')).toLowerCase().split('-')) {
    if (out && out.length + 1 + w.length > max) break;
    out = out ? `${out}-${w}` : w.slice(0, max);
  }
  return out;
}

/** Gives each one its own name: the second `fix` becomes `fix-2`. */
function unique(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    let one = name;
    for (let i = 2; used.has(one.toLowerCase()); i++) one = `${name}-${i}`;
    used.add(one.toLowerCase());
    return one;
  });
}

export function machineTags(all: Machine[]): Map<string, string> {
  const names = unique(all.map((m) => clean(m.name.replace(/\.(local|lan|home)$/i, '')) || 'computer'));
  return new Map(all.map((m, i) => [m.id, names[i]!]));
}

/** Every agent that you can write to. A plain terminal is not one. */
export function targetsOf(all: Machine[]): Target[] {
  const machines = machineTags(all);
  return all.flatMap((m) => {
    const s = m.state;
    if (!s) return [];
    const agents = s.agents.filter((a) => a.cli !== 'shell').sort((a, b) => a.createdAt - b.createdAt);
    const names = unique(agents.map((a) => short(a.title) || a.cli));
    return agents.map((agent, i) => ({
      computer: m.id,
      agent,
      tag: `${machines.get(m.id)}:${names[i]}`,
      project: s.workspaces.find((w) => w.id === agent.workspaceId)?.name ?? '',
    }));
  });
}

const TAG = /@([\p{L}\p{N}._-]+:[\p{L}\p{N}._-]+)/u;
const FIRST = new RegExp(`^\\s*${TAG.source}[,:]?(?=\\s|$)`, 'u');
const ANY = new RegExp(`(?<=^|\\s)${TAG.source}`, 'gu');

export interface Parsed {
  to: Target[];
  /** Tags of nobody. */
  unknown: string[];
  /** What the agents get: without the tags at the start. */
  body: string;
}

/**
 * The tags at the start say who gets the message, so that a later one can be only a mention.
 * With no tag at the start, every tag counts. `find` gives the agent of a tag.
 */
export function parse(text: string, find: (tag: string) => Target | undefined): Parsed {
  const tags: string[] = [];
  let body = text;
  for (let m = FIRST.exec(body); m; m = FIRST.exec(body)) {
    tags.push(m[1]!);
    body = body.slice(m[0].length);
  }
  if (!tags.length) for (const m of text.matchAll(ANY)) tags.push(m[1]!);
  const to: Target[] = [];
  const unknown: string[] = [];
  for (const tag of tags) {
    // The end of a sentence is not a part of the name.
    const t = find(tag) ?? find(tag.replace(/[._-]+$/, ''));
    if (!t) unknown.push(tag);
    else if (!to.some((x) => x.agent.id === t.agent.id && x.computer === t.computer)) to.push(t);
  }
  return { to, unknown, body: body.trim() };
}

export type Hint =
  | { kind: 'agent'; key: string; target: Target }
  /** Picks a computer first, then one of its agents. */
  | { kind: 'machine'; key: string; id: string; tag: string; agents: number };

/** The tag that the person types now, if the caret is in one. */
export function typing(text: string, caret: number): { from: number; query: string } | null {
  const m = /(?:^|\s)@([\p{L}\p{N}._:-]*)$/u.exec(text.slice(0, caret));
  return m ? { from: caret - m[1]!.length - 1, query: m[1]! } : null;
}

const ORDER: Record<Status, number> = { needs: 0, working: 1, starting: 2, done: 3, idle: 3, failed: 4, stopped: 5 };

/** 0 is the best. Null: it does not match. */
function score(words: [string, number][], q: string): number | null {
  if (!q) return 0;
  let best: number | null = null;
  for (const [w, cost] of words) {
    const at = w.toLowerCase().indexOf(q);
    if (at < 0) continue;
    const s = cost + (at === 0 ? 0 : /[^\p{L}\p{N}]/u.test(w[at - 1]!) ? 1 : 2);
    if (best === null || s < best) best = s;
  }
  return best;
}

export function hints(query: string, all: Machine[], targets: Target[], max = 30): Hint[] {
  const [first = '', ...rest] = query.toLowerCase().split(':');
  const inside = query.includes(':');
  const tags = machineTags(all);
  const agents: { hint: Hint; s: number; t: Target }[] = [];
  for (const t of targets) {
    const [machine, name] = t.tag.split(':') as [string, string];
    if (inside && !machine.toLowerCase().includes(first)) continue;
    const words: [string, number][] = [
      [name, 0],
      [t.agent.title, 1],
      [t.project, 3],
    ];
    const s = score(inside ? words : [...words, [machine, 3]], inside ? rest.join(':') : first);
    if (s !== null) agents.push({ hint: { kind: 'agent', key: `${t.computer} ${t.agent.id}`, target: t }, s, t });
  }
  const at = (t: Target) => t.agent.turnAt ?? t.agent.createdAt;
  agents.sort((a, b) => a.s - b.s || ORDER[a.t.agent.status] - ORDER[b.t.agent.status] || at(b.t) - at(a.t));
  const machines: Hint[] = [];
  if (!inside && all.length > 1)
    for (const m of all) {
      const tag = tags.get(m.id)!;
      if (m.state && score([[tag, 0]], first) !== null)
        machines.push({
          kind: 'machine',
          key: m.id,
          id: m.id,
          tag,
          agents: targets.filter((t) => t.computer === m.id).length,
        });
    }
  const list = agents.slice(0, max).map((a) => a.hint);
  // Who types the name of a computer wants to pick inside it.
  return first && machines.length ? [...machines, ...list] : [...list, ...machines];
}
