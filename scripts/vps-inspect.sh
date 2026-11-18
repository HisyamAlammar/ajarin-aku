#!/usr/bin/env bash
# BACA-SAJA. Jalankan di VPS untuk melihat apa yang sudah ada sebelum Ajarin Aku dipasang. Tidak mengubah apa pun,
# tidak menampilkan isi file rahasia.   Pakai:  bash scripts/vps-inspect.sh
set -u
D=ajarinaku.alammarrr.web.id
echo "== sistem";   uname -sr; nproc; free -h | sed -n 1,2p; df -h / | tail -1
echo "== nginx";    sudo -n nginx -v 2>&1
echo "-- server_name yang sudah ada:"; sudo -n nginx -T 2>/dev/null | grep -E '^[[:space:]]*server_name' | sed 's/^[[:space:]]*//' | sort -u | head -40
echo "-- file vhost:"; ls /etc/nginx/sites-enabled /etc/nginx/conf.d 2>&1 | head -40
echo "-- domain ini sudah dipakai di nginx? (0 = belum, aman):"; sudo -n nginx -T 2>/dev/null | grep -c "$D"
echo "== certbot";  command -v certbot || echo "belum terpasang"
ls /etc/letsencrypt/accounts 2>/dev/null | head -3 || true
echo "== port 8081 (harus kosong)"; sudo -n ss -tlnp | grep ':8081 ' || echo "kosong"
echo "== docker lewat sudo"; sudo -n docker --version; sudo -n docker compose version
echo "-- container yang sudah jalan:"; sudo -n docker ps --format '{{.Names}}  {{.Image}}  {{.Status}}' | head -30
echo "== firewall";  sudo -n ufw status 2>&1 | head -10
echo "== DNS domain dari VPS"; getent hosts "$D" || echo "tidak resolve"
echo "== ip publik VPS"; curl -s --max-time 5 https://ifconfig.me || echo "?"; echo
