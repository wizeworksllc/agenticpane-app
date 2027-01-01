# AgenticPane cloud

Accounts, the relay and the web app, at `app.agenticpane.com`. The plan and the security design are in `docs/remote.md`.

## On this computer

`pnpm cloud` builds the web app and starts the cloud on `http://localhost:8787`. The data is in `apps/cloud/.data`. Mail goes to the log.

## Settings

| Name                          | What                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                | `postgres://...` (no query string: a server elsewhere gets checked TLS), `pglite:<folder>`, or `memory` |
| `PUBLIC_URL`                  | where people open the app                                                                               |
| `AUTH_SECRET`                 | at least 32 characters. Changing it signs everybody out                                                 |
| `RESEND_API_KEY`, `MAIL_FROM` | mail through Resend. Required when `PUBLIC_URL` is not on this computer                                 |
| `IP_HEADER`                   | the header in which our own proxy puts the visitor's address (`x-client-ip` behind Caddy)               |
| `PORT`, `HOST`, `WEB_DIR`     | where it listens, and the built web app                                                                 |

## Online: the first time

The shared parts are in `wize-infrastructure`: `terraform/envs/azure/agenticpane.tf` (the server, the database, the vault) and `terraform/bootstrap-azure/agenticpane.tf` (the identity of this repository), plus the route and the DNS name `app.agenticpane.com`.

1. Merge and release wize-infrastructure. The release makes the vault and the server, and lets the release write the vault.
2. In wize-infrastructure, set `agenticpane_vault_secrets_enabled` to `true`, merge and release again. This writes the database logins and the sign-in key into the vault.
3. Resend: add the domain `agenticpane.com`, and put its DNS records in wize-infrastructure (`terraform/modules/dns`, the `resend` records). Wait until Resend says the domain is verified.
4. Put the three hand-made secrets in the vault:

   ```bash
   az keyvault secret set --vault-name kv-agenticpane-prod-cus --name RESEND-API-KEY --value '<the key from Resend, sending access, agenticpane.com only>'
   az keyvault secret set --vault-name kv-agenticpane-prod-cus --name GHCR-PULL-USER --value '<your GitHub user name>'
   az keyvault secret set --vault-name kv-agenticpane-prod-cus --name GHCR-PULL-TOKEN --value '<a classic token with read:packages only>'
   ```

5. In this repository (`wizeworksllc/agenticpane-app`):
   - Turn on Actions.
   - Make the Environment `production`, limited to the branch `main`.
   - Run the four `gh variable set` commands from the wize-infrastructure output `agenticpane_cloud_github_setup`.
6. Run the workflow `cloud` (Actions, "cloud", "Run workflow"). It runs only when you start it, so pushes cost no build minutes.

## What the workflow does

1. Tests the cloud and the crypto, and checks the web app's types.
2. Builds `apps/cloud/Dockerfile` and pushes `ghcr.io/wizeworksllc/agenticpane-cloud:sha-<commit>`. The repository is public. The image has its own visibility, and the cluster signs in to get it (`GHCR-PULL-TOKEN`).
3. Reads the vault (`scripts/vault-env.sh`), makes the secrets in the namespace `agenticpane`, runs the role Job (`k8s/jobs`), and applies `k8s`.
4. Waits for `https://app.agenticpane.com/api/health`.

The cloud runs as ONE pod on purpose: the relay keeps the open lines in memory. A deploy drops every line for a few seconds, and the desktop app and the browser connect again by themselves.

## Downloads

The **Download** button on the computers page gives the desktop installer to every signed-in person (email confirmed), at their own risk while the builds are early.

- The release workflow (`release`, job `publish`) uploads `windows/<version>-<run>/AgenticPane-Setup-<version>.exe`, then `windows/latest.json`, to the private container `downloads` of `stagenticpaneprodcus` (wize-infrastructure, `terraform/envs/azure/agenticpane.tf`, "Downloads").
- For Macs with an Apple chip it is the same in the folder `mac-arm64`: a `.dmg` for a person and a `.zip` for the app that updates itself. The routes take the name of the build: `/api/update?for=mac-arm64` and `/api/update/mac-arm64`. Without a name it is Windows.
- The cloud never reads the files. It signs a read-only link of 15 minutes with `DOWNLOADS-ACCOUNT-KEY`, and the browser gets the file from storage. The page reads `latest.json` the same way, for the version and size.
- Without `DOWNLOADS-ACCOUNT-KEY` in the vault, or before the first release, the button stays hidden.
- The installed desktop app looks for updates at `/api/update` and gets the installer at `/api/update/windows`. These need no account: the app is already on the computer. It checks the size, the SHA-256 and, for a signed build or a signed app, the signature before it runs the installer.

## Notifications for the iPhone and iPad app

Apple needs a key of ours. Without it, everything else works, and the app says that notifications are not ready.

1. On [developer.apple.com](https://developer.apple.com/account/resources/authkeys/list), Keys, make a key with "Apple Push Notifications service (APNs)", for Sandbox & Production. Download the `.p8` file. Apple gives it only once.
2. Put it in the vault, in base64 on one line, with its key ID and our team ID:

   ```
   az keyvault secret set --vault-name kv-agenticpane-prod-cus --name APNS-KEY --value "$(base64 -i AuthKey_XXXX.p8)" --output none
   az keyvault secret set --vault-name kv-agenticpane-prod-cus --name APNS-KEY-ID --value '<the key ID>' --output none
   az keyvault secret set --vault-name kv-agenticpane-prod-cus --name APNS-TEAM-ID --value '<the team ID>' --output none
   ```
3. Run the workflow "cloud" again.
