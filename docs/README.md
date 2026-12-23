# AgenticPane docs

AgenticPane runs many coding agents on all your computers. This folder holds the plan. The app is in `apps/desktop`. The background programs are in `packages`. To start it: `pnpm install`, then `pnpm dev`.

Read in this order:

1. [roadmap.md](roadmap.md): what we build, and in what order.
2. [mockups/desktop.html](mockups/desktop.html): open it in a browser. Drag the tabs.
3. [mockups/phone.html](mockups/phone.html): the phone screens.
4. [architecture.md](architecture.md): how the parts fit together.
5. [phase0-results.md](phase0-results.md): the 5 hard tests, and what we learned.
6. [release.md](release.md): how we make the installer, and what is missing.
7. [code-signing.md](code-signing.md): how the Windows installer gets signed as Wize Works LLC.
8. [brand/README.md](brand/README.md): logo, colors, and fonts.
9. [remote.md](remote.md): control your computer from the web (live at app.agenticpane.com).

## Mockups

These are the first ideas, with sample data. The app now follows the newer pictures in `images/mockups`.

| Screen | Live | Picture |
|---|---|---|
| Main window | [open](mockups/desktop.html#main) | [png](mockups/img/desktop-main.png), [light](mockups/img/desktop-main-light.png) |
| Two workspaces side by side | [open](mockups/desktop.html#split) | [png](mockups/img/desktop-split.png) |
| Dragging a workspace out | [open](mockups/desktop.html#drag) | [png](mockups/img/desktop-drag.png) |
| Workspace in its own window | [open](mockups/desktop.html#torn) | [png](mockups/img/desktop-torn.png) |
| New agent | [open](mockups/desktop.html#new) | [png](mockups/img/desktop-new.png) |
| Review and land | [open](mockups/desktop.html#review) | [png](mockups/img/desktop-review.png) |
| Devices | [open](mockups/desktop.html#devices) | [png](mockups/img/desktop-devices.png) |
| Phone | [open](mockups/phone.html) | [png](mockups/img/phone.png) |
| Token usage (built; the app has the newer look) | [open](mockups/usage.html) | [png](mockups/img/usage.png), [customize](mockups/img/usage-customize.png) |
| A copy for each agent (worktrees): new pane, review, land, clean up, left over | [open](mockups/worktrees.html) | [new](mockups/img/worktrees-new.png), [light](mockups/img/worktrees-new-light.png), [pane](mockups/img/worktrees-pane.png), [review](mockups/img/worktrees-review.png), [light](mockups/img/worktrees-review-light.png), [side by side](mockups/img/worktrees-split.png), [land](mockups/img/worktrees-land.png), [clean up](mockups/img/worktrees-clean.png), [second confirm](mockups/img/worktrees-lose.png), [left over](mockups/img/worktrees-left.png) |
| Title bar and tabs in one row (built, but the main window has no tabs: the side bar already lists the workspaces) | [open](mockups/one-row.html) | [png](mockups/img/one-row.png), [many tabs](mockups/img/one-row-many-tabs.png) |
| Control from the web (plan) | [open](mockups/web.html) | [computers](mockups/img/web-computers.png), [approve a browser](mockups/img/web-pair.png), [agents](mockups/img/web-agents.png), [light](mockups/img/web-agents-light.png), [phone](mockups/img/web-phone.png), [desktop settings](mockups/img/web-settings.png) |
