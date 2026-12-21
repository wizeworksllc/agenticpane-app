import fs from 'node:fs';
import path from 'node:path';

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
