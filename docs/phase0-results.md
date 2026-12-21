# Phase 0 results

Date: 2026-12-21. Computer: Windows 11 (build 26300), 3 screens. Claude Code 2.1.353, Codex 0.162.1.

The test code is in `spikes/phase0`. It is throwaway code, not app code.

| Test | Result | What we saw |
|---|---|---|
| Terminals stay alive | **Pass** | We killed the app hard. Claude Code, Codex, and 2 fake agents kept the same process numbers. The screens came back the same. |
| Tear-off | **Pass** | 50 moves out and back with 4 busy agents. 6,252 numbered lines, none lost. A middle move took 0.24 s, the slowest 0.42 s. |
| Status | **Pass** | "Working", "needs you", and "done" are right for both CLIs, also after Escape. |
| Answer from outside | **Pass** | "Yes" and "No" from another program worked in both CLIs. The question also shows in the terminal, and you can answer in either place. |
| Sealed link | **Pass** | Windows to a Linux container. We cut the network, blocked the direct way, and killed the relay. It recovered alone each time. 630 events, none lost. The relay could not read them. |

## What we did not test

- A drag by a real hand. The test sent mouse events to the page.
- A drag to the screen with a different zoom (the third screen, 150%).
- Two real computers. The second computer was a Linux container on the same PC.
- A phone, and pairing with a QR code.
- React and Dockview. The test windows are plain pages.
- macOS, and the desktop app on Linux.
- Long runs of many hours.

## What we learned (these are now rules)

1. **Use the newer terminal engine.** Set `useConptyDll: true` in node-pty. The engine that is built into Windows flashed a console window each time a terminal closed.
2. **Tell the terminal view that it is on Windows.** Set `windowsPty` in xterm.js, in the view and in the host. Without it, lines were lost when the size changed.
3. **Only the host answers questions from the program.** Programs ask the terminal things, such as "where is the cursor?". If the view answers too, the program gets two answers.
4. **Remove the marks of a parent agent.** Delete `CLAUDECODE` and `CLAUDE_CODE_*` before you start a CLI.
5. **Claude Code: use hooks and the window title.**
   - The `PermissionRequest` hook can wait while the question stays open in the terminal.
   - The `SessionStart` hook did not arrive over HTTP. Do not depend on it.
   - No hook arrives when you press Escape while it writes. The window title does change, after about 0.1 s: `◐` or `◑` is working, `✳` is not working.
   - If the daemon is dead, the terminal still works. Claude Code shows a small "hook failed" line.
   - Hooks need a local network port with a secret. This changes our "no open port" rule.
6. **Codex: put the daemon between the screen and its server.**
   - Start `codex app-server`, and start the normal screen with `codex --remote`.
   - On this PC the server sent a plugin list of about 160 MB. The screen refused it and hung up. The daemon must cut replies that are too big.
   - A new session can be joined only after its first message.
   - Do not use Codex hooks for this. They need a trust step by the user, or a flag that trusts all hooks.
7. **Codex can pick a model that the account cannot use.** Here it picked `gpt-6.3-astra`, and the server said no for this version. We must show such errors clearly.

## Still open

**One console flash that is not from us.** When Claude Code closes, the `browser-use` add-on opens a console window for a moment. With add-ons: 2 of 2 times. Without: 0 of 3 times. An idea for phase 1: stop the whole process group at once (a Windows "job object"). We did not test this.
