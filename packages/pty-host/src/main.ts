/** The terminal host. It owns the terminals and does nothing else, so it almost never needs a restart. */
import fs from 'node:fs';
import path from 'node:path';
import { pipePath, readOrMakeSecret, serve } from '@agenticpane/wire';
import { Host } from './host.ts';

const dataDir = process.argv[2];
if (!dataDir) throw new Error('usage: pty-host <data folder>');

const log = (e: unknown) => {
  const text = e instanceof Error ? e.stack : String(e);
  fs.appendFileSync(path.join(dataDir, 'pty-host.log'), `${new Date().toISOString()} ${text}\n`);
};
// One broken terminal must never take the others down.
process.on('uncaughtException', log);
process.on('unhandledRejection', log);
process.on('SIGINT', () => {});
process.on('SIGHUP', () => {});

const host = new Host(() => setTimeout(() => process.exit(0), 300));
try {
  await serve(pipePath(dataDir, 'pty-host'), readOrMakeSecret(dataDir), (op, args, peer) =>
    host.handle(op, args, peer),
  );
} catch (e) {
  // Another host already owns this data folder. That one is the right one.
  if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') log(e);
  process.exit(0);
}
