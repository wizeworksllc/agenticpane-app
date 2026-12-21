/** The daemon: knows the workspaces, the agents and the windows. It can restart at any time without harm to the agents. */
import fs from 'node:fs';
import path from 'node:path';
import { Daemon } from './daemon.ts';

const [, , dataDir, version = '0.0.0'] = process.argv;
if (!dataDir) throw new Error('usage: daemon <data folder> <version>');

const log = (e: unknown) => {
  const text = e instanceof Error ? e.stack : String(e);
  fs.appendFileSync(path.join(dataDir, 'daemon.log'), `${new Date().toISOString()} ${text}\n`);
};
process.on('uncaughtException', log);
process.on('unhandledRejection', log);
process.on('SIGINT', () => {});
process.on('SIGHUP', () => {});

try {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  await Daemon.start({ dataDir, version, log, onQuit: () => setTimeout(() => process.exit(0), 100) });
} catch (e) {
  if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') log(e);
  process.exit(0);
}
