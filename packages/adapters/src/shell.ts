import { findProgram, type Program } from './find.ts';

export function shellProgram(env: NodeJS.ProcessEnv = process.env): Program {
  if (process.platform === 'win32') {
    return findProgram('pwsh', env) ?? findProgram('powershell', env) ?? { file: env.ComSpec ?? 'cmd.exe', first: [] };
  }
  return { file: env.SHELL || '/bin/sh', first: [] };
}
