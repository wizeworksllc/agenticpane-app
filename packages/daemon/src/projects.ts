/**
 * New projects from another device: an empty one, a copy of a repository, or a folder that is already here.
 * A browser never gives a path of its own. It picks one of the places that this computer offers.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { findProgram } from '@agenticpane/adapters';
import type { ProjectPlaces } from '@agenticpane/protocol';
import { samePath } from './git.ts';

const USUAL = ['code', 'Code', 'Projects', 'projects', 'Developer', 'dev', 'src', 'source/repos'];
const CLONE_MS = 15 * 60_000;
const MAX_FOLDERS = 300;

const isDir = (p: string) => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false;
const same = (list: string[], p: string) => list.some((x) => samePath(x, p));

/** The folders that hold your projects, the one with the most projects first. */
export function placesOf(projects: string[], home: string): string[] {
  const count = new Map<string, number>();
  for (const p of projects) {
    const parent = path.dirname(path.resolve(p));
    // Never the top of a disk.
    if (path.dirname(parent) !== parent) count.set(parent, (count.get(parent) ?? 0) + 1);
  }
  const out = [...count].sort((a, b) => b[1] - a[1]).map(([p]) => p);
  for (const name of USUAL) {
    const p = path.join(home, name);
    // The disk of a Mac or a PC does not see a difference between `code` and `Code`.
    if (isDir(p) && !out.some((x) => x.toLowerCase() === p.toLowerCase())) out.push(p);
  }
  return out.length ? out : [path.join(home, 'Projects')];
}

/** Git projects in these places that are not in AgenticPane yet. */
export function foldersIn(places: string[], projects: string[]): string[] {
  const out: string[] = [];
  for (const place of places) {
    let names: fs.Dirent[] = [];
    try {
      names = fs.readdirSync(place, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of names) {
      const p = path.join(place, d.name);
      if (!d.isDirectory() || d.name.startsWith('.') || same(projects, p) || same(out, p)) continue;
      // In a worktree `.git` is a file. That is a copy of another project.
      if (isDir(path.join(p, '.git'))) out.push(p);
      if (out.length >= MAX_FOLDERS) return out;
    }
  }
  return out.sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
}

export function offer(projects: string[], home: string): ProjectPlaces {
  const places = placesOf(projects, home);
  return { places, folders: foldersIn(places, projects) };
}

export function checkName(raw: string): string {
  const name = raw.trim();
  if (!/^[\p{L}\p{N}_][\p{L}\p{N}._ -]{0,99}$/u.test(name) || /[. ]$/.test(name))
    throw new Error('Use letters, numbers, spaces, dots and dashes for the name.');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) throw new Error('Windows does not allow this name.');
  return name;
}

/** Only https and ssh. Git knows other kinds of addresses, and some of those run a command. */
export function readAddress(raw: string): { url: string; name: string } {
  const t = raw.trim().replace(/\/+$/, '');
  const url = /^[\w.-]+\/[\w.-]+$/.test(t) && !/^[-.]/.test(t) ? `https://github.com/${t}` : t;
  // Git would keep the key in a file of the project.
  if (/^https:\/\/[^/\s]*@/.test(url)) throw new Error('Take the name and the key out of the address.');
  const ok =
    /^https:\/\/[A-Za-z0-9][\w.-]*(:\d+)?\/[^\s\\]+$/.test(url) ||
    /^ssh:\/\/([A-Za-z0-9][\w.-]*@)?[A-Za-z0-9][\w.-]*(:\d+)?\/[^\s\\]+$/.test(url) ||
    /^[A-Za-z0-9][\w.-]*@[A-Za-z0-9][\w.-]*:[^\s\\:-][^\s\\:]*$/.test(url);
  if (!ok) throw new Error('This is not an address of a repository. Use owner/name, https://… or git@….');
  return { url, name: (/([^/:]+)$/.exec(url)?.[1] ?? '').replace(/\.git$/, '') };
}

function git(cwd: string, args: string[], timeout = 30_000): Promise<{ code: number; err: string }> {
  const program = findProgram('git');
  if (!program) throw new Error('Git is not installed on this computer.');
  // Nobody sits at this computer, so git must never wait for a password.
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    SSH_ASKPASS_REQUIRE: 'never',
    GIT_ALLOW_PROTOCOL: 'https:ssh',
  };
  return new Promise((r) => {
    const child = execFile(
      program.file,
      [...program.first, ...args],
      { cwd, env, timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
      (e, _out, err) => r({ code: e ? 1 : 0, err }),
    );
    child.stdin?.end();
  });
}

const lastLine = (t: string) =>
  t
    .split(/\r?\n|\r/)
    .map((l) => l.trim())
    .filter((l) => /^(fatal|error|remote|ERROR|ssh|git@|Host key|Permission)/.test(l))
    .at(-1)
    ?.replace(/^(fatal|error|remote): */i, '')
    // A key in an address must not end up on a screen.
    .replace(/\/\/[^/\s@]+@/g, '//')
    .slice(0, 300);

function freeFolder(place: string, name: string): string {
  const folder = path.join(place, name);
  if (path.dirname(folder) !== path.resolve(place)) throw new Error('This name is not right.');
  if (fs.existsSync(folder)) throw new Error(`There is already a folder "${name}" in ${place}.`);
  fs.mkdirSync(place, { recursive: true });
  return folder;
}

/** An empty project with one empty commit, so that agents can work in their own copies from the start. */
export async function makeProject(place: string, rawName: string): Promise<string> {
  const folder = freeFolder(place, checkName(rawName));
  fs.mkdirSync(folder);
  const run = async (args: string[]) => {
    const r = await git(folder, args);
    return r.code === 0 ? null : (lastLine(r.err) ?? 'Git did not work.');
  };
  let bad = await run(['init', '-q', '-b', 'main']);
  const commit = ['commit', '-q', '--allow-empty', '--no-gpg-sign', '-m', 'Start'];
  if (!bad && (await run(commit)))
    // Git does not know the person yet.
    bad = await run(['-c', 'user.name=AgenticPane', '-c', 'user.email=agenticpane@localhost', ...commit]);
  if (bad) {
    // We made it a moment ago, so only our own files are in it.
    fs.rmSync(folder, { recursive: true, force: true });
    throw new Error(bad);
  }
  return folder;
}

export async function cloneProject(place: string, address: string, rawName: string): Promise<string> {
  const { url, name } = readAddress(address);
  const folder = freeFolder(place, checkName(rawName.trim() || name));
  // When it fails, git takes away what it made.
  const r = await git(place, ['clone', '-q', '--', url, folder], CLONE_MS);
  if (r.code !== 0) throw new Error(`Git could not copy it: ${lastLine(r.err) ?? 'no answer in time.'}`);
  return folder;
}
