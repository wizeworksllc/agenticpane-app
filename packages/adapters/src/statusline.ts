/**
 * Claude Code runs this after each answer and gives it the plan limits. We send only those to our daemon.
 * If the user has a status line of their own, we run it too, so they see what they always see.
 */
import { spawn } from 'node:child_process';

const [, , url, own] = process.argv;
const parts: Buffer[] = [];
for await (const p of process.stdin) parts.push(p as Buffer);
const input = Buffer.concat(parts);

async function tell() {
  const { rate_limits } = JSON.parse(input.toString());
  if (!rate_limits || !url) return;
  await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.AGENTICPANE_HOOK_TOKEN}` },
    body: JSON.stringify({ hook_event_name: 'StatusLine', rate_limits }),
    signal: AbortSignal.timeout(2000),
  });
}

function runOwn(command: string) {
  // Claude Code uses Git Bash on Windows when it is there. We were started in the same way.
  const [shell, flag] =
    process.platform !== 'win32' ? ['sh', '-c'] : process.env.MSYSTEM ? ['bash', '-c'] : ['powershell', '-Command'];
  return new Promise<void>((done) => {
    const p = spawn(shell!, [flag!, command], { stdio: ['pipe', 'inherit', 'inherit'], windowsHide: true });
    p.on('error', () => done());
    p.on('close', (code) => {
      process.exitCode = code ?? 0;
      done();
    });
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
}

await Promise.all([tell().catch(() => {}), own && runOwn(Buffer.from(own, 'base64').toString())]);
