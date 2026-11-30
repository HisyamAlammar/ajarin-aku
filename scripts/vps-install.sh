#!/usr/bin/env bash
# Memasang Ajarin Aku di VPS yang SUDAH memakai Nginx (mode Nginx, deploy/NGINX.md). Jalankan dari ~/ajarin-aku
# setelah kode diekstrak dan .env disalin:   bash scripts/vps-install.sh [app|nginx|all]   (bawaan: all)
# Tidak pernah menampilkan isi .env. Berhenti di kegagalan pertama.
set -euo pipefail
cd "$(dirname "$0")/.."
D=ajarinaku.alammarrr.web.id
PHASE="${1:-all}"

app() {
  echo "== 1/2 aplikasi"
  [ -f .env ] || { echo "GAGAL: .env belum ada"; exit 1; }
  sed -i 's/\r$//' .env
  [ -z "$(tail -c1 .env)" ] || echo >> .env
  if ! grep -qE '^POSTGRES_PASSWORD=.+' .env; then
    pw="$(openssl rand -hex 24)"
    sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=${pw}/" .env
    unset pw
    echo "POSTGRES_PASSWORD dibuat (tidak ditampilkan)"
  fi
  grep -qE '^COMPOSE_FILE=' .env || echo 'COMPOSE_FILE=docker-compose.yml:docker-compose.nginx.yml' >> .env
  chmod 600 .env
  bash scripts/check-env.sh .env
  # Periksa konfigurasi Caddy di image baru sebelum situs yang sedang jalan diganti.
  sudo -n docker compose build web
  sudo -n docker compose run --rm --no-deps web caddy validate --config /etc/caddy/Caddyfile.nginx --adapter caddyfile
  sudo -n docker compose up -d --build --remove-orphans
  echo "Menunggu API sehat di 127.0.0.1:8081 (maks 4 menit)..."
  for _ in $(seq 1 80); do
    if out="$(curl -fsS --max-time 4 http://127.0.0.1:8081/api/health 2>/dev/null)"; then
      echo "$out"
      for u in / /app/ /segera.html; do printf '%-14s %s\n' "$u" "$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 "http://127.0.0.1:8081$u")"; done
      sudo -n docker compose ps; return 0
    fi
    sleep 3
  done
  echo "GAGAL: API belum sehat. Log terakhir:"; sudo -n docker compose logs --tail 40 api web || true
  exit 1
}

nginx_vhost() {
  echo "== 2/2 nginx + HTTPS"
  if sudo -n nginx -T 2>/dev/null | grep -qE "server_name[^;]*${D}"; then
    echo "BERHENTI: ${D} sudah ada di konfigurasi Nginx. Tidak ada yang diubah."; exit 1
  fi
  if [ -d /etc/nginx/sites-available ] && [ -d /etc/nginx/sites-enabled ]; then
    target="/etc/nginx/sites-available/${D}"; link="/etc/nginx/sites-enabled/${D}"
  else
    target="/etc/nginx/conf.d/${D}.conf"; link=""
  fi
  sudo -n cp deploy/nginx-ajarinaku.conf "$target"
  [ -z "$link" ] || sudo -n ln -s "$target" "$link"
  if ! sudo -n nginx -t; then
    echo "GAGAL: nginx -t menolak. Membatalkan file baru; Nginx tidak di-reload."
    sudo -n rm -f "$link" "$target"; exit 1
  fi
  if ! sudo -n nginx -T 2>/dev/null | grep -qE "server_name[^;]*${D}"; then
    echo "GAGAL: vhost tidak ikut terbaca oleh Nginx (layout berbeda). Membatalkan."
    sudo -n rm -f "$link" "$target"; exit 1
  fi
  sudo -n systemctl reload nginx
  echo "vhost aktif (HTTP). Menguji lewat Nginx:"
  curl -fsS --max-time 8 -H "Host: ${D}" http://127.0.0.1/api/health && echo

  command -v certbot >/dev/null || sudo -n apt-get install -y certbot python3-certbot-nginx
  reg="--register-unsafely-without-email"
  ls /etc/letsencrypt/accounts/*/* >/dev/null 2>&1 && reg=""
  sudo -n certbot --nginx -d "$D" --non-interactive --agree-tos --redirect $reg
  echo "== uji akhir"
  curl -fsS --max-time 10 "https://${D}/api/health" && echo
  curl -sI --max-time 10 "http://${D}" | head -3
}

case "$PHASE" in app) app ;; nginx) nginx_vhost ;; all) app; nginx_vhost ;; *) echo "pakai: app | nginx | all"; exit 2 ;; esac
