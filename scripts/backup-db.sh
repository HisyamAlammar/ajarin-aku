#!/usr/bin/env bash
# Daily PostgreSQL backup on the VPS. Keeps KEEP_DAYS days locally and, when RCLONE_REMOTE is set
# (for example "r2:ajarin-backups"), copies each dump off the VPS, because a backup on the same disk
# does not survive the VPS dying.
# Cron (as the deploy user):  15 3 * * * cd /opt/ajarin-aku && bash scripts/backup-db.sh >> backups/backup.log 2>&1
# Restore:  docker compose exec -T db pg_restore -U ajarin -d ajarin --clean --if-exists < backups/<file>.dump
set -euo pipefail
umask 077   # dumps hold every student's transcripts: readable by the deploy user only
cd "$(dirname "$0")/.."

KEEP_DAYS="${KEEP_DAYS:-14}"
mkdir -p backups && chmod 700 backups
file="backups/ajarin-$(date +%Y%m%d-%H%M).dump"

docker compose exec -T db pg_dump -U ajarin -d ajarin --format=custom > "$file"
[[ -s "$file" ]] || { echo "$(date -Is) GAGAL: dump kosong"; rm -f "$file"; exit 1; }
find backups -name 'ajarin-*.dump' -mtime +"$KEEP_DAYS" -delete

if [[ -n "${RCLONE_REMOTE:-}" ]]; then
  rclone copy "$file" "$RCLONE_REMOTE"
fi
echo "$(date -Is) ok $file $(du -h "$file" | cut -f1)"
