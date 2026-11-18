# Ajarin Aku di VPS yang sudah punya Nginx

Pakai ini kalau port 80/443 sudah dipegang Nginx untuk situs lain. Docker tidak membuka port publik sama sekali.

```
Pengunjung ──443──> Nginx (host, HTTPS via certbot) ──127.0.0.1:8081──> Caddy ──/api──> API ──> PostgreSQL + Redis
```

1. `.env` (lihat `deploy/vps.env.example`) ditambah satu baris: `COMPOSE_FILE=docker-compose.yml:docker-compose.nginx.yml`
2. `docker compose up -d --build` (perintah docker di VPS ini perlu `sudo` kalau akun belum masuk grup docker).
3. Pasang `deploy/nginx-ajarinaku.conf` sebagai vhost baru, `nginx -t`, reload, lalu `certbot --nginx -d <domain>`.
4. Cek: `curl -s https://<domain>/api/health`. Halaman depan (landing) di `/`, aplikasi di `/app/`.

Yang membuat ini aman:
- Port 8081 hanya terikat ke 127.0.0.1, jadi tidak bisa dijangkau langsung dari internet.
- Nginx menimpa `X-Forwarded-For` dengan alamat pengunjung asli; Caddy hanya mempercayai header itu dari alamat privat.
- Mengubah Nginx: hanya MENAMBAH satu file vhost. Jangan mengedit vhost lain. Selalu `nginx -t` sebelum reload.
