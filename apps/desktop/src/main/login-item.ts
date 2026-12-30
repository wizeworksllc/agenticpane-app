/**
 * Start AgenticPane when the person logs in. It starts with `--background`: no window, only the background programs,
 * so that this computer can be reached from the web after a restart. See start() in index.ts.
 * A Mac gets a "launch agent" file, because Electron cannot give a login item of a Mac its own arguments.
 * No Electron here, so a unit test can run it.
 */
import fs from 'node:fs';
import path from 'node:path';

export const BACKGROUND = '--background';
export const LABEL = 'com.agenticpane.desktop.login';

const xml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** AbandonProcessGroup: the background programs go on when the app that started them ends. */
export const plistOf = (exe: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(exe)}</string>
    <string>${BACKGROUND}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>AbandonProcessGroup</key>
  <true/>
  <key>LimitLoadToSessionType</key>
  <string>Aqua</string>
</dict>
</plist>
`;

/** Why this copy of the app cannot start at login: macOS runs it from the downloaded file, not from its own place. */
export const wrongPlace = (exe: string) =>
  exe.includes('/AppTranslocation/') || exe.startsWith('/Volumes/')
    ? 'Move AgenticPane to the Applications folder first. Then it can start by itself.'
    : null;

/** The launch agent of a Mac. macOS reads the folder at each login, so there is nothing to start now. */
export class MacLogin {
  private file: string;
  private exe: string;
  constructor(folder: string, exe: string) {
    this.file = path.join(folder, `${LABEL}.plist`);
    this.exe = exe;
  }
  get on() {
    return fs.existsSync(this.file);
  }
  set(on: boolean) {
    if (!on) return fs.rmSync(this.file, { force: true });
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const half = `${this.file}.part`;
    fs.writeFileSync(half, plistOf(this.exe));
    fs.renameSync(half, this.file);
  }
  /** The person can move the app. Then the file must point at the new place. */
  refresh() {
    if (this.on && fs.readFileSync(this.file, 'utf8') !== plistOf(this.exe)) this.set(true);
  }
}
