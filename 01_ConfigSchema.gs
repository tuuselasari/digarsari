/**
 * ============================================================================
 * DIGARSARI BACKEND - LAYER 1: CONFIGURATION & CENTRALIZED SCHEMA
 * File: 01_ConfigSchema.gs
 * Deskripsi:
 * - Konstanta global sistem, batas keamanan, dan konfigurasi cache.
 * - Definisi terpusat struktur kolom Google Sheets (DIGARSARI_SHEET_SCHEMA)
 *   yang selaras 100% dengan header aktual Google Sheets produksi + alias map.
 * - Smart Header-Aware Helper (resolveHeaderIndex0, resolveSheetColumnMap0,
 *   buildRowForSheetHeaders) agar baca/tulis selalu mengikuti header baris-1
 *   aktual di spreadsheet tanpa pernah menggeser kolom.
 * - Katalog lengkap 128 kode klasifikasi (Perbup Pangandaran No. 35.A/2018
 *   + Permendagri No. 83/2022).
 * ============================================================================
 */

var DIGARSARI_CONFIG = {
  SCHEMA_VERSION: '4.1.0-header-aware',
  PROP_SPREADSHEET_ID: 'DIGARSARI_SPREADSHEET_ID',
  PROP_DB_REV: 'DIGARSARI_DB_LAST_UPDATED',
  DEFAULT_SPREADSHEET_NAME: 'DIGARSARI_DATABASE_SELASARI',
  ARCHIVE_ROOT_FOLDER: 'DIGARSARI_ARCHIVE',
  DEFAULT_KODE_DESA: '01.2006',
  ALLOWED_SIFAT_SURAT_KELUAR: ['B', 'T', 'R', 'SR'],
  SESSION_TTL_SECONDS: 21600,        // 6 jam
  IDEMPOTENCY_TTL_SECONDS: 600,      // 10 menit
  MAX_LOGIN_ATTEMPTS: 5,
  LOGIN_LOCKOUT_SECONDS: 300,        // 5 menit
  MAX_DASHBOARD_LOGS: 100,
  MAX_DOKUMENTASI_PHOTOS: 30
};

/**
 * Definisi Skema Database Google Sheets (Selaras dengan Header Produksi Aktual)
 */
