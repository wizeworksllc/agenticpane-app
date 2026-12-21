import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface Program {
  file: string;
  /** Arguments that must come first, such as the script when the program is Node. */
  first: string[];
}

const isFile = (f: string) => fs.statSync(f, { throwIfNoEntry: false })?.isFile() ?? false;

function onPath(name: string, exts: string[], env: NodeJS.ProcessEnv): string | null {
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    // VS Code puts a stand-in for Copilot on the path. It is there also when Copilot is not installed.
    if (/[\\/]copilot-shim\b/i.test(dir)) continue;
    for (const ext of exts) {
      const f = path.join(dir.replace(/^"|"$/g, ''), name + ext);
      if (isFile(f)) return f;
    }
  }
  return null;
}

/**
 * On Windows, npm installs a small `.cmd` file that starts the real program. A `.cmd` file cannot be started
 * without a shell, and a shell changes some characters in the arguments. So we read which program it starts.
 */
export function readShim(cmdFile: string, env: NodeJS.ProcessEnv = process.env): Program | null {
  const text = fs.readFileSync(cmdFile, 'utf8');
  const targets = [...text.matchAll(/"%(?:~dp0|dp0%)\\?([^"]+?\.(?:exe|js|cjs|mjs))"/gi)].map((m) =>
    path.join(path.dirname(cmdFile), m[1]!),
  );
  const exe = targets.find((t) => /\.exe$/i.test(t) && !/[\\/]node\.exe$/i.test(t) && isFile(t));
  if (exe) return { file: exe, first: [] };
  const script = targets.find((t) => /\.[cm]?js$/i.test(t) && isFile(t));
  if (!script) return null;
  const node = path.join(path.dirname(cmdFile), 'node.exe');
  const file = isFile(node) ? node : onPath('node', ['.exe'], env);
  return file ? { file, first: [script] } : null;
}

export function findProgram(name: string, env: NodeJS.ProcessEnv = process.env): Program | null {
  if (process.platform !== 'win32') {
    const f = onPath(name, [''], env);
    return f ? { file: f, first: [] } : null;
  }
  const exe = onPath(name, ['.exe'], env);
  if (exe) return { file: exe, first: [] };
  const cmd = onPath(name, ['.cmd'], env);
  if (cmd) return readShim(cmd, env);
  // It can be installed after we started. Then our path is old, so we also look in its usual place.
  const usual = path.join(env.LOCALAPPDATA ?? '', 'GitHubCopilotCLI', 'copilot.exe');
  return name === 'copilot' && isFile(usual) ? { file: usual, first: [] } : null;
}

/** Runs a short command and gives back what it printed. Never throws. */
export function runProgram(p: Program, args: string[], timeout = 15_000): Promise<{ code: number; out: string }> {
  return new Promise((r) => {
    execFile(p.file, [...p.first, ...args], { windowsHide: true, timeout, encoding: 'utf8' }, (e, out, err) =>
      r({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: `${out}${err}` }),
    );
  });
}
