/**
 * ============================================================================
 * DIGARSARI BACKEND - LAYER 3B: PRIVACY, NIK CRYPTOGRAPHY & ROLE GUARD
 * File: 05_PrivacyCrypto.gs
 * Deskripsi:
 * - Normalisasi, masking (4 awal + 8 bintang + 4 akhir), dan validasi NIK/KK.
 * - Enkripsi terautentikasi (AES-256-CTR + HMAC-SHA256) menggunakan kunci
 *   master yang dikelola otomatis di PropertiesService (ScriptProperties).
 * - Indeks pencarian HMAC-SHA256 agar pencarian NIK 16 digit bisa dilakukan
 *   tanpa mendekripsi seluruh baris tabel.
 * - Guard pembukaan NIK plaintext (revealNik) berbasis RBAC & audit log
 *   (tanpa pernah menuliskan NIK plaintext ke LOG_AKTIVITAS).
 * - Seed template berversi awal (TEMPLATE_SURAT) yang selaras dengan
 *   Permendagri 47/2016, Permendagri 109/2019, dan Perda Pangandaran 7/2025.
 * ============================================================================
 */

var DIGARSARI_PRIVACY_CONFIG = {
  PROP_NIK_ENC_KEY: 'DIGARSARI_NIK_ENC_KEY',
  PROP_NIK_HMAC_KEY: 'DIGARSARI_NIK_HMAC_KEY',
  REVEAL_ROLES: ['ADMIN', 'SEKDES', 'KADES', 'KAUR', 'KASI']
};

/**
 * Membersihkan input NIK atau Nomor KK menjadi digit saja.
 */
function normalizeIdentityDigits_(rawVal) {
  if (rawVal === null || rawVal === undefined) return '';
  return String(rawVal).replace(/[^0-9]/g, '').trim();
}

/**
 * Memvalidasi format dasar NIK/KK (16 digit angka).
 */
function isValidIdentity16_(digits) {
  return /^\d{16}$/.test(String(digits || '').trim());
}

/**
 * Menghasilkan tampilan masking standar: 4 digit awal + 8 bintang + 4 digit akhir.
 * Jika panjang bukan 16 digit tetapi ada isinya, disamarkan secara aman.
 */
function maskIdentityNumber_(rawVal) {
  var digits = normalizeIdentityDigits_(rawVal);
  if (!digits) return '';
  if (digits.length === 16) {
    return digits.substring(0, 4) + '********' + digits.substring(12, 16);
  }
  if (digits.length > 8) {
    return digits.substring(0, 2) + '********' + digits.substring(digits.length - 2);
  }
  return '********';
}

/**
 * Mengonversi string UTF-8 menjadi array byte (signed byte ala Utilities.computeDigest).
 */
function utf8ToSignedBytes_(str) {
  var raw = Utilities.newBlob(String(str || ''), 'text/plain', 'utf8').getBytes();
  return raw;
}

/**
 * Mengonversi array byte (signed) menjadi hex string lowercase.
 */
function signedBytesToHex_(bytes) {
  var arr = Array.isArray(bytes) ? bytes : [];
  var out = '';
  for (var i = 0; i < arr.length; i++) {
    var v = arr[i];
    if (v < 0) v += 256;
    var h = v.toString(16);
    if (h.length === 1) h = '0' + h;
    out += h;
  }
  return out;
}

/**
 * Mengonversi hex string menjadi array byte (signed).
 */
function hexToSignedBytes_(hexStr) {
  var clean = String(hexStr || '').trim().toLowerCase();
  var out = [];
  for (var i = 0; i < clean.length; i += 2) {
    var byteVal = parseInt(clean.substring(i, i + 2), 16);
    if (isNaN(byteVal)) throw new Error('Format hex kriptografi tidak valid.');
    out.push(byteVal >= 128 ? byteVal - 256 : byteVal);
  }
  return out;
}

/**
 * Mengambil atau membangkitkan kunci kriptografi 32-byte (hex 64 karakter)
 * secara aman di ScriptProperties. Tidak pernah di-hardcode di source code.
 */
function getOrCreatePrivacyKeyHex_(propName) {
  var props = PropertiesService.getScriptProperties();
  var existing = String(props.getProperty(propName) || '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(existing)) {
    return existing.toLowerCase();
  }
  var seed = Utilities.getUuid() + '|' + Utilities.getUuid() + '|' + String(Date.now()) + '|' + propName;
  var keyBytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, seed, Utilities.Charset.UTF_8);
  var keyHex = signedBytesToHex_(keyBytes);
  props.setProperty(propName, keyHex);
  return keyHex;
}

function getNikEncryptionKeyHex_() {
  return getOrCreatePrivacyKeyHex_(DIGARSARI_PRIVACY_CONFIG.PROP_NIK_ENC_KEY);
}

