#!/usr/bin/env bash
# Deploys only the static site in landing/ to Firebase Hosting. No backend, no build step.
# Run it in Google Cloud Shell (firebase and node are already installed there):
#   PROJECT_ID=ajarin-aku-12345 bash scripts/deploy-landing.sh            -> live site (https://PROJECT_ID.web.app)
#   PROJECT_ID=ajarin-aku-12345 CHANNEL=dev bash scripts/deploy-landing.sh -> preview link that expires in 30 days
# First time in Cloud Shell: run `firebase login --no-localhost` once.
set -euo pipefail
cd "$(dirname "$0")/.."

: "${PROJECT_ID:?Isi PROJECT_ID, contoh: PROJECT_ID=ajarin-aku-12345 bash scripts/deploy-landing.sh}"
CHANNEL="${CHANNEL:-live}"

command -v firebase >/dev/null || npm install -g firebase-tools

if [[ "$CHANNEL" == "live" ]]; then
  firebase deploy --only hosting --project "$PROJECT_ID"
  echo
  echo "Selesai. Buka https://$PROJECT_ID.web.app"
else
  firebase hosting:channel:deploy "$CHANNEL" --expires 30d --project "$PROJECT_ID"
fi
