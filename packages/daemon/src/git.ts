import fs from 'node:fs';
import path from 'node:path';
import type { HookEvent } from '@agenticpane/adapters';
import { findProgram, runProgram } from '@agenticpane/adapters';
import type { Branch, FolderStatus } from '@agenticpane/protocol';

const read = (f: string) => {
  try {
    return fs.readFileSync(f, 'utf8').trim();
  } catch {
    return null;
  }
};

/** Reads the branch from the files of git. This is much cheaper than a git command every few seconds. */
export function branchOf(folder: string): string | null {
  for (let dir = folder; ; dir = path.dirname(dir)) {
    const git = path.join(dir, '.git');
    // In a worktree, `.git` is a small file that says where the real folder is.
    const link = /^gitdir: (.+)$/m.exec(read(git) ?? '')?.[1];
    const head = read(path.join(link ? path.resolve(dir, link) : git, 'HEAD'));
    if (head) return /^ref: refs\/heads\/(.+)$/.exec(head)?.[1] ?? head.slice(0, 7);
    if (path.dirname(dir) === dir) return null;
  }
}

/** All branches on this computer, the newest work first. */
export async function branchesOf(folder: string): Promise<Branch[]> {
  const git = findProgram('git');
  if (!git) return [];
  const format = '--format=%(HEAD)%09%(refname:short)%09%(worktreepath)';
  const { out } = await runProgram(git, ['-C', folder, 'for-each-ref', '--sort=-committerdate', format, 'refs/heads']);
  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => {
      const [head, name, at] = l.split('\t');
      return { name: name!, current: head === '*', folder: at || null };
    });
}

/** Git Bash writes `/c/Users`. Windows wants `C:\Users`. */
const native = (p: string) =>
  process.platform === 'win32' ? p.replace(/^\/([a-z])(?=\/|$)/i, (_, d: string) => `${d.toUpperCase()}:`) : p;

/** The top folder of the git project that holds this path, or null. */
export function gitRootOf(p: string): string | null {
  for (let dir = path.resolve(p); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

export const samePath = (a: string, b: string) =>
  process.platform === 'win32'
    ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
    : path.resolve(a) === path.resolve(b);

const EDITS = /^(Edit|MultiEdit|Write|NotebookEdit|edit|create|str_replace_editor|apply_patch)$/;
const CD = /^\s*(?:cd|pushd|Set-Location)\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/i;

/**
 * Where an agent works, from one event of its CLI: the git project of a file that it changes,
 * of a folder that it goes to with `cd`, or of its own folder. `sure` is false for its own folder:
 * Claude Code goes back to it after each command, so it does not mean that the agent left a worktree.
 */
export function placeOf(e: HookEvent, home: string): { root: string; sure: boolean } | null {
  const i = e.tool_input ?? {};
  const text = (k: string) => (typeof i[k] === 'string' && i[k] ? (i[k] as string) : null);
  const base = e.cwd ?? home;
  const file = text('file_path') ?? text('notebook_path') ?? text('path');
  if (file && EDITS.test(e.tool_name ?? '')) {
    const root = gitRootOf(path.resolve(base, native(file)));
    return root ? { root, sure: true } : null;
  }
  const cd = CD.exec(text('command') ?? '');
  if (cd) {
    const to = native(cd[1] ?? cd[2] ?? cd[3]!);
    if (to.startsWith('$') || to === '-' || to.startsWith('~')) return null;
    const full = path.resolve(base, to);
    const root = fs.existsSync(full) ? gitRootOf(full) : null;
    return root ? { root, sure: true } : null;
  }
  const root = e.cwd ? gitRootOf(e.cwd) : null;
  return root ? { root, sure: false } : null;
}

/** One git command for all that the status bar shows. */
export async function statusOf(folder: string): Promise<FolderStatus | null> {
  const git = findProgram('git');
  if (!git) return null;
  const { code, out } = await runProgram(git, ['-C', folder, 'status', '--porcelain=v2', '--branch'], 10_000);
  if (code !== 0) return null;
  const s: FolderStatus = { branch: null, upstream: null, ahead: 0, behind: 0, changed: 0, untracked: 0 };
  for (const l of out.split(/\r?\n/)) {
    if (l.startsWith('# branch.head ')) {
      const b = l.slice(14);
      s.branch = b === '(detached)' ? null : b;
    } else if (l.startsWith('# branch.upstream ')) s.upstream = l.slice(18);
    else if (l.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(l);
      s.ahead = Number(m?.[1] ?? 0);
      s.behind = Number(m?.[2] ?? 0);
    } else if (/^[12u] /.test(l)) s.changed++;
    else if (l.startsWith('? ')) s.untracked++;
  }
  // A detached head has no name, so we show its commit, as `branchOf` does.
  s.branch ??= branchOf(folder);
  return s;
}
