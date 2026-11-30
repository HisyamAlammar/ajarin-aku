#!/usr/bin/env bash
# Creates the production .env (and .env.tunnel) directly on the VPS.
# Keys are typed hidden: they never appear on screen, in shell history, in chat, or on a laptop.
# Run from the repository folder:  bash scripts/setup-env.sh
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077

say() { printf '%s\n' "$*" >&2; }
ask() { local v; read -rp "$1: " v; printf '%s' "$v"; }
secret() { local v; read -rsp "$1 (tidak tampil saat diketik): " v; printf '\n' >&2; printf '%s' "$v"; }
yes() { local v; read -rp "$1 [Y/n] " v; [[ ! $v =~ ^[nN] ]]; }
random() { if command -v openssl >/dev/null; then openssl rand -hex 32; else head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; fi; }

[[ -f .env.example ]] || { say "Jalankan dari folder repo (tidak menemukan .env.example)."; exit 1; }
if [[ -f .env ]]; then
  read -rp ".env sudah ada. Buat ulang? Yang lama disimpan sebagai .env.bak-<waktu> [y/N] " a
  [[ $a =~ ^[yY]$ ]] || { say "Dibatalkan, .env tidak diubah."; exit 0; }
  cp -p .env ".env.bak-$(date +%Y%m%d-%H%M%S)"
fi

say ""
say "== Ajarin Aku: isi .env produksi =="
say "Enter = kosongkan (untuk yang opsional)."
say ""

domain=""
while [[ -z $domain ]]; do
  domain=$(ask "Domain aplikasi, tanpa https:// (mis. app.ajarinaku.id)")
  domain=${domain#https://}; domain=${domain#http://}; domain=${domain%/}
done

declare -A V=(
  [APP_ENV]=production
  [DOMAIN]=$domain
  [ALLOWED_ORIGINS]=https://$domain
  [POSTGRES_PASSWORD]=$(random)
)

say ""
say "-- Claude API (wajib di produksi). Pasang juga spend limit di platform.claude.com."
key=""
while [[ -z $key ]]; do key=$(secret "ANTHROPIC_API_KEY"); done
[[ $key == sk-ant-* ]] || say "   Peringatan: kunci Claude biasanya diawali sk-ant-. Lanjut saja kalau yakin."
V[ANTHROPIC_API_KEY]=$key
budget=$(ask "Batas biaya AI per hari dalam USD, lewat dari itu aplikasi pindah ke mode offline sampai tengah malam [2]")
budget=${budget:-2}
[[ $budget =~ ^[0-9]+([.][0-9]+)?$ ]] || { say "   Bukan angka, dipakai 2."; budget=2; }
V[AI_DAILY_BUDGET_USD]=$budget

say ""
say "-- Model lokal lewat Tailscale (opsional, mis. http://100.x.y.z:11434/v1)."
V[LOCAL_BASE_URL]=$(ask "LOCAL_BASE_URL")

say ""
say "-- Cloudflare Turnstile (anti-bot). Buat widget untuk $domain di dashboard Cloudflare."
V[TURNSTILE_SITE_KEY]=$(ask "TURNSTILE_SITE_KEY (kunci publik)")
V[TURNSTILE_SECRET_KEY]=$(secret "TURNSTILE_SECRET_KEY")
if [[ -n ${V[TURNSTILE_SECRET_KEY]} ]]; then
  V[TURNSTILE_HOSTNAMES]=$domain
else
  say "   Turnstile kosong: aplikasi tetap jalan, dilindungi rate limit saja (TURNSTILE_OPTIONAL=1)."
  V[TURNSTILE_OPTIONAL]=1
fi

say ""
say "-- Cloudflare R2 untuk PDF asli (opsional; kosong = hanya teks hasil baca yang disimpan)."
V[R2_ACCOUNT_ID]=$(ask "R2_ACCOUNT_ID")
if [[ -n ${V[R2_ACCOUNT_ID]} ]]; then
  V[R2_BUCKET]=$(ask "R2_BUCKET")
  V[R2_ACCESS_KEY_ID]=$(ask "R2_ACCESS_KEY_ID")
  V[R2_SECRET_ACCESS_KEY]=$(secret "R2_SECRET_ACCESS_KEY")
fi

compose=""
say ""
if yes "Pakai Cloudflare Tunnel (disarankan: VPS tidak membuka port web sama sekali)?"; then
  token=""
  while [[ -z $token ]]; do token=$(secret "Token tunnel (Networking > Tunnels > tunnelmu)"); done
  printf 'TUNNEL_TOKEN=%s\n' "$token" > .env.tunnel
  chmod 600 .env.tunnel
  compose=docker-compose.yml:docker-compose.cloudflare.yml
fi

# Fill the template line by line, so every comment in .env.example stays as documentation.
out=$(mktemp .env.new.XXXXXX)
while IFS= read -r line || [[ -n $line ]]; do
  k=${line%%=*}
  if [[ $line != \#* && $line == *=* && -v "V[$k]" ]]; then
    printf '%s=%s\n' "$k" "${V[$k]}"; unset "V[$k]"
  elif [[ $line == "# COMPOSE_FILE="* && -n $compose ]]; then
    printf 'COMPOSE_FILE=%s\n' "$compose"
  else
    printf '%s\n' "$line"
  fi
done < .env.example > "$out"
for k in "${!V[@]}"; do printf '%s=%s\n' "$k" "${V[$k]}" >> "$out"; done
chmod 600 "$out" && mv "$out" .env

say ""
say "Tersimpan: .env$([[ -n $compose ]] && printf ' dan .env.tunnel') (hanya bisa dibaca user ini)."
for k in APP_ENV DOMAIN ALLOWED_ORIGINS AI_DAILY_BUDGET_USD; do say "  $k=$(grep -m1 "^$k=" .env | cut -d= -f2-)"; done
for k in ANTHROPIC_API_KEY POSTGRES_PASSWORD TURNSTILE_SECRET_KEY R2_SECRET_ACCESS_KEY LOCAL_BASE_URL; do
  v=$(grep -m1 "^$k=" .env | cut -d= -f2-); say "  $k: $([[ -n $v ]] && echo terisi || echo kosong)"
done
[[ -n $compose ]] && say "  Cloudflare Tunnel: aktif"
if command -v docker >/dev/null && docker compose config -q 2>/dev/null; then say "docker compose config: OK"; fi
say ""
say "Lanjut: bash scripts/deploy-vps.sh"
