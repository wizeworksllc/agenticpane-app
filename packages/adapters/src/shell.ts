import { findProgram, type Program } from './find.ts';

export function shellProgram(env: NodeJS.ProcessEnv = process.env): Program {
  if (process.platform === 'win32') {
    return findProgram('pwsh', env) ?? findProgram('powershell', env) ?? { file: env.ComSpec ?? 'cmd.exe', first: [] };
  }
  const file = env.SHELL || '/bin/sh';
  // A terminal on a Mac is a login shell, so it reads .zprofile, where Homebrew puts its PATH.
  const login = process.platform === 'darwin' && /\/(zsh|bash|fish)$/.test(file);
  return { file, first: login ? ['-l'] : [] };
}
