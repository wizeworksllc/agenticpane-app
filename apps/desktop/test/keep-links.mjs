// A packed test copy that starts makes Windows point the Start menu shortcut "AgenticPane" at the test copy
// (Electron's alert setup). Then the person starts a test copy instead of the installed app. So a test saves our
// shortcuts first and puts them back exactly when it ends, also after a failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function keepLinks() {
  if (process.platform !== 'win32') return;
  const roaming = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming');
  const folders = [
    path.join(roaming, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(roaming, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar'),
    path.join(os.homedir(), 'Desktop'),
  ];
  const saved = new Map();
  for (const folder of folders) {
    let names = [];
    try {
      names = fs.readdirSync(folder);
    } catch {}
    for (const name of names)
      if (/^AgenticPane.*\.lnk$/i.test(name))
        saved.set(path.join(folder, name), fs.readFileSync(path.join(folder, name)));
  }
  const put = () => {
    for (const [file, bytes] of saved) {
      try {
        if (!fs.existsSync(file) || !fs.readFileSync(file).equals(bytes)) fs.writeFileSync(file, bytes);
      } catch {}
    }
    // A shortcut that the test copy made, and that was not there before.
    try {
      const own = path.join(folders[0], 'AgenticPane.lnk');
      if (!saved.has(own) && fs.existsSync(own)) fs.rmSync(own);
    } catch {}
  };
  process.on('exit', put);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK'])
    process.on(sig, () => {
      put();
      process.exit(1);
    });
}
