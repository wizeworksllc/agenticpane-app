/** Code editors on this computer, and how to open a folder in one. No Electron here, so a unit test can run it. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface Editor {
  id: string;
  name: string;
  /** The program, or on a Mac the `.app` folder. */
  file: string;
}
const JETBRAINS = ['idea', 'webstorm', 'rider', 'pycharm', 'goland', 'phpstorm', 'clion', 'rustrover', 'datagrip'];

/** One file inside the folder, and the line to show. */
export interface FileAt {
  file: string;
  line: number | null;
}

/** Notepad++ opens a folder only with this word. The others take the folder as it is. With a file, each its own way. */
function argsFor(id: string, folder: string, at?: FileAt): string[] {
  if (!at) return id === 'notepadpp' ? ['-openFoldersAsWorkspace', folder] : [folder];
  const line = at.line ?? 1;
  if (['vscode', 'vscode-insiders', 'cursor', 'windsurf'].includes(id)) return [folder, '--goto', `${at.file}:${line}`];
  if (id === 'zed' || id === 'sublime') return [folder, `${at.file}:${line}`];
  if (id === 'notepadpp') return [`-n${line}`, at.file];
  if (JETBRAINS.includes(id)) return ['--line', String(line), at.file];
  return [at.file];
}

/** The places where the installers put them. The first one that exists wins. */
function windowsPlaces(env: NodeJS.ProcessEnv): [string, string, string[]][] {
  const local = env.LOCALAPPDATA ?? '';
  const pf = env.ProgramFiles ?? 'C:\\Program Files';
  const pf86 = env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
  const join = path.win32.join;
  const both = (rest: string) => [join(local, 'Programs', rest), join(pf, rest)];
  return [
    ['vscode', 'VS Code', both('Microsoft VS Code\\Code.exe')],
    ['vscode-insiders', 'VS Code Insiders', both('Microsoft VS Code Insiders\\Code - Insiders.exe')],
    ['cursor', 'Cursor', both('cursor\\Cursor.exe')],
    ['windsurf', 'Windsurf', both('Windsurf\\Windsurf.exe')],
    ['zed', 'Zed', both('Zed\\Zed.exe')],
    [
      'sublime',
      'Sublime Text',
      [path.win32.join(pf, 'Sublime Text\\sublime_text.exe'), path.win32.join(pf, 'Sublime Text 3\\sublime_text.exe')],
    ],
    [
      'notepadpp',
      'Notepad++',
      [path.win32.join(pf, 'Notepad++\\notepad++.exe'), path.win32.join(pf86, 'Notepad++\\notepad++.exe')],
    ],
  ];
}

const MAC_APPS: [string, string][] = [
  ['vscode', 'Visual Studio Code'],
  ['vscode-insiders', 'Visual Studio Code - Insiders'],
  ['cursor', 'Cursor'],
  ['windsurf', 'Windsurf'],
  ['zed', 'Zed'],
  ['sublime', 'Sublime Text'],
  ['idea', 'IntelliJ IDEA'],
  ['webstorm', 'WebStorm'],
  ['pycharm', 'PyCharm'],
  ['rider', 'Rider'],
];
const LINUX_COMMANDS: [string, string, string][] = [
  ['vscode', 'VS Code', 'code'],
  ['cursor', 'Cursor', 'cursor'],
  ['windsurf', 'Windsurf', 'windsurf'],
  ['zed', 'Zed', 'zed'],
  ['sublime', 'Sublime Text', 'subl'],
  ['webstorm', 'WebStorm', 'webstorm'],
  ['idea', 'IntelliJ IDEA', 'idea'],
];

const list = (dir: string) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};

/** JetBrains puts each IDE in its own folder, with the version in the name. */
function jetBrains(dirs: string[], exists: (f: string) => boolean): Editor[] {
  const found: Editor[] = [];
  for (const dir of dirs)
    for (const name of list(dir))
      for (const id of JETBRAINS) {
        const file = path.win32.join(dir, name, 'bin', `${id}64.exe`);
        if (exists(file) && !found.some((e) => e.id === id)) found.push({ id, name, file });
      }
  return found;
}