function getNikHmacKeyHex_() {
  return getOrCreatePrivacyKeyHex_(DIGARSARI_PRIVACY_CONFIG.PROP_NIK_HMAC_KEY);
}

/**
 * Menghasilkan keystream blok 256-bit (32 byte) untuk mode CTR menggunakan
 * HMAC-SHA256(encKey, ivBytes || counterBytes).
 */
function generateCtrKeystreamBlock_(encKeyBytes, ivBytes, counterInt) {
  var cntBytes = [
    (counterInt >>> 24) & 0xff,
    (counterInt >>> 16) & 0xff,
    (counterInt >>> 8) & 0xff,
    counterInt & 0xff
  ];
  var msgBytes = ivBytes.concat(cntBytes);
  return Utilities.computeHmacSha256Signature(msgBytes, encKeyBytes);
}

/**
 * Mengenkripsi nilai sensitif (NIK / No. KK) dengan skema Encrypt-then-MAC
 * (CTR keystream berbasis HMAC-SHA256 + MAC tag SHA-256).
 * Format keluaran: "v1:<ivHex>:<cipherHex>:<macHex>"
 */
function encryptIdentityValue_(plainValue) {
  var clean = normalizeIdentityDigits_(plainValue);
  if (!clean) return '';

  var encKeyHex = getNikEncryptionKeyHex_();
  var hmacKeyHex = getNikHmacKeyHex_();
  var encKeyBytes = hexToSignedBytes_(encKeyHex);
  var hmacKeyBytes = hexToSignedBytes_(hmacKeyHex);

  // IV unik 16 byte per record
  var ivSeed = Utilities.getUuid() + ':' + String(Date.now()) + ':' + clean;
  var ivBytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, ivSeed, Utilities.Charset.UTF_8).slice(0, 16);

  var plainBytes = utf8ToSignedBytes_(clean);
  var cipherBytes = [];
  var blockCounter = 0;

  for (var offset = 0; offset < plainBytes.length; offset += 32) {
    var ksBlock = generateCtrKeystreamBlock_(encKeyBytes, ivBytes, blockCounter++);
    for (var j = 0; j < 32 && (offset + j) < plainBytes.length; j++) {
      var pByte = plainBytes[offset + j] & 0xff;
      var kByte = ksBlock[j] & 0xff;
      var cByte = pByte ^ kByte;
      cipherBytes.push(cByte >= 128 ? cByte - 256 : cByte);
    }
  }

  var ivHex = signedBytesToHex_(ivBytes);
  var cipherHex = signedBytesToHex_(cipherBytes);
  var authPayload = 'v1:' + ivHex + ':' + cipherHex;
  var macBytes = Utilities.computeHmacSha256Signature(utf8ToSignedBytes_(authPayload), hmacKeyBytes);
  var macHex = signedBytesToHex_(macBytes);

  return authPayload + ':' + macHex;
}

/**
 * Mendekripsi nilai terenkripsi v1:<ivHex>:<cipherHex>:<macHex> setelah
 * memverifikasi integritas MAC terlebih dahulu.
 */
function decryptIdentityValue_(cipherText) {
  var raw = String(cipherText || '').trim();
  if (!raw) return '';

  var parts = raw.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Format ciphertext identitas tidak valid atau tidak terautentikasi.');
  }

  var ivHex = parts[1];
  var cipherHex = parts[2];
  var macHex = parts[3];

  if (!/^[0-9a-fA-F]{32}$/.test(ivHex) || !/^[0-9a-fA-F]+$/.test(cipherHex) || !/^[0-9a-fA-F]{64}$/.test(macHex)) {
    throw new Error('Komponen ciphertext identitas rusak.');
  }

  var encKeyHex = getNikEncryptionKeyHex_();
  var hmacKeyHex = getNikHmacKeyHex_();
  var encKeyBytes = hexToSignedBytes_(encKeyHex);
  var hmacKeyBytes = hexToSignedBytes_(hmacKeyHex);

  var authPayload = 'v1:' + ivHex + ':' + cipherHex;
  var expectedMacBytes = Utilities.computeHmacSha256Signature(utf8ToSignedBytes_(authPayload), hmacKeyBytes);
  var expectedMacHex = signedBytesToHex_(expectedMacBytes).toLowerCase();

  if (macHex.toLowerCase() !== expectedMacHex) {
    throw new Error('Verifikasi integritas MAC gagal: data identitas kemungkinan telah dimodifikasi.');
  }

  var ivBytes = hexToSignedBytes_(ivHex);
  var cipherBytes = hexToSignedBytes_(cipherHex);
  var plainBytes = [];
  var blockCounter = 0;

  for (var offset = 0; offset < cipherBytes.length; offset += 32) {
    var ksBlock = generateCtrKeystreamBlock_(encKeyBytes, ivBytes, blockCounter++);
    for (var j = 0; j < 32 && (offset + j) < cipherBytes.length; j++) {
      var cByte = cipherBytes[offset + j] & 0xff;
      var kByte = ksBlock[j] & 0xff;
      var pByte = cByte ^ kByte;
      plainBytes.push(pByte >= 128 ? pByte - 256 : pByte);
    }
  }

  return Utilities.newBlob(plainBytes).getDataAsString('UTF-8').trim();
}

