# Code signing (Windows)

A signed installer tells Windows who made it: **WizeWorks LLC**. Without a signature, Windows shows "Windows protected your PC", and people must click "More info", then "Run anyway".

We use **Azure Artifact Signing** (until 2026 called Trusted Signing), Basic, about 10 USD a month. Even signed, a new app gets a softer warning for a while, until Windows learns to trust it.

## How it fits together

| Part | Where |
|---|---|
| The signing account `wizeworks-signing` (Central US) | `wize-infrastructure`, `terraform/envs/azure/codesigning.tf` |
| The sign-in identity of the build, `gha-agenticpane-sign-prod` | `wize-infrastructure`, `terraform/bootstrap-azure/agenticpane.tf` |
| The build that signs | `.github/workflows/release.yml`, with `apps/desktop/electron-builder.release.cjs` |

The identity can only sign. It has no rights on the subscription, the vaults or the cluster. Only the GitHub Environment `release` can use it, and that environment accepts only `main`.

A build on a computer (`pnpm dist`) does not sign.

## Setup, once (a person)

Microsoft must check the company first. Terraform cannot do these steps.

1. **Give yourself the right to start the check.** Owner does not include it.
   ```
   az role assignment create --assignee "$(az ad signed-in-user show --query id -o tsv)" --role "Artifact Signing Identity Verifier" --scope "<account_id from the code_signing output>"
   ```
2. **Start the check.** In the Azure portal, open the account `wizeworks-signing`, then **Identity validations**, then **New identity**, then **Public**, then **Organization**. Type the legal name, address, website and tax number exactly as on the company papers. If Microsoft asks for documents, upload them. This takes a few business days.
3. **Make the certificate profile** when the check shows **Completed**: **Certificate profiles**, then **Create**, then **Public Trust**. Name it `wizeworks`, and pick the check from step 2.
4. **Let the build sign.** Use the object id from the `agenticpane_sign_setup` output of the bootstrap.
   ```
   az role assignment create --assignee-object-id "<object_id>" --assignee-principal-type ServicePrincipal --role "Artifact Signing Certificate Profile Signer" --scope "<account_id>/certificateProfiles/wizeworks"
   ```
5. **Turn signing on** in `wizeworksllc/agenticpane-app`. `SIGN_PUBLISHER` is the subject name on the certificate profile, letter for letter.
   ```
   gh variable set SIGN_PUBLISHER -R wizeworksllc/agenticpane-app -b "<subject name>"
   gh variable set SIGN_READY     -R wizeworksllc/agenticpane-app -b true
   ```

These variables are set when the infrastructure is released: `SIGN_CLIENT_ID`, `SIGN_ENDPOINT`, `SIGN_ACCOUNT`, `SIGN_PROFILE`. None is a secret.

## Make a release

First raise the version: `pnpm bump` (or `pnpm bump minor`), then `pnpm backup`. The workflow refuses a version that is not higher than the published one, because no installed app would see it as new.

In `wizeworksllc/agenticpane-app`: **Actions**, then **release**, then **Run workflow**. The signed installer is the artifact `installer-signed`, kept 30 days. The workflow fails if the installer or the app inside it has no valid signature from `SIGN_PUBLISHER`.

Before `SIGN_READY` is `true`, the same workflow makes the artifact `installer-not-signed`.

With **publish** on (the default), the job `publish` then puts the installer behind the **Download** button on app.agenticpane.com. See "Downloads" in `apps/cloud/README.md`.

## Mac and Linux

Linux needs nothing. The Azure signature works only on Windows.

### Mac

Until `MAC_SIGN_READY` is `true`, the release workflow publishes the Mac app without an Apple signature. macOS then stops it at the first start: the person opens **System Settings**, **Privacy & Security**, and clicks **Open Anyway**. The download page says so. An app up to 0.2.17 refuses a signed version, because it expects the company name with a space ("Wize" and "Works" apart): download the signed version once from the website and replace the app.

Setup, once (a person):

1. **Join the Apple Developer Program** as an organization (99 USD a year), with the legal name **WizeWorks LLC**. The updater accepts only that name (`PUBLISHER` in `apps/desktop/src/main/updates.ts`). If Apple writes it in another way, change it there and in `release.yml`.
2. **Make a "Developer ID Application" certificate** at developer.apple.com, and export it with its key as a `.p12` file with a password.
3. **Make an App Store Connect API key** (Users and Access, Integrations, role Developer). Apple uses it to check each build.
4. **Save them in the GitHub Environment `release`** of `wizeworksllc/agenticpane-app`:
   ```
   base64 -i certificate.p12 | gh secret set MAC_CERTIFICATE -e release -R wizeworksllc/agenticpane-app
   gh secret set MAC_CERTIFICATE_PASSWORD -e release -R wizeworksllc/agenticpane-app
   gh secret set APPLE_API_KEY -e release -R wizeworksllc/agenticpane-app < AuthKey_XXXX.p8
   gh variable set APPLE_API_KEY_ID -R wizeworksllc/agenticpane-app -b "<key id>"
   gh variable set APPLE_API_ISSUER -R wizeworksllc/agenticpane-app -b "<issuer id>"
   gh variable set MAC_SIGN_READY   -R wizeworksllc/agenticpane-app -b true
   ```

The app cloud must be deployed before the first Mac release, so that it knows the Mac downloads.
