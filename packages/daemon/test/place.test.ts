/** Where an agent works, what it does, and what git says about a folder. With real git folders. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { activityOf } from '../src/activity.ts';
import { placeOf, samePath, statusOf } from '../src/git.ts';

let root = '';
let repo = '';
let tree = '';
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });

beforeAll(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ap-place-')));
  repo = path.join(root, 'project');
  tree = path.join(root, 'worktrees', 'whats-new');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'a');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'one');
  git(repo, 'worktree', 'add', '-q', '-b', 'whats-new', tree);
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('where an agent works', () => {
  it('is the worktree of a file that it changes', () => {
    const e = {
      hook_event_name: 'PreToolUse',
      tool_name: 'Edit',
      tool_input: { file_path: path.join(tree, 'src', 'a.ts') },
    };
    const at = placeOf(e, repo)!;
    expect(samePath(at.root, tree)).toBe(true);
    expect(at.sure).toBe(true);
  });

  it('is the folder of a cd at the start of a command, also as Git Bash writes it', () => {
    const bash = tree.replace(/^([A-Z]):/, (_, d: string) => `/${d.toLowerCase()}`).replaceAll('\\', '/');
    const command = `cd ${process.platform === 'win32' ? bash : tree}/src && pnpm test`;
    const at = placeOf({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }, repo)!;
    expect(samePath(at.root, tree)).toBe(true);
    const quoted = placeOf(
      { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `cd "${tree}"; ls` } },
      repo,
    )!;
    expect(samePath(quoted.root, tree)).toBe(true);
  });

  it('is only a guess from the folder of the CLI, and nothing for a file outside git', () => {
    expect(placeOf({ hook_event_name: 'Stop', cwd: repo }, repo)).toEqual({ root: repo, sure: false });
    const outside = path.join(root, 'notes.md');
    expect(
      placeOf({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: outside } }, repo),
    ).toBeNull();
    expect(
      placeOf({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'cd $HOME' } }, repo),
    ).toBeNull();
    // Reading a file is no work in that place.
    expect(
      placeOf(
        { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: path.join(tree, 'src', 'a.ts') } },
        repo,
      ),
    ).toBeNull();
  });
});

describe('what git says about a folder', () => {
  it('counts changed and new files, and knows the branch', async () => {
    fs.writeFileSync(path.join(tree, 'src', 'a.ts'), 'changed');
    fs.writeFileSync(path.join(tree, 'new.ts'), 'new');
    expect(await statusOf(tree)).toEqual({
      branch: 'whats-new',
      upstream: null,
      ahead: 0,
      behind: 0,
      changed: 1,
      untracked: 1,
    });
    expect((await statusOf(repo))?.branch).toBe('main');
  });
});

describe('what an agent does now', () => {
  it('says it in a few words', () => {
    const pre = (tool_name: string, tool_input: Record<string, unknown>) =>
      activityOf({ hook_event_name: 'PreToolUse', tool_name, tool_input });
    expect(pre('Bash', { command: 'pnpm test\nsecond line' })).toBe('Runs pnpm test');
    expect(pre('Edit', { file_path: path.join('src', 'store.ts') })).toBe('Edits store.ts');
    expect(pre('Read', { file_path: 'README.md' })).toBe('Reads README.md');
    expect(pre('WebFetch', { url: 'https://example.com/a' })).toBe('Reads example.com');
    expect(pre('mcp__claude_ai_WizeLens__get_trace', {})).toBe('Uses WizeLens');
    expect(pre('Bash', { command: 'x'.repeat(200) })).toBe(`Runs ${'x'.repeat(69)}…`);
    expect(activityOf({ hook_event_name: 'PostToolUse' })).toBe('Thinks');
    expect(activityOf({ hook_event_name: 'Stop' })).toBeNull();
    expect(activityOf({ hook_event_name: 'Notification' })).toBeUndefined();
  });
});
