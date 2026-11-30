# Cloudflare di depan VPS

Cloudflare menjadi pintu depan aplikasi: menyerap serangan DDoS, memblokir bot dan pemindai, lalu meneruskan pengunjung yang wajar ke VPS lewat **Cloudflare Tunnel**. VPS tidak membuka port 80/443 sama sekali, jadi penyerang tidak bisa melewati Cloudflare dengan menembak IP server langsung.

```
Pengunjung ──HTTPS──> Cloudflare (DDoS, WAF, rate limit, bot)
                          │  tunnel keluar dari VPS (port 7844)
                          ▼
                    cloudflared ──> Caddy :80 ──/api──> FastAPI ──> PostgreSQL, Redis
                                     └── web app React
```

Semua langkah di bawah memakai paket **Free**. Yang butuh paket berbayar ditandai.

Lapisan perlindungan aplikasi sendiri (tetap jalan walau Cloudflare dimatikan):
- **Rate limit di Redis**, per browser dan per alamat IP (lihat `RATE_*` di `.env.example`). Batas per IP sengaja beberapa kali lebih longgar (`RATE_IP_FACTOR`) karena satu kelas di Wi-Fi kampus atau satu operator seluler berbagi satu alamat.
- **IP pengunjung yang asli.** Caddy membaca `CF-Connecting-IP` hanya dari cloudflared (satu-satunya yang bisa menjangkau Caddy dalam mode tunnel) dan mengganti `X-Forwarded-For` dengan satu alamat itu, jadi header palsu dari pengunjung tidak bisa dipakai untuk mengakali rate limit.
- **Header keamanan** di Caddy (`deploy/app.caddy`): HSTS, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, dan batas unggahan 21 MB sebelum request sampai ke Python.

## 1. Domain dan SSL
1. Tambahkan domain ke Cloudflare (*Add a domain*) dan ganti nameserver di registrar sesuai petunjuk.
2. **SSL/TLS → Overview:** pilih **Full (strict)**. **SSL/TLS → Edge Certificates:** nyalakan **Always Use HTTPS**.
3. Jangan nyalakan HSTS di Cloudflare; Caddy sudah mengirimnya. Jangan centang *preload*.

## 2. Tunnel (kunci origin)
1. **Networking → Tunnels → Create a tunnel**, tipe *Cloudflared*, beri nama `ajarin-aku`. Salin **token**-nya (berupa teks panjang). Token ini setara kata sandi: simpan hanya di `.env.tunnel` di VPS.
2. Di tunnel itu, tambahkan **Published application route**: hostname `app.domainmu.id`, service `http://web:80`.
3. Pastikan di **DNS** ada record `app` bertipe CNAME ke `<id-tunnel>.cfargotunnel.com` dengan awan oranye (*Proxied*). Kalau belum ada, buat manual.
4. Di VPS, jalankan `bash scripts/setup-env.sh` dan jawab "Y" untuk Cloudflare Tunnel: token disimpan di berkas
   **terpisah** `.env.tunnel` (bukan di `.env`, karena `.env` diteruskan ke container API, token tidak boleh ikut) dan
   `COMPOSE_FILE` di `.env` diaktifkan. Cara manual:
   ```bash
   umask 077 && printf 'TUNNEL_TOKEN=%s\n' '<token dari langkah 1>' > .env.tunnel
   echo 'COMPOSE_FILE=docker-compose.yml:docker-compose.cloudflare.yml' >> .env
   ```
   lalu jalankan `bash scripts/deploy-vps.sh` seperti biasa. Butuh Docker Compose 2.24 atau lebih baru (`docker compose version`).
5. Cek: `docker compose ps` menunjukkan `cloudflared` berjalan dan kolom PORTS milik `web` kosong. Buka `https://app.domainmu.id`.
6. Tutup port web di firewall VPS, sisakan SSH saja:
   ```bash
   sudo ufw delete allow 80,443/tcp && sudo ufw delete allow 443/udp
   ```
   Hapus juga record DNS lama yang menunjuk IP VPS (tipe A). IP lama sempat tercatat publik; kalau ingin benar-benar tersembunyi, minta IP baru ke penyedia VPS.

> Jangan pakai awan oranye ke IP VPS **tanpa** tunnel. Dalam mode itu Caddy hanya melihat IP Cloudflare, sehingga semua mahasiswa berbagi satu kuota rate limit.

## 3. Aturan WAF (Security → Security rules → Custom rules)
Paket Free mendapat 5 aturan. Untuk `/api`, pakai **Block**, bukan Challenge: permintaan latar belakang dari web app tidak bisa menampilkan tantangan.