var DIGARSARI_SHEET_SCHEMA = {
  USERS: {
    sheetName: 'USERS',
    headers: ['USER_ID', 'NAMA_PENGGUNA', 'USERNAME', 'EMAIL_GOOGLE', 'PASSWORD_HASH', 'ROLE', 'STATUS', 'TERAKHIR_LOGIN']
  },
  SURAT_MASUK: {
    sheetName: 'SURAT_MASUK',
    headers: ['ID', 'NO_URUT', 'KATEGORI', 'TGL_TERIMA', 'NO_SURAT', 'TGL_SURAT', 'PENGIRIM', 'RINGKASAN', 'KETERANGAN', 'RINCIAN', 'DRIVE_FILE_ID', 'DRIVE_URL', 'PENGUNGGAH', 'CREATED_AT', 'UPDATED_AT']
  },
  SURAT_KELUAR: {
    sheetName: 'SURAT_KELUAR',
    headers: ['ID', 'NO_URUT', 'KATEGORI', 'TGL_KIRIM', 'NO_SURAT', 'TGL_SURAT', 'TUJUAN', 'RINGKASAN', 'KETERANGAN', 'RINCIAN', 'DRIVE_FILE_ID', 'DRIVE_URL', 'PENGUNGGAH', 'CREATED_AT', 'UPDATED_AT']
  },
  BERITA_ACARA: {
    sheetName: 'BERITA_ACARA',
    headers: ['ID', 'NO_URUT', 'KATEGORI', 'TGL_BA', 'NO_BA', 'RINGKASAN', 'KETERANGAN', 'RINCIAN', 'DRIVE_FILE_ID', 'DRIVE_URL', 'PENGUNGGAH', 'CREATED_AT', 'UPDATED_AT']
  },
  LOG_AKTIVITAS: {
    sheetName: 'LOG_AKTIVITAS',
    headers: ['ID', 'WAKTU', 'USERNAME', 'NAMA', 'AKTIVITAS', 'JENIS_DOKUMEN', 'ID_DOKUMEN', 'KETERANGAN']
  },
  CONFIG: {
    sheetName: 'CONFIG',
    headers: ['KEY', 'VALUE', 'DESCRIPTION']
  },
  DOKUMENTASI: {
    sheetName: 'DOKUMENTASI',
    headers: ['ID', 'TAHUN', 'SUMBER_TIPE', 'ID_REFERENSI', 'NOMOR_REFERENSI', 'JUDUL_KEGIATAN', 'TGL_KEGIATAN', 'LOKASI_KEGIATAN', 'DESKRIPSI', 'JUMLAH_FOTO', 'DAFTAR_FOTO_JSON', 'FOLDER_DRIVE_ID', 'FOLDER_DRIVE_URL', 'PENGUNGGAH', 'CREATED_AT', 'UPDATED_AT']
  },
  TUGAS: {
    sheetName: 'TUGAS',
    headers: ['ID', 'NO_URUT', 'SUMBER_DASAR', 'ID_SURAT_MASUK', 'DASAR_TUGAS', 'NOMOR_SPT', 'TGL_SPT', 'MAKSUD_TUGAS', 'TGL_BERANGKAT', 'TGL_KEMBALI', 'WAKTU_KEGIATAN', 'TEMPAT_BERANGKAT', 'TEMPAT_TUJUAN', 'ALAT_ANGKUTAN', 'PELAKSANA_UTAMA', 'PELAKSANA_JABATAN', 'PELAKSANA_TGL_LAHIR', 'PENGIKUT_JSON', 'TTD_DELEGASI', 'HASIL_KEGIATAN', 'PENGUNGGAH', 'CREATED_AT', 'UPDATED_AT']
  },
  PEGAWAI: {
    sheetName: 'PEGAWAI',
    headers: ['ID_PEGAWAI', 'NAMA_LENGKAP', 'JABATAN', 'TANGGAL_LAHIR', 'CREATED_AT']
  },
  KLASIFIKASI_ARSIP: {
    sheetName: 'KLASIFIKASI_ARSIP',
    headers: ['ID', 'KODE', 'URAIAN', 'GRUP', 'RUJUKAN', 'URUTAN', 'AKTIF', 'CREATED_AT', 'UPDATED_AT']
  },
  TEMPLATE_SURAT: {
    sheetName: 'TEMPLATE_SURAT',
    headers: ['ID', 'KODE_JENIS', 'NAMA_TEMPLATE', 'KATEGORI_MODUL', 'KODE_KLASIFIKASI', 'DASAR_HUKUM', 'NOMOR_REGULASI', 'TAHUN_REGULASI', 'PASAL_LAMPIRAN', 'VERSI', 'TGL_MULAI_BERLAKU','STATUS_TEMPLATE', 'VERIFIKASI_REGULASI', 'SCHEMA_FIELD_JSON', 'BODY_TEMPLATE_HTML', 'UKURAN_KERTAS', 'ORIENTASI', 'CREATED_AT', 'UPDATED_AT' ]
  },
  PENDUDUK: {
    sheetName: 'PENDUDUK',
    headers: ['ID', 'NIK_ENC', 'NIK_HMAC', 'NIK_MASKED', 'NO_KK_MASKED', 'NO_KK_ENC', 'NAMA_LENGKAP', 'NAMA_PANGGILAN', 'JENIS_KELAMIN', 'TEMPAT_LAHIR', 'TGL_LAHIR', 'AGAMA', 'STATUS_PERKAWINAN', 'PEKERJAAN', 'PENDIDIKAN', 'DAPAT_MEMBACA_HURUF', 'KEWARGANEGARAAN', 'SHDK', 'ALAMAT', 'RT', 'RW', 'DUSUN', 'STATUS_PENDUDUK', 'SUMBER_DATA', 'KET', 'CREATED_AT', 'UPDATED_AT' ]
  },
  KETERANGAN: {
    sheetName: 'KETERANGAN',
    headers: ['ID', 'TAHUN', 'NO_URUT', 'NO_REGISTER', 'NO_SURAT', 'TGL_REGISTER', 'TGL_SURAT', 'KODE_JENIS', 'JENIS_KETERANGAN', 'TEMPLATE_ID', 'TEMPLATE_VERSI', 'PENDUDUK_ID', 'PEMOHON_NAMA', 'PEMOHON_NIK_ENC', 'PEMOHON_NIK_MASKED', 'PEMOHON_NIK_HMAC', 'PEMOHON_TTL', 'PEMOHON_JK', 'PEMOHON_PEKERJAAN', 'PEMOHON_ALAMAT', 'DATA_TAMBAHAN_JSON', 'KEPERLUAN', 'STATUS_DOKUMEN', 'TTD_DELEGASI', 'DIPERIKSA_OLEH', 'DITERBITKAN_OLEH', 'DITERBITKAN_AT', 'ALASAN_BATAL', 'DIBATALKAN_OLEH', 'DIBATALKAN_AT', 'ARSIP_SURAT_KELUAR_ID', 'DRIVE_FILE_ID', 'DRIVE_URL', 'PENGUNGGAH', 'CREATED_AT', 'UPDATED_AT' ]
  },
  KELAHIRAN: {
    sheetName: 'KELAHIRAN',
    headers: [ 'ID', 'TAHUN', 'NO_URUT', 'NO_REGISTER', 'TGL_PENCATATAN', 'NAMA_ANAK', 'JENIS_KELAMIN', 'KEWARGANEGARAAN', 'TEMPAT_DILAHIRKAN', 'TEMPAT_KELAHIRAN', 'TGL_LAHIR', 'PUKUL_LAHIR', 'JENIS_KELAHIRAN', 'KELAHIRAN_KE', 'PENOLONG_KELAHIRAN', 'BERAT_GRAM', 'PANJANG_CM', 'DUSUN', 'AYAH_PENDUDUK_ID', 'AYAH_NAMA', 'AYAH_NIK_ENC', 'AYAH_NIK_MASKED', 'IBU_PENDUDUK_ID', 'IBU_NAMA',
      'IBU_NIK_ENC', 'IBU_NIK_MASKED', 'PELAPOR_NAMA', 'PELAPOR_NIK_MASKED', 'PELAPOR_HUBUNGAN', 'SAKSI_JSON', 'DOKUMEN_PENDUKUNG', 'NO_PENGANTAR_DESA', 'STATUS_PROSES', 'TEMPLATE_VERSI', 'DRIVE_FILE_ID', 'DRIVE_URL', 'PENGUNGGAH', 'CREATED_AT', 'UPDATED_AT']
  },
  KEMATIAN: {
    sheetName: 'KEMATIAN',
    headers: ['ID', 'TAHUN', 'NO_URUT', 'NO_REGISTER', 'TGL_PENCATATAN', 'PENDUDUK_ID', 'NAMA_JENAZAH', 'NIK_ENC', 'NIK_MASKED', 'NIK_HMAC', 'JENIS_KELAMIN', 'KEWARGANEGARAAN', 'TEMPAT_LAHIR', 'TGL_LAHIR', 'UMUR_TAHUN', 'DUSUN', 'ALAMAT_TERAKHIR', 'TGL_MENINGGAL', 'PUKUL_MENINGGAL', 'TEMPAT_MENINGGAL', 'SEBAB_KEMATIAN', 'YANG_MENERANGKAN', 'PELAPOR_NAMA', 'PELAPOR_NIK_MASKED', 'PELAPOR_HUBUNGAN', 'SAKSI_JSON', 'DOKUMEN_PENDUKUNG', 'NO_PENGANTAR_DESA', 'STATUS_PROSES', 'TEMPLATE_VERSI', 'DRIVE_FILE_ID', 'DRIVE_URL', 'PENGUNGGAH', 'CREATED_AT', 'UPDATED_AT' ]
  },
  PINDAH: {
    sheetName: 'PINDAH',
    headers: ['ID', 'TAHUN', 'NO_URUT', 'NO_REGISTER', 'TGL_PENCATATAN', 'TGL_RENCANA_PINDAH', 'PENDUDUK_ID', 'PEMOHON_NAMA', 'PEMOHON_NIK_ENC', 'PEMOHON_NIK_MASKED', 'PEMOHON_NIK_HMAC', 'JENIS_KELAMIN', 'KEWARGANEGARAAN', 'NO_KK_MASKED', 'ALAMAT_ASAL', 'RT_RW_ASAL', 'DUSUN_ASAL', 'ALAMAT_TUJUAN', 'DESA_TUJUAN', 'KEC_TUJUAN', 'KAB_TUJUAN', 'PROV_TUJUAN', 'KLASIFIKASI_PINDAH', 'ALASAN_PINDAH', 'JENIS_KEPINDAHAN', 'JUMLAH_PINDAH', 'PENGIKUT_KELUARGA_JSON', 'DOKUMEN_PENDUKUNG', 'NO_PENGANTAR_DESA', 'STATUS_PROSES', 'TEMPLATE_VERSI', 'DRIVE_FILE_ID', 'DRIVE_URL', 'PENGUNGGAH', 'CREATED_AT', 'UPDATED_AT' ]
  },
  DATANG: {
    sheetName: 'DATANG',
    headers: ['ID', 'TAHUN', 'NO_URUT', 'NO_REGISTER', 'TGL_PENCATATAN', 'TGL_KEDATANGAN', 'PEMOHON_NAMA', 'PEMOHON_NIK_ENC', 'PEMOHON_NIK_MASKED', 'PEMOHON_NIK_HMAC', 'JENIS_KELAMIN', 'KEWARGANEGARAAN', 'NO_KK_ASAL_MASKED', 'ALAMAT_ASAL', 'DESA_ASAL', 'KEC_ASAL', 'KAB_ASAL', 'PROV_ASAL', 'ALAMAT_TUJUAN', 'RT_RW_TUJUAN', 'DUSUN_TUJUAN', 'KLASIFIKASI_DATANG', 'ALASAN_DATANG', 'JUMLAH_DATANG', 'ANGGOTA_DATANG_JSON', 'NO_SKP_ASAL', 'DOKUMEN_PENDUKUNG', 'STATUS_PROSES', 'TEMPLATE_VERSI', 'DRIVE_FILE_ID', 'DRIVE_URL', 'PENGUNGGAH', 'CREATED_AT', 'UPDATED_AT']
  },
  REGULASI_DESA: {
    sheetName: 'REGULASI_DESA',
    headers: [ 'ID', 'TAHUN', 'NO_URUT', 'NO_REGISTER', 'JENIS_PRODUK', 'NOMOR_DOKUMEN', 'TAHUN_DOKUMEN', 'TGL_PENETAPAN', 'TGL_KESEPAKATAN_BPD', 'NO_TGL_DILAPORKAN', 'JUDUL_TENTANG', 'RINGKASAN', 'STATUS_HUKUM', 'RELASI_PRODUK_ID', 'RELASI_NOMOR_DOKUMEN', 'JENIS_PENGUNDANGAN', 'NOMOR_LEMBARAN_BERITA', 'TGL_PENGUNDANGAN', 'RIWAYAT_STATUS_JSON', 'FILE_UTAMA_ID', 'FILE_UTAMA_URL', 'LAMPIRAN_JSON', 'KET', 'TEMPLATE_VERSI', 'PENGUNGGAH', 'CREATED_AT', 'UPDATED_AT']
  }
};

