# DIGARSARI — Sistem Digitalisasi Arsip & Persuratan Desa

**DIGARSARI** adalah aplikasi web berbasis **Google Apps Script (GAS)**, **Google Sheets**, **Google Drive**, dan **Alpine.js + Tailwind CSS** untuk pengelolaan tata naskah dinas, buku agenda surat masuk/keluar, buku ekspedisi, lembar disposisi, dokumentasi kegiatan, serta pengarsipan digital pemerintahan desa (studi kasus: **Pemerintah Desa Selasari, Kec. Parigi, Kab. Pangandaran**).

---

## Fitur Utama

1. **Buku Agenda Surat Masuk & Surat Keluar**
   - Pencatatan terpadu dengan penomoran otomatis sesuai klasifikasi arsip desa (Perbup Pangandaran).
   - Unggah berkas pindaian (PDF/Gambar) otomatis terkompresi dan tersimpan terstruktur di Google Drive.
2. **Disposisi Surat Masuk (Siap Cetak F4)**
   - Penerusan disposisi pimpinan (Kades/Sekdes) kepada perangkat desa (Kaur/Kasi) beserta catatan tindak lanjut.
   - Pratinjau dan cetak **Lembar Disposisi** resmi berkop desa.
3. **Surat Pengantar & Lembar Ekspedisi (Cetak 2 Lembar F4)**
   - Pembuatan otomatis **Surat Pengantar** dan **Lembar Ekspedisi** dari data Surat Keluar.
   - Penyuntingan langsung (*live inline edit*) jumlah baris dan tinggi tabel sebelum dicetak ke ukuran F4 Portrait.
4. **Verifikasi Bukti Pengiriman / Ekspedisi**
   - Unggah foto/scan tanda terima ekspedisi oleh staf dan alur persetujuan/penolakan oleh pimpinan (Kades, Sekdes, atau Admin).
5. **Document Hub & Dokumentasi Kegiatan**
   - Pusat pratinjau cepat dokumen dengan aksi terintegrasi (buat disposisi, cetak pengantar, kelola bukti terima, hingga tautkan ke laporan dokumentasi kegiatan).
6. **Manajemen Hak Akses (RBAC)**
   - Pembagian peran berbasis akun untuk **Admin**, **Kepala Desa**, **Sekretaris Desa**, **Kaur/Kasi**, dan **Staf**.

---

## Arsitektur & Struktur Berkas

Proyek ini menggunakan pola modular 4-lapis pada frontend (`fe.*`) yang di-include ke dalam `index.html`:

| Lapis / Modul | Berkas | Fungsi Utama |
| :--- | :--- | :--- |
| **Backend GAS** | `Code.gs`, `Api.*.gs` | Routing API (`google.script.run`), autentikasi sesi, CRUD Google Sheets, dan manajemen folder/file Google Drive. |
| **Core & Store** | `fe.01_*` – `fe.03_*` | Utilitas format tanggal/teks, kompresi gambar sisi klien, kop surat dinamis, dan Alpine global store (`$store.app`). |
| **Views Domain** | `fe.04_*` – `fe.11_*` | Halaman Dashboard, Surat Masuk, Surat Keluar, Buku Ekspedisi, Dokumentasi Kegiatan, Laporan, dan Pengaturan. |
| **Modals Hub** | `fe.13_ModalsHub.html` | *Document Hub* & penampil berkas (PDF/Gambar) terpadu. |
| **Modals Domain** | `fe.14_ModalsDomain.html` | Modal Bukti Pengiriman, Modal Lembar Disposisi, dan Modal Surat Pengantar & Ekspedisi (2 Lembar F4). |

---

## Cara Deployment (Google Apps Script)

1. Buka proyek **Google Apps Script** yang terhubung dengan **Google Spreadsheet** database desa.
2. Pastikan seluruh berkas `.gs` dan `.html` (`index.html` serta seluruh modul `fe.*`) telah tersalin ke editor Apps Script.
3. Atur parameter konfigurasi desa (Nama Desa, Kode Desa, Nama Kades, Nama Kaur TU & Umum, serta ID Folder Drive) pada sheet **`CONFIG`**.
4. Klik **Deploy → New deployment → Web app**:
   - **Execute as:** `Me` (Akun pengelola)
   - **Who has access:** `Anyone` atau sesuai kebijakan organisasi.
5. Salin URL Web App untuk digunakan oleh perangkat desa.
