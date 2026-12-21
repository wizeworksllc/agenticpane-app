/** Finding the code editors of the user, and the command that opens a folder in one. */
import { describe, expect, it } from 'vitest';
import { commandFor, customEditor, findEditors } from '../src/main/editors.ts';

const env = { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', ProgramFiles: 'C:\\Program Files' };
const only =
  (...files: string[]) =>
  (f: string) =>
    files.includes(f);

describe('code editors', () => {
  it('finds the editors that are installed on Windows, in a fixed order', () => {
    const found = findEditors(
      env,
      'win32',
      only(
        'C:\\Program Files\\Notepad++\\notepad++.exe',
        'C:\\Users\\me\\AppData\\Local\\Programs\\cursor\\Cursor.exe',
        'C:\\Users\\me\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe',
      ),
    );
    expect(found.map((e) => e.name)).toEqual(['VS Code', 'Cursor', 'Notepad++']);
    expect(findEditors(env, 'win32', only())).toEqual([]);
  });

  it('finds apps on a Mac, and commands on Linux', () => {
    expect(findEditors({ HOME: '/Users/me' }, 'darwin', only('/Applications/Zed.app'))).toEqual([
      { id: 'zed', name: 'Zed', file: '/Applications/Zed.app' },
    ]);
    expect(findEditors({ PATH: '/usr/bin:/opt/bin' }, 'linux', only('/opt/bin/code'))[0]?.id).toBe('vscode');
  });

  it('builds the command: Notepad++ needs a word, a Mac app goes through open, a batch file through cmd', () => {
    const folder = 'C:\\code\\my project & more';
    expect(commandFor({ id: 'vscode', name: 'VS Code', file: 'C:\\x\\Code.exe' }, folder, 'win32').args).toEqual([
      folder,
    ]);
    expect(commandFor({ id: 'notepadpp', name: 'Notepad++', file: 'n.exe' }, folder, 'win32').args).toEqual([
      '-openFoldersAsWorkspace',
      folder,
    ]);
    expect(commandFor({ id: 'zed', name: 'Zed', file: '/Applications/Zed.app' }, '/p', 'darwin')).toMatchObject({
      file: 'open',
      args: ['-a', '/Applications/Zed.app', '/p'],
    });
    const bat = commandFor(customEditor('C:\\tools\\my-editor.cmd'), folder, 'win32');
    expect(bat.verbatim).toBe(true);
    // Each part in its own quotes, so "&" in a folder name is text and not a second command.
    expect(bat.args.at(-1)).toBe(`""C:\\tools\\my-editor.cmd" "${folder}""`);
    expect(customEditor('C:\\tools\\my-editor.cmd').name).toBe('my-editor');
  });

  it('opens one file at its line, each editor in its own way', () => {
    const at = { file: 'C:\\p\\src\\a.ts', line: 12 };
    const args = (id: string) => commandFor({ id, name: id, file: 'x.exe' }, 'C:\\p', 'win32', at).args;
    expect(args('vscode')).toEqual(['C:\\p', '--goto', 'C:\\p\\src\\a.ts:12']);
    expect(args('zed')).toEqual(['C:\\p', 'C:\\p\\src\\a.ts:12']);
    expect(args('notepadpp')).toEqual(['-n12', 'C:\\p\\src\\a.ts']);
    expect(args('webstorm')).toEqual(['--line', '12', 'C:\\p\\src\\a.ts']);
    expect(args('custom')).toEqual(['C:\\p\\src\\a.ts']);
    expect(
      commandFor({ id: 'zed', name: 'Zed', file: '/A/Zed.app' }, '/p', 'darwin', { file: '/p/a', line: 3 }).args,
    ).toEqual(['-a', '/A/Zed.app', '/p/a']);
  });
});