export function findEditors(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  exists: (f: string) => boolean = fs.existsSync,
): Editor[] {
  if (platform === 'win32') {
    const known = windowsPlaces(env).flatMap(([id, name, places]) => {
      const file = places.find(exists);
      return file ? [{ id, name, file }] : [];
    });
    const pf = env.ProgramFiles ?? 'C:\\Program Files';
    return [
      ...known,
      ...jetBrains([path.win32.join(env.LOCALAPPDATA ?? '', 'Programs'), path.win32.join(pf, 'JetBrains')], exists),
    ];
  }
  if (platform === 'darwin') {
    const dirs = ['/Applications', path.posix.join(env.HOME ?? '', 'Applications')];
    return MAC_APPS.flatMap(([id, name]) => {
      const file = dirs.map((d) => path.posix.join(d, `${name}.app`)).find(exists);
      return file ? [{ id, name, file }] : [];
    });
  }
  const dirs = (env.PATH ?? '').split(':').filter(Boolean);
  return LINUX_COMMANDS.flatMap(([id, name, command]) => {
    const file = dirs.map((d) => path.posix.join(d, command)).find(exists);
    return file ? [{ id, name, file }] : [];
  });
}

/** A program that the user picked. Its name (Windows or Mac) is the file name, such as `notepad` for notepad.exe. */
export const customEditor = (file: string): Editor => ({
  id: 'custom',
  name: path.win32.basename(file).replace(/\.(exe|cmd|bat|com|app)$/i, ''),
  file,
});

/** The program inside a Mac app that can open a file at a line. */
const MAC_PROGRAMS: Record<string, string> = {
  vscode: 'Resources/app/bin/code',
  'vscode-insiders': 'Resources/app/bin/code',
  cursor: 'Resources/app/bin/cursor',
  windsurf: 'Resources/app/bin/windsurf',
  zed: 'MacOS/cli',
  sublime: 'SharedSupport/bin/subl',
  ...Object.fromEntries(JETBRAINS.map((id) => [id, `MacOS/${id}`])),
};

/** How we start it: the program and its words. A batch file needs cmd.exe, which wants its own quotes. */
export function commandFor(e: Editor, folder: string, platform: NodeJS.Platform = process.platform, at?: FileAt) {
  const args = argsFor(e.id, folder, at);
  if (platform === 'darwin' && e.file.endsWith('.app')) {
    // `open` gives an app only files and folders, no line.
    const inside = MAC_PROGRAMS[e.id];
    const file = inside && path.posix.join(e.file, 'Contents', inside);
    if (at && file && fs.existsSync(file)) return { file, args, verbatim: false };
    return { file: 'open', args: ['-a', e.file, at ? at.file : folder], verbatim: false };
  }
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(e.file)) {
    // Windows paths cannot hold a quote, so wrapping each one in quotes is safe.
    const line = [e.file, ...args].map((a) => `"${a}"`).join(' ');
    return { file: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
  }
  return { file: e.file, args, verbatim: false };
}

/** Starts the editor on its own. It goes on when AgenticPane closes. */
export function openIn(e: Editor, folder: string, at?: FileAt): Promise<void> {
  if (folder.includes('"') || at?.file.includes('"'))
    return Promise.reject(new Error('This folder name cannot be opened.'));
  const c = commandFor(e, folder, process.platform, at);
  // Our own Electron settings must not reach another Electron app, such as VS Code.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('ELECTRON_') && k !== 'NODE_OPTIONS'),
  );
  return new Promise((ok, no) => {
    const p = spawn(c.file, c.args, {
      cwd: folder,
      env,
      detached: true,
      stdio: 'ignore',
      // Only the black window of cmd.exe. A hidden start can hide the editor itself.
      windowsHide: c.verbatim,
      windowsVerbatimArguments: c.verbatim,
    });
    p.once('error', (x) => no(new Error(`${e.name} did not start: ${x.message}`)));
    p.once('spawn', () => {
      p.unref();
      ok();
    });
  });
}
