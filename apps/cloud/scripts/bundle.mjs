/** Bundles the cloud into one file for its image: dist/cloud.mjs. PGlite stays out: the image uses Postgres. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: { cloud: path.join(here, '..', 'src', 'main.ts') },
  outdir: path.join(here, '..', 'dist'),
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  // Loaded only when asked for: PGlite for `memory` and `pglite:` databases, the rest are optional speedups.
  external: ['@electric-sql/pglite', 'kysely-pglite-dialect', 'pg-native', 'bufferutil', 'utf-8-validate'],
  // Some libraries inside still use `require`.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
});
