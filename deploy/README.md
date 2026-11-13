# Deploy ke VPS

Satu VPS menjalankan semuanya lewat Docker Compose: Caddy (HTTPS dan web app), API FastAPI, PostgreSQL, dan Redis. Landing page tetap di Vercel. Bobo bisa memakai model lokal di laptop lewat Tailscale (lihat "Model AI" di README utama).

```
Internet ──443──> Caddy ──/api──> API (FastAPI) ──> PostgreSQL
                    │                   ├────────> Redis
                    └── web app React   └── Tailscale ──> Ollama di laptop (Bobo)
                                         └── HTTPS ─────> Claude API (Evaluator, cadangan Bobo)
```

Port yang terbuka ke internet hanya 22 (SSH), 80, dan 443. PostgreSQL, Redis, dan API tidak pernah dibuka keluar.

## Kebutuhan
- VPS Ubuntu 24.04 (atau Debian 12), minimal 2 GB RAM dan 20 GB disk, lokasi Indonesia atau Singapura.
- Domain atau subdomain, misalnya `app.domainmu.id`, dengan record A mengarah ke IP VPS.
- Kunci Claude API (boleh menyusul; tanpa kunci aplikasi jalan dalam mode offline, kecuali `APP_ENV=production`).

## 1. Amankan server (sekali)
Sebagai root, buat user deploy dan matikan login password:

```bash
adduser deploy && usermod -aG sudo deploy
mkdir -p /home/deploy/.ssh && cp ~/.ssh/authorized_keys /home/deploy/.ssh/ && chown -R deploy: /home/deploy/.ssh
sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/; s/^#\?PermitRootLogin .*/PermitRootLogin no/' /etc/ssh/sshd_config
systemctl restart ssh
apt update && apt install -y ufw unattended-upgrades
ufw allow OpenSSH && ufw allow 80,443/tcp && ufw allow 443/udp && ufw enable
```

Pastikan login SSH dengan key sebagai `deploy` berhasil di terminal lain sebelum menutup sesi root.

## 2. Pasang Docker dan Tailscale
Sebagai `deploy`:

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker deploy   # logout lalu login lagi
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up                # login dengan akun Tailscale yang sama dengan laptop
```

Catatan: Docker membuka port lewat iptables-nya sendiri, di luar aturan ufw. Karena itu `docker-compose.yml` hanya mem-publish port 80 dan 443.

## 3. Ambil kode dan isi `.env`
Repo privat: buat *deploy key* read-only di GitHub (*Settings → Deploy keys*) dari `ssh-keygen` di VPS, lalu:

```bash
sudo mkdir -p /opt/ajarin-aku && sudo chown deploy: /opt/ajarin-aku
git clone git@github.com:HisyamAlammar/ajarin-aku.git /opt/ajarin-aku
cd /opt/ajarin-aku
git switch main                  # atau dev untuk server percobaan
cp .env.example .env && chmod 600 .env
nano .env
```

Isi minimal di `.env`:

| Variabel | Isi |
| --- | --- |
| `APP_ENV` | `production` |
| `DOMAIN` | `app.domainmu.id` |
| `POSTGRES_PASSWORD` | acak dan panjang: `openssl rand -base64 32` |
| `ANTHROPIC_API_KEY` | kunci produksi, dengan batas pengeluaran bulanan di console Claude |
| `LOCAL_BASE_URL` | `http://<ip-tailscale-laptop>:11434/v1`, kalau Bobo pakai laptop |
| `ALLOWED_ORIGINS` | `https://app.domainmu.id` |

`DATABASE_URL`, `REDIS_URL`, dan `STORE` diisi otomatis oleh `docker-compose.yml`.

## 4. Jalankan

```bash
bash scripts/deploy-vps.sh
curl -s https://app.domainmu.id/api/health
```

`/api/health` harus menunjukkan `"db": true`, `"redis": true`, dan provider tiap agen. Caddy mengambil sertifikat HTTPS sendiri saat request pertama ke domain.

Update berikutnya cukup `bash scripts/deploy-vps.sh` (menarik commit terbaru, build ulang, menunggu API sehat). Migrasi database berjalan otomatis saat API start.

Sebelum dibuka untuk umum, pasang Cloudflare di depan VPS (DDoS, WAF, anti-bot Turnstile) lewat Cloudflare Tunnel. Setelah itu port 80/443 bisa ditutup. Langkah-langkahnya: [CLOUDFLARE.md](CLOUDFLARE.md).

## 5. Backup harian

```bash
crontab -e
15 3 * * * cd /opt/ajarin-aku && bash scripts/backup-db.sh >> backups/backup.log 2>&1
```

Backup di disk yang sama tidak selamat kalau VPS rusak. Pasang `rclone` ke penyimpanan lain (misalnya Cloudflare R2 atau Google Drive), lalu tambahkan `RCLONE_REMOTE=nama-remote:folder` di depan perintah cron. Uji restore minimal sekali:

```bash
docker compose exec -T db pg_restore -U ajarin -d ajarin --clean --if-exists < backups/<file>.dump
```

## Perintah sehari-hari

```bash
docker compose ps                    # status
docker compose logs -f api           # log API
docker compose exec db psql -U ajarin ajarin   # buka database
docker compose restart api
```
