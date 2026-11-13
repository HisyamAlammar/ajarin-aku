# Ajarin Aku

Mahasiswa mengajari Bobo, murid AI yang pengetahuannya dibatasi dan membawa satu miskonsepsi. Evaluator menilai setiap penjelasan berdasarkan rubrik, lalu mahasiswa mengerjakan soal tanpa AI dan menerima rapor kalibrasi.

Tim Solo Belum Tidur · STACK 2026 by GDGoC ITB · Case 1: Smarter Campus and Learning

## Branch dan pratinjau online

| Branch | Isinya | Tayang di |
| --- | --- | --- |
| `main` | Versi yang boleh dilihat orang: landing page, halaman "segera hadir", Bobo Lab | `https://PROJECT_ID.web.app` |
| `dev` | Tempat tim mengembangkan aplikasi lengkap | Preview channel `dev` (link tetap, diperbarui tiap push) |
| `feat/...` | Satu fitur, dibuat dari `dev` | Preview sementara, link muncul di pull request |

Alur singkatnya: buat branch `feat/nama-fitur` dari `dev` → pull request ke `dev` → kalau semua siap dipakai user, pull request `dev` → `main`. Detailnya di [CONTRIBUTING.md](CONTRIBUTING.md).

Fitur yang belum jadi tidak disembunyikan diam-diam. Tombolnya mengarah ke `landing/segera.html#nama-fitur` ("segera hadir"), dan statusnya ditulis jujur di papan proyek halaman itu. Saat sebuah fitur selesai, ganti tautannya dan perbarui papan proyek.

## Apa yang ada di mana

Laptop hanya menyimpan kode sumber (kurang dari 1 MB). Semua yang berat dan semua data ada di cloud.

| Bagian | Tempat | Biaya |
| --- | --- | --- |
| Kode sumber | GitHub (repo privat) | Gratis |
| Lingkungan kerja: Python, Node, `node_modules`, server dev | GitHub Codespaces (VS Code di browser) | Kuota gratis bulanan akun pribadi GitHub |
| Database sesi, state Bobo, log giliran | Cloud Firestore, region Jakarta (`asia-southeast2`) | Kuota gratis harian |
| Evaluator dan Ekstraktor | Claude API (`claude-sonnet-5-5`) | Bayar per token; pakai prompt caching |
| Bobo | Model lokal (Qwen/Gemma lewat Ollama) di laptop tim, cadangan Claude (`claude-haiku-5-5`) | Model lokal gratis |
| Backend produksi | Cloud Run, Jakarta | Free tier, tapi project wajib terhubung ke akun billing |
| Landing page (sekarang) dan frontend produksi (nanti) | Firebase Hosting (`https://PROJECT_ID.web.app`) | Gratis |
| Deploy | GitHub Actions (otomatis) atau Google Cloud Shell (manual) | Gratis |

Jangan menjalankan `npm install` atau membuat virtualenv di laptop. Semua itu dikerjakan di Codespaces.

## Arsitektur

```
Browser ──> Firebase Hosting (React + Vite, Bobo 3D dengan three.js)
              │  /api/**
              ▼
            Cloud Run: FastAPI
              ├─ Orchestrator ── Bobo (model lokal, cadangan Claude) ┐ berjalan paralel
              │                └─ Evaluator (Claude)                  ┘ dengan structured output
              └─ Firestore: sessions/{id} (state berversi) + sessions/{id}/turns/{n}
```

Aturan penting di `backend/app/orchestrator.py`:
- Bobo tidak pernah menerima materi kuliah, rubrik, atau definisi yang benar. Bobo hanya tahu kutipan penjelasan mahasiswa yang sudah dinilai.
- Status pengetahuan Bobo hanya berubah lewat putusan Evaluator (`apply_evaluation`).
- Kutipan bukti dari Evaluator dibuang kalau tidak benar-benar ada di teks mahasiswa.
- Setiap penyimpanan membawa nomor versi. Dua permintaan bersamaan tidak bisa saling menimpa state.
- Tanpa API key apa pun, backend berjalan dalam **mode offline**: Bobo dan Evaluator memakai aturan sederhana. Mode ini hanya untuk membangun UI; jangan dipresentasikan sebagai AI.

## Mulai kerja (sekali saja)

### 1. Repo GitHub
Kode ada di repo privat `HisyamAlammar/ajarin-aku`. Pemilik repo mengundang anggota tim lewat *Settings → Collaborators → Add people*. Setelah menerima undangan, kerjakan semuanya di Codespace (langkah 5), bukan di laptop.

### 2. Buat project Firebase dan Firestore
1. Buka console.firebase.google.com → *Add project* → beri nama, misalnya `ajarin-aku`. Catat **Project ID**-nya.
2. Menu *Build → Firestore Database → Create database* → mode **production** → lokasi **asia-southeast2 (Jakarta)**.
3. Untuk Cloud Run nanti: *Upgrade* ke paket **Blaze** (hubungkan akun billing), lalu buat budget alert kecil, misalnya Rp50.000, di console.cloud.google.com → *Billing → Budgets & alerts*.

