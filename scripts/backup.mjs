// Saves the whole project to the PRIVATE repository wizeworksllc/agenticpane-app.
// Run it with: pnpm backup
//
// The normal git folder (.git) belongs to the public website repository. This one
// has its own git folder, .git/backup, so the two can never mix.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const REPO = 'wizeworksllc/agenticpane-app';
const root = path.resolve(import.meta.dirname, '..');
const dir = path.join(root, '.git', 'backup');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
const git = (...args) => run('git', [`--git-dir=${dir}`, `--work-tree=${root}`, ...args]);

if (!existsSync(dir)) {
  run('git', ['init', '-q', '--bare', '-b', 'main', dir]);
  git('config', 'core.bare', 'false');
  git('remote', 'add', 'origin', `https://github.com/${REPO}.git`);
}
git('add', '-A');
// .gitignore hides our own notes from the public repository. Here we want them.
if (existsSync(path.join(root, 'private'))) git('add', '-A', '-f', 'private');

if (process.argv.includes('--list')) {
  console.log(git('ls-files'));
} else {
  if (run('gh', ['repo', 'view', REPO, '--json', 'visibility', '--jq', '.visibility']) !== 'PRIVATE')
    throw new Error(`${REPO} is not private. Nothing was sent.`);
  if (git('status', '--porcelain', '-uno')) git('commit', '-q', '-m', `Backup ${new Date().toISOString().slice(0, 16)}`);
  git('push', '-q', '-u', 'origin', 'main');
  console.log(`Saved to ${REPO}: ${git('log', '-1', '--format=%h %s')}`);
}
