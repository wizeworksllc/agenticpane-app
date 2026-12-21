/** A copy of the project for each agent: make it, read what changed, land it, delete it. With real git folders. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { slugOf } from '@agenticpane/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type CopyRecord,
  changedFiles,
  checkCopy,
  copyFiles,
  fileDiff,
  land,
  landPlan,
  makeWorktree,
  parseDiff,
  readConfig,
  removeCopy,
} from '../src/worktree.ts';

let root = '';
let repo = '';
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.hooksPath=none', ...args], { cwd, encoding: 'utf8' }).trim();
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const recordOf = (w: { folder: string; branch: string; base: string }, copied: string[] = []): CopyRecord => ({
  ...w,
  project: repo,
  workspaceId: 'w',
  copied,
});

beforeAll(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ap-copy-')));
  repo = path.join(root, 'project');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'core.autocrlf', 'false');
  write(path.join(repo, 'src', 'a.ts'), 'one\ntwo\nthree\n');
  write(path.join(repo, 'old.md'), 'old\n');
  write(path.join(repo, '.gitignore'), '.env\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'first');
  write(path.join(repo, '.env'), 'SECRET=1\n');
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

describe('a short branch name from the task', () => {
  it('keeps letters and digits, and stops at a whole word', () => {
    expect(slugOf('Fix the login page!')).toBe('fix-the-login-page');
    expect(slugOf('Café über alles\nsecond line')).toBe('cafe-uber-alles');
    expect(slugOf('one two three four five six seven eight nine ten', 20)).toBe('one-two-three-four');
    expect(slugOf('  ')).toBe('');
  });
});

describe('agenticpane.json', () => {
  it('is optional, and a path outside the project is refused', () => {
    expect(readConfig(repo)).toEqual({ copy: [], setup: null });
    write(path.join(root, 'bad', 'agenticpane.json'), '{ "worktrees": { "copy": ["../secret"] } }');
    expect(() => readConfig(path.join(root, 'bad'))).toThrow(/inside the project/);
    write(path.join(root, 'broken', 'agenticpane.json'), '{ nope');
    expect(() => readConfig(path.join(root, 'broken'))).toThrow(/not valid JSON/);
    write(
      path.join(root, 'good', 'agenticpane.json'),
      '{ "worktrees": { "copy": [".env"], "setup": "pnpm install" } }',
    );
    expect(readConfig(path.join(root, 'good'))).toEqual({ copy: ['.env'], setup: 'pnpm install' });
  });
});

describe('a copy for an agent', () => {
  let w: Awaited<ReturnType<typeof makeWorktree>>;

  it('is a new branch in a folder next to the project, from the branch of the project', async () => {
    w = await makeWorktree({ project: path.join(repo, 'src'), task: 'Add the C line', branch: '', fallback: 'claude' });
    expect(w.branch).toBe('ap/add-the-c-line');
    expect(w.base).toBe('main');
    expect(w.folder).toBe(path.join(root, 'project.worktrees', 'add-the-c-line'));
    expect(fs.readFileSync(path.join(w.folder, 'src', 'a.ts'), 'utf8')).toBe('one\ntwo\nthree\n');
    // The same task again gets its own name.
    const again = await makeWorktree({ project: repo, task: 'Add the C line', branch: '', fallback: 'claude' });
    expect(again.branch).toBe('ap/add-the-c-line-2');
    await removeCopy(recordOf(again));
    expect(fs.existsSync(again.folder)).toBe(false);
    await expect(makeWorktree({ project: repo, task: '', branch: 'main', fallback: 'x' })).rejects.toThrow(
      /already exists/,
    );
    await expect(makeWorktree({ project: repo, task: '', branch: 'no..dots', fallback: 'x' })).rejects.toThrow(
      /not a name/,
    );
  });

  it('gets the files on the list, without anyone reading them', () => {
    expect(copyFiles(repo, w.folder, ['.env', 'not-there.txt'])).toEqual(['.env']);
    expect(fs.existsSync(path.join(w.folder, '.env'))).toBe(true);
  });

  it('shows committed, changed, new and deleted files, compared with the start of its branch', async () => {
    write(path.join(w.folder, 'src', 'a.ts'), 'one\ntwo\nC\nthree\n');
    git(w.folder, 'commit', '-q', '-am', 'Add C');
    write(path.join(w.folder, 'src', 'a.ts'), 'one\n2\nC\nthree\n');
    write(path.join(w.folder, 'src', 'new.ts'), 'a\nb\n');
    fs.rmSync(path.join(w.folder, 'old.md'));
    // A copied file that git sees is not the agent's work.
    write(path.join(w.folder, 'copied.txt'), 'x');
    const files = await changedFiles(w.folder, w.base, ['copied.txt']);
    expect(files.map((f) => [f.path, f.kind, f.added, f.removed])).toEqual([
      ['old.md', 'deleted', 0, 1],
      ['src/a.ts', 'changed', 2, 1],
      ['src/new.ts', 'added', 2, 0],
    ]);
    const a = await fileDiff(w.folder, w.base, files[1]!);
    expect(a.hunks).toHaveLength(1);
    expect(a.hunks[0]!.lines.map((l) => `${l.kind} ${l.old ?? '-'} ${l.new ?? '-'} ${l.text}`)).toEqual([
      'same 1 1 one',
      'del 2 - two',
      'add - 2 2',
      'add - 3 C',
      'same 3 4 three',
    ]);
    const n = await fileDiff(w.folder, w.base, files[2]!);
    expect(n.hunks[0]!.lines.map((l) => l.text)).toEqual(['a', 'b']);
  });

  it('says what would be lost', async () => {
    const c = await checkCopy(recordOf(w, ['.env', 'copied.txt']), 'agent');
    expect(c.uncommitted.sort()).toEqual(['old.md', 'src/a.ts', 'src/new.ts']);
    expect(c.unlanded).toBe(1);
    expect(c.folderExists && c.branchExists).toBe(true);
  });

  it('does not land when the copy has work that is not committed, or the project has changes', async () => {
    const r = recordOf(w, ['.env', 'copied.txt']);
    await expect(land(r, { commit: false, message: 'x' })).rejects.toThrow(/3 changed files that are not committed/);
    write(path.join(repo, 'src', 'a.ts'), 'mine\n');
    await expect(land(r, { commit: true, message: 'x' })).rejects.toThrow(/project folder has 1 changed file/);
    git(repo, 'checkout', '-q', '--', 'src/a.ts');
    expect(fs.readFileSync(path.join(repo, 'src', 'a.ts'), 'utf8')).toBe('one\ntwo\nthree\n');
  });

  it('commits what is left, then moves the base forward', async () => {
    const r = recordOf(w, ['.env', 'copied.txt']);
    fs.rmSync(path.join(w.folder, 'copied.txt'));
    const plan = await landPlan(r);
    expect(plan.fastForward).toBe(true);
    expect(plan.commitCount).toBe(1);
    expect(plan.projectBranch).toBe('main');
    const done = await land(r, { commit: true, message: 'Add the C line' });
    expect(done).toEqual({ fastForward: true, commits: 2 });
    expect(fs.readFileSync(path.join(repo, 'src', 'a.ts'), 'utf8')).toBe('one\n2\nC\nthree\n');
    expect(git(repo, 'log', '-1', '--format=%s')).toBe('Add the C line');
    // The copied file stayed out of the commit.
    expect(git(repo, 'ls-files', '.env')).toBe('');
    const c = await checkCopy(r, null);
    expect([c.uncommitted, c.unlanded]).toEqual([[], 0]);
    await removeCopy(r);
    expect(fs.existsSync(w.folder)).toBe(false);
    expect(git(repo, 'branch', '--list', w.branch)).toBe('');
  });

  it('makes a merge commit when the base moved on, and refuses a conflict without touching anything', async () => {
    const one = await makeWorktree({ project: repo, task: 'Change the top', branch: '', fallback: 'x' });
    const two = await makeWorktree({ project: repo, task: 'Change the top too', branch: '', fallback: 'x' });
    write(path.join(one.folder, 'src', 'a.ts'), 'ONE\n2\nC\nthree\n');
    git(one.folder, 'commit', '-q', '-am', 'one');
    write(path.join(two.folder, 'src', 'a.ts'), 'TWO\n2\nC\nthree\n');
    write(path.join(two.folder, 'b.ts'), 'b\n');
    git(two.folder, 'add', '.');
    git(two.folder, 'commit', '-q', '-m', 'two');
    write(path.join(repo, 'other.ts'), 'other\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'the base moves on');

    expect((await landPlan(recordOf(one))).fastForward).toBe(false);
    expect(await land(recordOf(one), { commit: false, message: 'Change the top' })).toEqual({
      fastForward: false,
      commits: 1,
    });
    expect(git(repo, 'log', '-1', '--format=%s')).toBe(`Land ${one.branch}: Change the top`);

    const head = git(repo, 'rev-parse', 'HEAD');
    const plan = await landPlan(recordOf(two));
    if (plan.conflicts !== null) expect(plan.conflicts).toEqual(['src/a.ts']);
    await expect(land(recordOf(two), { commit: false, message: 'x' })).rejects.toThrow(/src\/a\.ts|could not land/);
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(repo, 'status', '--porcelain')).toBe('');
  });
});

describe('the lines of git diff', () => {
  it('reads hunks, line numbers, and pictures', () => {
    const d = parseDiff(
      'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -5,2 +5,2 @@ f()\n a\n-b\n+c\n\\ No newline at end of file\n',
    );
    expect(d.hunks[0]!.header).toBe('@@ -5,2 +5,2 @@ f()');
    expect(d.hunks[0]!.lines).toEqual([
      { kind: 'same', old: 5, new: 5, text: 'a' },
      { kind: 'del', old: 6, new: null, text: 'b' },
      { kind: 'add', old: null, new: 6, text: 'c' },
    ]);
    expect(parseDiff('Binary files a/p.png and b/p.png differ\n').binary).toBe(true);
  });
});