### 3. Model AI (boleh menyusul)
Semua kunci boleh diisi belakangan; tanpa kunci aplikasi jalan dalam mode offline. Cara memilih model ada di bagian [Model AI](#model-ai). Jangan pernah menaruh API key di kode atau di chat.

### 4. Isi secrets Codespaces
Di repo GitHub: *Settings → Secrets and variables → Codespaces → New repository secret*:

| Nama | Isi |
| --- | --- |
| `ANTHROPIC_API_KEY` | Kunci **dev** Claude berlimit kecil (bukan kunci produksi) |
| `LOCAL_BASE_URL` | Alamat Ollama di laptop lewat Tailscale, kalau ada |
| `GOOGLE_CLOUD_PROJECT` | Project ID dari langkah 2 |
| `GCP_SA_KEY` | Isi file JSON service account (lihat di bawah) |

Membuat `GCP_SA_KEY`: console.cloud.google.com → *IAM & Admin → Service Accounts → Create* → nama `codespaces-dev` → peran **Cloud Datastore User** → *Keys → Add key → JSON*. Tempel seluruh isi file JSON sebagai secret, lalu **hapus file JSON itu dari laptop**. Key ini hanya untuk development; Cloud Run tidak memakainya.

### 5. Buka Codespace
Di repo, pilih branch `dev`, lalu *Code → Codespaces → Create codespace on dev*. Tunggu instalasi otomatis selesai (beberapa menit pertama kali). Lalu di terminal Codespace:

```bash
bash scripts/dev.sh
```

Codespace akan membuka web app di port 5173. Lencana di kanan atas menunjukkan model yang dipakai Evaluator, atau "Mode offline".

Kalau secrets belum diisi, aplikasi tetap jalan dengan mode offline dan penyimpanan sementara.

## Model AI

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

Setiap giliran menyimpan provider yang dipakai dan jumlah token (`usage`) di log giliran, termasuk token yang dibaca dari prompt cache. Dari situ biaya per sesi dihitung.

## Tes dan eval

```bash
cd backend
python -m pytest -q          # 22 tes, tanpa internet dan tanpa API key
python -m evals.run_evals    # kasus "apakah Bobo bocor?" dengan provider dari .env
```

Bandingkan model dengan opsi `--bobo` dan `--evaluator`, misalnya `--bobo local:gemma3:4b` atau `--evaluator anthropic:claude-opus-5-5`. Saat dibandingkan, fallback dimatikan supaya tiap model diukur sendiri. Angka **tingkat bocor** dan total token di akhir adalah bukti teknis untuk proposal. Tambahkan kasus baru di `backend/evals/cases.json`.

## Deploy ke cloud

### Landing page (bisa sekarang)
`landing/` berisi HTML statis tanpa build step, jadi deploy-nya ringan dan tidak butuh billing.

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

### Aplikasi lengkap (nanti, dari branch `dev`)

```bash
PROJECT_ID=ajarin-aku-12345 GEMINI_API_KEY=isi-key bash scripts/deploy.sh
```

Skrip ini mengaktifkan layanan yang dibutuhkan, menyiapkan Firestore, menyimpan API key di Secret Manager, membangun backend di Cloud Build lalu menjalankannya di Cloud Run, dan memasang aturan Firestore. Selama Firebase Hosting masih menayangkan landing page, web app React belum ikut di-deploy. Saat aplikasi siap dipakai user, ubah `hosting.public` di `firebase.json` kembali ke `frontend/dist` dan tambahkan rewrite `/api/**` ke service `ajarin-aku-api`.

Ganti `GANTI-DENGAN-PROJECT-ID` di `.firebaserc` dengan Project ID kalian.

## Struktur folder

```
landing/
  index.html           landing page: Bobo 3D, kelas contoh, cara kerja, riset
  segera.html          halaman "segera hadir" + papan proyek (#unggah, #dosen, #streak)
  bobo-lab.html        17 ekspresi Bobo
.github/workflows/
  ci.yml               tes backend (mode offline) + build frontend
  deploy-landing.yml   main → situs utama, dev → preview "dev", PR → preview sementara
backend/
  app/
    main.py            endpoint API
    orchestrator.py    satu giliran mengajar + aturan perubahan state
    agents/bobo.py     prompt Bobo (tanpa materi)
    agents/evaluator.py  rubrik + structured output
    agents/offline.py  mode offline berbasis aturan
    store.py           Firestore / memory, dengan versi
    report.py          rapor kalibrasi
    topics/binary_search.json  konsep, kriteria, miskonsepsi, soal transfer
  evals/               kasus uji "apakah Bobo bocor"
  tests/               tes API
  Dockerfile           dipakai Cloud Build untuk Cloud Run
frontend/
  src/App.jsx          lima langkah: topik, keyakinan, mengajar, uji mandiri, rapor
  src/bobo/scene.js    Bobo 3D (three.js)
scripts/dev.sh         jalankan API + web di Codespace
scripts/deploy.sh      deploy backend ke Cloud Run + aturan Firestore
scripts/deploy-landing.sh  deploy landing/ ke Firebase Hosting
docs/AI_USAGE.md       catatan penggunaan AI (wajib menurut handbook)
```

Catatan untuk `landing/`: tiap halaman berdiri sendiri (HTML, CSS, dan JavaScript dalam satu file; three.js dimuat dari CDN). Model Bobo di `segera.html` adalah salinan dari `index.html`, jadi kalau bentuk Bobo diubah, ubah keduanya.

## Menambah topik
Salin `backend/app/topics/binary_search.json`, ubah `id`, konsep, kriteria, miskonsepsi, materi, dan soal transfer. Materi harus buatan tim atau berlisensi terbuka, dan sumbernya ditulis di `material_source`.

## Keamanan
- Jangan commit `.env`, file JSON service account, atau API key. Semuanya sudah ada di `.gitignore`.
- Web app tidak mengakses Firestore secara langsung; `firestore.rules` menolak semua akses dari browser.
- Transkrip hanya disimpan di Firestore project kalian.
