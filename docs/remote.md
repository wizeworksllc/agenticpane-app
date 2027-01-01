# Control your computer from the web

Status: steps 1 to 5 are built and tested on this computer (2026-12-21). Nothing is online yet. Brandon chose the account and the hosting on 2026-12-21.

## Try it on this computer

1. `pnpm cloud` builds the web app and starts the cloud on `http://localhost:8787`. Its data is in `apps/cloud/.data`.
2. In AgenticPane (a build with this feature): Settings, Remote access, **Other server**, type `http://localhost:8787`, then **Sign in to AgenticPane**.
3. In the browser that opens: make an account, then **Yes, sign it in**.
4. Open `http://localhost:8787`, click your computer, and click **Ask … for access**. Check the code on both screens and click **Allow** in AgenticPane.

On this computer the mail goes to the log of the cloud, and the sessions of browsers end when the cloud restarts.

## Where the code is

| Part | Code | Tests |
|---|---|---|
| Crypto, pairing, rights, the browser side of a line | `packages/remote` | `packages/remote/test` (with the official Noise test vector) |
| Accounts, the computer list, the relay | `apps/cloud` | `apps/cloud/test/cloud.test.ts` |
| The link in the daemon | `packages/daemon/src/remote.ts` | `apps/cloud/test/link.test.ts` |
| The web app | `apps/web` | `apps/desktop/test/remote-e2e.mjs` |
| The Remote access page and the question | `apps/desktop/src/renderer/src/Remote.tsx` | the same end-to-end test |

`pnpm --filter @agenticpane/desktop e2e:remote` runs the real app, the cloud and a real browser together (build both apps first).

You open `app.agenticpane.com` in a browser, on any computer or phone. You see your agents, what waits for you, and their terminals. You answer a question, type, or start new work. The agents still run on your own computer.

The phone app (phase 4) comes later. It uses the same parts. The web app comes first because it lets us solve the hard parts faster: the link from anywhere, sign-in, secrecy, and reconnect.

Mockup: [mockups/web.html](mockups/web.html).

## The three rules

1. **The server cannot read your work.** Your computer and your browser encrypt everything between them. The server only passes the bytes along.
2. **An account is not enough.** Each new browser must also be approved, with a code that both screens show: on your computer, or on a browser that manages it.
3. **Few rights by default.** A new browser can see and answer Yes or No. You turn on typing, starting and stopping for each browser.

## The parts

| Part | Where it runs | What it does |
|---|---|---|
| **Account** | `apps/cloud`, on our AKS cluster | AgenticPane accounts with Better Auth, the same way as the other WizeWorks apps. Not a wize.works account. It also lists your computers and your approved browsers. |
| **Relay** | `apps/cloud`, the same program | Passes encrypted messages between a browser and a computer. It knows who is online, and how many bytes pass. It does not know what they say. |
| **Web app** | `app.agenticpane.com`, served by `apps/cloud` | React and SilicaUI, like the desktop app. The terminal is xterm, like the desktop app. |
| **Remote link** | the daemon on your computer | Connects out to the relay, only when you turn it on. It works when the AgenticPane window is closed, because the daemon keeps running. |
| **Desktop settings** | Settings, page "Remote access" | Sign in, turn the link on or off, approve browsers, set their rights, remove them. |

The website `agenticpane.com` stays plain files. The app gets its own address, so the website can never touch your keys.

## How a computer joins your account

1. In AgenticPane: Settings, Remote access, **Sign in**.
2. The app shows a short code and opens `app.agenticpane.com/device` in your browser. This is the Better Auth device sign-in (the same way a TV signs in).
3. You sign in there and enter the code. The computer gets its own token. AgenticPane never sees your password.
4. The computer makes its key pair and sends only the public key. The private key never leaves the computer.

## How a browser gets approved (pairing)

1. You sign in at `app.agenticpane.com` and click your computer.
2. The browser makes its own key pair. The private key cannot be read out of the browser (WebCrypto, kept in IndexedDB).
3. Your computer shows: "A browser wants access: Chrome on Android. Code 482 913." The browser shows the same code. The code comes from both public keys and from two random numbers. The browser sends only a hash of its number first, so a server in the middle cannot try many keys until the codes match (the same idea as Bluetooth numeric comparison). It gets one try in a million, and a person must still click Allow.
4. You check that the codes match, pick the rights, and click **Allow**.
5. From then on, this browser opens straight to your agents.

If you lose a phone, remove its browser on your computer, or sign it out on the website. Both stop it at once.

### Is the computer really yours?