| Nama | Ekspresi | Aksi |
| --- | --- | --- |
| Pemindai | `(http.request.uri.path contains "/.env") or (http.request.uri.path contains "/.git") or (http.request.uri.path contains "/wp-") or (http.request.uri.path contains "xmlrpc.php")` | Block |
| Bot terverifikasi ke API | `(cf.client.bot and starts_with(http.request.uri.path, "/api/"))` | Block |
| API hanya dari web app | `(http.request.method eq "POST" and starts_with(http.request.uri.path, "/api/") and not any(http.request.headers["origin"][*] eq "https://app.domainmu.id"))` | Block |
| Darurat: luar Indonesia | `(ip.src.country ne "ID" and not starts_with(http.request.uri.path, "/api/"))` | Managed Challenge, **biarkan nonaktif**; nyalakan hanya saat diserang |

Aturan ketiga hanya polisi tidur (header `Origin` bisa dipalsukan skrip), tapi menyaring banyak bot murahan. Kalau editor menolak salah satu field di paket Free, lewati aturan itu.

## 4. Rate limiting di tepi (Security rules → Rate limiting rules)
Paket Free mendapat 1 aturan, cocokkan path saja, periode 10 detik.

- Ekspresi: `ends_with(http.request.uri.path, "/sessions") or ends_with(http.request.uri.path, "/turns") or ends_with(http.request.uri.path, "/material") or ends_with(http.request.uri.path, "/remap") or ends_with(http.request.uri.path, "/reviews")`
- Hitung per IP, **30 permintaan per 10 detik**, aksi Block 10 detik.

Sengaja longgar: ini rem untuk banjir, bukan kuota. Kuota sebenarnya tetap di Redis aplikasi.

## 5. Bot dan serangan
- **DDoS:** perlindungan L3–L7 otomatis dan tanpa batas di semua paket. Tidak ada yang perlu dinyalakan. Cek di **Security → Settings** bahwa *Cloudflare Managed Free Ruleset* aktif.
- **Bot Fight Mode** (Security → Settings → Bot traffic): boleh dinyalakan. Catatan: di paket Free tidak bisa dikecualikan per path, dan kadang menantang permintaan API. Web app sudah menangani itu dengan pesan "muat ulang halaman". Pantau **Security → Analytics → Events** (filter *Bot Fight Mode*) beberapa hari pertama; kalau ada mahasiswa asli yang tertahan di `/api`, matikan. Skrip deteksinya disisipkan inline dan diblokir CSP kita; akibatnya hanya pesan di konsol, tidak memblokir pengunjung.
- **Under Attack Mode:** biarkan mati. Saat diserang di lapisan web, nyalakan lewat **Rules → Configuration Rules** (Free: 10 aturan) dengan ekspresi `not starts_with(http.request.uri.path, "/api/")` → Security Level: *I'm Under Attack*. Jangan untuk `/api`, karena permintaan latar belakang tidak bisa menjawab tantangannya.

## 6. Turnstile (anti-bot di aksi mahal)
Sebelum memulai sesi mengajar, "Bobo lupa", mengunggah atau memetakan ulang materi, dan membuat proyek, web app menjalankan widget Turnstile (biasanya tak terlihat) dan API memeriksa tokennya ke Cloudflare. Giliran mengajar tidak memakai Turnstile; itu dijaga rate limit.

1. **Turnstile → Add widget.** Nama `ajarin-aku`, hostname `app.domainmu.id`, mode **Managed**. Jangan tambahkan `localhost` ke widget produksi.
2. Salin **Site key** dan **Secret key** ke `.env` di VPS:
   ```
   TURNSTILE_SITE_KEY=0x4AAAA...
   TURNSTILE_SECRET_KEY=0x4AAAA...
   TURNSTILE_HOSTNAMES=app.domainmu.id
   ```
   Site key boleh terlihat publik (dikirim ke browser lewat `/api/config`); secret key tidak.
3. Deploy ulang. `https://app.domainmu.id/api/health` harus menunjukkan `"turnstile": true`.

Untuk pengembangan dan uji otomatis pakai kunci uji Cloudflare (berlaku di `localhost`): site key `1x00000000000000000000AA` dan secret `1x0000000000000000000000000000000AA` selalu lolos; `2x00000000000000000000AB` dan `2x0000000000000000000000000000000AA` selalu gagal. Kosongkan `TURNSTILE_HOSTNAMES` dengan kunci uji. Dengan `APP_ENV=production`, API menolak start kalau secret yang dipasang adalah kunci uji, kalau Turnstile kosong (kecuali `TURNSTILE_OPTIONAL=1`, artinya kamu menerima risikonya untuk sementara), kalau `TURNSTILE_HOSTNAMES` kosong, atau kalau `ALLOWED_ORIGINS` masih berisi localhost. Isi `ALLOWED_ORIGINS=https://app.domainmu.id`.

