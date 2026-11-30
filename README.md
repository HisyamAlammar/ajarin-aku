# Ajarin Aku: you teach the AI

<p align="center"><img src="docs/img/cover.jpg" width="260" alt="Ajarin Aku cover: Bobo the AI classmate"></p>

**Team Solo Belum Tidur · STACK 2026 by GDGoC ITB · Case 1: Smarter Campus and Learning**

Slides and chatbots can make students *feel* ready for an exam. Ajarin Aku flips the roles: the student explains a topic to **Bobo**, an AI classmate that knows nothing and holds one planted misconception. A **separate AI evaluator** grades each concept against a rubric and quotes the exact words it judged. The student then answers one question **without AI** and gets a report that compares their confidence with their result and lists what to reread, by page.

- **Live app:** https://ajarinaku.alammarrr.web.id/app/ (guest mode, no account needed; the landing page is at `/`)
- **Built:** web app (React 19 + FastAPI), deployed on one VPS with Docker Compose
- **Language:** the app interface and the student's explanations are in Indonesian; this README and the submission are in English

> **About this commit.** `main` now holds a snapshot of the code deployed on 30 November 2026 (team commit `9adc509`, built on a local branch that had not been pushed yet). Earlier history (13–18 November) is on the `dev` and `feat/*` branches; the local 29–30 November history will be pushed after the semifinal deadline.

## How it works

<img src="docs/img/user-journey.png" alt="User journey: prepare, guess, teach Bobo, work alone, review, come back" width="100%">

1. **Prepare.** Try the built-in Binary Search demo, or upload your own chapter (PDF or pasted text). An extractor proposes a concept map with quotes and pages; the student checks and approves it.
2. **Guess.** Rate your confidence (1 to 7) before teaching.
3. **Teach Bobo.** Explain in your own words. Bobo replies like a confused classmate; the evaluator marks each concept and shows the quoted evidence. Correcting Bobo's wrong belief requires a reason, not just "you're wrong".
4. **Work alone.** One multiple-choice question while Bobo sleeps.
5. **Review.** Score, confidence gap, quoted words, and a pre-exam reread plan with page references.
6. **Come back.** Mastered chapters schedule reminders (2, 7, 21, 60 days) where you re-teach Bobo from memory.

<img src="docs/img/screens.png" alt="App screens: confidence guess, teaching, solo question, report" width="100%">

*Screens recorded on 30 November from a local run of commit 9adc509 in offline rule-based mode (badge "Mode offline" visible). The live site grades with AI.*

## Architecture

<img src="docs/img/architecture.png" alt="Deployed architecture: Nginx, Caddy, FastAPI, PostgreSQL, Redis, Claude via Command Code, Turnstile, Cloudflare R2" width="100%">

- **Frontend:** React 19 + Vite (`frontend/`), served by Caddy behind Nginx (HTTPS).
- **Backend:** FastAPI on Python 3.12 (`backend/app/`). A teaching turn claims the session (versioned save), calls the **evaluator** (material + rubric) and **Bobo** (only its current beliefs) in parallel, checks that evidence quotes really appear in the student's text, then updates state.
- **Models:** Claude Haiku 5.5 (Bobo) and Claude Sonnet 5.5 (evaluator, extractor), reached through the Command Code Provider API (Anthropic-compatible). `ANTHROPIC_JSON_MODE=both` puts the JSON schema in the prompt and retries once if a reply does not match. Without a key, or once the daily AI budget is used, the app falls back to a clearly labelled rule-based mode.
- **Data:** PostgreSQL 17 (projects, maps, sessions), Redis 7 (rate limits, AI budget), Cloudflare R2 (private PDF storage), Cloudflare Turnstile (bot checks).

## Status on 30 November 2026

| Built and online | Not yet |
| --- | --- |
| Teaching Bobo (text or browser voice input) | Grading accuracy measured against human raters |
| AI grading per concept with quoted evidence | Learning-gain study |
| Solo question, score report, readiness panel, pre-exam plan | Trial with students outside the team |
| Chapter upload (PDF/text) with an editable concept map | Privacy controls (data deletion/expiry) and Google sign-in |
| Spaced reminders for mastered chapters | English interface |

