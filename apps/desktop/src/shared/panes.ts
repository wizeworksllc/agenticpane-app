/** The panes inside one workspace: rows and columns inside each other. Only data, so we can test it without a window. */
export interface Split {
  dir: 'row' | 'col';
  kids: Tree[];
  /** The part of the space that each one gets. Together they are 1. */
  sizes: number[];
}
/** One pane (the id of its agent), or a split. */
export type Tree = string | Split;
export type Zone = 'left' | 'right' | 'top' | 'bottom' | 'center';

export interface PaneBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The line between two panes, that the user can move. */
export interface Bar {
  path: number[];
  index: number;
  dir: 'row' | 'col';
  x: number;
  y: number;
  length: number;
  /** The size of the whole split, to turn pixels into a part. */
  span: number;
}

export function isTree(t: unknown): t is Tree {
  if (typeof t === 'string') return true;
  if (typeof t !== 'object' || t === null) return false;
  const { dir, kids, sizes } = t as Partial<Split>;
  return (
    (dir === 'row' || dir === 'col') &&
    Array.isArray(kids) &&
    Array.isArray(sizes) &&
    kids.length > 1 &&
    kids.length === sizes.length &&
    sizes.every((s) => typeof s === 'number' && s > 0) &&
    kids.every(isTree)
  );
}

export const leaves = (t: Tree | null): string[] =>
  t === null ? [] : typeof t === 'string' ? [t] : t.kids.flatMap(leaves);

/** Removes splits with one child, joins splits with the same direction, and makes the sizes add up to 1. */
function tidy(dir: Split['dir'], kids: Tree[], sizes: number[]): Tree | null {
  const k: Tree[] = [];
  const s: number[] = [];
  kids.forEach((kid, i) => {
    if (typeof kid !== 'string' && kid.dir === dir) {
      k.push(...kid.kids);
      s.push(...kid.sizes.map((x) => x * sizes[i]!));
    } else {
      k.push(kid);
      s.push(sizes[i]!);
    }
  });
  if (k.length < 2) return k[0] ?? null;
  const sum = s.reduce((a, b) => a + b, 0);
  return { dir, kids: k, sizes: s.map((x) => x / sum) };
}

export function remove(t: Tree | null, id: string): Tree | null {
  if (t === null || t === id) return null;
  if (typeof t === 'string') return t;
  const kids: Tree[] = [];
  const sizes: number[] = [];
  t.kids.forEach((kid, i) => {
    const left = remove(kid, id);
    if (left !== null) {
      kids.push(left);
      sizes.push(t.sizes[i]!);
    }
  });
  return tidy(t.dir, kids, sizes);
}

export function insert(t: Tree, target: string, id: string, zone: Exclude<Zone, 'center'>): Tree {
  if (t === target) {
    const before = zone === 'left' || zone === 'top';
    return {
      dir: zone === 'left' || zone === 'right' ? 'row' : 'col',
      kids: before ? [id, t] : [t, id],
      sizes: [0.5, 0.5],
    };
  }
  if (typeof t === 'string') return t;
  return tidy(
    t.dir,
    t.kids.map((k) => insert(k, target, id, zone)),
    t.sizes,
  )!;
}

export function swap(t: Tree, a: string, b: string): Tree {
  if (typeof t === 'string') return t === a ? b : t === b ? a : t;
  return { ...t, kids: t.kids.map((k) => swap(k, a, b)) };
}

export function movePane(t: Tree, id: string, target: string, zone: Zone): Tree {
  if (id === target) return t;
  if (zone === 'center') return swap(t, id, target);
  return insert(remove(t, id) ?? target, target, id, zone);
}

/** A regular grid: 4 panes are 2 by 2, 5 panes are 3 over 2. */
export function grid(ids: string[]): Tree | null {
  if (ids.length < 2) return ids[0] ?? null;
  const cols = Math.ceil(Math.sqrt(ids.length));
  const rows: Tree[] = [];
  for (let i = 0; i < ids.length; i += cols) {
    const part = ids.slice(i, i + cols);
    rows.push(part.length === 1 ? part[0]! : { dir: 'row', kids: part, sizes: part.map(() => 1 / part.length) });
  }
  return tidy(
    'col',
    rows,
    rows.map(() => 1 / rows.length),
  );
}

export function boxes(t: Tree | null, x = 0, y = 0, w = 1, h = 1): PaneBox[] {
  if (t === null) return [];
  if (typeof t === 'string') return [{ id: t, x, y, w, h }];
  let at = 0;
  return t.kids.flatMap((kid, i) => {
    const s = t.sizes[i]!;
    const from = at;
    at += s;
    return t.dir === 'row' ? boxes(kid, x + from * w, y, s * w, h) : boxes(kid, x, y + from * h, w, s * h);
  });
}

export function bars(t: Tree | null, x = 0, y = 0, w = 1, h = 1, path: number[] = []): Bar[] {
  if (t === null || typeof t === 'string') return [];
  const out: Bar[] = [];
  let at = 0;
  t.kids.forEach((kid, i) => {
    const s = t.sizes[i]!;
    const row = t.dir === 'row';
    out.push(
      ...(row ? bars(kid, x + at * w, y, s * w, h, [...path, i]) : bars(kid, x, y + at * h, w, s * h, [...path, i])),
    );
    at += s;
    if (i < t.kids.length - 1) {
      out.push({
        path,
        index: i,
        dir: t.dir,
        x: row ? x + at * w : x,
        y: row ? y : y + at * h,
        length: row ? h : w,
        span: row ? w : h,
      });
    }
  });
  return out;
}

const MIN = 0.08;
export function resize(t: Tree, path: number[], index: number, delta: number): Tree {
  if (typeof t === 'string') return t;
  const [first, ...rest] = path;
  if (first !== undefined) {
    return { ...t, kids: t.kids.map((k, i) => (i === first ? resize(k, rest, index, delta) : k)) };
  }
  const a = t.sizes[index]!;
  const b = t.sizes[index + 1]!;
  const min = Math.min(MIN, a, b);
  const d = Math.max(min - a, Math.min(b - min, delta));
  return { ...t, sizes: t.sizes.map((s, i) => (i === index ? a + d : i === index + 1 ? b - d : s)) };
}

/** The saved arrangement, corrected for agents that came or went. A new agent gets half of the biggest pane. */
export function arrange(saved: unknown, ids: string[]): Tree | null {
  let t: Tree | null = isTree(saved) ? saved : null;
  const seen = new Set<string>();
  for (const id of leaves(t)) {
    if (!ids.includes(id) || seen.has(id)) t = remove(t, id);
    seen.add(id);
  }
  for (const id of ids) {
    if (leaves(t).includes(id)) continue;
    if (t === null) {
      t = id;
      continue;
    }
    const big = boxes(t).reduce((a, b) => (b.w * b.h > a.w * a.h + 1e-6 ? b : a));
    t = insert(t, big.id, id, big.w * 1.5 >= big.h ? 'right' : 'bottom');
  }
  return t;
}
