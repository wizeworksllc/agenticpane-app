/**
 * Makes the `runtime` folder: the background programs, each in one file, the terminal engine, and Node.
 * The app copies this folder to the user's data and runs it from there. So an update can replace the app
 * while the terminals run (see src/main/runtime.ts).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, '..', 'runtime');
const packages = path.join(here, '..', '..', '..', 'packages');

await build({
  entryPoints: {
    daemon: path.join(packages, 'daemon', 'src', 'main.ts'),
    'pty-host': path.join(packages, 'pty-host', 'src', 'main.ts'),
    'codex-bridge': path.join(packages, 'adapters', 'src', 'codex-bridge.ts'),
    'usage-worker': path.join(packages, 'daemon', 'src', 'usage-worker.ts'),
    statusline: path.join(packages, 'adapters', 'src', 'statusline.ts'),
  },
  outdir: out,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  external: ['node-pty', 'bufferutil', 'utf-8-validate'],
  // Some libraries inside still use `require`.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
});

const from = path.dirname(
  createRequire(path.join(packages, 'pty-host', 'package.json')).resolve('node-pty/package.json'),
);
const to = path.join(out, 'node_modules', 'node-pty');
const stamp = path.join(to, '.from');
const want = `${from} ${process.platform}-${process.arch}`;
if (!fs.existsSync(stamp) || fs.readFileSync(stamp, 'utf8') !== want) {
  fs.rmSync(to, { recursive: true, force: true });
  const here = `${process.platform}-${process.arch}`;
  const skip = (f) => {
    const p = path.relative(from, f).replaceAll('\\', '/');
    if (/\.(map|pdb|ts|test\.js|obj|lib|exp|iobj|ipdb|tlog)$/.test(p)) return true;
    if (/^(src|deps|third_party|scripts|typings|node_modules|build\/(?!Release))/.test(p)) return true;
    return p.startsWith('prebuilds/') && !p.startsWith(`prebuilds/${here}`);
  };
  fs.cpSync(fs.realpathSync(from), to, {
    recursive: true,
    filter: (f) => !skip(f.replace(fs.realpathSync(from), from)),
  });
  fs.writeFileSync(stamp, want);
}

const node = path.join(out, process.platform === 'win32' ? 'node.exe' : 'node');
const mark = path.join(out, '.node');
if (!fs.existsSync(node) || !fs.existsSync(mark) || fs.readFileSync(mark, 'utf8') !== process.version) {
  fs.copyFileSync(process.execPath, node);
  fs.chmodSync(node, 0o755);
  fs.writeFileSync(mark, process.version);
}

// A name for exactly this content. Each content gets its own folder at the user.
const hash = crypto.createHash('sha256').update(process.version).update(want);
const programs = fs.readdirSync(out).filter((f) => f.endsWith('.mjs'));
for (const f of programs.sort()) hash.update(fs.readFileSync(path.join(out, f)));
fs.writeFileSync(path.join(out, 'id'), hash.digest('hex').slice(0, 12));