**Evaluation so far (honest numbers):**
- Backend test suite: 101 tests pass (`backend/tests`, PostgreSQL + Redis).
- Offline eval runner (`python -m evals.run_evals`): 10/11 cases; the remaining case is a known limit of the rule-based grader.
- Real-model eval on the live server, 30 November (two runs, same cases): 8/11 and 10/11. All evaluator cases passed in both runs; the failures were Bobo mentioning untaught terms (4/11 and 1/11 turns). Reducing these leaks is planned work.

## Run it locally

```bash
cp .env.example .env            # AI keys are optional; without them the app runs in offline mode
docker compose -f docker-compose.dev.yml up -d   # PostgreSQL + Redis
cd backend && pip install -r requirements-dev.txt && uvicorn app.main:app --reload
cd frontend && npm ci && npm run dev
```

Tests: `cd backend && python -m pytest -q` · `python -m evals.run_evals` · `cd frontend && npm test`. More detail in the developer guide below (Bahasa Indonesia).

## AI assistance (disclosure)

As required by the STACK 2026 handbook, material AI assistance is disclosed here and in [`docs/AI_USAGE.md`](docs/AI_USAGE.md):

- **Claude (Anthropic)** wrote most of the code (repository commits co-authored with Claude), the evaluation cases, patches and automated QA, the proposal drafting and research notes, and the semifinal video (script, automated screen capture of the app, Bobo animation from the app's own 3D model, editing and subtitles). The team leader reviewed and tested the 13–18 November work and directed and deployed the 29–30 November changes, which have no documented human review yet. The narration voice is the team's own.
- **Claude Code agent on the team's server (30 November):** deployment, backups, model-gateway migration and live evaluation runs.
- **OpenAI Codex with review agents (30 November):** reviewed code, plans and the handbook; ran two test modules and the offline evaluation; edited a video preview with generated graphics and a synthetic Microsoft Zira voice; recorded the offline-mode app screens used in the proposal.
- **Antigravity agent (Gemini), used by Devian:** condensed, checked and built an earlier proposal draft, including diagrams and video material.
- **In the product:** Claude models (via Command Code) power Bobo, the evaluator and the material extractor. Student explanations are sent to the model provider only while AI mode is on.

Third-party resources: React, FastAPI, three.js and other open-source packages listed in `frontend/package.json` and `backend/requirements.txt`; fonts Bricolage Grotesque, Plus Jakarta Sans and JetBrains Mono (SIL Open Font License). Problem evidence cited in the proposal: Bastani et al., *PNAS* 2025.

## Team

- **Abyan Hisyam Al'ammar** (Team Leader, backend and AI)
- **Nafiza Mahadri Widyatamaka**
- **Devian Wahyu Nugroho**
- **Marcella Inova Sica Riaji**

Universitas Amikom Yogyakarta · Universitas Gadjah Mada · Universitas Negeri Yogyakarta

---

# Developer guide (Bahasa Indonesia)

### Apa yang ada di mana

Laptop hanya menyimpan kode sumber. Lingkungan kerja ada di Codespaces, dan aplikasi berjalan di VPS.

| Bagian | Tempat | Biaya |
| --- | --- | --- |
| Kode sumber | GitHub (repo privat) | Gratis |
| Lingkungan kerja: Python, Node, Docker, server dev | GitHub Codespaces (VS Code di browser) | Kuota gratis bulanan akun pribadi GitHub |
| Web app, API, PostgreSQL, Redis | Satu VPS dengan Docker Compose ([panduan](deploy/README.md)) | Sewa VPS bulanan |
| Evaluator dan Ekstraktor | Claude API (`claude-sonnet-5-5`) | Bayar per token; pakai prompt caching |
| Bobo | Model lokal (Qwen/Gemma lewat Ollama) di laptop tim, cadangan Claude (`claude-haiku-5-5`) | Model lokal gratis |
| Landing page | Vercel atau Firebase Hosting (statis, folder `landing/`) | Gratis |

Jangan menjalankan `npm install` atau membuat virtualenv di laptop. Semua itu dikerjakan di Codespaces.

### Arsitektur

```
Browser ──HTTPS──> Caddy di VPS (web app React + Vite, Bobo 3D dengan three.js)
                     │  /api/*
                     ▼
                   FastAPI
                     ├─ Orchestrator ── Bobo (model lokal di laptop, cadangan Claude) ┐ berjalan paralel
                     │                └─ Evaluator (Claude)                            ┘ dengan structured output
                     ├─ Pemeta materi (Claude): PDF/teks → konsep, kutipan, miskonsepsi, soal uji (background job)
                     ├─ PostgreSQL: projects → chapters → map_versions, sessions (state berversi), turns (log tiap giliran)
                     └─ Redis: rate limit per IP
```

Aturan penting di `backend/app/orchestrator.py`:
- Bobo tidak pernah menerima materi kuliah, rubrik, atau definisi yang benar. Bobo hanya tahu kutipan penjelasan mahasiswa yang sudah dinilai.
- Status pengetahuan Bobo hanya berubah lewat putusan Evaluator (`apply_evaluation`).
- Kutipan bukti dari Evaluator dibuang kalau tidak benar-benar ada di teks mahasiswa.
- Setiap penyimpanan membawa nomor versi. Dua permintaan bersamaan tidak bisa saling menimpa state.
- Tanpa API key apa pun, backend berjalan dalam **mode offline**: Bobo dan Evaluator memakai aturan sederhana. Mode ini hanya untuk membangun UI; jangan dipresentasikan sebagai AI.

### Mulai kerja (sekali saja)

#### 1. Repo GitHub
Kode ada di repo privat `HisyamAlammar/ajarin-aku`. Pemilik repo mengundang anggota tim lewat *Settings → Collaborators → Add people*. Setelah menerima undangan, kerjakan semuanya di Codespace (langkah 5), bukan di laptop.

#### 2. Database (boleh menyusul)
Tanpa database, data disimpan di memori dan hilang saat server restart; cukup untuk mengerjakan UI. Untuk PostgreSQL dan Redis sungguhan, jalankan `bash scripts/dev-services.sh` di Codespace (Docker sudah terpasang di sana).

#### 3. Model AI (boleh menyusul)
Semua kunci boleh diisi belakangan; tanpa kunci aplikasi jalan dalam mode offline. Cara memilih model ada di bagian [Model AI](#model-ai). Jangan pernah menaruh API key di kode atau di chat.

#### 4. Isi secrets Codespaces
Di repo GitHub: *Settings → Secrets and variables → Codespaces → New repository secret*:

| Nama | Isi |
| --- | --- |
| `ANTHROPIC_API_KEY` | Kunci **dev** Claude berlimit kecil (bukan kunci produksi) |
| `LOCAL_BASE_URL` | Alamat Ollama di laptop lewat Tailscale, kalau ada |

Semua secret boleh kosong.

#### 5. Buka Codespace
Di repo, pilih branch `dev`, lalu *Code → Codespaces → Create codespace on dev*. Tunggu instalasi otomatis selesai (beberapa menit pertama kali). Lalu di terminal Codespace:

```bash
bash scripts/dev-services.sh   # opsional: PostgreSQL + Redis di Docker
source ~/.ajarin-aku-env
bash scripts/dev.sh
```

Codespace akan membuka web app di port 5173. Lencana di kanan atas menunjukkan model yang dipakai Evaluator, atau "Mode offline".

Kalau secrets belum diisi, aplikasi tetap jalan dengan mode offline dan penyimpanan sementara.

### Model AI

Tiap agen (Bobo, Evaluator, Ekstraktor) punya provider sendiri, dipilih lewat env tanpa mengubah kode. Kalau tidak diatur, pilihannya otomatis:

| Yang diisi di `.env` | Bobo | Evaluator dan Ekstraktor |
| --- | --- | --- |
| Tidak ada kunci | mode offline | mode offline |
| `ANTHROPIC_API_KEY` | Claude Haiku | Claude Sonnet |
| `ANTHROPIC_API_KEY` + `LOCAL_BASE_URL` | model lokal, cadangan Claude Haiku | Claude Sonnet |
| Hanya `GEMINI_API_KEY` | Gemini | Gemini |

Pilihan manual: `BOBO_PROVIDER`, `EVALUATOR_PROVIDER`, `EXTRACTOR_PROVIDER` (`anthropic`, `local`, `openai`, `gemini`, `offline`), ditambah `*_MODEL`, `*_FALLBACK`, `*_TIMEOUT`, dan `*_EFFORT` (khusus Claude). Daftar lengkapnya di `.env.example`. Dengan `APP_ENV=production`, kunci yang kurang membuat backend gagal start, bukan diam-diam offline.

**Model lokal di laptop (untuk Bobo)**
1. Pasang [Ollama](https://ollama.com), lalu `ollama pull qwen3:8b` (atau `gemma3:4b`). RTX 4060 Laptop (8 GB VRAM) muat model kelas 4–8B dengan kuantisasi Q4.
2. Pasang Tailscale di laptop dan VPS. Jalankan Ollama dengan `OLLAMA_HOST=<ip-tailscale-laptop>:11434` supaya ia hanya mendengarkan di jaringan Tailscale. **Jangan buka port 11434** di router atau firewall.
3. Di `.env` VPS: `LOCAL_BASE_URL=http://<ip-tailscale-laptop>:11434/v1`.
4. Laptop dicolok, tidak sleep. Kalau laptop tidak menjawab dalam 12 detik, Bobo otomatis memakai Claude.

Setiap giliran menyimpan provider yang dipakai, jumlah token (`usage`, termasuk token dari prompt cache), dan biayanya dalam USD di log giliran.

**Batas biaya harian.** `AI_DAILY_BUDGET_USD` (misalnya `2`) membatasi belanja AI per hari (WIB). Biaya tiap panggilan dihitung dari token dan harga di `backend/app/budget.py`, dijumlahkan di Redis. Kalau batasnya tercapai, model berbayar dimatikan sampai tengah malam: Bobo dan Evaluator memakai mode offline, materi baru dipetakan tanpa AI, dan tombol status di aplikasi menunjukkan "Mode hemat". Model lokal tetap jalan karena gratis. `/api/health` menunjukkan `ai_budget`: `off`, `ok`, atau `exhausted`. Tetap pasang spend limit di console penyedia, karena panggilan yang sedang berjalan saat batas tercapai bisa melewatinya beberapa sen.

### Tes dan eval

```bash
cd backend
python -m pytest -q          # tanpa internet dan tanpa API key
## tes PostgreSQL dan Redis ikut jalan kalau ini diisi (CI selalu menjalankannya):
TEST_DATABASE_URL=postgresql://ajarin:ajarin-dev@127.0.0.1:5432/ajarin TEST_REDIS_URL=redis://127.0.0.1:6379/15 python -m pytest -q
python -m evals.run_evals    # kasus "apakah Bobo bocor?" dengan provider dari .env
```

Bandingkan model dengan opsi `--bobo` dan `--evaluator`, misalnya `--bobo local:gemma3:4b` atau `--evaluator anthropic:claude-opus-5-5`. Saat dibandingkan, fallback dimatikan supaya tiap model diukur sendiri. Angka **tingkat bocor** dan total token di akhir adalah bukti teknis untuk proposal. Tambahkan kasus baru di `backend/evals/cases.json`.

### Deploy ke cloud

#### Landing page (bisa sekarang)
`landing/` berisi HTML statis yang sudah jadi, jadi hosting tidak perlu build step dan tidak butuh billing. File di `landing/` dihasilkan dari `landing-src/` (lihat di bawah); jangan edit `landing/` langsung.

**Cara manual, sekali jalan.** Buka **Google Cloud Shell** (ikon terminal di kanan atas console.cloud.google.com):

```bash
git clone https://github.com/HisyamAlammar/ajarin-aku.git && cd ajarin-aku
firebase login --no-localhost                       # sekali saja
PROJECT_ID=ajarin-aku-12345 bash scripts/deploy-landing.sh             # situs utama
PROJECT_ID=ajarin-aku-12345 CHANNEL=dev bash scripts/deploy-landing.sh # link pratinjau 30 hari
```

Repo privat akan meminta login GitHub saat `git clone`; pakai personal access token sebagai password.

<a id="deploy-otomatis"></a>
**Deploy otomatis dari GitHub (disarankan).** Sekali atur, setiap push ke `main` atau `dev` langsung tayang:
1. Di console.firebase.google.com → project kalian → *Build → Hosting → Get started*. Klik saja sampai selesai; perintah yang ditampilkan tidak perlu dijalankan.
2. Di Cloud Shell, dari folder repo: `firebase init hosting:github`. Login GitHub saat diminta, pilih repo `HisyamAlammar/ajarin-aku`, lalu jawab **No** untuk "build script" dan **No** untuk "deploy ... when a PR is merged". Perintah ini membuat service account dan menyimpannya sebagai secret di repo, tanpa file kunci yang tertinggal. File workflow yang ia buat di Cloud Shell **jangan di-commit**; repo ini sudah punya `deploy-landing.yml`.
3. Di GitHub: *Settings → Secrets and variables → Actions*. Di tab *Secrets* akan ada secret baru bernama `FIREBASE_SERVICE_ACCOUNT_...`. Di tab *Variables*, buat dua variable:
   - `FIREBASE_PROJECT_ID` = Project ID
   - `FIREBASE_SA_SECRET` = nama secret tadi, persis
4. Buka tab *Actions* → *Deploy landing* → *Run workflow* di branch `main`, lalu sekali lagi di branch `dev`.

Sebelum `FIREBASE_PROJECT_ID` diisi, workflow deploy dilewati tanpa error. Link pratinjau `dev` bisa dilihat di Firebase console → *Hosting* → bagian *Preview channels*, atau di log workflow.

#### Aplikasi lengkap di VPS
Web app, API, PostgreSQL, dan Redis berjalan di satu VPS dengan Docker Compose. Panduan langkah demi langkah (mengamankan server, Docker, Tailscale, `.env`, HTTPS, backup) ada di [deploy/README.md](deploy/README.md). Untuk produksi, taruh Cloudflare di depannya (DDoS, WAF, anti-bot) lewat Cloudflare Tunnel: [deploy/CLOUDFLARE.md](deploy/CLOUDFLARE.md). Setelah setup, setiap update cukup:

```bash
bash scripts/deploy-vps.sh
```

CI membangun dan menyalakan stack yang sama di setiap push, lalu mengecek `/api/health` lewat Caddy, jadi kesalahan Docker ketahuan sebelum sampai ke VPS.

`scripts/deploy.sh` (Cloud Run + Firestore) adalah setup Google Cloud yang lama dan tidak dipakai lagi.

### Alur di aplikasi

| Layar | Isi |
| --- | --- |
| Rak proyek (`#/`) | Semua proyek, progres tiap bab dalam satu bilah, langkah berikutnya. Ada demo 5 menit tanpa unggah materi. |
| Proyek (`#/p/:id`) | Daftar bab berurutan dengan status (belum ada materi → peta perlu dicek → siap diajarkan → perlu diulang / dikuasai), saringan, urutan bisa diubah. |
| Bab, tab Materi | Unggah PDF atau tempel teks. Langkah pemetaan terlihat langsung (baca, petakan, cek kutipan, simpan). Teks yang terbaca bisa dibuka dan dicari. |
| Bab, tab Peta materi | Tiap konsep dengan penjelasan, kriteria yang dicek Evaluator, kata kunci, dan kutipan bernomor halaman (ditandai cocok/tidak cocok dengan materi). Pilih miskonsepsi yang dibawa Bobo, edit, setujui. Semua versi yang disetujui tersimpan dan bisa dipakai lagi. |
| Bab, tab Riwayat | Grafik skor per sesi, keyakinan vs hasil, versi peta yang dipakai. |
| Kelas (`#/sesi/:id`) | Dibuka dengan briefing misi. Keyakinan keliru Bobo tampil sebagai catatan tempel ("bos") yang baru patah kalau Evaluator bilang sudah diluruskan. Tiap konsep jadi gem di catatan Bobo (kosong, setengah, penuh, atau silang), skor konsep yang tampil sama dengan skor rapor, dan putusan per konsep bisa dibuka (kata-kata yang dinilai disorot di pesanmu). Ada awal kalimat ("Misalnya…", "Bedanya…") yang tidak pernah memberi jawaban. Mahasiswa bisa **bicara** ke Bobo lewat tombol mikrofon: pengenal suara bawaan browser (Chrome, Edge, Safari) mengubahnya jadi teks yang bisa dicek dan diedit sebelum dikirim, tanpa biaya API; audionya diproses layanan suara browser, Ajarin Aku hanya menerima teks. Ketikan atau ucapan yang belum terkirim tersimpan di browser kalau halaman tertutup. Lalu uji solo tanpa AI dan layar hasil yang membuka satu per satu: status bab, gem, bos, skor, dan tebakan vs hasil. Suara bisa dimatikan. |

Aturan transparansi:
- Tanda "ditemukan di materi" pada kutipan selalu dihitung ulang oleh server saat peta disimpan atau disetujui, jadi tidak bisa dipalsukan dari browser.
- Soal uji mandiri disembunyikan di peta (bisa diintip dengan peringatan), supaya ujinya tetap jujur.
- Sesi menyimpan salinan peta versi yang berlaku saat itu. Mengedit peta tidak mengubah rapor lama.
- Bab dihitung **dikuasai** kalau sesi terakhirnya skor ≥ 80 dan uji mandirinya benar.
- **Bobo lupa**: setelah bab dikuasai, Bobo "lupa" 2, 7, 21, lalu 60 hari kemudian. Pengingatnya pendek (konsep miskonsepsi + 2 konsep, maks 8 giliran, tanpa buka catatan). Kalau berhasil, bab jadi **diingat** (emas) dan jeda berikutnya lebih panjang; kalau belum, pengingat muncul lagi besok. Jadwalnya dihitung dari riwayat sesi, jadi tidak ada tabel tambahan. Untuk demo, atur `REVIEW_DAYS` (mis. `0.002,0.004` ≈ 3 dan 6 menit).
- Hadiah di kelas hanya dari perubahan putusan Evaluator, tidak pernah dari panjang atau banyaknya pesan. Tidak ada streak, nyawa, atau papan peringkat.
- Sebelum ada login, proyek terikat ke id acak di browser (header `X-Ajarin-Client`).

### Struktur folder

```
landing-src/
  pages/               sumber landing page, Bobo Lab, dan "segera hadir"
  build.py             membangun landing/ (font lokal, bundel 3D, stiker)
  make_stickers.py     membuat ulang gambar stiker Bobo
landing/               hasil build, yang disajikan Vercel
  index.html           landing page: Bobo 3D, kelas contoh, cara kerja, riset
  segera.html          halaman "segera hadir" + papan proyek (#unggah, #dosen, #streak)
  bobo-lab.html        17 ekspresi Bobo
.github/workflows/
  ci.yml               tes backend (PostgreSQL + Redis), build frontend, stack Docker
  deploy-landing.yml   main → situs utama, dev → preview "dev", PR → preview sementara
backend/
  app/
    main.py            endpoint API sesi
    api_projects.py    endpoint proyek, bab, materi, peta, versi
    projects.py        peta → topik sesi, status belajar per bab, progres proyek
    extract.py         baca PDF/teks, pemetaan (Claude atau mode offline), cek kutipan
    orchestrator.py    satu giliran mengajar + aturan perubahan state
    agents/bobo.py     prompt Bobo (tanpa materi)
    agents/evaluator.py  rubrik + structured output
    agents/offline.py  mode offline berbasis aturan
    llm/               provider AI: Claude, model lokal, OpenAI-compatible, Gemini, fallback
    store.py           PostgreSQL / memory, dengan versi
    db/migrations/     skema PostgreSQL (file SQL, dijalankan otomatis saat start)
    ratelimit.py       batas permintaan per IP di Redis
    report.py          rapor kalibrasi
    topics/binary_search.json  konsep, kriteria, miskonsepsi, soal transfer
  evals/               kasus uji "apakah Bobo bocor"
  tests/               tes API
  Dockerfile           image API
frontend/
  src/App.jsx          kerangka: menubar, status AI, router hash
  src/screens/         Shelf (rak proyek), Project, Chapter (+ MapTab), Session (kelas, uji mandiri, rapor)
  src/components/      Bobo.jsx, StartSession.jsx, ui.jsx (tombol, chip, modal, toast)
  src/bobo/engine.js   Bobo 3D (three.js), kode model dan ekspresi yang sama dengan landing page
docker-compose.yml     stack VPS: Caddy, API, PostgreSQL, Redis
deploy/                Caddyfile, image web, panduan VPS
scripts/dev.sh         jalankan API + web di Codespace
scripts/dev-services.sh  PostgreSQL + Redis di Docker untuk development
scripts/deploy-vps.sh  update aplikasi di VPS
scripts/backup-db.sh   backup PostgreSQL harian
scripts/deploy-landing.sh  deploy landing/ ke Firebase Hosting
docs/AI_USAGE.md       catatan penggunaan AI (wajib menurut handbook)
```

Catatan untuk `landing/`: sumbernya ada di `landing-src/pages/` (satu file HTML per halaman). Ubah di sana, lalu jalankan:

```bash
cd landing-src
npm install          # sekali saja: esbuild, three.js, dan font
python3 build.py     # menulis ulang ../landing
```

`build.py` membuat halaman lebih ringan untuk hosting: font disajikan dari `/fonts` (bukan Google Fonts), dan kode 3D beserta bagian three.js yang dipakai saja dibundel ke `/assets`. Stiker 17 ekspresi Bobo disajikan sebagai gambar di `/stickers`. Kalau bentuk atau ekspresi Bobo berubah, buat ulang stikernya dengan `python3 make_stickers.py` lalu `python3 build.py` lagi.

Soal performa: halaman menampilkan layar loading (Bobo berkedip) sampai frame 3D pertama siap, paling lama 3 detik. Di perangkat tanpa GPU (termasuk saat diuji Lighthouse atau PageSpeed), Bobo tampil sebagai gambar diam dulu dan versi 3D-nya dimuat saat pengunjung pertama kali menyentuh, menggulir, atau menggerakkan mouse. Resolusi 3D juga turun otomatis kalau frame terasa lambat.

Model Bobo di `segera.html` dan `frontend/src/bobo/engine.js` adalah salinan dari `landing-src/pages/landing.html`, jadi kalau bentuk atau ekspresi Bobo diubah, ubah ketiganya.

### Menambah topik
Salin `backend/app/topics/binary_search.json`, ubah `id`, konsep, kriteria, miskonsepsi, materi, dan soal transfer. Materi harus buatan tim atau berlisensi terbuka, dan sumbernya ditulis di `material_source`.

### Keamanan
- Jangan commit `.env` atau API key. `.env` sudah ada di `.gitignore`.
- Di VPS hanya port 22, 80, dan 443 yang terbuka; di belakang Cloudflare Tunnel hanya 22. PostgreSQL, Redis, dan API hanya bisa dicapai dari jaringan Docker; Ollama di laptop hanya lewat Tailscale.
- Rate limit per browser dan per IP (`RATE_*`) menjaga anggaran AI. IP yang dipakai adalah IP pengunjung yang ditentukan Caddy; header `X-Forwarded-For` palsu tidak berpengaruh.
- Cloudflare (DDoS, WAF, rate limit di tepi) dan Turnstile (anti-bot sebelum aksi mahal): [deploy/CLOUDFLARE.md](deploy/CLOUDFLARE.md).
- Caddy mengirim Content-Security-Policy ketat: skrip hanya dari domain sendiri dan Turnstile, tanpa skrip inline. Font disajikan dari domain sendiri.
- Transkrip disimpan di PostgreSQL milik kalian dan ikut backup harian.
- PDF asli (opsional) disimpan di bucket R2 privat; hanya pemilik bab yang mendapat tautan, berlaku 5 menit.