The list of computers comes from the account. Somebody with your password could add a computer with a familiar name, and the server could change a key. So the browser asks you too: "Is this your computer?" Until you say yes, it shows nothing of that computer and sends it nothing. Then it keeps the key of the computer in this browser. When the account later names another key for it, the browser asks again, with a warning. Code: `Verify.tsx` and `connect.ts`.

### Trying codes

The browser learns the code a moment before the computer does. Without a limit it could ask again and again, silently, until it gets a code that it wants. So the computer allows 12 tries in 10 minutes that end without an answer of the person. After that nobody new can ask for a while. Browsers that have access are not touched.

### The iPhone and iPad app

`apps/ios` joins the same way as a browser: same relay, same code, same rights, same "Is this your computer?". Only notifications need something from them.

- Its key, its session and the keys of the computers that you checked are in the Keychain of that device only. They are not in iCloud, and a backup cannot move them to another device. When you delete the app and install it again, it is a new device.
- The crypto is Apple's CryptoKit. Only BLAKE2s is our own code, because CryptoKit does not have it. The tests compare it with Node, and the handshake with the official Noise vector and with the bytes of `packages/remote`.
- The lines close when the app leaves the screen.

### Notifications on iPhone and iPad

1. The app gets a push token from Apple and gives it to the server (`POST /api/push`). The server answers with a random address for this device.
2. The app gives the address to each computer that you said is yours, inside the encrypted line (`alerts.set`). So a computer that you never let in, or that somebody added to your account, cannot alert you.
3. When a question waits for 8 seconds, the computer tells the server on its own socket: alert these addresses, this many agents wait. The server checks that the address belongs to the same account, and sends it to Apple.

- The server and Apple learn that an agent of this computer waits, and when. They do not learn which agent, or what it asks.
- Remove the device on the computer, take away See, sign out, or turn the switch off: the alerts stop.
- One notification for each computer: a new one takes the place of the old one. Each computer can send 10 at once, then one every 10 seconds.
- Code: `apps/cloud/src/push.ts`, `waiting` in `packages/daemon/src/remote.ts`, `apps/ios/App/Alerts.swift`. Apple's key goes in the vault, see `apps/cloud/README.md`.

### The Watch

The Watch has no key and no line of its own. It asks the iPhone, over Apple's encrypted link between the two, and can do only what the iPhone may: see what waits, and answer it. It has no Yes for a question that it cannot show whole. The computer takes the answer only for the question that the person saw.

## Secrecy

- Each connection makes new keys (Noise IK pattern: X25519, ChaCha20-Poly1305, BLAKE2s). Old messages stay secret even if a key leaks later.
- We use audited libraries (`@noble/curves`, `@noble/ciphers`, `@noble/hashes`; CryptoKit on iOS, with our own BLAKE2s). We do not invent crypto.
- The server stores: your email, your password hash, the names of your computers and browsers, their public keys, and when they were last online. Nothing else.
- For notifications, the server also stores the push token that Apple gave the device. A notification says only the name of the computer and "An agent needs you", never the question. See below.
- An outside security review happens before the public release, as the plan already says.

## Rights

| Right | Default | What it allows |
|---|---|---|
| See | on | Agents, states, "Needs you", token usage, read the terminals |
| Answer | on | Click Yes or No on a permission question |
| Type | off | Type anything into a terminal |
| Start | off | Start new agents, and restart them |
| Stop | off | Stop agents, close panes |
| Manage | off | Allow other browsers, change their rights, remove them. Each time only after Face ID, a fingerprint or a passcode |

The daemon checks the rights. The web app only hides buttons. A browser without the right gets "not allowed", even if it sends the message.

## A browser that manages the computer

For a computer that nobody sits at. You allow one browser on the computer itself and turn on **Manage** for it. From then on, that browser can allow the others.

1. The browser makes a passkey once (WebAuthn). The daemon keeps its public half. This works only in the first 10 minutes after somebody turned Manage on, so that a device that was never set up is no use to a thief. One passkey of a browser works for all your computers.
2. A new browser asks. The manager sees the same question and the same code as the computer does.
3. The manager's browser tells the daemon what it wants (allow, change rights, or remove). The daemon keeps that, and answers with a random challenge.
4. The person confirms on the device. The daemon checks the signature, the challenge, the site, and that the device checked the person. Then it does what was asked in step 3. Each challenge works once, for two minutes.

The daemon checks all of this itself, so the cloud cannot approve anything. To say no needs no confirmation. When Manage is turned off, the daemon forgets the passkey. Code: `packages/daemon/src/passkey.ts`, `manage()` in `remote.ts`, and `apps/web/src/Manage.tsx`.