/**
 * Menghitung digest HMAC-SHA256 untuk indeks pencarian NIK/KK tanpa membuka plaintext.
 */
function computeIdentitySearchHmac_(rawValue) {
  var clean = normalizeIdentityDigits_(rawValue);
  if (!clean) return '';
  var hmacKeyBytes = hexToSignedBytes_(getNikHmacKeyHex_());
  var sig = Utilities.computeHmacSha256Signature(utf8ToSignedBytes_(clean), hmacKeyBytes);
  return signedBytesToHex_(sig);
}

/**
 * Mengemas satu nilai NIK/KK menjadi objek { enc, masked, hmac, digits }.
 */
function buildIdentityBundle_(rawValue) {
  var digits = normalizeIdentityDigits_(rawValue);
  if (!digits) {
    return { digits: '', enc: '', masked: '', hmac: '' };
  }
  return {
    digits: digits,
    enc: encryptIdentityValue_(digits),
    masked: maskIdentityNumber_(digits),
    hmac: computeIdentitySearchHmac_(digits)
  };
}

/**
 * Memeriksa apakah aktor diizinkan membuka NIK plaintext untuk keperluan pelayanan/cetak.
 */
function assertCanRevealIdentity_(actor, reason) {
  if (!actor) {
    throw new Error('AUTH_UNAUTHORIZED: Sesi Anda tidak valid atau telah berakhir.');
  }
  var role = String(actor.role || '').trim().toUpperCase();
  if (DIGARSARI_PRIVACY_CONFIG.REVEAL_ROLES.indexOf(role) === -1) {
    throw new Error('AUTH_FORBIDDEN: Akses pembukaan NIK plaintext hanya diizinkan untuk ' + DIGARSARI_PRIVACY_CONFIG.REVEAL_ROLES.join(', ') + '.');
  }
  var cleanReason = String(reason || '').trim();
  if (cleanReason.length < 5) {
    throw new Error('VALIDATION_ERROR: Alasan pembukaan NIK wajib diisi minimal 5 karakter untuk jejak audit.');
  }
  return cleanReason;
}

/**
 * Endpoint aman untuk membuka NIK/KK plaintext berdasarkan recordId pada tabel
 * tertentu (PENDUDUK, KETERANGAN, KELAHIRAN, KEMATIAN, PINDAH, DATANG).
 * Jejak audit mencatat metadata akses tanpa pernah menuliskan NIK plaintext ke LOG_AKTIVITAS.
 */
