/**
 * macOS starts an app from Finder or the Dock with a bare environment: a short PATH, and nothing from the user's
 * shell files. Then Claude Code, Codex and git look as if they are not installed. So we ask the user's shell once.
 * No Electron here, so a unit test can run it.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const MARK = '__agenticpane_env__';
/** These describe the shell that we asked, not the user. */
const NOT_THEIRS = /^(_|PWD|OLDPWD|SHLVL|TERM|TERM_.*|ELECTRON_.*|NODE_OPTIONS)$/;

/** What `env -0` printed between the two marks. Shell files can print text of their own around it. */
export function parseEnv(out: string): Record<string, string> {
  const inside = out.split(MARK)[1];
  if (!inside) return {};
  const found: Record<string, string> = {};
  for (const line of inside.split('\0')) {
    const at = line.indexOf('=');
    if (at > 0 && !NOT_THEIRS.test(line.slice(0, at))) found[line.slice(0, at)] = line.slice(at + 1);
  }
  return found;
}

function askShell(shell: string, timeout: number): Promise<Record<string, string>> {
  return new Promise((done) => {
    const args = ['-i', '-l', '-c', `printf %s ${MARK}; /usr/bin/env -0; printf %s ${MARK}`];
    const c = execFile(shell, args, { timeout, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024 }, (_e, out) =>
      // Also after an error: a shell file can fail at its end, when the answer is already there.
      done(parseEnv(out)),
    );
    c.stdin?.end();
  });
}

/** Terminals need a language with UTF-8. Terminal.app sets it, and a bare environment has none. */
export function langOf(locale: string, exists: (f: string) => boolean = fs.existsSync): string {
  const name = `${locale.replace('-', '_')}.UTF-8`;
  return /^[a-z]{2,3}_[A-Z]{2}\.UTF-8$/.test(name) && exists(path.posix.join('/usr/share/locale', name))
    ? name
    : 'en_US.UTF-8';
}

/** The environment for the background programs. What this app already has wins, except for the PATH. */
export async function userEnv(
  env: NodeJS.ProcessEnv,
  locale: string,
  ask: (shell: string, timeout: number) => Promise<Record<string, string>> = askShell,
): Promise<NodeJS.ProcessEnv> {
  const theirs = await ask(env.SHELL || '/bin/zsh', 10_000);
  const all: NodeJS.ProcessEnv = { ...theirs, ...env, PATH: theirs.PATH || env.PATH };
  if (!all.LANG && !all.LC_ALL) all.LANG = langOf(locale);
  return all;
}
