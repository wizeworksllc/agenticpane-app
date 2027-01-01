/** What kind of computer this is, for its picture in a list of computers. */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import type { MachineKind } from '@agenticpane/protocol';

const out = (file: string, args: string[]) =>
  new Promise<string>((ok) => {
    execFile(file, args, { timeout: 15_000, windowsHide: true }, (_e, text) => ok(String(text ?? '')));
  });

export function kindFrom(name: string): MachineKind {
  return /mini/i.test(name) ? 'mini' : /book/i.test(name) ? 'laptop' : 'desktop';
}

export async function machineKind(): Promise<MachineKind> {
  if (process.platform === 'darwin')
    return kindFrom(
      /"machine_name"\s*:\s*"([^"]*)"/.exec(
        await out('/usr/sbin/system_profiler', ['SPHardwareDataType', '-json', '-detailLevel', 'mini']),
      )?.[1] ?? '',
    );
  if (process.platform === 'win32') {
    const ps = `${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
    const n = await out(ps, ['-NoProfile', '-Command', '@(Get-CimInstance Win32_Battery).Count']);
    return Number(n) > 0 ? 'laptop' : 'desktop';
  }
  try {
    return fs.readdirSync('/sys/class/power_supply').some((f) => /^BAT/.test(f)) ? 'laptop' : 'desktop';
  } catch {
    return 'desktop';
  }
}
