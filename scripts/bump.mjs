/**
 * Raises the version of the desktop app. Each release needs a higher one, or no installed app sees it as new.
 * Usage: pnpm bump [patch|minor|major|<x.y.z>]   (default: patch)
 * The `release` workflow refuses a version that is not higher than the one published.
 */
import fs from 'node:fs';

const file = new URL('../apps/desktop/package.json', import.meta.url);
const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
const how = process.argv[2] ?? 'patch';
const [major, minor, patch] = pkg.version.split('-')[0].split('.').map(Number);
const next =
  how === 'major'
    ? `${major + 1}.0.0`
    : how === 'minor'
      ? `${major}.${minor + 1}.0`
      : how === 'patch'
        ? `${major}.${minor}.${patch + 1}`
        : /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(how)
          ? how
          : null;
if (!next) {
  console.error('Usage: pnpm bump [patch|minor|major|<x.y.z>]');
  process.exit(1);
}
const text = fs.readFileSync(file, 'utf8').replace(`"version": "${pkg.version}"`, `"version": "${next}"`);
fs.writeFileSync(file, text);
console.log(`AgenticPane ${pkg.version} -> ${next}. Run pnpm backup, then the release workflow.`);
