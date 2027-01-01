/**
 * A copy of the project for each agent: a git worktree on its own branch. Make it, read what changed,
 * land it, and delete it. Each function runs git in one folder. The daemon checks which folders are allowed.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { findProgram } from '@agenticpane/adapters';
import {
  type ChangedFile,
  type CopyCheck,
  type DiffLine,
  type FileDiff,
  type LandPlan,
  slugOf,
  type Worktree,
} from '@agenticpane/protocol';

export interface GitResult {
  code: number;
  out: string;
  err: string;
  /** The answer was too long, and we stopped reading. */
  tooBig?: boolean;
}

/** Runs git and never throws. Git never asks a question here: it fails instead. */
export function git(cwd: string, args: string[], o: { timeout?: number; max?: number } = {}): Promise<GitResult> {
  const program = findProgram('git');
  if (!program) return Promise.resolve({ code: 127, out: '', err: 'Git is not installed on this computer.' });
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', LC_ALL: 'C' };
  return new Promise((r) => {
    execFile(
      program.file,
      [...program.first, '-c', 'core.quotepath=off', ...args],
      {
        cwd,
        env,
        windowsHide: true,
        timeout: o.timeout ?? 30_000,
        maxBuffer: o.max ?? 16 * 1024 * 1024,
        encoding: 'utf8',
      },
      (e, out, err) => {
        const tooBig = (e as { code?: unknown } | null)?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
        r({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: out ?? '', err: (err ?? '').trim(), tooBig });
      },
    );
  });
}

/** Runs git and throws its own words when it fails. */
async function must(cwd: string, args: string[], what: string, timeout?: number): Promise<string> {
  const r = await git(cwd, args, { timeout });
  if (r.code !== 0) throw new Error(`${what}: ${firstLines(r.err || r.out)}`);
  return r.out;
}
const firstLines = (t: string) => t.trim().split(/\r?\n/).slice(0, 6).join('\n') || 'git gave no reason.';
const lines = (t: string) => t.split(/\r?\n/).filter(Boolean);

// ---------- agenticpane.json

export interface ProjectConfig {
  /** Files or folders that git does not have, such as `.env`. Copied into each new copy. */
  copy: string[];
  /** A command that runs in the new copy, in the agent's terminal, before the agent starts. */
  setup: string | null;
}

/** Reads `agenticpane.json` at the top of the project. No file is fine. A broken file is an error. */
export function readConfig(project: string): ProjectConfig {
  const file = path.join(project, 'agenticpane.json');
  if (!fs.existsSync(file)) return { copy: [], setup: null };
  let o: unknown;
  try {
    o = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`agenticpane.json is not valid JSON: ${e instanceof Error ? e.message : e}`);
  }
  const w = (o as { worktrees?: { copy?: unknown; setup?: unknown } })?.worktrees ?? {};
  const copy = Array.isArray(w.copy) ? w.copy.filter((x): x is string => typeof x === 'string') : [];
  for (const c of copy) safeRelative(c);
  const setup = typeof w.setup === 'string' && w.setup.trim() ? w.setup.trim() : null;
  return { copy, setup };
}

/** A path inside the project. Nothing outside it may be copied. */
function safeRelative(p: string): string {
  const n = path.normalize(p);
  if (!p.trim() || path.isAbsolute(p) || n === '..' || n.startsWith(`..${path.sep}`) || /^[a-z]:/i.test(p))
    throw new Error(`agenticpane.json: "${p}" must be a path inside the project.`);
  return n;
}

/** Copies the files on the list. Only copies: we never read or show what is in them. Missing ones are skipped. */
export function copyFiles(project: string, folder: string, list: string[]): string[] {
  const done: string[] = [];
  for (const rel of list.map(safeRelative)) {
    const from = path.join(project, rel);
    const to = path.join(folder, rel);
    if (!fs.existsSync(from) || fs.existsSync(to)) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(from, to, { recursive: true, errorOnExist: false, force: false });
    done.push(rel.replaceAll('\\', '/'));
  }
  return done;
}

// ---------- make a copy

