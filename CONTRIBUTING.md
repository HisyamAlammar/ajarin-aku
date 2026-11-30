# Cara kerja tim

## Branch

- `main`: yang tayang ke publik. Jangan push langsung; perubahan masuk lewat pull request dari `dev`.
- `dev`: tempat semua fitur digabung dan dicoba bersama. Punya link pratinjau sendiri (preview channel `dev`).
- `feat/nama-fitur`, `fix/nama-bug`: satu pekerjaan, dibuat dari `dev`.

```bash
git switch dev && git pull
git switch -c feat/unggah-materi
# ... kerjakan, commit kecil-kecil ...
git push -u origin feat/unggah-materi
```

Lalu buka pull request ke `dev`. Minta satu anggota lain mereview. Kalau PR mengubah `landing/`, GitHub Actions memasang link pratinjau di PR itu.

Rilis: kalau isi `dev` sudah siap dipakai user, buka pull request `dev` → `main`. Beri tag pada rilis penting, misalnya `v0.2-proposal` (30 Nov) dan `v1.0-final` (16 Des).

## Sebelum membuka pull request

- `cd backend && GEMINI_API_KEY= STORE=memory python -m pytest -q` lulus. CI juga menjalankannya.
- `npm --prefix frontend run build` berhasil.
- Tidak ada `.env`, API key, atau file JSON service account di diff. Cek dengan `git diff --staged`.
- Kalau kamu memakai AI untuk pekerjaan yang berarti, tambahkan satu baris di `docs/AI_USAGE.md`.

## Fitur yang belum jadi

Jangan tampilkan fitur yang belum berfungsi seolah-olah sudah jadi. Arahkan tombolnya ke `segera.html#nama-fitur` dan pastikan statusnya benar di papan proyek (sumbernya `landing-src/pages/segera.src.html`, daftar `#board`; jalankan `python3 build.py` di `landing-src/` sesudahnya):

- `st-ok` = bisa dicoba
- `st-wip` = sedang dikerjakan
- `st-plan` = direncanakan

Untuk fitur baru, tambahkan juga isinya di objek `FEATS` pada halaman yang sama. Saat fitur selesai, ganti tautannya ke fitur asli, ubah statusnya, dan perbarui tanggal di judul papan.

## Data dan materi

Materi contoh harus buatan tim atau berlisensi terbuka, dan sumbernya dicatat. Jangan pakai data mahasiswa sungguhan di demo.
