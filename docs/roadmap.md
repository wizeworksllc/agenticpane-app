# Roadmap

We build in this order. We do not promise dates.

1. **One computer, many agents.** Panes, tabs, windows that you can drag out, and a list of who needs you. *Built on Windows. We use it now and fix what feels bad.*
2. **A copy of the project for each agent** (a git worktree). AgenticPane makes it, sets it up and cleans it up. You look at the changes and land them. *Built: make, set up, review, land or pull request, clean up. Not yet: a port for each copy, checks before land, comments to the agent, OpenCode.*
3. **More computers.** Pair two computers. Start work on one from the other.
4. **Phone.** Answer a question or start work. See what your agents do.
5. **Linux and macOS downloads.** *The Mac app is built and tested on Macs with an Apple chip. Its download waits for the Apple certificate: [code-signing.md](code-signing.md#mac).*

## Not planned for version 1

A code editor, cloud computers, team accounts, voice, and a plugin store.

A full code editor stays out. AgenticPane opens the project in your own editor instead (built: the `</>` button, `Ctrl+Shift+E`).

## Ideas for later

### See what an agent changed

*Built in phase 2. See [architecture.md](architecture.md#worktrees-a-copy-of-the-project-for-each-agent).*

A read-only view of the files that one agent changed. You read it. You do not type in it.

- **Why:** you want to check the work of an agent before you trust it. Today you must open an editor or run `git diff` for that. A full editor in the app is too much work for what you need here.
- **What you see:** a list of the changed files, with the number of added and removed lines. Click a file to see the old and the new lines next to each other, or in one column.
- **Where you open it:** from the pane `…` menu, from the branch in the status bar, and from the "● changes" mark there.
- **What it shows:** the changes in the folder where the agent works (its worktree, or the project), compared with the last commit. Later, also compared with the start of the branch.
- **Buttons:** open a file in your editor at the changed line. Copy the path.
- **Limits:** no typing, no staging, no commits. Big files and pictures show only "changed".
- **How it fits:** it is the first step of "look at the changes and land them" in step 2 above. See the "Review and land" mockup: [mockups/desktop.html#review](mockups/desktop.html#review).
- **How to build it:** the daemon (the background program) runs `git diff` in the folder of the agent, the same way it already reads `git status` for the status bar. The window shows it with a diff view part. First check if SilicaUI has one.
