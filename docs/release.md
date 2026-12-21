# Release

## Make the installer

On Windows, in the project folder:

```
pnpm install
pnpm dist
```

The result is `apps/desktop/release/AgenticPane-Setup-<version>.exe`.

## Check it

| Command | What it does |
|---|---|
| `pnpm lint`, `pnpm typecheck`, `pnpm test` | Fast checks. The tests use the real background programs and a fake Claude Code. |
| `pnpm build`, then `pnpm e2e` | Starts the real app, clicks, types, drags, kills it, and starts it again. |
| `node test/e2e.mjs <path to AgenticPane.exe>` | The same, for the packed app. Run it in `apps/desktop`. |
| `node scripts/real-clis.mjs <git folder>` | Checks the real Claude Code and Codex, with your own logins. It uses a little of your plan. |

`.github/workflows/check.yml` does the first two on Windows, Linux and macOS for each change.

## What is missing

1. **A certificate.** Without it, Windows shows a warning when people install the app.
2. **A place for the files.** Updates need an address to look at. Then we add automatic updates.
3. **A rule for updates.** The agents run inside our program file. Windows cannot replace a program file that is running. So an update must stop the agents first. They can resume after it. Never update without asking.
4. **A list of the licenses** of the libraries inside the app. The installer must carry it.

## The website

`apps/site` is agenticpane.com: plain files, no database, no secrets. To see it on your computer: `pnpm site`.

`.github/workflows/site.yml` builds it and puts it on the shared cluster after each change on `main`. The route, the DNS and the Azure identity are in `wizeworksllc/wize-infrastructure`. That must be released first.