Yang terjadi kalau gagal: token kosong atau ditolak → API menjawab 403 dan web app meminta pemeriksaan ulang sekali; Cloudflare tidak bisa dihubungi → 503 "coba lagi sebentar lagi" (API tidak memberi jalan gratis). Token hanya berlaku sekali dan 5 menit; API juga mencatat token yang sudah dipakai di Redis.

## 7. R2: simpan PDF asli (opsional)
Tanpa R2, aplikasi hanya menyimpan teks hasil ekstraksi. Dengan R2, PDF asli disimpan di bucket privat dan tombol **Buka PDF asli** muncul di halaman bab. Tautannya dibuat API setelah memastikan bab itu milik si pengguna dan hanya berlaku 5 menit. File ikut terhapus saat materi diganti, atau saat bab/proyeknya dihapus.

1. **R2 → Create bucket**, nama misalnya `ajarin-materi`, lokasi *Automatic* atau Asia-Pasifik. Biarkan privat: jangan nyalakan *Public Development URL* (r2.dev) dan jangan pasang custom domain.
2. **R2 → Manage API tokens → Create API token**: izin **Object Read & Write**, hanya untuk bucket `ajarin-materi`. Salin *Access Key ID* dan *Secret Access Key* (hanya tampil sekali). Account ID ada di halaman R2.
3. Isi di `.env` VPS:
   ```
   R2_ACCOUNT_ID=<account id>
   R2_BUCKET=ajarin-materi
   R2_ACCESS_KEY_ID=...
   R2_SECRET_ACCESS_KEY=...
   ```
4. Deploy ulang. `/api/health` harus menunjukkan `"files": true`. Dengan `APP_ENV=production`, API menolak start kalau keempatnya hanya terisi sebagian.

CORS tidak perlu: browser hanya membuka tautan di tab baru. Gratis sampai 10 GB-bulan dan 1 juta operasi tulis per bulan; egress gratis. Kalau unggahan PDF ke R2 gagal, pemetaan tetap jalan (petanya hanya butuh teks) dan peringatan masuk log API.

## 8. Cek setelah selesai
- `curl -sI https://app.domainmu.id` menampilkan `server: cloudflare` dan header `content-security-policy`.
- `curl -m 5 http://<IP-VPS>` gagal (port tertutup).
- Mulai satu sesi di web app; di **Security → Analytics** permintaan itu tercatat lewat Cloudflare.
- `docker compose logs web`: field `client_ip` berisi IP pengunjung asli, bukan IP Cloudflare atau 172.x.

## Butuh paket berbayar
- Pengecualian Bot Fight Mode per path dan *Super Bot Fight Mode*: **Pro**.
- Rate limiting dengan periode sampai 1 menit dan blokir sampai 1 jam: **Pro** (2 aturan).
- Rate limiting per metode HTTP, per User-Agent, atau berdasarkan kode respons (misalnya OTP gagal berulang): **Business**.
- Ekspresi regex di aturan WAF: **Business**.

Sumber: dokumentasi Cloudflare tentang [DDoS](https://developers.cloudflare.com/ddos-protection/), [Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/), [melindungi origin](https://developers.cloudflare.com/fundamentals/security/protect-your-origin-server/), [custom rules](https://developers.cloudflare.com/waf/custom-rules/), [rate limiting rules](https://developers.cloudflare.com/waf/rate-limiting-rules/), [Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/), [JavaScript detections](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/javascript-detections/), [Under Attack](https://developers.cloudflare.com/fundamentals/reference/under-attack-mode/), [IP pengunjung](https://developers.cloudflare.com/support/troubleshooting/restoring-visitor-ips/restoring-original-visitor-ips/), [validasi Turnstile](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/), [kunci uji Turnstile](https://developers.cloudflare.com/turnstile/troubleshooting/testing/), [R2 dengan boto3](https://developers.cloudflare.com/r2/examples/aws/boto3/), [presigned URL R2](https://developers.cloudflare.com/r2/api/s3/presigned-urls/), [token R2](https://developers.cloudflare.com/r2/api/tokens/), [harga R2](https://developers.cloudflare.com/r2/pricing/).
