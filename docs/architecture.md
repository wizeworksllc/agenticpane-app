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
| iPhone, iPad, Watch | Swift and SwiftUI (`apps/ios`) | A Watch app must be in Swift, and the three share one package for sign-in, encryption and the line. | The screens and the client exist twice, on the web and here. An Android app would be separate. |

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

## Worktrees: a copy of the project for each agent

Status: built (phase 2). Ports, checks, comments to the agent, and the import of worktrees that AgenticPane did not make are not built yet.

You name a task and choose "In its own copy" in the New pane dialog. AgenticPane does the rest:

1. It makes a new branch from the branch that the project folder is on now. The name comes from the task, such as `ap/fix-the-login-page`. You can type your own.
2. It makes a git worktree for it in a folder next to the project, never inside it: `G:\code\app` gets `G:\code\app.worktrees\fix-the-login-page`.
3. It copies the files that `agenticpane.json` lists, such as `.env`. It only copies them. It never reads or shows what is in them.
4. It runs the `setup` command of `agenticpane.json` in the agent's own terminal, so you see it. Then the agent starts in the copy. If the setup fails, the pane says so and shows its output. "Resume" then starts the agent without the setup.
5. The status bar and the side bar show the copy and its branch at once.
6. **Review** (pane `…` menu, or the branch in the status bar): the changed files with the number of added and removed lines, and the lines of each file, in one column or side by side. A copy compares with the start of its branch: commits and changes that are not committed, and new files. An agent in the project compares with the last commit. If another agent changed the same file, the review says so. A file opens in your editor at the changed line.
7. **Land**: AgenticPane joins the branch into its base branch in the project folder. When the base did not move, the base simply moves forward. Otherwise git makes a merge commit. Files in the copy that are not committed are committed first, if you say so, with the task as the message. The files that AgenticPane copied stay out of that commit.
8. **Pull request** (instead of land): only when the `gh` program is installed and the project has a git server. The dialog shows the branch and the server before anything is pushed.
9. **Clean up**: after land, or with "Discard this copy", AgenticPane asks, then stops the agent, closes its pane, deletes the folder and deletes the branch.
10. When the main window opens, AgenticPane lists the copies whose agent is gone, and offers to delete them. You can also ask for this list: search for "Find copies that are left over".

The project can hold these settings in `agenticpane.json`, at the top of the project. All parts are optional.

```json
{
  "worktrees": {
    "copy": [".env", "config/local.json"],
    "setup": "pnpm install"
  }
}
```

- `copy`: files or folders, as paths inside the project. A path outside the project is an error. A file that does not exist is skipped. A file that the copy already has is not overwritten.
- `setup`: one command. It runs in the shell that a plain terminal uses (PowerShell, or `cmd.exe`, or `sh`).
- A broken `agenticpane.json` stops the start of the agent with a clear message. Nothing is made.

Later, also: `"teardown"`, `"run": { "dev": "pnpm dev --port $AGENTICPANE_PORT" }` with its own port for each copy, and `"land": { "checks": ["pnpm test"] }`.

Safety rules (all built):

- Never delete a copy that has work which is saved nowhere else without a second question. It says what is lost: the files that are not committed, and the commits that are on no other branch and on no server.
- Never land when the project folder has changed files that are not committed, when it is on another branch, or when git finds a conflict. AgenticPane then says why. It never forces, resets, stashes or switches the branch of your project folder. It checks for conflicts first, with `git merge-tree`, so nothing changes when there is one.
- One git write at a time for each project.
- AgenticPane only changes or deletes copies that it made. It keeps a list of them.
- Windows paths are compared without upper or lower case.
- A copy separates files only. It is not a security wall. The New pane dialog says this.

The daemon runs git for all of this (`packages/daemon/src/worktree.ts`). It answers only for agents that it knows.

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
apps/ios            iPhone and iPad app, and the Swift package that a Watch app shares
apps/relay          Relay server
packages/daemon     The daemon
packages/pty-host   Terminal host
packages/protocol   Message types, used by all parts
packages/client     Connects to the daemon, used by desktop, phone, and command
packages/adapters   One folder for each CLI
packages/cli        The agenticpane command
```