/**
 * Peta sinonim/alias header kolom agar kode selalu kompatibel baik dengan
 * header produksi maupun nama kanonik lama/baru.
 */
var DIGARSARI_COLUMN_ALIASES = {
  ID: ['ID', 'USER_ID', 'ID_PEGAWAI'],
  USER_ID: ['USER_ID', 'ID'],
  ID_PEGAWAI: ['ID_PEGAWAI', 'ID'],
  NAMA: ['NAMA', 'NAMA_PENGGUNA', 'NAMA_LENGKAP'],
  NAMA_PENGGUNA: ['NAMA_PENGGUNA', 'NAMA'],
  NAMA_LENGKAP: ['NAMA_LENGKAP', 'NAMA'],
  EMAIL: ['EMAIL', 'EMAIL_GOOGLE'],
  EMAIL_GOOGLE: ['EMAIL_GOOGLE', 'EMAIL'],
  LAST_LOGIN: ['LAST_LOGIN', 'TERAKHIR_LOGIN'],
  TERAKHIR_LOGIN: ['TERAKHIR_LOGIN', 'LAST_LOGIN'],
  TGL_LAHIR: ['TGL_LAHIR', 'TANGGAL_LAHIR'],
  TANGGAL_LAHIR: ['TANGGAL_LAHIR', 'TGL_LAHIR'],
  METADATA_JSON: ['RINCIAN', 'METADATA_JSON', 'METADATA'],
  RINCIAN: ['RINCIAN', 'METADATA_JSON', 'METADATA'],
  FILE_ID: ['DRIVE_FILE_ID', 'FILE_ID'],
  DRIVE_FILE_ID: ['DRIVE_FILE_ID', 'FILE_ID'],
  FILE_URL: ['DRIVE_URL', 'FILE_URL'],
  DRIVE_URL: ['DRIVE_URL', 'FILE_URL'],
  TARGET_SHEET: ['JENIS_DOKUMEN', 'TARGET_SHEET'],
  JENIS_DOKUMEN: ['JENIS_DOKUMEN', 'TARGET_SHEET'],
  TARGET_ID: ['ID_DOKUMEN', 'TARGET_ID'],
  ID_DOKUMEN: ['ID_DOKUMEN', 'TARGET_ID'],
  DESCRIPTION: ['DESCRIPTION', 'KETERANGAN'],
  KETERANGAN: ['KETERANGAN', 'DESCRIPTION']
};

