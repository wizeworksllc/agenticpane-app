# Control your computer from the web

Status: plan. Nothing here is built yet. Brandon chose the account and the hosting on 2026-12-21.

You open `app.agenticpane.com` in a browser, on any computer or phone. You see your agents, what waits for you, and their terminals. You answer a question, type, or start new work. The agents still run on your own computer.

The phone app (phase 4) comes later. It uses the same parts. The web app comes first because it lets us solve the hard parts faster: the link from anywhere, sign-in, secrecy, and reconnect.

Mockup: [mockups/web.html](mockups/web.html).

## The three rules

1. **The server cannot read your work.** Your computer and your browser encrypt everything between them. The server only passes the bytes along.
2. **An account is not enough.** Each new browser must also be approved on your computer, with a code that both screens show.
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
3. Your computer shows: "A browser wants access: Chrome on Android. Code 482 913." The browser shows the same code. The code comes from both public keys, so a server in the middle cannot fake it.
4. You check that the codes match, pick the rights, and click **Allow**.
5. From then on, this browser opens straight to your agents.

If you lose a phone, remove its browser on your computer, or sign it out on the website. Both stop it at once.

## Secrecy

- Each connection makes new keys (Noise IK pattern: X25519, ChaCha20-Poly1305, BLAKE2s). Old messages stay secret even if a key leaks later.
- We use audited libraries (`@noble/curves`, `@noble/ciphers`, `@noble/hashes`). We do not invent crypto.
- The server stores: your email, your password hash, the names of your computers and browsers, their public keys, and when they were last online. Nothing else.
- Push messages (later) say only "An agent needs you", never the question.
- An outside security review happens before the public release, as the plan already says.

## Rights

| Right | Default | What it allows |
|---|---|---|
| See | on | Agents, states, "Needs you", token usage, read the terminals |
| Answer | on | Click Yes or No on a permission question |
| Type | off | Type anything into a terminal |
| Start | off | Start new agents, and restart them |
| Stop | off | Stop agents, close panes |

The daemon checks the rights. The web app only hides buttons. A browser without the right gets "not allowed", even if it sends the message.

## What the web app shows

1. **Computers:** your computers, online or not, and how many agents need you on each.
2. **Needs you:** the list of questions, first. Yes and No buttons for simple ones.
3. **Agents:** by workspace, with state, work time, branch and the last activity ("Runs pnpm test").
4. **Agent:** the live terminal, with a bar to answer or type. On a phone, special keys (Esc, Tab, arrows, Ctrl+C) sit above the keyboard.
5. **New agent:** pick a workspace, a tool and a task.

## Order of work

1. **Crypto and pairing** in `packages/remote`, with tests. No network yet.
2. **`apps/cloud`**: accounts (Better Auth, PGlite for tests and on this computer, Postgres on AKS), device sign-in, the relay. Tests.
3. **The link in the daemon**, and the Remote access page in the desktop settings.
4. **The web app**: computers, pairing, needs you, agents, the terminal, answer, type.
5. **An end-to-end test**: the cloud, the desktop app and a browser, all on this computer.
6. **Hosting**: a change in `wize-infrastructure` (database, vault, identity, route, DNS) and a deploy pipeline. Brandon releases it.

Steps 1 to 5 run only on this computer and cost nothing.

## Still to decide (at step 6)

- **The database:** a database on the shared Postgres server (no new cost), or its own server (about $13 a month more; the infrastructure docs prefer it).
- **Which repository holds `apps/cloud`:** the public one (free build minutes, and people can see that the relay cannot read their data) or the private one.
- **Email:** which sender we use for "confirm your email" and "reset your password".
- **GitHub sign-in:** most of our users have a GitHub account. It needs a GitHub OAuth app.
