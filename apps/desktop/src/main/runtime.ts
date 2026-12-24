import fs from 'node:fs';
import path from 'node:path';

/**
 * The background programs do not run from the app folder. They run from a copy in the user's data, one folder for
 * each version. Windows cannot replace a program that runs, and an update must not stop the terminals.
 */
export interface Installed {
  id: string;
  dir: string;
  node: string;
}

export async function installRuntime(from: string, dataDir: string): Promise<Installed> {
  const id = fs.readFileSync(path.join(from, 'id'), 'utf8').trim();
  const dir = path.join(dataDir, 'runtime', id);
  // A copy can be broken: a cleanup of another version may have taken half of it away. Then make it again.
  if (fs.existsSync(dir) && !whole(dir, id)) await fs.promises.rm(dir, { recursive: true, force: true });
  if (!fs.existsSync(dir)) {
    // Under another name first, so that a half copy is never used.
    const half = `${dir}.${process.pid}.part`;
    await fs.promises.cp(from, half, { recursive: true });
    await fs.promises.rename(half, dir).catch(async (e) => {
      await fs.promises.rm(half, { recursive: true, force: true });
      if (!fs.existsSync(dir)) throw e;
    });
  }
  return { id, dir, node: path.join(dir, NODE) };
}

const NODE = process.platform === 'win32' ? 'node.exe' : 'node';

/** The copy has its id and every program that the app starts. */
function whole(dir: string, id: string): boolean {
  try {
    if (fs.readFileSync(path.join(dir, 'id'), 'utf8').trim() !== id) return false;
  } catch {
    return false;
  }
  return [NODE, 'daemon.mjs', 'pty-host.mjs'].every((f) => fs.existsSync(path.join(dir, f)));
}

/** Removes the copies of older versions. The terminal host can still use an old one, and it says which. */
export async function removeOldRuntimes(dataDir: string, now: Installed) {
  const all = path.join(dataDir, 'runtime');
  const used = await fs.promises.readFile(path.join(dataDir, 'pty-host.from'), 'utf8').catch(() => null);
  if (used === null) return;
  for (const name of await fs.promises.readdir(all).catch(() => [])) {
    const dir = path.join(all, name);
    if (name === now.id || path.resolve(used) === path.resolve(dir)) continue;
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
