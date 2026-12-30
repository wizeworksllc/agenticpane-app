# Release

## Make the installer

On Windows, in the project folder:

```
pnpm install
pnpm dist
```

The result is `apps/desktop/release/AgenticPane-Setup-<version>.exe`.

On a Mac with an Apple chip, the same commands make `AgenticPane-<version>-arm64.dmg` and a `.zip` for updates. This build runs on the Mac that made it. For other people it needs an Apple signature, see `code-signing.md`.

## Check it

| Command | What it does |
|---|---|
| `pnpm lint`, `pnpm typecheck`, `pnpm test` | Fast checks. The tests use the real background programs and a fake Claude Code. |
| `pnpm build`, then `pnpm e2e` | Starts the real app, clicks, types, drags, kills it, and starts it again. |
| `node test/e2e.mjs <path to AgenticPane.exe>` | The same, for the packed app. Run it in `apps/desktop`. |
| `node test/update.mjs <old app folder> <new app folder>` | Replaces the app while a terminal runs. The terminal must run on. Run it in `apps/desktop`. |
| `node test/update-mac.mjs <old .app> <zip of the new app> <its version>` | A real update on a Mac, with a terminal that runs on. Run it in `apps/desktop`. |
| `node scripts/real-clis.mjs <git folder>` | Checks the real Claude Code, Codex and Copilot, with your own logins. It uses a little of your plan. |

`.github/workflows/check.yml` does the first two on Windows, Linux and macOS for each change.

## Updates do not stop the terminals

Windows cannot replace a program that is running. So the background programs do not run from the app folder.

1. At the start, the app copies its `runtime` folder to `<user data>/runtime/<id>`. Each content has its own id. The folder has its own Node program.
2. After an update, the new app starts its new daemon. The old terminal host goes on, because the terminals live in it.
3. When no terminal runs, the next daemon start replaces the terminal host too. Then the app deletes the old copy.

So a new daemon must always understand an older terminal host. When you change the messages between them, keep the old ones working.

Version 0.1.0 before this change ran from the app folder. It must be closed with **Stop all agents and quit** one last time before you replace it.

## The Mac app

- **The environment.** An app from Finder or the Dock gets a bare environment, without the PATH of the user. So the app asks the user's shell once, before it starts the background programs (`src/main/user-env.ts`).
- **Updates.** There is no installer. The app unpacks the new version next to itself, checks it, changes the names and starts again (`src/main/updates-mac.ts`). An app that still runs from the `.dmg` or the Downloads folder asks the person to move it to Applications first.

## Shortcuts on a computer with test copies

Electron points the Start menu shortcut `AgenticPane` at its own program each time it shows a Windows notification (the shortcut carries the ToastActivatorCLSID that notifications need). So a test copy from `release\<n>\win-unpacked` takes the shortcut over, and an update then starts that copy. A person with only the installed app never sees this. On this computer: run the installed app.

An update from the old folder `@agenticpanedesktop` moves the app to `AgenticPane` (`installDir` in `src/main/updates.ts`). `build/installer.nsh` points the Start menu and desktop shortcuts at the new folder, and the app fixes a taskbar pin.

## What is missing

1. **A signature.** Being set up: Azure Artifact Signing, as Wize Works LLC. See `code-signing.md`.
2. ~~Automatic updates.~~ Done: the app looks for a new version on start and every 6 hours, and a box in the corner asks (Update now, Later, Skip this version). It never updates without the click. The code is `apps/desktop/src/main/updates.ts` and `updater.ts`.
3. **A list of the licenses** of the libraries inside the app. The installer must carry it.

## The website

`apps/site` is agenticpane.com: plain files, no database, no secrets. To see it on your computer: `pnpm site`.

`.github/workflows/site.yml` builds it and puts it on the shared cluster after each change on `main`. The route, the DNS and the Azure identity are in `wizeworksllc/wize-infrastructure`. That must be released first.

## Versions 0.2.2 and 0.2.3 cannot update themselves

Their updater started the installer with quotes around the program name, and Windows did not find it. The app then crashed, and nothing was installed. 0.2.4 fixes this (`runInstaller` in `apps/desktop/src/main/updates.ts`). A person on 0.2.2 or 0.2.3 installs 0.2.4 once by hand, with the Download button on app.agenticpane.com. After that, updates work again.

The app tests (`test/e2e.mjs`, `test/remote-e2e.mjs`, `test/update.mjs`) save the AgenticPane shortcuts before they start and put them back at the end (`test/keep-links.mjs`), so a test copy no longer takes the Start menu shortcut.