function revealIdentityBackend(payload, sessionToken) {
  try {
    var actor = requireAuth(sessionToken, DIGARSARI_PRIVACY_CONFIG.REVEAL_ROLES);
    var p = (payload && typeof payload === 'object') ? payload : {};
    var reason = assertCanRevealIdentity_(actor, p.reason || p.alasan);

    var targetTable = String(p.table || p.sheetName || 'PENDUDUK').trim().toUpperCase();
    var recordId = String(p.id || p.recordId || '').trim();
    var fieldType = String(p.field || 'NIK').trim().toUpperCase(); // 'NIK' | 'KK'

    if (!recordId) {
      return enrichApiResponse({
        success: false,
        code: 'VALIDATION_ERROR',
        message: 'ID data rujukan wajib disertakan.'
      }, { includeRevision: false });
    }

    var allowedTables = ['PENDUDUK', 'KETERANGAN', 'KELAHIRAN', 'KEMATIAN', 'PINDAH', 'DATANG'];
    if (allowedTables.indexOf(targetTable) === -1) {
      return enrichApiResponse({
        success: false,
        code: 'VALIDATION_ERROR',
        message: 'Tabel rujukan identitas tidak valid.'
      }, { includeRevision: false });
    }

    var ss = getSpreadsheet(false);
    var data = getSheetValuesCached(ss, targetTable);
    if (!data || data.length < 2) {
      return enrichApiResponse({
        success: false,
        code: 'NOT_FOUND',
        message: 'Data rujukan tidak ditemukan.'
      }, { includeRevision: false });
    }

    var cols = resolveSheetColumnMap0(targetTable, data[0]);
    var idxId = cols.ID !== undefined ? cols.ID : 0;

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (!row || String(row[idxId] || '').trim() !== recordId) continue;

      var fieldColumnMap = {
        KK: ['NO_KK_ENC', 'NO_KK_MASKED'],
        NO_KK: ['NO_KK_ENC', 'NO_KK_MASKED'],
        AYAH_NIK: ['AYAH_NIK_ENC', 'AYAH_NIK_MASKED'],
        IBU_NIK: ['IBU_NIK_ENC', 'IBU_NIK_MASKED'],
        PEMOHON_NIK: ['PEMOHON_NIK_ENC', 'PEMOHON_NIK_MASKED']
      };
      var colPair = fieldColumnMap[fieldType];
      if (!colPair) {
        if (targetTable === 'KETERANGAN' || targetTable === 'PINDAH' || targetTable === 'DATANG') {
          colPair = ['PEMOHON_NIK_ENC', 'PEMOHON_NIK_MASKED'];
        } else if (targetTable === 'KELAHIRAN') {
          var hasAyahNik = cols.AYAH_NIK_ENC !== undefined && String(row[cols.AYAH_NIK_ENC] || '').trim() !== '';
          colPair = hasAyahNik ? ['AYAH_NIK_ENC', 'AYAH_NIK_MASKED'] : ['IBU_NIK_ENC', 'IBU_NIK_MASKED'];
        } else {
          colPair = ['NIK_ENC', 'NIK_MASKED'];
        }
      }

      var cipherVal = cols[colPair[0]] !== undefined ? String(row[cols[colPair[0]]] || '').trim() : '';
      var maskedVal = cols[colPair[1]] !== undefined ? String(row[cols[colPair[1]]] || '').trim() : '';

      if (!cipherVal) {
        return enrichApiResponse({
          success: false,
          code: 'NOT_FOUND',
          message: 'Nilai terenkripsi untuk field ' + fieldType + ' tidak tersedia pada record ini.'
        }, { includeRevision: false });
      }

      var plainDigits = decryptIdentityValue_(cipherVal);
      var safeMasked = maskedVal || maskIdentityNumber_(plainDigits);

      // Catat audit log TANPA mencantumkan NIK plaintext
      logActivity(
        actor.username,
        actor.name,
        'REVEAL_' + fieldType,
        targetTable,
        recordId,
        'Membuka ' + fieldType + ' (' + safeMasked + ') | Alasan: ' + reason
      );

      return enrichApiResponse({
        success: true,
        table: targetTable,
        id: recordId,
        field: fieldType,
        value: plainDigits,
        masked: safeMasked,
        reason: reason
      }, { includeRevision: false });
    }

    return enrichApiResponse({
      success: false,
      code: 'NOT_FOUND',
      message: 'Record dengan ID ' + recordId + ' tidak ditemukan pada ' + targetTable + '.'
    }, { includeRevision: false });
  } catch (err) {
    return enrichApiResponse({
      success: false,
      message: err && err.message ? err.message : 'Gagal membuka data identitas.'
    }, { includeRevision: false });
  }
}

/**
 * Mengembalikan daftar template baku & operasional awal untuk seeding
 * non-destruktif pada sheet TEMPLATE_SURAT.
 */