/** The top folder of the git project that holds this folder. */
export async function topOf(folder: string): Promise<string> {
  const out = await must(folder, ['rev-parse', '--show-toplevel'], 'This folder is not in git');
  return path.resolve(out.trim());
}

export const branchExists = async (repo: string, branch: string) =>
  (await git(repo, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])).code === 0;

/** Where a new copy goes: next to the project, never inside it. `G:\code\app` gets `G:\code\app.worktrees\<name>`. */
export const copiesFolderOf = (top: string) => path.join(path.dirname(top), `${path.basename(top)}.worktrees`);

export interface MakeOptions {
  /** The folder of the workspace. Any folder inside the git project. */
  project: string;
  task: string;
  /** Empty: made from the task. */
  branch: string;
  /** Used when the task is empty, such as `claude`. */
  fallback: string;
}

/** Makes a new branch and a worktree for it, from the branch that the project folder is on now. */
export async function makeWorktree(o: MakeOptions): Promise<Worktree & { top: string }> {
  const top = await topOf(o.project);
  const base = (await git(top, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).out.trim();
  if (!base) throw new Error('The project folder is not on a branch. Switch it to a branch first.');
  const given = o.branch.trim();
  let branch = given;
  if (given) {
    const ok = await git(top, ['check-ref-format', '--branch', given]);
    if (ok.code !== 0) throw new Error(`"${given}" is not a name that git allows for a branch.`);
    if (await branchExists(top, given)) throw new Error(`The branch ${given} already exists. Choose another name.`);
  } else {
    const slug = slugOf(o.task) || `${o.fallback}-${Date.now().toString(36).slice(-4)}`;
    branch = `ap/${slug}`;
    for (let n = 2; await branchExists(top, branch); n++) branch = `ap/${slug}-${n}`;
  }
  const name = branch.replace(/^ap\//, '').replace(/[\\/:*?"<>|]+/g, '-');
  const parent = copiesFolderOf(top);
  let folder = path.join(parent, name);
  for (let n = 2; fs.existsSync(folder); n++) folder = path.join(parent, `${name}-${n}`);
  fs.mkdirSync(parent, { recursive: true });
  await must(top, ['worktree', 'add', '-b', branch, folder, base], 'Git could not make the copy', 120_000);
  return { folder: fs.realpathSync.native(folder), branch, base, top };
}

/** The path in a file of git such as `gitdir: /x`. Null without the file. */
function pathIn(file: string, base: string): string | null {
  try {
    const text = fs.readFileSync(file, 'utf8').trim();
    return text ? path.resolve(base, text.replace(/^gitdir:\s*/, '')) : null;
  } catch {
    return null;
  }
}
const real = (p: string) => (fs.existsSync(p) ? fs.realpathSync.native(p) : path.resolve(p));
const same = (a: string, b: string) => {
  const [x, y] = [real(a), real(b)];
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
};

/**
 * The project folder moved. Each copy has a file that says where the project is, and the project has one that says
 * where the copy is. Finds the copies, also when they moved along, and connects both sides again. Gives the folder of
 * each copy, or null for one that is not there. Changes nothing when the new folder is not the project that moved: an
 * agent must never go on in another repository without knowing it.
 */
export async function followProject(top: string, copies: { folder: string }[]): Promise<(string | null)[]> {
  const common = path.resolve(top, (await must(top, ['rev-parse', '--git-common-dir'], 'This is not in git')).trim());
  const linkOf = (folder: string) => pathIn(path.join(folder, '.git'), folder);
  const connected = (folder: string) => {
    const link = linkOf(folder);
    if (!link || !fs.existsSync(link) || !same(path.dirname(path.dirname(link)), common)) return false;
    const back = pathIn(path.join(link, 'gitdir'), link);
    return !!back && same(back, path.join(folder, '.git'));
  };
  const found = copies.map(
    (c) =>
      [c.folder, path.join(copiesFolderOf(top), path.basename(c.folder))].find((x) => fs.existsSync(x) && linkOf(x)) ??
      null,
  );
  const broken: string[] = [];
  for (const [i, folder] of found.entries()) {
    if (!folder || connected(folder)) continue;
    const link = linkOf(folder)!;
    const entry = path.join(common, 'worktrees', path.basename(link));
    const back = pathIn(path.join(entry, 'gitdir'), entry);
    if (!back || ![copies[i]!.folder, folder].some((x) => same(back, path.join(x, '.git'))))
      throw new Error('Agents have copies of this project, and the new folder is another project.');
    if (fs.existsSync(link) && !same(path.dirname(path.dirname(link)), common))
      throw new Error(
        'The project is still in its old folder too, and agents have copies of that one. Move the folder, do not copy it.',
      );
    broken.push(folder);
  }
  if (broken.length) {
    // It also fails for a broken copy that is not ours, so look at our own ones instead of at its answer.
    const r = await git(top, ['worktree', 'repair', ...broken]);
    if (!broken.every(connected))
      throw new Error(`Git could not connect the copies to the new folder: ${firstLines(r.err || r.out)}`);
  }
  return found.map((x) => x && fs.realpathSync.native(x));
}

// ---------- what changed

/** The commit where the branch left its base. Without a base, the last commit. */
async function startOf(folder: string, base: string): Promise<string> {
  if (base !== 'HEAD') {
    const mb = await git(folder, ['merge-base', base, 'HEAD']);
    if (mb.code === 0 && mb.out.trim()) return mb.out.trim();
  }
  return 'HEAD';
}

const KINDS: Record<string, ChangedFile['kind']> = { A: 'added', D: 'deleted', R: 'renamed', C: 'added' };
const MAX_TEXT = 1024 * 1024;

function readNew(file: string): { binary: boolean; text: string | null } {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return { binary: true, text: null };
    if (st.size > MAX_TEXT) return { binary: false, text: null };
    const b = fs.readFileSync(file);
    if (b.includes(0)) return { binary: true, text: null };
    return { binary: false, text: b.toString('utf8') };
  } catch {
    return { binary: true, text: null };
  }
}
const countLines = (t: string) => (t ? t.split('\n').length - (t.endsWith('\n') ? 1 : 0) : 0);

export interface Changed extends ChangedFile {
  /** Not in git yet. */
  untracked: boolean;
}

/**
 * The files that differ from the start of the branch: commits, changes that are not committed, and new files.
 * `skip` holds files that AgenticPane copied there, such as `.env`.
 */
export async function changedFiles(folder: string, base: string, skip: string[] = []): Promise<Changed[]> {
  const from = await startOf(folder, base);
  const [num, names, news] = await Promise.all([
    git(folder, ['diff', '--numstat', '-z', '-M', '--no-ext-diff', from]),
    git(folder, ['diff', '--name-status', '-z', '-M', '--no-ext-diff', from]),
    git(folder, ['ls-files', '--others', '--exclude-standard', '-z']),
  ]);
  if (num.code !== 0) throw new Error(`Git could not compare: ${firstLines(num.err)}`);
  const counts = new Map<string, { added: number; removed: number; binary: boolean }>();
  const n = num.out.split('\0');
  for (let i = 0; i < n.length - 1; i++) {
    const [a, d, p] = n[i]!.split('\t');
    // A moved file: the counts, then an empty name, then the old and the new name.
    if (p === '') i += 2;
    const file = p === '' ? n[i]! : p!;
    counts.set(file, { added: Number(a) || 0, removed: Number(d) || 0, binary: a === '-' });
  }
  const out: Changed[] = [];
  const s = names.out.split('\0');
  for (let i = 0; i < s.length - 1; i++) {
    const code = s[i]![0]!;
    const two = code === 'R' || code === 'C';
    const old = two ? s[++i]! : null;
    const file = s[++i]!;
    const c = counts.get(file) ?? { added: 0, removed: 0, binary: false };
    out.push({ path: file, from: code === 'R' ? old : null, kind: KINDS[code] ?? 'changed', ...c, untracked: false });
  }
  const skipped = new Set(skip.map((x) => x.replaceAll('\\', '/')));
  for (const file of news.out.split('\0').filter(Boolean)) {
    if (skipped.has(file) || [...skipped].some((x) => file.startsWith(`${x}/`))) continue;
    const r = readNew(path.join(folder, file));
    out.push({
      path: file,
      from: null,
      kind: 'added',
      added: r.text ? countLines(r.text) : 0,
      removed: 0,
      binary: r.binary,
      untracked: true,
    });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

const MAX_LINES = 20_000;

/** The lines of one file that changed, in hunks. */
export async function fileDiff(folder: string, base: string, f: Changed): Promise<FileDiff> {
  const empty: FileDiff = { path: f.path, binary: f.binary, tooBig: false, hunks: [] };
  if (f.binary) return empty;
  if (f.untracked) {
    const r = readNew(path.join(folder, f.path));
    if (r.binary) return { ...empty, binary: true };
    if (r.text === null) return { ...empty, tooBig: true };
    const all = r.text.replace(/\n$/, '').split('\n');
    if (all.length > MAX_LINES) return { ...empty, tooBig: true };
    const added: DiffLine[] = all.map((text, i) => ({
      kind: 'add',
      old: null,
      new: i + 1,
      text: text.replace(/\r$/, ''),
    }));
    return { ...empty, hunks: [{ header: `@@ -0,0 +1,${all.length} @@`, lines: added }] };
  }
  const from = await startOf(folder, base);
  const paths = f.from ? [f.from, f.path] : [f.path];
  const r = await git(folder, ['diff', '--no-color', '--no-ext-diff', '-U3', '-M', from, '--', ...paths], {
    max: 4 * MAX_TEXT,
  });
  if (r.tooBig) return { ...empty, tooBig: true };
  if (r.code !== 0) throw new Error(`Git could not compare: ${firstLines(r.err)}`);
  return { ...empty, ...parseDiff(r.out) };
}

/** Reads the text that `git diff` writes. */
export function parseDiff(text: string): Pick<FileDiff, 'binary' | 'tooBig' | 'hunks'> {
  const hunks: FileDiff['hunks'] = [];
  let old = 0;
  let neu = 0;
  let count = 0;
  const all = text.split('\n');
  // The output ends with a line break. The empty piece after it is no line.
  if (all.at(-1) === '') all.pop();
  for (const raw of all) {
    const l = raw.replace(/\r$/, '');
    if (l.startsWith('Binary files ')) return { binary: true, tooBig: false, hunks: [] };
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) {
      old = Number(h[1]);
      neu = Number(h[2]);
      hunks.push({ header: l, lines: [] });
      continue;
    }
    const hunk = hunks.at(-1);
    if (!hunk || l.startsWith('\\')) continue;
    if (++count > MAX_LINES) return { binary: false, tooBig: true, hunks: [] };
    const k = l[0];
    if (k === '+') hunk.lines.push({ kind: 'add', old: null, new: neu++, text: l.slice(1) });
    else if (k === '-') hunk.lines.push({ kind: 'del', old: old++, new: null, text: l.slice(1) });
    else if (k === ' ' || l === '') hunk.lines.push({ kind: 'same', old: old++, new: neu++, text: l.slice(1) });
  }
  return { binary: false, tooBig: false, hunks };
}

// ---------- what would be lost

/** Files that are changed and not committed, without the files that AgenticPane copied there. */
export async function uncommittedIn(folder: string, copied: string[] = []): Promise<string[]> {
  if (!fs.existsSync(folder)) return [];
  const r = await git(folder, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  if (r.code !== 0) return [];
  const skip = new Set(copied);
  const out: string[] = [];
  const parts = r.out.split('\0');
  for (let i = 0; i < parts.length - 1; i++) {
    const e = parts[i]!;
    if (!e) continue;
    const file = e.slice(3);
    if (e[0] === 'R' || e[0] === 'C') i++;
    if (skip.has(file) || [...skip].some((x) => file.startsWith(`${x}/`))) continue;
    out.push(file);
  }
  return out;
}

/** Commits that are only on this branch: on no other branch and on no server. */
export async function unlandedOf(repo: string, branch: string): Promise<number> {
  const r = await git(repo, ['rev-list', '--count', branch, '--not', `--exclude=${branch}`, '--branches', '--remotes']);
  return r.code === 0 ? Number(r.out.trim()) || 0 : 0;
}

export interface CopyRecord extends Worktree {
  /** The top folder of the project, where the branch lives. */
  project: string;
  workspaceId: string;
  /** What AgenticPane copied there, from `agenticpane.json`. */
  copied: string[];
}

export async function checkCopy(r: CopyRecord, agentId: string | null): Promise<CopyCheck> {
  const folderExists = fs.existsSync(r.folder);
  const repo = fs.existsSync(r.project) ? r.project : r.folder;
  const has = fs.existsSync(repo) && (await branchExists(repo, r.branch));
  return {
    folder: r.folder,
    branch: r.branch,
    base: r.base,
    workspaceId: r.workspaceId,
    agentId,
    folderExists,
    branchExists: has,
    uncommitted: await uncommittedIn(r.folder, r.copied),
    unlanded: has ? await unlandedOf(repo, r.branch) : 0,
  };
}

/** Deletes the folder and the branch. The caller checks first that nothing is lost, or that the user said so. */
export async function removeCopy(r: CopyRecord): Promise<void> {
  if (fs.existsSync(r.folder)) {
    // The check came first, so `--force` only takes away what the user agreed to lose, or the copied files.
    const w = await git(r.project, ['worktree', 'remove', '--force', r.folder], { timeout: 120_000 });
    if (w.code !== 0 && fs.existsSync(r.folder))
      throw new Error(
        `Git could not delete the folder. A program may still use a file in it.\n${firstLines(w.err || w.out)}`,
      );
  }
  await git(r.project, ['worktree', 'prune']);
  if (await branchExists(r.project, r.branch))
    await must(r.project, ['branch', '-D', r.branch], 'Git could not delete the branch');
}

// ---------- land

async function commitAll(folder: string, message: string, copied: string[]) {
  // Git refuses a name that it ignores anyway, so only the copied files that it would add are left out.
  const seen = await Promise.all(
    copied.map(async (c) => ((await git(folder, ['check-ignore', '-q', c])).code === 0 ? null : c)),
  );
  const keep = seen.filter((c) => c !== null).map((c) => `:(exclude,literal)${c}`);
  await must(folder, ['add', '-A', '--', '.', ...keep], 'Git could not add the changes');
  await must(folder, ['commit', '-q', '-m', message], 'Git could not commit', 120_000);
}

export async function landPlan(r: CopyRecord): Promise<LandPlan> {
  const { project, branch, base } = r;
  const [head, changed, uncommitted, list, count, ff, remotes] = await Promise.all([
    git(project, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
    git(project, ['status', '--porcelain', '--untracked-files=no']),
    uncommittedIn(r.folder, r.copied),
    git(project, ['log', '-20', '--format=%h%x09%s', `${base}..${branch}`]),
    git(project, ['rev-list', '--count', `${base}..${branch}`]),
    git(project, ['merge-base', '--is-ancestor', base, branch]),
    git(project, ['remote']),
  ]);
  let conflicts: string[] | null = [];
  if (ff.code !== 0) {
    const m = await git(project, ['merge-tree', '--write-tree', '--name-only', '--no-messages', base, branch]);
    conflicts = m.code === 0 ? [] : m.code === 1 ? lines(m.out).slice(1) : null;
  }
  const names = lines(remotes.out);
  const name = names.includes('origin') ? 'origin' : (names[0] ?? null);
  const url = name ? (await git(project, ['remote', 'get-url', name])).out.trim() : '';
  return {
    base,
    branch,
    project,
    projectBranch: head.out.trim() || null,
    projectChanged: lines(changed.out).length,
    uncommitted,
    commits: lines(list.out).map((l) => {
      const [sha, ...rest] = l.split('\t');
      return { sha: sha!, subject: rest.join('\t') };
    }),
    commitCount: Number(count.out.trim()) || 0,
    fastForward: ff.code === 0,
    conflicts,
    remote: name ? { name, url } : null,
    gh: !!findProgram('gh'),
  };
}

/** Why we may not land now, in words for the user. Null when all is fine. */
function refusal(p: LandPlan, commit: boolean): string | null {
  if (p.projectBranch !== p.base)
    return `The project folder is on ${p.projectBranch ?? 'no branch'}, not on ${p.base}. Switch it to ${p.base} first. AgenticPane does not switch it for you.`;
  if (p.projectChanged > 0)
    return `The project folder has ${p.projectChanged} changed ${p.projectChanged === 1 ? 'file' : 'files'} that ${p.projectChanged === 1 ? 'is' : 'are'} not committed. Commit them or put them away first. AgenticPane does not touch them.`;
  if (p.uncommitted.length > 0 && !commit)
    return `The copy has ${p.uncommitted.length} changed ${p.uncommitted.length === 1 ? 'file' : 'files'} that ${p.uncommitted.length === 1 ? 'is' : 'are'} not committed.`;
  if (p.conflicts && p.conflicts.length > 0)
    return `Git cannot join these files by itself: ${p.conflicts.slice(0, 8).join(', ')}. Ask the agent to bring ${p.base} into its branch and fix them, then land again.`;
  return null;
}

/** Joins the branch into its base, in the project folder. Never forces, resets or stashes the user's work. */
export async function land(r: CopyRecord, o: { commit: boolean; message: string }) {
  let p = await landPlan(r);
  const no = refusal(p, o.commit);
  if (no) throw new Error(no);
  if (p.uncommitted.length > 0) {
    await commitAll(r.folder, o.message, r.copied);
    p = await landPlan(r);
    const again = refusal(p, false);
    if (again) throw new Error(again);
  }
  if (p.commitCount === 0)
    throw new Error(`There is nothing to land. The branch has no commits that ${p.base} does not have.`);
  if (p.fastForward) {
    await must(r.project, ['merge', '--ff-only', '-q', r.branch], 'Git could not move the branch forward', 120_000);
  } else {
    const m = await git(
      r.project,
      ['merge', '--no-ff', '--no-edit', '-q', '-m', `Land ${r.branch}: ${o.message}`, r.branch],
      {
        timeout: 120_000,
      },
    );
    if (m.code !== 0) {
      // Only when git could not check for conflicts first. The folder was clean, so this undoes only our own merge.
      if (fs.existsSync(path.join(await gitDir(r.project), 'MERGE_HEAD'))) await git(r.project, ['merge', '--abort']);
      throw new Error(`Git could not land it, and nothing changed: ${firstLines(m.err || m.out)}`);
    }
  }
  return { fastForward: p.fastForward, commits: p.commitCount };
}

async function gitDir(folder: string) {
  const out = (await git(folder, ['rev-parse', '--absolute-git-dir'])).out.trim();
  return out || path.join(folder, '.git');
}

/** Pushes the branch to the server, then asks `gh` for a pull request. Only after the user clicked. */
export async function pullRequest(r: CopyRecord, o: { commit: boolean; message: string }) {
  let p = await landPlan(r);
  const remote = p.remote;
  if (!remote) throw new Error('This project has no git server to push to.');
  if (!p.gh) throw new Error('The gh program is not on this computer.');
  if (p.uncommitted.length > 0) {
    if (!o.commit) throw new Error(refusal({ ...p, projectBranch: p.base, projectChanged: 0, conflicts: [] }, false)!);
    await commitAll(r.folder, o.message, r.copied);
    p = await landPlan(r);
  }
  if (p.commitCount === 0)
    throw new Error(`There is nothing to send. The branch has no commits that ${p.base} does not have.`);
  await must(r.folder, ['push', '-u', remote.name, r.branch], 'Git could not push the branch', 180_000);
  const gh = findProgram('gh')!;
  const out = await new Promise<{ code: number; text: string }>((ok) =>
    execFile(
      gh.file,
      [...gh.first, 'pr', 'create', '--base', p.base, '--head', r.branch, '--fill'],
      { cwd: r.folder, windowsHide: true, timeout: 120_000, env: { ...process.env, GH_PROMPT_DISABLED: '1' } },
      (e, so, se) => ok({ code: e ? 1 : 0, text: `${so}\n${se}` }),
    ),
  );
  const url = /https:\/\/\S+/.exec(out.text)?.[0] ?? null;
  if (out.code !== 0 && !url)
    throw new Error(`The branch is pushed, but gh could not make the pull request: ${firstLines(out.text)}`);
  return { url };
}
