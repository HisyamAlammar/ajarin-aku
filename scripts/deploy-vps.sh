#!/usr/bin/env bash
# Updates the app on the VPS to the latest commit of the checked-out branch and waits until the API is healthy.
# Run on the VPS from the repository folder:  bash scripts/deploy-vps.sh
set -euo pipefail
cd "$(dirname "$0")/.."

[[ -f .env ]] || { echo "File .env belum ada. Salin dari .env.example dan isi dulu (lihat deploy/README.md)."; exit 1; }

git pull --ff-only
docker compose up -d --build --remove-orphans
docker image prune -f >/dev/null

echo "Menunggu API sehat..."
for _ in $(seq 1 45); do
  if docker compose exec -T api python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/api/health', timeout=3)" 2>/dev/null; then
    docker compose ps
    echo "Selesai: $(git log -1 --format='%h %s')"
    exit 0
  fi
  sleep 2
done
echo "API belum sehat setelah 90 detik. Log terakhir:"
docker compose logs --tail 60 api
exit 1
