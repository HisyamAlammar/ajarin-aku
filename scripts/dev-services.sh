#!/usr/bin/env bash
# Starts PostgreSQL and Redis in Docker for development (Codespace or laptop with Docker),
# then remembers DATABASE_URL and REDIS_URL so `bash scripts/dev.sh` uses them.
# Stop them with: docker compose -f docker-compose.yml -f docker-compose.dev.yml stop db redis
set -euo pipefail
cd "$(dirname "$0")/.."

export POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-ajarin-dev}"
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --wait db redis

PROFILE="$HOME/.ajarin-aku-env"
touch "$PROFILE"
sed -i '/DATABASE_URL\|REDIS_URL\|^export STORE/d' "$PROFILE"
{
  echo "export DATABASE_URL=postgresql://ajarin:${POSTGRES_PASSWORD}@127.0.0.1:5432/ajarin"
  echo "export REDIS_URL=redis://127.0.0.1:6379/0"
} >> "$PROFILE"

echo "PostgreSQL dan Redis jalan. Jalankan: source $PROFILE && bash scripts/dev.sh"
