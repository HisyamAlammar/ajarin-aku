# Catatan penggunaan AI

Handbook STACK 2026 mewajibkan tim mengungkapkan bantuan AI yang material di proposal dan README.
Tambahkan baris baru setiap kali AI dipakai untuk pekerjaan yang berarti. Isi dengan jujur.

| Tanggal | Alat | Dipakai untuk | Diperiksa oleh |
| --- | --- | --- | --- |
| 2026-11-07 s.d. 2026-11-10 | Claude (Anthropic) | Riset literatur pendukung, struktur proposal dan abstrak, catatan desain sistem | Tim (semua sitasi dicek ke sumber asli) |
| 2026-11-12 | Claude (Anthropic) | Kerangka awal kode: backend FastAPI, agent Bobo dan Evaluator, frontend React, konfigurasi deploy | Abyan (ketua tim) |
| 2026-11-12 s.d. 2026-11-13 | Claude (Anthropic) | Landing page dan model Bobo 3D (three.js), Bobo Lab, halaman "segera hadir", workflow GitHub Actions (CI dan deploy Firebase Hosting), CONTRIBUTING | Abyan (ketua tim) |
| 2026-11-13 | Claude (Anthropic) | Proyek per mata kuliah dan bab, pemetaan materi yang bisa dicek dan diberi versi, desain ulang web app mengikuti landing page | Abyan (ketua tim) |
| 2026-11-29 s.d. 2026-11-30 | Claude (Anthropic), agen multi-peran | Patch kesiapan ujian dan ketahanan, QA otomatis, CI dan workflow deploy, perbaikan penilai untuk gateway Command Code (`ANTHROPIC_JSON_MODE`, coba ulang, aturan kata kunci), probe dan eval model asli | Di-deploy oleh ketua tim; belum ada review manusia yang terdokumentasi |
| 2026-11-30 | Claude (Anthropic) | Video semifinal: naskah dan subtitle, rekam layar otomatis aplikasi (mode offline lokal, ditandai di video), animasi Bobo dari model 3D aplikasi, penyuntingan; brief video; README ini | Abyan (ketua tim); suara narasi milik tim |
| 2026-11-30 | OpenAI Codex, dibantu tiga agen penelaah | Menelaah kode dan rencana lomba, memeriksa handbook, menjalankan dua modul tes dan evaluasi offline pada kode dasar, mengecek urutan patch di salinan sementara, serta menyusun peta peran dan prioritas pengembangan. | Menunggu tinjauan anggota tim |
| 2026-11-30 | OpenAI Codex dan suara sintetis Microsoft Zira | Menyunting preview video semifinal, menyusun subtitle Inggris, merekam aplikasi lokal dalam mode offline, membuat grafis dan bunyi transisi, serta menempatkan suara panduan dan ruang untuk rekaman anggota. | Menunggu tinjauan anggota tim |
| 2026-11-30 | Claude Code (agen di server tim) | Deploy, backup, migrasi ke Command Code Provider API, dan eval model asli | Menunggu tinjauan anggota tim |
| 2026-11-30 | Antigravity (Gemini), dipakai Devian | Meringkas, memeriksa, dan membangun draf proposal terdahulu, termasuk diagram dan bahan video | Devian |

Produk Ajarin Aku sendiri memakai model Claude (Haiku 5.5 untuk Bobo, Sonnet 5.5 untuk Evaluator dan pemeta materi) melalui Command Code Provider API yang kompatibel dengan API Anthropic. Tanpa kunci AI, aplikasi berjalan dalam mode offline berbasis aturan yang ditandai jelas di layar.
