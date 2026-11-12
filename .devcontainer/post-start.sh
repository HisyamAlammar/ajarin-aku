#!/usr/bin/env bash
# Runs every time the Codespace starts.
# If the GCP_SA_KEY secret exists, the backend uses Cloud Firestore; otherwise it uses the in-memory store.
set -euo pipefail

PROFILE="$HOME/.ajarin-aku-env"
: > "$PROFILE"

if [[ -n "${GCP_SA_KEY:-}" && -n "${GOOGLE_CLOUD_PROJECT:-}" ]]; then
  KEY_FILE="$HOME/.config/gcp-key.json"
  mkdir -p "$(dirname "$KEY_FILE")"
  printf '%s' "$GCP_SA_KEY" > "$KEY_FILE"
  chmod 600 "$KEY_FILE"
  {
    echo "export GOOGLE_APPLICATION_CREDENTIALS=$KEY_FILE"
    echo "export STORE=firestore"
  } >> "$PROFILE"
  echo "Ajarin Aku: Firestore aktif untuk project $GOOGLE_CLOUD_PROJECT."
else
  echo "export STORE=memory" >> "$PROFILE"
  echo "Ajarin Aku: GCP_SA_KEY atau GOOGLE_CLOUD_PROJECT belum diisi, backend memakai penyimpanan sementara (memory)."
fi

grep -q ajarin-aku-env "$HOME/.bashrc" || echo "source $PROFILE" >> "$HOME/.bashrc"