/**
 * Katalog rujukan kode klasifikasi arsip (sekaligus seed awal & fallback sheet KLASIFIKASI_ARSIP):
 * - Utama: Perbup Pangandaran No. 35.A Tahun 2018 (78 kode)
 * - Pelengkap: Permendagri No. 83 Tahun 2022 (50 kode)
 */
var DIGARSARI_KODE_KLASIFIKASI = [
  // HM - HUBUNGAN MASYARAKAT
  { code: 'HM.01', label: 'HM.01 — Penerangan dan Publikasi', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'HM.02', label: 'HM.02 — Dengar Pendapat / Hearing', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'HM.03.03', label: 'HM.03.03 — Hubungan Antar Lembaga: Instansi Vertikal', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'HM.03.04', label: 'HM.03.04 — Hubungan Antar Lembaga: Organisasi Kemasyarakatan', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'HM.03.05', label: 'HM.03.05 — Hubungan Antar Lembaga: Perguruan Tinggi/Sekolah', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'HM.04.01', label: 'HM.04.01 — Keprotokolan: Upacara/Acara Kedinasan', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'HM.05', label: 'HM.05 — Dokumentasi dan Penerbitan', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },

  // HK - HUKUM
  { code: 'HK.02.01', label: 'HK.02.01 — Produk Hukum: Proses Penyusunan Peraturan Daerah', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'HK.02.02', label: 'HK.02.02 — Produk Hukum: Proses Penyusunan Peraturan Bupati', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'HK.02.03', label: 'HK.02.03 — Produk Hukum: Proses Penyusunan Keputusan Bupati', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'HK.03.01', label: 'HK.03.01 — Perjanjian Kerjasama Dalam Negeri', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'HK.06.01', label: 'HK.06.01 — Telaah Hukum Internal', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'HK.07.01', label: 'HK.07.01 — Sosialisasi Hukum', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'HK.08.01', label: 'HK.08.01 — Dokumentasi Hukum', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },

  // TU - KETATAUSAHAAN
  { code: 'TU.01.01', label: 'TU.01.01 — Pengurusan Surat Masuk', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'TU.01.02', label: 'TU.01.02 — Pengurusan Surat Keluar', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'TU.01.03', label: 'TU.01.03 — Korespondensi Internal', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'TU.02', label: 'TU.02 — Penggandaan Surat Masuk', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'TU.03', label: 'TU.03 — Agenda Kegiatan', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'TU.04', label: 'TU.04 — Rapat/Rakor/Rakernis', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },

  // OT - ORGANISASI DAN TATA LAKSANA
  { code: 'OT.01.01', label: 'OT.01.01 — Struktur Organisasi', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'OT.01.02', label: 'OT.01.02 — Uraian Tugas', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'OT.02', label: 'OT.02 — Hubungan / Mekanisme Kerja', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'OT.03', label: 'OT.03 — Ketatalaksanaan', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },

  // PL, RT, PR, PP, WAS - PERLENGKAPAN, KERUMAHTANGGAAN, PERENCANAAN, LITBANG, PENGAWASAN
  { code: 'PL.04.00', label: 'PL.04.00 — Penerimaan / Realisasi Pengadaan: Alat Tulis Kantor', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PL.08', label: 'PL.08 — Inventarisasi Perlengkapan', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'RT.01.01', label: 'RT.01.01 — Perjalanan Dinas Pimpinan: Dalam Negeri', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'RT.03.05', label: 'RT.03.05 — Kantor: Kebersihan Kantor', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PR.01.02', label: 'PR.01.02 — Usulan Perencanaan: Usulan langsung Masyarakat On Line dan manual', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PR.02', label: 'PR.02 — Musyawarah Perencanaan Pembangunan (Musrenbang)', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PR.04.01', label: 'PR.04.01 — Rencana Kerja Tahunan: RKPD', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PR.10.01', label: 'PR.10.01 — Laporan Berkala (Laporan Triwulan dan Semesteran)', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PP.06.02', label: 'PP.06.02 — Kerjasama Litbang Dengan Perguruan Tinggi', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'WAS.08.02', label: 'WAS.08.02 — Penanganan/Tindak Lanjut atas Pengaduan Masyarakat', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },

  // KU, KP, DK, AR - KEUANGAN, KEPEGAWAIAN, KEDIKLATAN, KEARSIPAN
  { code: 'KU.03.02.04', label: 'KU.03.02.04 — Pendapatan Asli Daerah: Pajak Air Permukaan', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KU.03.04.05', label: 'KU.03.04.05 — Penerimaan Hibah (APBN/Pemda/Pihak Ketiga)', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KU.03.11.06', label: 'KU.03.11.06 — Belanja Tidak Langsung: Bantuan Sosial', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KU.03.11.07', label: 'KU.03.11.07 — Belanja Tidak Langsung: Bantuan Keuangan Pemerintah Pusat', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KU.06.01', label: 'KU.06.01 — Pertanggungjawaban: Buku Kas Umum (BKU)', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KP.02.01', label: 'KP.02.01 — Penerimaan Pegawai', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KP.03.01.01', label: 'KP.03.01.01 — Pembinaan Karir: Surat Perintah/Surat Tugas/SK/Surat Ijin', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KP.04.07', label: 'KP.04.07 — Usul Pengangkatan dan Pemberhentian dalam Jabatan', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KP.05.04', label: 'KP.05.04 — Mutasi Keluarga: Akte Kelahiran Anak', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KP.05.06', label: 'KP.05.06 — Mutasi Keluarga: Surat Keterangan Meninggal Dunia', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KP.11.01', label: 'KP.11.01 — Administrasi Pegawai: Surat Perintah Dinas/Surat Tugas', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'DK.03', label: 'DK.03 — Diklat Fungsional, Teknis Umum dan Teknis Substantif', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'AR.03.01.01', label: 'AR.03.01.01 — Pencatatan Arsip (Buku Agenda, Kartu Kendali, Ekspedisi)', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'AR.03.05.03', label: 'AR.03.05.03 — Alih Media: Berita Acara', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'AR.05.04', label: 'AR.05.04 — Jasa Kearsipan: Otomasi Kearsipan', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },

  // SB, PU, MD - KESBANGPOL, PEMERINTAHAN UMUM, PEMBERDAYAAN MASYARAKAT & DESA
  { code: 'SB.03.01', label: 'SB.03.01 — Ketahanan Seni', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'SB.03.02', label: 'SB.03.02 — Ketahanan Budaya', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'SB.03.03', label: 'SB.03.03 — Agama dan Kepercayaan', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PU.01.04', label: 'PU.01.04 — Fasilitasi Kecamatan', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PU.01.05', label: 'PU.01.05 — Fasilitasi Pelayanan Umum', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PU.03.03', label: 'PU.03.03 — Perlindungan Masyarakat', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PU.04.04', label: 'PU.04.04 — Pertanahan dan Kawasan Khusus', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'MD.01.01', label: 'MD.01.01 — Pemerintahan Desa: Fasilitasi Pengembangan Desa', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'MD.01.02.01', label: 'MD.01.02.01 — Pembinaan Administrasi Pemerintahan Desa', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'MD.01.03', label: 'MD.01.03 — Fasilitasi Permusyawaratan Desa (BPD)', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'MD.01.04.01', label: 'MD.01.04.01 — Pembinaan Pengelolaan Keuangan Desa', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'MD.01.04.02', label: 'MD.01.04.02 — Pelaksanaan Pengelolaan Aset Desa', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'MD.02.01.01', label: 'MD.02.01.01 — Pembinaan Penataan Lembaga Masyarakat di Desa', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'MD.02.02.01', label: 'MD.02.02.01 — Fasilitasi Pembentukan Badan Usaha Milik Desa (BUMDes)', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'MD.02.03.01', label: 'MD.02.03.01 — Inventarisasi Potensi Masyarakat (Profil Desa)', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'MD.03.01', label: 'MD.03.01 — Pemberdayaan Adat dan Sosial Budaya: Budaya Nusantara', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'MD.03.03', label: 'MD.03.03 — Pemberdayaan dan Kesejahteraan Keluarga (PKK)', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'MD.04.01.01', label: 'MD.04.01.01 — Pembinaan & Pengembangan Usaha Pertanian, Agribisnis & Lumbung Pangan', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'MD.05.03.01', label: 'MD.05.03.01 — Pembinaan Pengelolaan Prasarana Air dan Sanitasi Lingkungan', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },

  // KK, KS, SS, PW, LS, PN, PU - KEPENDUDUKAN, KESEHATAN, SOSIAL, PARIWISATA, LINGKUNGAN, PERTANIAN, PU
  { code: 'KK.01.04', label: 'KK.01.04 — Kependudukan: KTP (Kartu Tanda Penduduk)', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KK.01.05', label: 'KK.01.05 — Kependudukan: KK (Kartu Keluarga)', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KK.01.06', label: 'KK.01.06 — Kependudukan: KIA (Kartu Identitas Anak)', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KK.01.08', label: 'KK.01.08 — Perpindahan Penduduk Dalam Wilayah Indonesia', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KK.02.01', label: 'KK.02.01 — Pencatatan Sipil: Kelahiran', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KK.02.02', label: 'KK.02.02 — Pencatatan Sipil: Kematian', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KS.02.16.02', label: 'KS.02.16.02 — Sanitasi Total Berbasis Masyarakat (STBM)', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KS.03.01.02', label: 'KS.03.01.02 — Pemantauan Pertumbuhan Anak (Posyandu)', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'KS.17.02.04', label: 'KS.17.02.04 — Promosi Kesehatan: Kawasan Tanpa Rokok', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'SS.02.06', label: 'SS.02.06 — Jaminan Sosial (Bantuan Langsung & Tunjangan)', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'SS.03.01.07', label: 'SS.03.01.07 — Kelembagaan Karang Taruna', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'SS.03.05', label: 'SS.03.05 — Penanggulangan Kemiskinan Perkotaan dan Perdesaan', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PW.01.02', label: 'PW.01.02 — Pengembangan Daya Tarik Wisata', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PW.01.03.01', label: 'PW.01.03.01 — Industri Pariwisata: Daya Tarik Wisata, Akomodasi, Jasa Makan Minum & Tirta', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PW.01.04.02', label: 'PW.01.04.02 — Pemberdayaan Masyarakat Destinasi Pariwisata: Peningkatan Kapasitas Masyarakat Desa', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'LS.04', label: 'LS.04 — Pengelolaan Sampah', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PN.01.03.01', label: 'PN.01.03.01 — Budidaya Ternak: Ternak Sapi dan Kerbau Potong', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PU.05.01.06', label: 'PU.05.01.06 — Perizinan PU: Ijin Pembangunan Sumur Bor/Artesis', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PU.11.02.02', label: 'PU.11.02.02 — Air Minum: Penyediaan Fasilitas / Air Bersih', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },
  { code: 'PU.12.01.04', label: 'PU.12.01.04 — Pembangunan / Pembuatan Jalan Desa/Perkebunan', group: 'PERBUP_35A', ref: 'Perbup Pangandaran 35.A/2018' },

  // 000 - UMUM
  { code: '000.1.1', label: '000.1.1 — Telekomunikasi', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.1.2', label: '000.1.2 — Perjalanan Dinas Dalam Negeri', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.1.2.1', label: '000.1.2.1 — Perjalanan Dinas Kepala Daerah', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.1.2.3', label: '000.1.2.3 — Perjalanan Dinas Pegawai', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.1.4', label: '000.1.4 — Penggunaan Fasilitas Kantor', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.1.5', label: '000.1.5 — Rapat Pimpinan', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.1.10', label: '000.1.10 — Pengurusan Surat / Tata Persuratan', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.2.1', label: '000.2.1 — Inventarisasi dan Eksplorasi Perlengkapan', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.2.3', label: '000.2.3 — Pendistribusian dan Penghapusan Barang', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.3', label: '000.3 — Pengadaan Barang dan Jasa', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.4.1', label: '000.4.1 — Perpustakaan (Deposit & Pengembangan Koleksi)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.4.14', label: '000.4.14 — Pembudayaan Kegemaran Membaca dan Literasi', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.5.1', label: '000.5.1 — Pembinaan Kearsipan', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.5.3', label: '000.5.3 — Pengelolaan Arsip Dinamis', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.5.3.1', label: '000.5.3.1 — Penciptaan Arsip (Buku Agenda, Kartu Kendali, Ekspedisi)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.5.4', label: '000.5.4 — Penyusutan dan Pemusnahan Arsip', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.7.1', label: '000.7.1 — Perencanaan Pembangunan (Musrenbang / RPJM / RKP)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.7.2', label: '000.7.2 — Koordinasi dan Sinkronisasi Perencanaan Pembangunan', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.7.3', label: '000.7.3 — Monitoring, Evaluasi, dan Pelaporan Pembangunan', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '000.8.3', label: '000.8.3 — Tata Laksana dan Standar Operasional Prosedur (SOP)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },

  // 100 - PEMERINTAHAN
  { code: '100.1.4', label: '100.1.4 — Pembagian Wilayah dan Penegasan Batas Wilayah', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '100.2.1', label: '100.2.1 — Pemerintahan Umum dan Kerja Sama Antar Daerah/Lembaga', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '100.2.2', label: '100.2.2 — Dekonsentrasi dan Tugas Pembantuan', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '100.3.1', label: '100.3.1 — Produk Hukum Bersifat Pengaturan (Peraturan)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '100.3.2', label: '100.3.2 — Produk Hukum Bersifat Penetapan (Keputusan)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '100.3.4', label: '100.3.4 — Dokumentasi dan Informasi Hukum (JDIH)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '100.3.5', label: '100.3.5 — Bantuan Hukum dan Penyelesaian Sengketa', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },

  // 200 & 300 - POLITIK, PEMILU, KEAMANAN & KETERTIBAN
  { code: '200.1.2', label: '200.1.2 — Pembinaan Ideologi, Wawasan Kebangsaan & Ketahanan Nasional', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '200.1.4', label: '200.1.4 — Organisasi Kemasyarakatan (Ormas)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '200.2.1', label: '200.2.1 — Pemilihan Umum dan Pemilihan Kepala Daerah', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '300.1.1', label: '300.1.1 — Ketenteraman dan Ketertiban Umum (Linmas / Satpol PP)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '300.2.1', label: '300.2.1 — Pencegahan dan Kesiapsiagaan Bencana', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '300.2.3', label: '300.2.3 — Tanggap Darurat, Rehabilitasi, dan Rekonstruksi Bencana', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },

  // 400 - KESEJAHTERAAN RAKYAT
  { code: '400.2.1', label: '400.2.1 — Pemberdayaan Perempuan dan Perlindungan Anak', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.3.1', label: '400.3.1 — Pendidikan Anak Usia Dini (PAUD) dan Pendidikan Masyarakat', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.3.5', label: '400.3.5 — Pendidikan Dasar (SD / SMP)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.4.1', label: '400.4.1 — Pembudayaan Olahraga dan Keolahragaan Masyarakat', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.5.1', label: '400.5.1 — Kepemudaan dan Karang Taruna', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.6.1', label: '400.6.1 — Pelestarian Cagar Budaya, Adat Istiadat, dan Kesenian', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.7.1', label: '400.7.1 — Pelayanan Kesehatan Masyarakat dan Posyandu', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.7.22', label: '400.7.22 — Promosi Kesehatan, PHBS, dan Kesehatan Lingkungan', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.8.1', label: '400.8.1 — Pembinaan Kehidupan Beragama dan Sarana Ibadah', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.9.1', label: '400.9.1 — Rehabilitasi dan Perlindungan Jaminan Sosial (DTKS / Bansos)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.9.14', label: '400.9.14 — Penanganan Fakir Miskin dan Bantuan Langsung Tunai', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.10.1', label: '400.10.1 — Penataan Desa (Pembentukan, Penghapusan, Penggabungan, Batas Desa)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.10.2', label: '400.10.2 — Penyelenggaraan Pemerintahan Desa (Kepala Desa, Perangkat Desa, BPD)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.10.2.1', label: '400.10.2.1 — Pemilihan, Pengangkatan, dan Pemberhentian Kepala Desa', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.10.2.2', label: '400.10.2.2 — Pengangkatan dan Pemberhentian Perangkat Desa', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.10.2.3', label: '400.10.2.3 — Badan Permusyawaratan Desa (BPD)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.10.2.4', label: '400.10.2.4 — Musyawarah Desa (Musdes)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.10.3', label: '400.10.3 — Administrasi Pemerintahan Desa dan Profil Desa', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.10.4', label: '400.10.4 — Keuangan dan Aset Desa (APBDes, Dana Desa, ADD, Inventaris Desa)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.10.5', label: '400.10.5 — Pembangunan Desa dan Kawasan Perdesaan', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.10.6', label: '400.10.6 — Lembaga Kemasyarakatan Desa (LPM, RT/RW, PKK, Posyandu)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.10.7', label: '400.10.7 — Badan Usaha Milik Desa (BUMDesa)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.12.1', label: '400.12.1 — Pendaftaran Penduduk (KK, KTP-el, KIA, Pindah Datang)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.12.2', label: '400.12.2 — Pencatatan Sipil (Kelahiran, Kematian, Perkawinan, Perceraian)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.12.3', label: '400.12.3 — Pengelolaan Informasi Administrasi Kependudukan (SIAK)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.13.1', label: '400.13.1 — Keluarga Berencana dan Ketahanan Keluarga', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '400.14.1', label: '400.14.1 — Hubungan Masyarakat, Keprotokolan, dan Publikasi', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },

  // 500 - PEREKONOMIAN
  { code: '500.1.1', label: '500.1.1 — Ketahanan Pangan dan Ketersediaan Pangan', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '500.3.1', label: '500.3.1 — Koperasi dan Usaha Mikro, Kecil, dan Menengah (UMKM)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '500.6.1', label: '500.6.1 — Pertanian Tanaman Pangan dan Hortikultura', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '500.7.1', label: '500.7.1 — Peternakan dan Kesehatan Hewan', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '500.12.1', label: '500.12.1 — Komunikasi, Informatika, dan Layanan Internet/Desa Digital', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '500.13.1', label: '500.13.1 — Pengembangan Destinasi Pariwisata dan Ekonomi Kreatif', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '500.17.1', label: '500.17.1 — Pertanahan (Pendaftaran Tanah / PTSL / Sengketa Tanah)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },

  // 600, 700, 800, 900
  { code: '600.1.1', label: '600.1.1 — Pekerjaan Umum (Jalan, Jembatan, Irigasi, Air Bersih)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '600.2.1', label: '600.2.1 — Perumahan Rakyat dan Kawasan Permukiman (Rutilahu)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '600.4.1', label: '600.4.1 — Pengelolaan Lingkungan Hidup, Persampahan, dan Sanitasi', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '700.1.1', label: '700.1.1 — Pengawasan Internal, Audit, dan Tindak Lanjut Pemeriksaan', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '800.1.1', label: '800.1.1 — Kepegawaian (Formasi, Pengadaan, Mutasi, Disiplin)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '800.2.1', label: '800.2.1 — Pendidikan dan Pelatihan (Bimtek / Diklat Aparatur)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' },
  { code: '900.1.1', label: '900.1.1 — Keuangan Daerah (Anggaran, Perbendaharaan, Akuntansi, Pajak)', group: 'PERMENDAGRI_83', ref: 'Permendagri 83/2022' }
];

/**
 * Mengambil salinan daftar nama header default untuk sheet tertentu.
 */
function getSchemaHeaders(sheetKey) {
  var key = String(sheetKey || '').trim().toUpperCase();
  var def = DIGARSARI_SHEET_SCHEMA[key];
  return def && Array.isArray(def.headers) ? def.headers.slice() : [];
}

/**
 * Mencari indeks kolom (0-based) dalam array header aktual menggunakan
 * nama kolom kanonik maupun daftar aliasnya.
 */
function resolveHeaderIndex0(actualHeaders, colName) {
  if (!Array.isArray(actualHeaders) || actualHeaders.length === 0) return -1;
  var target = String(colName || '').trim().toUpperCase();
  var candidates = DIGARSARI_COLUMN_ALIASES[target] || [target];

  var normHeaders = actualHeaders.map(function (h) {
    return String(h || '').trim().toUpperCase();
  });

  for (var c = 0; c < candidates.length; c++) {
    var idx = normHeaders.indexOf(candidates[c]);
    if (idx !== -1) return idx;
  }
  return -1;
}

/**
 * Menghasilkan peta indeks kolom (0-based) dari baris header aktual sheet,
 * lengkap dengan fallback ke indeks skema default jika ada kolom yang belum muncul.
 */
function resolveSheetColumnMap0(sheetKey, actualHeaders) {
  var headers = (Array.isArray(actualHeaders) && actualHeaders.length > 0)
    ? actualHeaders
    : getSchemaHeaders(sheetKey);

  var schemaHeaders = getSchemaHeaders(sheetKey);
  var map = {};

  // Petakan semua header aktual apa adanya
  for (var i = 0; i < headers.length; i++) {
    var h = String(headers[i] || '').trim().toUpperCase();
    if (h) map[h] = i;
  }

  // Petakan semua kunci skema + alias kanonik agar pemanggil selalu menemukan indeks yang tepat
  var allCanonicalKeys = schemaHeaders.concat(Object.keys(DIGARSARI_COLUMN_ALIASES));
  for (var k = 0; k < allCanonicalKeys.length; k++) {
    var key = String(allCanonicalKeys[k] || '').trim().toUpperCase();
    if (!key) continue;
    var foundIdx = resolveHeaderIndex0(headers, key);
    if (foundIdx !== -1) {
      map[key] = foundIdx;
    } else if (map[key] === undefined) {
      var fallbackIdx = getColIndex0(sheetKey, key);
      if (fallbackIdx !== -1) map[key] = fallbackIdx;
    }
  }

  return map;
}

/**
 * Mengambil indeks kolom berbasis 0 dari skema default.
 */
function getColIndex0(sheetKey, colName) {
  var headers = getSchemaHeaders(sheetKey);
  return resolveHeaderIndex0(headers, colName);
}

/**
 * Mengambil indeks kolom berbasis 1 (mendukung header aktual jika disertakan).
 */
function getColIndex1(sheetKey, colName, actualHeaders) {
  var idx0 = (Array.isArray(actualHeaders) && actualHeaders.length > 0)
    ? resolveHeaderIndex0(actualHeaders, colName)
    : getColIndex0(sheetKey, colName);
  return idx0 >= 0 ? (idx0 + 1) : -1;
}

/**
 * Mengembalikan peta indeks kolom (0-based) untuk sheet tertentu (mendukung actualHeaders).
 */
function getSchemaColumnMap0(sheetKey, actualHeaders) {
  return resolveSheetColumnMap0(sheetKey, actualHeaders);
}

/**
 * Menyusun array baris sesuai urutan header aktual sheet dari objek key-value
 * (mendukung alias kolom produksi maupun kanonik).
 */
function buildSchemaRow(sheetKey, recordMap, fallbackRow, actualHeaders) {
  var headers = (Array.isArray(actualHeaders) && actualHeaders.length > 0)
    ? actualHeaders
    : getSchemaHeaders(sheetKey);
  var src = (recordMap && typeof recordMap === 'object') ? recordMap : {};
  var base = Array.isArray(fallbackRow) ? fallbackRow : [];

  var srcUpper = {};
  Object.keys(src).forEach(function (k) {
    if (src[k] !== undefined) {
      srcUpper[String(k || '').trim().toUpperCase()] = src[k];
    }
  });

  return headers.map(function (colName, idx) {
    var colUpper = String(colName || '').trim().toUpperCase();
    if (Object.prototype.hasOwnProperty.call(srcUpper, colUpper)) {
      return srcUpper[colUpper];
    }
    var aliases = DIGARSARI_COLUMN_ALIASES[colUpper] || [];
    for (var a = 0; a < aliases.length; a++) {
      var aliasKey = aliases[a];
      if (Object.prototype.hasOwnProperty.call(srcUpper, aliasKey)) {
        return srcUpper[aliasKey];
      }
    }
    return idx < base.length ? base[idx] : '';
  });
}

/**
 * Mengonversi satu baris array sheet menjadi objek terstruktur berdasarkan header aktual/skema.
 */
function mapRowToSchemaObject(row, sheetKey, actualHeaders) {
  var headers = (Array.isArray(actualHeaders) && actualHeaders.length > 0)
    ? actualHeaders
    : getSchemaHeaders(sheetKey);
  var obj = {};
  if (!Array.isArray(row) || headers.length === 0) return obj;

  for (var i = 0; i < headers.length; i++) {
    var key = String(headers[i] || '').trim();
    if (!key) continue;
    var val = (i < row.length && row[i] !== undefined && row[i] !== null) ? row[i] : '';
    obj[key] = val;
    obj[key.toUpperCase()] = val;
    obj[key.toLowerCase()] = val;
  }
  return obj;
}
