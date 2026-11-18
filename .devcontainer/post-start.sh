#!/usr/bin/env bash
# Runs every time the Codespace starts. Resets the file that scripts/dev.sh reads for local settings.
set -euo pipefail

PROFILE="$HOME/.ajarin-aku-env"
: > "$PROFILE"
grep -q ajarin-aku-env "$HOME/.bashrc" || echo "source $PROFILE" >> "$HOME/.bashrc"

echo "Ajarin Aku: data disimpan di memori sampai kamu menjalankan 'bash scripts/dev-services.sh' (PostgreSQL + Redis di Docker)."
