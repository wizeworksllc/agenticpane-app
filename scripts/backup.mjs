// Saves the project in two places. Run it with: pnpm backup
//
//   the code     -> wizeworksllc/agenticpane-app    (public since 2026-12-22), git folder .git/backup
//   private/     -> wizeworksllc/agenticpane-notes  (must stay PRIVATE),      git folder .git/notes
//
// The normal git folder (.git) belongs to the public website repository. Each of the three has its own
// git folder, so they can never mix. private/ (plans and research that name rivals) never goes to the
// code repository: the script refuses to push if it finds it there.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const CODE = 'wizeworksllc/agenticpane-app';
const NOTES = 'wizeworksllc/agenticpane-notes';
const root = path.resolve(import.meta.dirname, '..');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
const visibility = (repo) => {
  try {
    return run('gh', ['repo', 'view', repo, '--json', 'visibility', '--jq', '.visibility']);
  } catch {
    return 'MISSING';
  }
};
const stamp = new Date().toISOString().slice(0, 16);

/** A git that keeps its folder in `dir` and works on the files of `tree`. */
function repo(dir, tree, remote) {
  const git = (...args) => run('git', [`--git-dir=${dir}`, `--work-tree=${tree}`, ...args]);
  if (!existsSync(dir)) {
    run('git', ['init', '-q', '--bare', '-b', 'main', dir]);
    git('config', 'core.bare', 'false');
    git('remote', 'add', 'origin', `https://github.com/${remote}.git`);
  }
  return git;
}

// ---------- the code
const code = repo(path.join(root, '.git', 'backup'), root, CODE);
code('add', '-A');
const leaked = code('ls-files', '--', 'private').split('\n').filter(Boolean);
if (leaked.length) throw new Error(`private/ is in the code repository (${leaked[0]}, ...). Nothing was sent.`);

if (process.argv.includes('--list')) {
  console.log(code('ls-files'));
  process.exit(0);
}
if (code('status', '--porcelain', '-uno')) code('commit', '-q', '-m', `Backup ${stamp}`);
code('push', '-q', '-u', 'origin', 'main');
console.log(`Saved to ${CODE}: ${code('log', '-1', '--format=%h %s')}`);

// ---------- private/
const notesDir = path.join(root, 'private');
if (!existsSync(notesDir)) process.exit(0);
const seen = visibility(NOTES);
if (seen === 'MISSING') {
  console.log(`${NOTES} does not exist yet, so private/ is not saved. Make it as a PRIVATE repository.`);
  process.exit(0);
}
if (seen !== 'PRIVATE') throw new Error(`${NOTES} is not private. private/ was not sent.`);
const notes = repo(path.join(root, '.git', 'notes'), notesDir, NOTES);
notes('add', '-A');
if (notes('status', '--porcelain', '-uno')) notes('commit', '-q', '-m', `Notes ${stamp}`);
notes('push', '-q', '-u', 'origin', 'main');
console.log(`Saved private/ to ${NOTES}: ${notes('log', '-1', '--format=%h %s')}`);
