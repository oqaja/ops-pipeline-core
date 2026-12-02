# Preflight — Cek Kelengkapan Konten

Jaring pengaman sebelum upload. Begitu STATUS YT / IG / TT di KALENDER KONTEN diubah ke **Acc**, preflight ngecek kelengkapan kontennya dulu:

```
Acc ──cek──► Ready ──uploader──► Scheduled ──tayang──► Uploaded
  └─kurang──► Gagal (+ baris "<PF>: Gagal cek kelengkapan - ..." di CATATAN)
```

Kalau statusnya Gagal: benerin kekurangannya, terus set **Acc** lagi (atau klik "Upload sekarang" di TIMELINE KALENDER).

## Kapan jalan
- `repository_dispatch` `content-acc-tt`, `content-acc-yt`, `content-acc-ig-sp|nsp|fp`, dikirim `TriggerAccGithub.gs` (onEdit) dan tombol "Upload sekarang" di TIMELINE KALENDER. Nggak ada perubahan di Apps Script.
- Cron tiap 10 menit (penyapu): nangkep baris Acc yang nggak kepicu onEdit.
- Manual (`workflow_dispatch`): default **simulasi**, cuma nampilin hasil di log tanpa ngubah sheet.

Kalau lolos, preflight ngirim `content-ready-*` ke workflow uploader. Uploader sekarang cuma ngambil baris **Ready**, bukan Acc.

## Yang dicek
| | TT | YT (Video Pendek) | IG |
|---|---|---|---|
| Judul, jenis konten, PRODUCTION ✅ | ✓ | ✓ | ✓ |
| Tanggal + JAM UP valid, dan kalau udah lewat **belum lebih dari 24 jam** (di-skip untuk "Upload sekarang") | ✓ | ✓ | ✓ |
| AKUN SP/NSP/FP | | | ✓ |
| Video ada, nggak dobel, ukurannya > 0 dan ≤ 300 MB | ✓ | ✓ | ✓ |
| Slide carousel `Judul 1`, `Judul-2`, `Judul_3` urut tanpa bolong, semuanya gambar | ✓ | | ✓ (maks 10) |
| Cover `Judul Cover` (kalau COVER/THUMB ✅), file bernomor yang bikin IG salah ngira carousel | | | ✓ |
| Audio bitrate video & ukuran foto (validasi bawaan uploader IG) | | | ✓ |
| Blok `Judul Konten:` di BRIEF 2026 + `Caption + Hashtag` nggak kosong | ✓ | (deskripsi boleh kosong) | ✓ (≤ 2.200 karakter, ≤ 30 hashtag) |

**Jaring pengaman jadwal lewat:** konten yang jadwalnya udah lewat (mis. tadinya Gagal, baru dibenerin beberapa jam kemudian) tetap lolos selama telatnya ≤ 24 jam, dan uploader langsung ngupload **secepatnya**: TikTok dikirim ke Buffer ±3 menit lagi, YT langsung public, IG langsung publish (termasuk jadwal kemarin). CATATAN-nya ditulis "jadwal ... udah lewat, diupload secepatnya". Lebih dari 24 jam = Gagal; ganti TANGGAL/JAM UP atau klik "Upload sekarang". Batasnya bisa diubah lewat variable repo `PREFLIGHT_MAKS_TELAT_JAM` (0 = matiin).

Yang **nggak disentuh** (status tetap Acc): YT Video Panjang (upload manual), dan jenis konten yang nggak diupload otomatis di platform itu (contoh: Desain di YT = post komunitas).

Pencocokan file, parser tanggal, dan pembaca Docs-nya pakai modul milik uploader (`sp-tiktok`, `sp-youtube`, `sp-instagram`), jadi hasil cek sama dengan yang nanti dipakai pas upload.

Error teknis (Drive/Docs/Sheets API) nggak bikin konten jadi Gagal: run-nya aja yang gagal, status tetap Acc, dan dicoba lagi di sapuan berikutnya.

## Tes lokal
```
cd preflight && npm ci && npm test
```