Limits:

- **Type is as strong as Manage.** Who can type into a terminal can run any command on that computer, and so can the agents. Give Type only to devices that you trust with the whole computer. Start alone cannot open a shell.
- **Each computer decides for itself.** A computer never lets a browser in because another computer did. See below.

### One confirmation for all computers

On the grid a new browser asks every computer at once, and the manager sees one question with the code of each computer.

1. The manager's browser tells each computer what it wants. Each one answers with its own random challenge.
2. The device signs one hash of all these challenges, after one Face ID, fingerprint or passcode.
3. Each computer gets the signature and the list. It checks that its own challenge is in the list, makes the hash again, and checks the signature as before. It lets in only the browser that asked it directly, with that browser's own key.

So a computer that somebody broke into cannot put a key into the others. It can show a wrong name or code, but only for itself. Compare every code. A signature is of no use later or on another computer: each challenge works once, and only on the line of that manager. Code: `packages/remote/src/many.ts`.

## The grid

The first page of the web app: every agent on every computer, as a grid of cards. It holds one encrypted line to each computer that is online, so nothing about your agents goes through the server in a readable form. Every computer still checks the rights itself.

- **A card** has the color of its state, the picture of its project, the logo of its tool, and a drawing of its computer. What waits for you comes first. Within a state the order never changes by itself. A card shows the last words of its agent: each computer writes them down (the `said` table in `state.db`, the newest 5,000). Reading them needs the See right, because the terminal shows the same words. They go when the agent is removed.
- **Yes and No** are on the card and in the window. They pause for a moment when anything on the screen moved, so that a click does not land on another question.
- **The sub-agents** that work for an agent are a number on its card. Claude Code and Codex tell us. Copilot does not do it for all of them, so there the card shows a dash.
- **The `>_` button** is the only thing on a card that opens the terminal. The window is a full terminal when this browser has the Type right. To look at it changes nothing on the computer, and to move the mouse over it sends nothing. When you type, the terminal takes the size of this window, and the computer gets its own size back when the window closes, the line breaks, or the browser loses the right. The terminal in the window never answers questions of a program by itself, because an answer would look like typing.
- **The box under the terminal** is only there on a touch screen, where a tap on the terminal does not open the keyboard. With a real keyboard you type in the terminal. That box **and Select** (one message to several agents) need the Type right. The daemon refuses a message while the agent starts or asks something, and checks once more before it presses Enter, so that your words do not answer a question by accident.
- **New agent** needs the Start right.
- **New project** needs the Start right: an empty git project, or a git project that is already there. A browser sends no path of its own for this: the computer offers the folders that hold your projects, and refuses every other one. To copy a repository also needs the Type right, because a repository can bring commands that run when an agent starts in it. Only https and ssh addresses work, and git never waits for a password. Code: `packages/daemon/src/projects.ts`.
- **"Do you trust this folder?"** has a Yes and a No. The computer reads the screen, moves the mark to that line, and presses Enter only when the mark is there.
- **Details** of a computer shows its projects and the browsers that may use it, and opens its desk with all panes. The list to remove a computer from your account is under "Your computers".

### Projects

The name of a project starts as the name of its folder, and you can change it. So can its color and its picture: letters, an icon, or an image. Each computer keeps this for its own projects. Projects with the same name on different computers are one project in the grid, and you can choose which computers a change is for.

- **Name and look** need the Start right. The browser makes any image into a small PNG first, so no drawing with a script in it reaches a computer or another browser. A browser shows only PNG, JPEG and WebP.
- **The folder** needs the Start and the Type right: here a browser does send a path of its own, and an agent that starts there runs the hooks of that folder. AgenticPane moves no files. You move or rename the folder first, and then change it here. Agents at work stay in the old folder until they start again. When agents have copies of the project, the new folder must be the project that moved, not a second copy of it, and git connects the copies to it (`git worktree repair`). Otherwise nothing changes.

Code: `apps/web/src/Grid.tsx`, `agents.ts`, `AgentWindow.tsx`, `FleetTerm.tsx`, `Projects.tsx` and `connect.ts`.

## What the web app shows

