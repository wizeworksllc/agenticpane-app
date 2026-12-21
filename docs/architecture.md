# Architecture

Status: the Windows app on one computer is built. Devices, relay and phone are plans.

## The main idea

The window is only a view. The work lives in a background program.

This one choice gives us four things:

- Close the window, and the agents keep running.
- Drag a workspace to a new window, and the agents do not notice.
- The phone and the desktop see the same thing.
- Another machine is the same as this machine, only further away.

## The parts

```text
   Desktop windows        Phone app         agenticpane command
         \                   |                  /
          \        same messages for all       /
           +-----------------+----------------+
                             |
                    +--------v--------+   encrypted   +-----------------+
                    | daemon, Desk PC |<------------->| daemon, Linux   |
                    +--------+--------+   direct, or  +--------+--------+
                             |            by relay             |
                    +--------v--------+               +--------v--------+
                    |  terminal host  |               |  terminal host  |
                    +--------+--------+               +--------+--------+
                             |                                 |
                   claude, codex, ...                claude, codex, ...
                   in git worktrees                  in git worktrees
```

| Part | Job |
|---|---|
| Daemon | The background program. One per user on each computer. Owns workspaces, worktrees, agents, devices, and history. |
| Terminal host | A separate small program that holds the terminals. It keeps running when the daemon restarts or the app updates (see [release.md](release.md)). |
| Desktop app | Windows, tabs, panes, review. Holds no work. |
| Phone app | Watch, answer, start work, open previews. Does not run agents. |
| `agenticpane` command | The same actions from a script or from an agent. |
| Relay | Passes sealed messages when a direct link is not possible. Cannot read them. |

## Technology

| Choice | Pick | Why | Cost |
|---|---|---|---|
| Language | TypeScript everywhere | One set of message types for all parts. It matches the other WizeWorks products. | More memory than Rust or Go. |
| Desktop | Electron | Good multi-window control. Same browser engine on all three systems, so terminals look the same. | Bigger download, more memory. |
| UI | React and `@wizeworks/silicaui-react` | Our own design system. | None. |
| Panels inside a window | Our own small code (`apps/desktop/src/shared/panes.ts`) | A terminal must not start again when a pane moves. Dragging between windows had to be ours anyway. | We maintain it. |
| Terminal view | xterm.js | The common choice. | Large terminals can be slow. |
| Terminals | node-pty | Uses ConPTY on Windows, in the newer version that comes with node-pty. Uses the normal system on Linux and macOS. | Native code. Needs a build for each system. |
| Storage | SQLite | One local file. | None. |
| Phone | Expo (React Native) | iOS and Android from one code base. Shares our TypeScript client. | iOS builds need a Mac or a cloud build. |

Tauri is the main other option for the desktop. It is smaller. It uses a different browser engine on each system, which is a risk for terminals.

## Token usage

The CLIs write a file for each conversation. A thread of the daemon (`usage-worker.ts`) reads the numbers from these files into `usage.db`. It never keeps text.

- It reads each file once, the newest first. Later it reads only what is new.
- The CLIs delete old files. We keep the numbers.
- "Cached" tokens are old text that a model read again. The user can leave them out.
- Codex writes its plan limit in its files. Copilot writes credits. Claude Code tells its limits only to a status line program, so we give it one (`statusline.ts`). It also runs the user's own status line. If there is none, Claude Code shows one empty row.

## The status bar: where each agent works

Each part of the status bar follows the pane that you type in. Each part is a button.

- **Where an agent works.** The daemon learns it from the events of the CLI: the git project of a file that the agent changes, of a folder that it goes to with `cd`, or of its own folder. So an agent that works in a worktree shows that worktree and its branch, also when other panes of the same workspace are on `main`. This is kept in memory only; the next event tells it again.
- **Codex has no hooks.** Its bridge reads the events of `codex app-server` instead: a command and its folder (`cwd`), a file change and its path, a tool call, and the start and end of a turn. `codexStep` (`packages/adapters/src/codex.ts`) turns each into the same kind of event that Claude Code sends, so one code path (`placeOf` and `activityOf`) serves all CLIs. The bridge sends only the last step, in its state. Codex runs most commands in its own folder, so such a command does not move the bar out of a worktree.
- **What it does now**, such as `Runs pnpm test`. Only tool names, file names and the first line of a command. Never chat text.
- **Live git status**: the window asks `folder.status` every 4 seconds while it is in view. The daemon answers all windows from one `git status` for 2 seconds. It answers only for the folder of a workspace or of an agent.
- **All choices are in one settings window** (the gear, or Ctrl+,). The usage window has a button to its page.

## Words we use

| Word | Meaning |
|---|---|
| Workspace | One project. A git repository on one or more devices. |
| Worktree | A separate copy of the project files on its own branch. |
| Agent | One running CLI session, with one task, in one worktree, on one device. |
| Device | A computer or phone that you paired. |
| Window | A place that shows one or more workspaces. |

A workspace is known by its git address, not by its folder. This is how the Linux box knows that it has "the same project".

## Agents: how a CLI connects

