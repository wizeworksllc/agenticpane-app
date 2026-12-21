import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where the background programs are, and which Node runs them. */
export interface Runtime {
  node: string;
  daemon: string;
  ptyHost: string;
  codexBridge: string;
  /** Counts tokens, in a thread of the daemon. */
  usage: string;
  statusLine: string;
  /** In the installed app, Node is the app's own program with a switch. */
  env?: Record<string, string>;
}

/** In the installed app the programs are files next to each other. In development they are the source files. */
export function runtimeHere(node = process.execPath): Runtime {
  const env = process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : undefined;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const built = path.join(here, 'pty-host.mjs');
  if (fs.existsSync(built)) {
    return {
      node,
      daemon: path.join(here, 'daemon.mjs'),
      ptyHost: built,
      codexBridge: path.join(here, 'codex-bridge.mjs'),
      usage: path.join(here, 'usage-worker.mjs'),
      statusLine: path.join(here, 'statusline.mjs'),
      env,
    };
  }
  const packages = path.join(here, '..', '..');
  return {
    node,
    daemon: path.join(packages, 'daemon', 'src', 'main.ts'),
    ptyHost: path.join(packages, 'pty-host', 'src', 'main.ts'),
    codexBridge: path.join(packages, 'adapters', 'src', 'codex-bridge.ts'),
    usage: path.join(packages, 'daemon', 'src', 'usage-worker.ts'),
    statusLine: path.join(packages, 'adapters', 'src', 'statusline.ts'),
    env,
  };
}

const HELPER = `
const { spawn } = require('node:child_process');
const [, ...args] = process.argv;
spawn(process.execPath, args, { detached: true, windowsHide: true, stdio: 'ignore' }).unref();
`;

/**
 * Starts a program that keeps running after we end, also when somebody kills us together with all our children.
 * A helper starts it and then ends, so the new program is nobody's child.
 */
export function startDetached(node: string, script: string, args: string[], env = process.env, cwd?: string) {
  const p = spawn(node, ['-e', HELPER, script, ...args], {
    env,
    cwd,
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  p.on('error', () => {});
  p.unref();
}