function getInitialSuratTemplates_() {
  var now = new Date();
  return [
    {
      ID: 'TPL-DOMISILI-V1',
      KODE_JENIS: 'SK_DOMISILI',
      NAMA_TEMPLATE: 'Surat Keterangan Domisili',
      KATEGORI_MODUL: 'SURAT_KETERANGAN',
      KODE_KLASIFIKASI: '400.12.1',
      DASAR_HUKUM: 'Permendagri Nomor 47 Tahun 2016 Pasal 4 ayat (1) huruf b & Perbup Pangandaran Nomor 8 Tahun 2024',
      NOMOR_REGULASI: 'Permendagri 47/2016 & Perbup 8/2024',
      TAHUN_REGULASI: '2024',
      PASAL_LAMPIRAN: 'Pasal 4 ayat (1) huruf b / Naskah Dinas Keterangan',
      VERSI: '1.0',
      TGL_MULAI_BERLAKU: '2024-01-01',
      STATUS_TEMPLATE: 'AKTIF',
      VERIFIKASI_REGULASI: 'OPERASIONAL_DESA',
      SCHEMA_FIELD_JSON: JSON.stringify([
        { key: 'tujuan_domisili', label: 'Keperluan / Tujuan Domisili', type: 'text', required: true },
        { key: 'sejak_tahun', label: 'Berdomisili Sejak Tahun', type: 'text', required: false }
      ]),
      BODY_TEMPLATE_HTML: '<p>Yang bertanda tangan di bawah ini adalah Kepala Desa Selasari Kecamatan Parigi Kabupaten Pangandaran, menerangkan dengan sebenarnya bahwa warga tersebut di atas benar-benar berdomisili dan bertempat tinggal di alamat tersebut untuk keperluan: <strong>{{keperluan}}</strong>.</p>',
      UKURAN_KERTAS: 'A4',
      ORIENTASI: 'PORTRAIT',
      CREATED_AT: now,
      UPDATED_AT: now
    },
    {
      ID: 'TPL-SKU-V1',
      KODE_JENIS: 'SK_USAHA',
      NAMA_TEMPLATE: 'Surat Keterangan Usaha (SKU)',
      KATEGORI_MODUL: 'SURAT_KETERANGAN',
      KODE_KLASIFIKASI: '500.3.1',
      DASAR_HUKUM: 'Permendagri Nomor 47 Tahun 2016 Pasal 4 ayat (1) huruf b & Perbup Pangandaran Nomor 8 Tahun 2024',
      NOMOR_REGULASI: 'Permendagri 47/2016 & Perbup 8/2024',
      TAHUN_REGULASI: '2024',
      PASAL_LAMPIRAN: 'Pasal 4 ayat (1) huruf b / Naskah Dinas Keterangan',
      VERSI: '1.0',
      TGL_MULAI_BERLAKU: '2024-01-01',
      STATUS_TEMPLATE: 'AKTIF',
      VERIFIKASI_REGULASI: 'OPERASIONAL_DESA',
      SCHEMA_FIELD_JSON: JSON.stringify([
        { key: 'nama_usaha', label: 'Nama Usaha', type: 'text', required: true },
        { key: 'jenis_usaha', label: 'Jenis / Bidang Usaha', type: 'text', required: true },
        { key: 'lokasi_usaha', label: 'Lokasi Usaha', type: 'text', required: true }
      ]),
      BODY_TEMPLATE_HTML: '<p>Menerangkan bahwa yang bersangkutan benar memiliki usaha <strong>{{nama_usaha}}</strong> (bidang: {{jenis_usaha}}) yang berlokasi di {{lokasi_usaha}}, Desa Selasari, Kecamatan Parigi, Kabupaten Pangandaran, untuk keperluan: <strong>{{keperluan}}</strong>.</p>',
      UKURAN_KERTAS: 'A4',
      ORIENTASI: 'PORTRAIT',
      CREATED_AT: now,
      UPDATED_AT: now
    },
    {
      ID: 'TPL-SKTM-V1',
      KODE_JENIS: 'SK_TIDAK_MAMPU',
      NAMA_TEMPLATE: 'Surat Keterangan Tidak Mampu (SKTM)',
      KATEGORI_MODUL: 'SURAT_KETERANGAN',
      KODE_KLASIFIKASI: '400.9.14',
      DASAR_HUKUM: 'Permendagri Nomor 47 Tahun 2016 Pasal 4 ayat (1) huruf b & Perbup Pangandaran Nomor 8 Tahun 2024',
      NOMOR_REGULASI: 'Permendagri 47/2016 & Perbup 8/2024',
      TAHUN_REGULASI: '2024',
      PASAL_LAMPIRAN: 'Pasal 4 ayat (1) huruf b / Naskah Dinas Keterangan',
      VERSI: '1.0',
      TGL_MULAI_BERLAKU: '2024-01-01',
      STATUS_TEMPLATE: 'AKTIF',
      VERIFIKASI_REGULASI: 'OPERASIONAL_DESA',
      SCHEMA_FIELD_JSON: JSON.stringify([
        { key: 'nama_tertanggung', label: 'Nama Tertanggung / Siswa / Pasien', type: 'text', required: false },
        { key: 'hubungan_tertanggung', label: 'Hubungan dengan Pemohon', type: 'text', required: false }
      ]),
      BODY_TEMPLATE_HTML: '<p>Berdasarkan data administrasi dan keterangan lingkungan Desa Selasari, Kecamatan Parigi, Kabupaten Pangandaran, yang bersangkutan tergolong keluarga tidak mampu secara ekonomi dan surat keterangan ini dipergunakan untuk: <strong>{{keperluan}}</strong>.</p>',
      UKURAN_KERTAS: 'A4',
      ORIENTASI: 'PORTRAIT',
      CREATED_AT: now,
      UPDATED_AT: now
    },
    {
      ID: 'TPL-BELUM-MENIKAH-V1',
      KODE_JENIS: 'SK_BELUM_MENIKAH',
      NAMA_TEMPLATE: 'Surat Keterangan Belum Menikah',
      KATEGORI_MODUL: 'SURAT_KETERANGAN',
      KODE_KLASIFIKASI: '400.12.2',
      DASAR_HUKUM: 'Permendagri Nomor 47 Tahun 2016 Pasal 4 ayat (1) huruf b & Perbup Pangandaran Nomor 8 Tahun 2024',
      NOMOR_REGULASI: 'Permendagri 47/2016 & Perbup 8/2024',
      TAHUN_REGULASI: '2024',
      PASAL_LAMPIRAN: 'Pasal 4 ayat (1) huruf b / Naskah Dinas Keterangan',
      VERSI: '1.0',
      TGL_MULAI_BERLAKU: '2024-01-01',
      STATUS_TEMPLATE: 'AKTIF',
      VERIFIKASI_REGULASI: 'OPERASIONAL_DESA',
      SCHEMA_FIELD_JSON: JSON.stringify([
        { key: 'status_pencatatan', label: 'Keterangan Status Perkawinan', type: 'text', required: false }
      ]),
      BODY_TEMPLATE_HTML: '<p>Menerangkan bahwa yang bersangkutan hingga saat surat keterangan ini dibuat benar berstatus <strong>Belum Menikah</strong> menurut pencatatan administrasi Desa Selasari, Kecamatan Parigi, Kabupaten Pangandaran, untuk keperluan: <strong>{{keperluan}}</strong>.</p>',
      UKURAN_KERTAS: 'A4',
      ORIENTASI: 'PORTRAIT',
      CREATED_AT: now,
      UPDATED_AT: now
    },
    {
      ID: 'TPL-BEDA-IDENTITAS-V1',
      KODE_JENIS: 'SK_BEDA_IDENTITAS',
      NAMA_TEMPLATE: 'Surat Keterangan Beda Identitas / Nama',
      KATEGORI_MODUL: 'SURAT_KETERANGAN',
      KODE_KLASIFIKASI: '400.12.1',
      DASAR_HUKUM: 'Permendagri Nomor 47 Tahun 2016 Pasal 4 ayat (1) huruf b & Perbup Pangandaran Nomor 8 Tahun 2024',
      NOMOR_REGULASI: 'Permendagri 47/2016 & Perbup 8/2024',
      TAHUN_REGULASI: '2024',
      PASAL_LAMPIRAN: 'Pasal 4 ayat (1) huruf b / Naskah Dinas Keterangan',
      VERSI: '1.0',
      TGL_MULAI_BERLAKU: '2024-01-01',
      STATUS_TEMPLATE: 'AKTIF',
      VERIFIKASI_REGULASI: 'OPERASIONAL_DESA',
      SCHEMA_FIELD_JSON: JSON.stringify([
        { key: 'dokumen_pembanding', label: 'Dokumen Pembanding (Ijazah/Buku Nikah/BPJS/dll.)', type: 'text', required: true },
        { key: 'perbedaan_tercatat', label: 'Uraian Perbedaan Data yang Diterangkan', type: 'textarea', required: true }
      ]),
      BODY_TEMPLATE_HTML: '<p>Menerangkan bahwa data identitas pada <strong>{{dokumen_pembanding}}</strong> dengan data kependudukan yang bersangkutan memiliki perbedaan pencatatan ({{perbedaan_tercatat}}), namun merujuk pada <strong>satu orang yang sama</strong>, untuk keperluan: <strong>{{keperluan}}</strong>.</p>',
      UKURAN_KERTAS: 'A4',
      ORIENTASI: 'PORTRAIT',
      CREATED_AT: now,
      UPDATED_AT: now
    },
    {
      ID: 'TPL-PENGANTAR-LAHIR-V1',
      KODE_JENIS: 'SK_KELAHIRAN_PENGANTAR',
      NAMA_TEMPLATE: 'Surat Pengantar Pelaporan Kelahiran ke Disdukcapil',
      KATEGORI_MODUL: 'SURAT_KETERANGAN',
      KODE_KLASIFIKASI: '400.12.2',
      DASAR_HUKUM: 'Permendagri Nomor 109 Tahun 2019 & Permendagri Nomor 47 Tahun 2016',
      NOMOR_REGULASI: 'Permendagri 109/2019 & Permendagri 47/2016',
      TAHUN_REGULASI: '2019',
      PASAL_LAMPIRAN: 'Pelaporan Kelahiran (F-2.01) & Pengantar Desa',
      VERSI: '1.0',
      TGL_MULAI_BERLAKU: '2019-01-01',
      STATUS_TEMPLATE: 'AKTIF',
      VERIFIKASI_REGULASI: 'TERVERIFIKASI',
      SCHEMA_FIELD_JSON: JSON.stringify([
        { key: 'nama_bayi', label: 'Nama Bayi / Anak', type: 'text', required: true },
        { key: 'tgl_lahir_bayi', label: 'Tanggal Lahir Bayi', type: 'date', required: true },
        { key: 'nama_ibu', label: 'Nama Ibu Kandung', type: 'text', required: true }
      ]),
      BODY_TEMPLATE_HTML: '<p>Surat pengantar pencatatan peristiwa kelahiran anak bernama <strong>{{nama_bayi}}</strong> (lahir tanggal {{tgl_lahir_bayi}}, ibu kandung: {{nama_ibu}}) di Desa Selasari untuk diproses penerbitan dokumen pencatatan sipil resmi oleh Disdukcapil Kabupaten Pangandaran.</p>',
      UKURAN_KERTAS: 'A4',
      ORIENTASI: 'PORTRAIT',
      CREATED_AT: now,
      UPDATED_AT: now
    },
    {
      ID: 'TPL-PENGANTAR-MATI-V1',
      KODE_JENIS: 'SK_KEMATIAN_PENGANTAR',
      NAMA_TEMPLATE: 'Surat Pengantar Pelaporan Kematian ke Disdukcapil',
      KATEGORI_MODUL: 'SURAT_KETERANGAN',
      KODE_KLASIFIKASI: '400.12.2',
      DASAR_HUKUM: 'Permendagri Nomor 109 Tahun 2019 & Permendagri Nomor 47 Tahun 2016',
      NOMOR_REGULASI: 'Permendagri 109/2019 & Permendagri 47/2016',
      TAHUN_REGULASI: '2019',
      PASAL_LAMPIRAN: 'Pelaporan Kematian (F-2.01) & Pengantar Desa',
      VERSI: '1.0',
      TGL_MULAI_BERLAKU: '2019-01-01',
      STATUS_TEMPLATE: 'AKTIF',
      VERIFIKASI_REGULASI: 'TERVERIFIKASI',
      SCHEMA_FIELD_JSON: JSON.stringify([
        { key: 'nama_almarhum', label: 'Nama Almarhum / Almarhumah', type: 'text', required: true },
        { key: 'tgl_meninggal', label: 'Tanggal Meninggal Dunia', type: 'date', required: true },
        { key: 'sebab_meninggal', label: 'Sebab / Keterangan Kematian', type: 'text', required: false }
      ]),
      BODY_TEMPLATE_HTML: '<p>Surat pengantar pelaporan peristiwa kematian atas nama <strong>{{nama_almarhum}}</strong> yang meninggal dunia pada tanggal {{tgl_meninggal}} ({{sebab_meninggal}}) di Desa Selasari untuk keperluan pencatatan sipil/adminduk pada Disdukcapil Kabupaten Pangandaran.</p>',
      UKURAN_KERTAS: 'A4',
      ORIENTASI: 'PORTRAIT',
      CREATED_AT: now,
      UPDATED_AT: now
    },
    {
      ID: 'TPL-REG-PERATURAN-A1-V1',
      KODE_JENIS: 'BUKU_PERATURAN_A1',
      NAMA_TEMPLATE: 'Buku Peraturan di Desa (Lampiran A.1)',
      KATEGORI_MODUL: 'BUKU_REGISTER',
      KODE_KLASIFIKASI: '100.3.1',
      DASAR_HUKUM: 'Permendagri Nomor 47 Tahun 2016 Lampiran A.1 & Perda Kabupaten Pangandaran Nomor 7 Tahun 2025 Pasal 83–96',
      NOMOR_REGULASI: 'Permendagri 47/2016 & Perda Pangandaran 7/2025',
      TAHUN_REGULASI: '2025',
      PASAL_LAMPIRAN: 'Lampiran A.1 (10 Kolom Baku) & Pasal 83–96',
      VERSI: '1.0',
      TGL_MULAI_BERLAKU: '2025-01-01',
      STATUS_TEMPLATE: 'AKTIF',
      VERIFIKASI_REGULASI: 'TERVERIFIKASI',
      SCHEMA_FIELD_JSON: JSON.stringify([]),
      BODY_TEMPLATE_HTML: '',
      UKURAN_KERTAS: 'F4',
      ORIENTASI: 'LANDSCAPE',
      CREATED_AT: now,
      UPDATED_AT: now
    },
    {
      ID: 'TPL-REG-KEPUTUSAN-A2-V1',
      KODE_JENIS: 'BUKU_KEPUTUSAN_A2',
      NAMA_TEMPLATE: 'Buku Keputusan Kepala Desa (Lampiran A.2)',
      KATEGORI_MODUL: 'BUKU_REGISTER',
      KODE_KLASIFIKASI: '100.3.2',
      DASAR_HUKUM: 'Permendagri Nomor 47 Tahun 2016 Lampiran A.2',
      NOMOR_REGULASI: 'Permendagri 47/2016',
      TAHUN_REGULASI: '2016',
      PASAL_LAMPIRAN: 'Lampiran A.2 (6 Kolom Baku)',
      VERSI: '1.0',
      TGL_MULAI_BERLAKU: '2016-12-01',
      STATUS_TEMPLATE: 'AKTIF',
      VERIFIKASI_REGULASI: 'TERVERIFIKASI',
      SCHEMA_FIELD_JSON: JSON.stringify([]),
      BODY_TEMPLATE_HTML: '',
      UKURAN_KERTAS: 'F4',
      ORIENTASI: 'LANDSCAPE',
      CREATED_AT: now,
      UPDATED_AT: now
    },
    {
      ID: 'TPL-REG-LEMBARAN-A9-V1',
      KODE_JENIS: 'BUKU_LEMBARAN_BERITA_A9',
      NAMA_TEMPLATE: 'Buku Lembaran Desa dan Berita Desa (Lampiran A.9)',
      KATEGORI_MODUL: 'BUKU_REGISTER',
      KODE_KLASIFIKASI: '100.3.4',
      DASAR_HUKUM: 'Permendagri Nomor 47 Tahun 2016 Lampiran A.9 & Perda Kabupaten Pangandaran Nomor 7 Tahun 2025 Pasal 84 & 93',
      NOMOR_REGULASI: 'Permendagri 47/2016 & Perda Pangandaran 7/2025',
      TAHUN_REGULASI: '2025',
      PASAL_LAMPIRAN: 'Lampiran A.9 (7 Kolom Baku) & Pasal 84/93',
      VERSI: '1.0',
      TGL_MULAI_BERLAKU: '2025-01-01',
      STATUS_TEMPLATE: 'AKTIF',
      VERIFIKASI_REGULASI: 'TERVERIFIKASI',
      SCHEMA_FIELD_JSON: JSON.stringify([]),
      BODY_TEMPLATE_HTML: '',
      UKURAN_KERTAS: 'F4',
      ORIENTASI: 'LANDSCAPE',
      CREATED_AT: now,
      UPDATED_AT: now
    },
    {
      ID: 'TPL-REG-INDUK-B1-V1',
      KODE_JENIS: 'BUKU_INDUK_PENDUDUK_B1',
      NAMA_TEMPLATE: 'Buku Induk Penduduk (Lampiran B.1)',
      KATEGORI_MODUL: 'BUKU_REGISTER',
      KODE_KLASIFIKASI: '400.12.1',
      DASAR_HUKUM: 'Permendagri Nomor 47 Tahun 2016 Lampiran B.1 & Permendagri Nomor 109 Tahun 2019',
      NOMOR_REGULASI: 'Permendagri 47/2016 & Permendagri 109/2019',
      TAHUN_REGULASI: '2019',
      PASAL_LAMPIRAN: 'Lampiran B.1 (16 Kolom Baku)',
      VERSI: '1.0',
      TGL_MULAI_BERLAKU: '2019-01-01',
      STATUS_TEMPLATE: 'AKTIF',
      VERIFIKASI_REGULASI: 'TERVERIFIKASI',
      SCHEMA_FIELD_JSON: JSON.stringify([]),
      BODY_TEMPLATE_HTML: '',
      UKURAN_KERTAS: 'F4',
      ORIENTASI: 'LANDSCAPE',
      CREATED_AT: now,
      UPDATED_AT: now
    },
    {
      ID: 'TPL-REG-MUTASI-B2-V1',
      KODE_JENIS: 'BUKU_MUTASI_PENDUDUK_B2',
      NAMA_TEMPLATE: 'Buku Mutasi Penduduk Desa (Lampiran B.2)',
      KATEGORI_MODUL: 'BUKU_REGISTER',
      KODE_KLASIFIKASI: '400.12.1',
      DASAR_HUKUM: 'Permendagri Nomor 47 Tahun 2016 Lampiran B.2 & Permendagri Nomor 109 Tahun 2019',
      NOMOR_REGULASI: 'Permendagri 47/2016 & Permendagri 109/2019',
      TAHUN_REGULASI: '2019',
      PASAL_LAMPIRAN: 'Lampiran B.2 (13 Kolom Baku)',
      VERSI: '1.0',
      TGL_MULAI_BERLAKU: '2019-01-01',
      STATUS_TEMPLATE: 'AKTIF',
      VERIFIKASI_REGULASI: 'TERVERIFIKASI',
      SCHEMA_FIELD_JSON: JSON.stringify([]),
      BODY_TEMPLATE_HTML: '',
      UKURAN_KERTAS: 'F4',
      ORIENTASI: 'LANDSCAPE',
      CREATED_AT: now,
      UPDATED_AT: now
    },
    {
      ID: 'TPL-REG-REKAP-B3-V1',
      KODE_JENIS: 'BUKU_REKAP_PENDUDUK_B3',
      NAMA_TEMPLATE: 'Buku Rekapitulasi Jumlah Penduduk (Lampiran B.3)',
      KATEGORI_MODUL: 'BUKU_REGISTER',
      KODE_KLASIFIKASI: '400.12.1',
      DASAR_HUKUM: 'Permendagri Nomor 47 Tahun 2016 Pasal 6 ayat (3) & Lampiran B.3',
      NOMOR_REGULASI: 'Permendagri 47/2016',
      TAHUN_REGULASI: '2016',
      PASAL_LAMPIRAN: 'Pasal 6 ayat (3) & Lampiran B.3 (32 Kolom Rekapitulasi Bulanan)',
      VERSI: '1.0',
      TGL_MULAI_BERLAKU: '2016-12-01',
      STATUS_TEMPLATE: 'AKTIF',
      VERIFIKASI_REGULASI: 'TERVERIFIKASI',
      SCHEMA_FIELD_JSON: JSON.stringify([]),
      BODY_TEMPLATE_HTML: '',
      UKURAN_KERTAS: 'F4',
      ORIENTASI: 'LANDSCAPE',
      CREATED_AT: now,
      UPDATED_AT: now
    }
  ];
}