Each CLI has an adapter (a small translator). There are three levels. Every CLI gets level 1.

| Level | What AgenticPane can do | Claude Code | Codex | Copilot | Any other CLI |
|---|---|---|---|---|---|
| 1. Terminal | Start, show, type, stop, resume, restart | Yes | Yes | Yes | Yes |
| 2. Status | Know: working, needs you, done | Hooks and the window title | `codex app-server` | Hooks and the bottom of the screen | Guess from quiet time |
| 3. Readable | Chat view and answer buttons for the phone | Hooks and the transcript file | `codex app-server` | Not yet | No |

Rules:

- The terminal is always the truth. If level 2 or 3 breaks after a CLI update, level 1 still works.
- AgenticPane never asks for an API key.
- AgenticPane never opens the files that hold a login.
- "Sign in" opens the CLI's own login screen in a terminal.
- Use the full path of the program. On Windows, start `.cmd` files the right way.

## Worktrees: how to make them feel natural

You name a task. AgenticPane does the rest.

1. Make a branch and a worktree from the branch that you choose.
2. Copy the files on the list, such as `.env`.
3. Run the setup command, such as `pnpm install`.
4. Give the worktree its own port, as `AGENTICPANE_PORT`.
5. Start the agent.
6. When the work lands, delete the worktree, the branch, and the processes.

The project can hold these settings in `agenticpane.json`:

```json
{
  "worktrees": { "copy": [".env"], "setup": "pnpm install", "teardown": "" },
  "run": { "dev": "pnpm dev --port $AGENTICPANE_PORT" },
  "land": { "checks": ["pnpm test", "pnpm typecheck"] }
}
```

Safety rules:

- Never delete a worktree that has work which is not saved in git. Ask first.
- Run one git write at a time for each repository.
- Ask git for the worktree list once, then share the answer.
- Compare Windows paths without looking at upper or lower case.
- Find worktrees that AgenticPane did not make, and offer to use them.
- Show the disk use of each worktree.
- A worktree separates files only. It is not a security wall. Say this in the app.

## Windows and drag and drop

- The daemon stores the layout: which window shows which workspace, and where.
- A drag changes that layout. The new window then connects to the same terminals and draws the last screen again.
- We do not move a live view from one window to another. An Electron [issue](https://github.com/electron/electron/issues/44571) reports crashes when you do that.
- A workspace is in one window at a time.
- The side bar of the main window lists all workspaces, so the main window has no tabs. Drag a workspace out of the side bar to give it its own window. A second window has tabs, because it has no side bar.
- If you close a second window, its workspace returns to the main window.
- If a screen is unplugged, its windows move to a screen that you can see.

## Devices: how they connect

**Pairing.** Device A shows a QR code. Device B scans it or types the short code. The code works once and ends after 5 minutes. Each device has its own key, and the private part never leaves the device.

**Link.** Try the direct link on the same network first. If it fails, use the relay. All messages are sealed from device to device with the Noise protocol, which is a known and tested design. We do not invent our own.

**Rights.** Each device gets rights, one by one:

| Right | Default for a new device |
|---|---|
| Watch | On |
| Answer questions | Off |
| Start work | Off |
| Type in the terminal | Off |
| Manage devices | Off |

The computer that does the work checks the rights. "Start work" and "Type in the terminal" can run any command, so treat them like a login to that computer.

**Lost link.** Every event has a number. After a break, the device says "I have up to 512", and it gets the rest. The app always shows "Connected", "Trying again", or "Offline since 14:05". It never fails in silence.

**Relay.** It sees device ids, times, and message sizes. It never sees text, code, or keys. You can run your own.

## Starting work on another device

1. You pick a device, a project, an agent, and a task.
2. The other device checks your rights.
3. It checks that it has the project. If not, it offers to clone it.
4. If your start point is not on the git server, your device sends those commits over the sealed link as a git bundle (a file that holds commits).
5. The other device makes a worktree and starts the agent with **its own** login.
6. You watch and answer from anywhere.
7. The result comes back as a branch.

If the other device is asleep, the task waits and says so.

**Work sent to a phone.** A phone cannot run a coding CLI. It can take a question, a review, or a preview link to try on a real phone.

## Security summary

| Risk | Answer |
|---|---|
| Someone gets the relay | They see sealed data only. |
| Lost phone | Remove it on any computer. The link stops at once. |
| Another program on the computer talks to the daemon | Use a named pipe (Windows) or a private socket (Linux, macOS), with a secret. One port is open for Claude Code hooks and the Codex screen. Only this computer can reach it, and it needs a secret. |
| An agent runs a bad command | Keep the CLI's own permission questions on. AgenticPane never turns them off by itself. |
| An agent uses `agenticpane` to start work on other devices | Off by default. It gets its own right. |

## Code layout

```text
apps/desktop        Electron app
apps/mobile         Expo app
apps/relay          Relay server
packages/daemon     The daemon
packages/pty-host   Terminal host
packages/protocol   Message types, used by all parts
packages/client     Connects to the daemon, used by desktop, phone, and command
packages/adapters   One folder for each CLI
packages/cli        The agenticpane command
```
