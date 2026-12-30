/**
 * Keeps this computer awake while it can be reached from the web. A small program of the system holds it awake.
 * It watches the daemon and ends with it, so a crash can never leave a computer that does not sleep any more.
 * The screen may still turn off. On a Mac this works only on mains power, so it does not drain the battery of a laptop.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import path from 'node:path';

const AGAIN_MS = 60_000;

/** The program for this system, or null when we have none. */
export function awakeCommand(
  pid: number,
  platform: NodeJS.Platform = process.platform,
  systemRoot = process.env.SystemRoot ?? 'C:\\Windows',
): [string, string[]] | null {
  if (platform === 'darwin') return ['/usr/bin/caffeinate', ['-s', '-w', String(pid)]];
  if (platform === 'win32') {
    // ES_CONTINUOUS | ES_SYSTEM_REQUIRED. Windows forgets it when this program ends.
    const script = [
      "$ErrorActionPreference = 'Stop'",
      `$p = Get-Process -Id ${pid}`,
      '$k = Add-Type -PassThru -Name Awake -Namespace AgenticPane -MemberDefinition \'[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);\'',
      'if ($k::SetThreadExecutionState([uint32]2147483649) -eq 0) { exit 1 }',
      '$p.WaitForExit()',
    ].join('; ');
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    return [
      path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    ];
  }
  return null;
}

export class Awake {
  error: string | null = null;
  private child: ChildProcess | null = null;
  private again: NodeJS.Timeout | null = null;
  private onChange: () => void;
  private command: ReturnType<typeof awakeCommand>;

  constructor(onChange: () => void, command = awakeCommand(process.pid)) {
    this.onChange = onChange;
    this.command = command;
  }

  /** Can be called again and again with the same value. */
  set(on: boolean) {
    if (!on) return this.stop();
    if (this.child || this.again) return;
    if (!this.command) {
      this.error = 'AgenticPane cannot keep this kind of computer awake.';
      return;
    }
    const child = spawn(this.command[0], this.command[1], { stdio: 'ignore', windowsHide: true });
    this.child = child;
    const ended = () => {
      if (this.child !== child) return;
      // We did not stop it. Say so, and try again later.
      this.child = null;
      this.error = 'This computer may go to sleep: the system did not keep it awake.';
      this.again = setTimeout(() => {
        this.again = null;
        this.error = null;
        this.set(true);
        this.onChange();
      }, AGAIN_MS);
      this.again.unref();
      this.onChange();
    };
    child.on('error', ended);
    child.on('exit', ended);
  }

  stop() {
    if (this.again) clearTimeout(this.again);
    this.again = null;
    this.error = null;
    const child = this.child;
    this.child = null;
    child?.kill();
  }
}