1. **The grid:** every agent on every computer. See above.
2. **The window of an agent:** its live terminal, and what it changed. On a touch screen, keys such as Esc, Tab and the arrows sit above the text box.
3. **The terminals of one computer:** the same panes and workspaces as on the computer itself. The switch at the top, **Terminals** and **Fleet**, goes between this and the grid. It opens the computer that you saw last, and a list beside it picks another one. Code: `ViewSwitch.tsx`, `Computers.tsx` (`terminalsAt`).
4. **Your computers:** the list, the downloads, Sign out, and Delete account. Deleting needs the password. It removes the user, sign-ins, computers and push tokens from the database, and closes every open connection of that person at once. The iPhone and iPad app has it too, under Your computers.

## Fleet in the desktop app

The main window has the same switch as the web app: **Terminals** (the panes of this computer) and **Fleet**. Fleet shows the grid of all computers, so a desktop can manage others and run no agents itself.

- It is the web app itself, in a closed view (`WebContentsView`) with its own storage. So there is one grid, and a new version of the website is in the app at once. It needs the network.
- The page cannot reach the app or this computer: no preload, no Node, and no page from another origin. Other links open in the browser of the person.
- For each computer it is one more browser, "The AgenticPane app on …". It signs in on its own, has its own key, and needs the same approval. This is also true for the computer that it runs on.
- The view lies on top of the window. So the question of a new browser, and the box of a new version, get a place beside it.
- On a Mac the app has no passkeys, so it cannot be a manager there. Use a phone, a tablet or a browser for that.

Code: `apps/desktop/src/main/fleet.ts` and `apps/desktop/src/renderer/src/Fleet.tsx`.

## Order of work

1. **Crypto and pairing** in `packages/remote`, with tests. No network yet.
2. **`apps/cloud`**: accounts (Better Auth, PGlite for tests and on this computer, Postgres on AKS), device sign-in, the relay. Tests.
3. **The link in the daemon**, and the Remote access page in the desktop settings.
4. **The web app**: computers, pairing, needs you, agents, the terminal, answer, type.
5. **An end-to-end test**: the cloud, the desktop app and a browser, all on this computer.
6. **Hosting**: a change in `wize-infrastructure` (database, vault, identity, route, DNS) and a deploy pipeline. Brandon releases it.

Steps 1 to 5 run only on this computer and cost nothing.

## A computer that nobody sits at

For a Mac mini in a closet. Both switches are in Settings, Remote access, and both are off until you turn them on.

- **Keep this computer awake:** the daemon starts a small program of the system (`caffeinate` on a Mac, PowerShell with `SetThreadExecutionState` on Windows) while the link is on. That program watches the daemon and ends with it, so a crash cannot leave a computer that never sleeps. Code: `packages/daemon/src/awake.ts`.
- **Start when I log in:** the system starts the app with `--background`. It opens no window, starts the daemon and ends. Code: `apps/desktop/src/main/login-item.ts` and `startup.ts`.

What AgenticPane cannot do for you on a Mac:

- **Start again after a power cut:** System Settings, Energy, "Start up automatically after a power failure".
- **Log in after a restart:** AgenticPane starts when you log in, not before. With FileVault on, the Mac waits for a password first. Without FileVault you can turn on automatic login, but then a stolen Mac is easy to read.
- **Update itself:** a new version still needs a click in the app on that computer.

## Not built yet

- A list of signed-in browsers on the website, to sign one out from there. Today you remove a browser on the computer, or change your password (that signs out all browsers).
- Push messages in a browser (the iPhone and iPad app has them). In a browser on iPhone and iPad they would work only after Add to Home Screen. The phone screens are built: `apps/desktop/src/renderer/src/Phone.tsx`, mockups in `docs/mockups/mobile.html`.
- A real mail sender. Until then the cloud runs only on this computer.
- Removing an account on the website.

## Decided for step 6 (2026-12-21)

- **Repository:** `apps/cloud` stays private for now, like the desktop app.
- **Email:** Resend sends "confirm your email" and "reset your password".
- **GitHub sign-in:** later, after email sign-in works. It fits a tool for developers well.

- **Database:** its own Postgres server, like kanNINJA, WizeLens and NounIQ (about $12 a month for the server, plus about $4 for its 32 GB disk).

## Step 6: prepared, not online (2026-12-21)

- wize-infrastructure, branch `feat/agenticpane-cloud` (work folder `G:/code/@wizeworks/worktrees/agenticpane-cloud`): the server, the database and the vault (`terraform/envs/azure/agenticpane.tf`), a second identity for this repository (`terraform/bootstrap-azure/agenticpane.tf`), the route and the DNS name `app.agenticpane.com`.
- This repository: `apps/cloud/Dockerfile`, `apps/cloud/k8s`, `.github/workflows/cloud.yml` (runs only when started by hand), and the steps in `apps/cloud/README.md`.
