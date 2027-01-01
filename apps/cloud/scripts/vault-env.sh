#!/usr/bin/env bash
# Reads the cloud's secrets from Key Vault into files for kubectl. Usage: vault-env.sh <vault> <out-dir>
set -euo pipefail
VAULT="$1"; OUT="$2"
umask 077
mkdir -p "$OUT"

read_secret() { az keyvault secret show --vault-name "$VAULT" --name "$1" --query value -o tsv 2>/dev/null; }
need() {
  local v
  v=$(read_secret "$1") && [ -n "$v" ] || { echo "::error::$1 is missing in $VAULT. See apps/cloud/README.md." >&2; exit 1; }
  printf '%s' "$v"
}

# Each one is needed: without the database or the key nobody signs in, and without mail nobody can confirm an email.
# Each one is read into a variable first: a failed read inside printf's arguments would not stop the script.
db=$(need AGENTICPANE-DATABASE-URL)
key=$(need BETTER-AUTH-SECRET)
mail=$(need RESEND-API-KEY)
printf 'DATABASE_URL=%s\nAUTH_SECRET=%s\nRESEND_API_KEY=%s\n' "$db" "$key" "$mail" > "$OUT/cloud.env"

# Optional. Without the key the download button stays hidden.
dl_key=$(read_secret DOWNLOADS-ACCOUNT-KEY || true)
[ -n "$dl_key" ] || echo "::warning::DOWNLOADS-ACCOUNT-KEY is missing in $VAULT: the download button stays hidden."
printf 'DOWNLOADS_KEY=%s\n' "$dl_key" >> "$OUT/cloud.env"

# Optional. Apple's push key. APNS-KEY is the .p8 file in base64, on one line. Without it the iPhone app gets no alerts.
apns=$(read_secret APNS-KEY | tr -d '\r\n' || true)
[ -n "$apns" ] || echo "::warning::APNS-KEY is missing in $VAULT: the iPhone and iPad app gets no notifications."
apns_id=$(read_secret APNS-KEY-ID || true)
apns_team=$(read_secret APNS-TEAM-ID || true)
printf 'APNS_KEY=%s\nAPNS_KEY_ID=%s\nAPNS_TEAM_ID=%s\n' "$apns" "$apns_id" "$apns_team" >> "$OUT/cloud.env"

# For the db-role Job only, never the app. printf '%s' keeps out the newline, which psql would reject.
admin=$(need DATABASE-ADMIN-URL); printf '%s' "$admin" > "$OUT/admin-url"
app=$(need AGENTICPANE-APP-PASSWORD); printf '%s' "$app" > "$OUT/app-password"

# The cluster pulls the private image with this token (read:packages only).
ghcr_user=$(need GHCR-PULL-USER); printf '%s' "$ghcr_user" > "$OUT/ghcr-user"
ghcr_token=$(need GHCR-PULL-TOKEN); printf '%s' "$ghcr_token" > "$OUT/ghcr-token"

# The fingerprint that restarts the cloud pod when a secret changes.
sha256sum "$OUT/cloud.env" | cut -c1-16 > "$OUT/env-hash"
