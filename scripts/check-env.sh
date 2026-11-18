#!/usr/bin/env bash
# Checks a production .env before it goes to the VPS. Never prints a value, only which keys are wrong.
#   bash scripts/check-env.sh [file]        (default: .env)
# Exit code 0 = ready, 1 = something to fix.
set -u
f="${1:-.env}"
[ -f "$f" ] || { echo "Tidak ada file: $f"; exit 2; }

bad=0
echo "Memeriksa $f"
ok()   { printf '  ok     %s\n' "$1"; }
fix()  { printf '  ISI    %s\n' "$1"; bad=1; }
warn() { printf '  CEK    %s\n' "$1"; }

# --- file format problems that silently break Docker's env parsing
if grep -q $'\r' "$f"; then
  fix "file memakai akhir baris Windows (CRLF); nilai ikut membawa karakter tersembunyi. Perbaiki: sed -i 's/\\r\$//' $f"
fi
if grep -nE '^[A-Za-z_][A-Za-z0-9_]*[[:space:]]+=|^[A-Za-z_][A-Za-z0-9_]*=[[:space:]]*["'"'"']' "$f" >/dev/null; then
  fix "ada baris dengan spasi sebelum '=' atau tanda kutip di nilai (baris: $(grep -nE '^[A-Za-z_][A-Za-z0-9_]*[[:space:]]+=|^[A-Za-z_][A-Za-z0-9_]*=[[:space:]]*["'"'"']' "$f" | cut -d: -f1 | tr '\n' ' '))"
fi
inline=$(grep -nE '^[A-Za-z_][A-Za-z0-9_]*=[^#]*[[:space:]]#' "$f" | cut -d: -f1 | tr '\n' ' ')
[ -n "$inline" ] && fix "komentar di belakang nilai (baris: $inline); pindahkan ke baris sendiri"

# --- read values (last assignment wins, like Docker)
get() { grep -E "^$1=" "$f" | tail -n1 | cut -d= -f2- | tr -d '\r'; }

need() { [ -n "$(get "$1")" ] && ok "$1" || fix "$1 masih kosong"; }

[ "$(get APP_ENV)" = "production" ] && ok "APP_ENV=production" || fix "APP_ENV harus production"

dom="$(get DOMAIN)"
if [ -z "$dom" ] || [ "$dom" = "localhost" ]; then fix "DOMAIN belum diisi"; else ok "DOMAIN ($dom)"; fi

pw="$(get POSTGRES_PASSWORD)"
if [ -z "$pw" ]; then fix "POSTGRES_PASSWORD masih kosong (buat: openssl rand -hex 24)"
elif [ "${#pw}" -lt 16 ]; then fix "POSTGRES_PASSWORD terlalu pendek (minimal 16 karakter)"
elif [[ ! "$pw" =~ ^[A-Za-z0-9]+$ ]]; then fix "POSTGRES_PASSWORD hanya boleh huruf dan angka (simbol merusak alamat database)"
else ok "POSTGRES_PASSWORD"; fi

key="$(get ANTHROPIC_API_KEY)"
if [ -z "$key" ]; then fix "ANTHROPIC_API_KEY masih kosong"
elif [[ "$key" != sk-ant-* ]]; then warn "ANTHROPIC_API_KEY tidak diawali sk-ant-, pastikan benar"
else ok "ANTHROPIC_API_KEY"; fi

b="$(get AI_DAILY_BUDGET_USD)"
if [[ "$b" =~ ^[0-9]+(\.[0-9]+)?$ ]] && [ "$(awk -v x="$b" 'BEGIN{print (x>0)}')" = 1 ]; then ok "AI_DAILY_BUDGET_USD ($b USD/hari)"
else fix "AI_DAILY_BUDGET_USD harus lebih dari 0 selama testing"; fi

site="$(get TURNSTILE_SITE_KEY)"; sec="$(get TURNSTILE_SECRET_KEY)"
if [ -z "$site" ] || [ -z "$sec" ]; then fix "TURNSTILE_SITE_KEY dan TURNSTILE_SECRET_KEY harus diisi"
elif [[ "$site" =~ ^[123]x0{10,} ]] || [[ "$sec" =~ ^[123]x0{10,} ]]; then fix "Turnstile memakai kunci uji; produksi menolaknya, pakai kunci widget asli"
else ok "Turnstile"; fi
case "$(get TURNSTILE_HOSTNAMES)" in
  *"$dom"*) ok "TURNSTILE_HOSTNAMES berisi domain" ;;
  *) fix "TURNSTILE_HOSTNAMES harus berisi $dom" ;;
esac

ao="$(get ALLOWED_ORIGINS)"
if [[ "$ao" != https://* ]] || [[ "$ao" == *localhost* ]]; then fix "ALLOWED_ORIGINS harus https://$dom (tanpa localhost)"; else ok "ALLOWED_ORIGINS"; fi

acc="$(get R2_ACCOUNT_ID)"; bk="$(get R2_BUCKET)"; ak="$(get R2_ACCESS_KEY_ID)"; sk="$(get R2_SECRET_ACCESS_KEY)"
if [ -z "$ak$sk" ]; then warn "R2 tidak aktif (kunci kosong): hanya teks hasil ekstraksi yang disimpan, PDF asli tidak"
elif [ -z "$ak" ] || [ -z "$sk" ] || [ -z "$acc" ] || [ -z "$bk" ]; then fix "R2 setengah terisi: butuh R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY"
elif [[ ! "$acc" =~ ^[0-9a-f]{32}$ ]]; then fix "R2_ACCOUNT_ID bukan 32 karakter heksadesimal"
else ok "R2 (bucket $bk)"; fi

echo
if [ "$bad" = 0 ]; then echo "Siap dipindahkan ke VPS sebagai .env (lalu chmod 600)."; else echo "Masih ada yang perlu diperbaiki."; fi
exit "$bad"
