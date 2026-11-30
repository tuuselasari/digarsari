/**
 * ============================================================================
 * DIGARSARI BACKEND - LAYER 6C: BUKU MUTASI KEPENDUDUKAN & ADMINDUK
 * File: ServiceKependudukan.gs
 * Deskripsi:
 * - Manajemen Buku Register Mutasi Penduduk berbasis header-aware
 *   (resolveSheetColumnMap0 / buildSchemaRow) untuk:
 *   - KELAHIRAN (Pencatatan Kelahiran)
 *   - KEMATIAN (Pencatatan Kematian)
 *   - PINDAH (Pencatatan Pindah Penduduk)
 *   - DATANG (Pencatatan Kedatangan Penduduk)
 * - Integrasi enkripsi (AES-256-CTR + HMAC) dan masking NIK/KK untuk
 *   pemohon, ayah, ibu, jenazah, dan pelapor (tanpa menyimpan NIK plaintext
 *   di sheet atau LOG_AKTIVITAS).
 * - Dukungan rekapitulasi mutasi kependudukan per tahun/bulan untuk
 *   kebutuhan pelaporan & administrasi desa.
 * - Impor massal Buku Induk Penduduk (PENDUDUK) secara ber-batch (chunked
 *   batch upsert) berbasis NIK_HMAC agar tetap aman dari batas waktu eksekusi.
 * ============================================================================
 */

var DIGARSARI_KEPENDUDUKAN_CONFIG = {
  ALLOWED_TYPES: ['KELAHIRAN', 'KEMATIAN', 'PINDAH', 'DATANG'],
  ALLOWED_STATUS: ['DRAFT', 'DIPROSES', 'SELESAI', 'BATAL']
};

/**
 * Mengembalikan nama sheet & kode awalan register berdasarkan tipe mutasi.
 * @param {string} mutasiType
 * @returns {{type: string, sheetName: string, prefix: string, logPrefix: string}}
 */
function getMutasiSheetMeta_(mutasiType) {
  var t = String(mutasiType || '').trim().toUpperCase();
  switch (t) {
    case 'KELAHIRAN':
      return { type: 'KELAHIRAN', sheetName: 'KELAHIRAN', prefix: 'REG-LHR', logPrefix: 'KELAHIRAN' };
    case 'KEMATIAN':
      return { type: 'KEMATIAN', sheetName: 'KEMATIAN', prefix: 'REG-MTI', logPrefix: 'KEMATIAN' };
    case 'PINDAH':
      return { type: 'PINDAH', sheetName: 'PINDAH', prefix: 'REG-PND', logPrefix: 'PINDAH' };
    case 'DATANG':
      return { type: 'DATANG', sheetName: 'DATANG', prefix: 'REG-DTG', logPrefix: 'DATANG' };
    default:
      throw new Error('Tipe mutasi kependudukan tidak valid: ' + t);
  }
}

/**
 * Menyusun nomor register mutasi kependudukan standar.
 * @param {string} prefix
 * @param {string|number} tahunStr
 * @param {string|number} noUrut3
 * @returns {string}
 */
function buildNomorRegisterMutasi_(prefix, tahunStr, noUrut3) {
  var cleanPrefix = String(prefix || 'REG-MUT').trim();
  var cleanYear = String(tahunStr || new Date().getFullYear()).trim();
  var cleanUrut = ('000' + String(noUrut3 || '1').replace(/[^0-9]/g, '')).slice(-3);
  if (cleanUrut === '000') cleanUrut = '001';
  return cleanPrefix + '/' + cleanYear + '/' + cleanUrut;
}

/**
 * Helper lokal format tanggal Indonesia jika formatTanggalIndoKeterangan_ tidak tersedia.
 * @param {string} ymdStr
 * @returns {string}
 */
function formatTanggalIndoMutasi_(ymdStr) {
  if (typeof formatTanggalIndoKeterangan_ === 'function') {
    return formatTanggalIndoKeterangan_(ymdStr);
  }
  var clean = (typeof formatDateYMD === 'function') ? formatDateYMD(ymdStr) : String(ymdStr || '').trim();
  if (!clean) return '';
  var parts = clean.split('-');
  if (parts.length !== 3) return clean;
  var bulanNama = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];
  var mo = parseInt(parts[1], 10);
  var namaBulan = (mo >= 1 && mo <= 12) ? bulanNama[mo - 1] : parts[1];
  return parseInt(parts[2], 10) + ' ' + namaBulan + ' ' + parseInt(parts[0], 10);
}

/**
 * Mengonversi baris mutasi kependudukan menjadi objek standar untuk UI & cetak.
 * @param {string} mutasiType
 * @param {Array} row
 * @param {number} rowIndex
 * @param {Object} cols
 * @returns {Object}
 */
function mapMutasiRecord_(mutasiType, row, rowIndex, cols) {
  var meta = getMutasiSheetMeta_(mutasiType);
  var m = cols || getSchemaColumnMap0(meta.sheetName);

  var tglCatatYmd = formatDateYMD(row[m.TGL_PENCATATAN]);
  var ymCatat = parseYearMonth(tglCatatYmd);
  var tahunVal = String(row[m.TAHUN] || ymCatat.year || new Date().getFullYear()).trim();

  var base = {
    id: String(row[m.ID] || (meta.prefix + '-' + rowIndex)).trim(),
    type: meta.type,
    sheet_name: meta.sheetName,
    tahun: tahunVal,
    no_urut: cleanDisplayCellText_(row[m.NO_URUT], ('000' + rowIndex).slice(-3)),
    no_register: cleanDisplayCellText_(row[m.NO_REGISTER], '-'),
    tgl_pencatatan: tglCatatYmd,
    tgl_pencatatan_indo: formatTanggalIndoMutasi_(tglCatatYmd),
    no_pengantar_desa: cleanDisplayCellText_(row[m.NO_PENGANTAR_DESA], ''),
    dokumen_pendukung: cleanDisplayCellText_(row[m.DOKUMEN_PENDUKUNG], ''),
    status_proses: String(row[m.STATUS_PROSES] || 'DIPROSES').trim().toUpperCase(),
    template_versi: cleanDisplayCellText_(row[m.TEMPLATE_VERSI], '1.0'),
    drive_file_id: String(row[m.DRIVE_FILE_ID] || '').trim(),
    drive_url: String(row[m.DRIVE_URL] || '').trim(),
    pengunggah: cleanDisplayCellText_(row[m.PENGUNGGAH], ''),
    updated_stamp: (m.UPDATED_AT !== undefined && row[m.UPDATED_AT])
      ? formatDateSafe(row[m.UPDATED_AT])
      : (row[m.CREATED_AT] ? formatDateSafe(row[m.CREATED_AT]) : ''),
    _monthNum: ymCatat.month || 0
  };

  if (meta.type === 'KELAHIRAN') {
    var tglLahirYmd = formatDateYMD(row[m.TGL_LAHIR]);
    var saksiArr = parseJsonSafe(row[m.SAKSI_JSON], []);
    if (!Array.isArray(saksiArr)) saksiArr = [];
    return Object.assign(base, {
      subjek_nama: cleanDisplayCellText_(row[m.NAMA_ANAK], '-'),
      nama_anak: cleanDisplayCellText_(row[m.NAMA_ANAK], '-'),
      jenis_kelamin: cleanDisplayCellText_(row[m.JENIS_KELAMIN], '-'),
      kewarganegaraan: cleanDisplayCellText_(row[m.KEWARGANEGARAAN], 'WNI'),
      tempat_dilahirkan: cleanDisplayCellText_(row[m.TEMPAT_DILAHIRKAN], ''),
      tempat_kelahiran: cleanDisplayCellText_(row[m.TEMPAT_KELAHIRAN], ''),
      tgl_lahir: tglLahirYmd,
      tgl_lahir_indo: formatTanggalIndoMutasi_(tglLahirYmd),
      pukul_lahir: cleanDisplayCellText_(row[m.PUKUL_LAHIR], ''),
      jenis_kelahiran: cleanDisplayCellText_(row[m.JENIS_KELAHIRAN], 'Tunggal'),
      kelahiran_ke: cleanDisplayCellText_(row[m.KELAHIRAN_KE], '1'),
      penolong_kelahiran: cleanDisplayCellText_(row[m.PENOLONG_KELAHIRAN], ''),
      berat_gram: cleanDisplayCellText_(row[m.BERAT_GRAM], ''),
      panjang_cm: cleanDisplayCellText_(row[m.PANJANG_CM], ''),
      dusun: cleanDisplayCellText_(row[m.DUSUN], ''),
      ayah_penduduk_id: String(row[m.AYAH_PENDUDUK_ID] || '').trim(),
      ayah_nama: cleanDisplayCellText_(row[m.AYAH_NAMA], '-'),
      ayah_nik_masked: String(row[m.AYAH_NIK_MASKED] || '').trim(),
      has_ayah_nik_enc: Boolean(m.AYAH_NIK_ENC !== undefined && String(row[m.AYAH_NIK_ENC] || '').trim()),
      ibu_penduduk_id: String(row[m.IBU_PENDUDUK_ID] || '').trim(),
      ibu_nama: cleanDisplayCellText_(row[m.IBU_NAMA], '-'),
      ibu_nik_masked: String(row[m.IBU_NIK_MASKED] || '').trim(),
      has_ibu_nik_enc: Boolean(m.IBU_NIK_ENC !== undefined && String(row[m.IBU_NIK_ENC] || '').trim()),
      pelapor_nama: cleanDisplayCellText_(row[m.PELAPOR_NAMA], '-'),
      pelapor_nik_masked: String(row[m.PELAPOR_NIK_MASKED] || '').trim(),
      pelapor_hubungan: cleanDisplayCellText_(row[m.PELAPOR_HUBUNGAN], ''),
      saksi: saksiArr
    });
  }

  if (meta.type === 'KEMATIAN') {
    var tglMatiYmd = formatDateYMD(row[m.TGL_MENINGGAL]);
    var tglLahirJenazahYmd = formatDateYMD(row[m.TGL_LAHIR]);
    var saksiMatiArr = parseJsonSafe(row[m.SAKSI_JSON], []);
    if (!Array.isArray(saksiMatiArr)) saksiMatiArr = [];
    return Object.assign(base, {
      penduduk_id: String(row[m.PENDUDUK_ID] || '').trim(),
      subjek_nama: cleanDisplayCellText_(row[m.NAMA_JENAZAH], '-'),
      nama_jenazah: cleanDisplayCellText_(row[m.NAMA_JENAZAH], '-'),
      nik_masked: String(row[m.NIK_MASKED] || '').trim(),
      has_nik_enc: Boolean(m.NIK_ENC !== undefined && String(row[m.NIK_ENC] || '').trim()),
      jenis_kelamin: cleanDisplayCellText_(row[m.JENIS_KELAMIN], '-'),
      kewarganegaraan: cleanDisplayCellText_(row[m.KEWARGANEGARAAN], 'WNI'),
      tempat_lahir: cleanDisplayCellText_(row[m.TEMPAT_LAHIR], ''),
      tgl_lahir: tglLahirJenazahYmd,
      umur_tahun: cleanDisplayCellText_(row[m.UMUR_TAHUN], ''),
      dusun: cleanDisplayCellText_(row[m.DUSUN], ''),
      alamat_terakhir: cleanDisplayCellText_(row[m.ALAMAT_TERAKHIR], ''),
      tgl_meninggal: tglMatiYmd,
      tgl_meninggal_indo: formatTanggalIndoMutasi_(tglMatiYmd),
      pukul_meninggal: cleanDisplayCellText_(row[m.PUKUL_MENINGGAL], ''),
      tempat_meninggal: cleanDisplayCellText_(row[m.TEMPAT_MENINGGAL], ''),
      sebab_kematian: cleanDisplayCellText_(row[m.SEBAB_KEMATIAN], ''),
      yang_menerangkan: cleanDisplayCellText_(row[m.YANG_MENERANGKAN], ''),
      pelapor_nama: cleanDisplayCellText_(row[m.PELAPOR_NAMA], '-'),
      pelapor_nik_masked: String(row[m.PELAPOR_NIK_MASKED] || '').trim(),
      pelapor_hubungan: cleanDisplayCellText_(row[m.PELAPOR_HUBUNGAN], ''),
      saksi: saksiMatiArr
    });
  }

  if (meta.type === 'PINDAH') {
    var tglRencanaPindahYmd = formatDateYMD(row[m.TGL_RENCANA_PINDAH]);
    var pengikutArr = parseJsonSafe(row[m.PENGIKUT_KELUARGA_JSON], []);
    if (!Array.isArray(pengikutArr)) pengikutArr = [];
    return Object.assign(base, {
      penduduk_id: String(row[m.PENDUDUK_ID] || '').trim(),
      tgl_rencana_pindah: tglRencanaPindahYmd,
      tgl_rencana_pindah_indo: formatTanggalIndoMutasi_(tglRencanaPindahYmd),
      subjek_nama: cleanDisplayCellText_(row[m.PEMOHON_NAMA], '-'),
      pemohon_nama: cleanDisplayCellText_(row[m.PEMOHON_NAMA], '-'),
      pemohon_nik_masked: String(row[m.PEMOHON_NIK_MASKED] || '').trim(),
      has_nik_enc: Boolean(m.PEMOHON_NIK_ENC !== undefined && String(row[m.PEMOHON_NIK_ENC] || '').trim()),
      jenis_kelamin: cleanDisplayCellText_(row[m.JENIS_KELAMIN], '-'),
      kewarganegaraan: cleanDisplayCellText_(row[m.KEWARGANEGARAAN], 'WNI'),
      no_kk_masked: String(row[m.NO_KK_MASKED] || '').trim(),
      alamat_asal: cleanDisplayCellText_(row[m.ALAMAT_ASAL], ''),
      rt_rw_asal: cleanDisplayCellText_(row[m.RT_RW_ASAL], ''),
      dusun_asal: cleanDisplayCellText_(row[m.DUSUN_ASAL], ''),
      alamat_tujuan: cleanDisplayCellText_(row[m.ALAMAT_TUJUAN], ''),
      desa_tujuan: cleanDisplayCellText_(row[m.DESA_TUJUAN], ''),
      kec_tujuan: cleanDisplayCellText_(row[m.KEC_TUJUAN], ''),
      kab_tujuan: cleanDisplayCellText_(row[m.KAB_TUJUAN], ''),
      prov_tujuan: cleanDisplayCellText_(row[m.PROV_TUJUAN], ''),
      klasifikasi_pindah: cleanDisplayCellText_(row[m.KLASIFIKASI_PINDAH], ''),
      alasan_pindah: cleanDisplayCellText_(row[m.ALASAN_PINDAH], ''),
      jenis_kepindahan: cleanDisplayCellText_(row[m.JENIS_KEPINDAHAN], ''),
      jumlah_pindah: parseInt(String(row[m.JUMLAH_PINDAH] || '1').replace(/[^0-9]/g, ''), 10) || 1,
      pengikut_keluarga: pengikutArr
    });
  }

  // DATANG
  var tglDatangYmd = formatDateYMD(row[m.TGL_KEDATANGAN]);
  var anggotaDatangArr = parseJsonSafe(row[m.ANGGOTA_DATANG_JSON], []);
  if (!Array.isArray(anggotaDatangArr)) anggotaDatangArr = [];
  return Object.assign(base, {
    tgl_kedatangan: tglDatangYmd,
    tgl_kedatangan_indo: formatTanggalIndoMutasi_(tglDatangYmd),
    subjek_nama: cleanDisplayCellText_(row[m.PEMOHON_NAMA], '-'),
    pemohon_nama: cleanDisplayCellText_(row[m.PEMOHON_NAMA], '-'),
    pemohon_nik_masked: String(row[m.PEMOHON_NIK_MASKED] || '').trim(),
    has_nik_enc: Boolean(m.PEMOHON_NIK_ENC !== undefined && String(row[m.PEMOHON_NIK_ENC] || '').trim()),
    jenis_kelamin: cleanDisplayCellText_(row[m.JENIS_KELAMIN], '-'),
    kewarganegaraan: cleanDisplayCellText_(row[m.KEWARGANEGARAAN], 'WNI'),
    no_kk_asal_masked: String(row[m.NO_KK_ASAL_MASKED] || '').trim(),
    alamat_asal: cleanDisplayCellText_(row[m.ALAMAT_ASAL], ''),
    desa_asal: cleanDisplayCellText_(row[m.DESA_ASAL], ''),
    kec_asal: cleanDisplayCellText_(row[m.KEC_ASAL], ''),
    kab_asal: cleanDisplayCellText_(row[m.KAB_ASAL], ''),
    prov_asal: cleanDisplayCellText_(row[m.PROV_ASAL], ''),
    alamat_tujuan: cleanDisplayCellText_(row[m.ALAMAT_TUJUAN], ''),
    rt_rw_tujuan: cleanDisplayCellText_(row[m.RT_RW_TUJUAN], ''),
    dusun_tujuan: cleanDisplayCellText_(row[m.DUSUN_TUJUAN], ''),
    klasifikasi_datang: cleanDisplayCellText_(row[m.KLASIFIKASI_DATANG], ''),
    alasan_datang: cleanDisplayCellText_(row[m.ALASAN_DATANG], ''),
    jumlah_datang: parseInt(String(row[m.JUMLAH_DATANG] || '1').replace(/[^0-9]/g, ''), 10) || 1,
    anggota_datang: anggotaDatangArr,
    no_skp_asal: cleanDisplayCellText_(row[m.NO_SKP_ASAL], '')
  });
}

/**
 * Mengambil daftar mutasi kependudukan berdasarkan tipe (KELAHIRAN/KEMATIAN/PINDAH/DATANG).
 * @param {Object} filters
 * @param {string} sessionToken
 * @returns {Object}
 */
function getMutasiListBackend(filters, sessionToken) {
  try {
    var actor = requireAuth(sessionToken);
    assertCanOperateServiceModule(actor);

    var f = (filters && typeof filters === 'object') ? filters : {};
    var meta = getMutasiSheetMeta_(f.type || f.mutasi_type || 'KELAHIRAN');
    var targetYearStr = String(f.year || new Date().getFullYear()).trim();
    var statusFilter = String(f.status || 'ALL').trim().toUpperCase();
    var qFilter = String(f.q || f.query || '').trim().toLowerCase();

    var ss = getSpreadsheet();
    if (!ss.getSheetByName(meta.sheetName)) {
      ensureSheetsExist(ss);
    }

    var data = getSheetValuesCached(ss, meta.sheetName);
    if (!data || data.length < 2) {
      return enrichApiResponse({
        success: true,
        type: meta.type,
        list: [],
        summary: { total: 0, diproses: 0, selesai: 0, batal: 0 }
      });
    }

    var cols = resolveSheetColumnMap0(meta.sheetName, data[0]);
    var list = [];
    var summary = { total: 0, diproses: 0, selesai: 0, batal: 0 };

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (!row || (!row[cols.ID] && !row[cols.NO_REGISTER] && !row[cols.TGL_PENCATATAN])) continue;

      var item = mapMutasiRecord_(meta.type, row, i, cols);
      if (targetYearStr && targetYearStr !== 'ALL' && item.tahun !== targetYearStr) {
        continue;
      }

      summary.total++;
      if (item.status_proses === 'SELESAI') summary.selesai++;
      else if (item.status_proses === 'BATAL') summary.batal++;
      else summary.diproses++;

      if (statusFilter && statusFilter !== 'ALL' && item.status_proses !== statusFilter) {
        continue;
      }

      if (qFilter) {
        var hayParts = [item.no_register, item.subjek_nama, item.pelapor_nama || '', item.no_pengantar_desa || ''];
        if (meta.type === 'KELAHIRAN') {
          hayParts.push(item.ayah_nama, item.ibu_nama, item.dusun, item.tempat_kelahiran);
        } else if (meta.type === 'KEMATIAN') {
          hayParts.push(item.nik_masked, item.sebab_kematian, item.tempat_meninggal, item.dusun);
        } else if (meta.type === 'PINDAH') {
          hayParts.push(item.pemohon_nik_masked, item.desa_tujuan, item.kec_tujuan, item.kab_tujuan, item.alasan_pindah);
        } else if (meta.type === 'DATANG') {
          hayParts.push(item.pemohon_nik_masked, item.desa_asal, item.kec_asal, item.kab_asal, item.no_skp_asal);
        }
        if (hayParts.join(' ').toLowerCase().indexOf(qFilter) === -1) continue;
      }

      delete item._monthNum;
      list.push(item);
    }

    list.sort(function (a, b) {
      var numA = parseInt(String(a.no_urut || '').replace(/[^0-9]/g, ''), 10);
      var numB = parseInt(String(b.no_urut || '').replace(/[^0-9]/g, ''), 10);
      if (!isNaN(numA) && !isNaN(numB) && numA !== numB) return numB - numA;
      return String(b.tgl_pencatatan || '').localeCompare(String(a.tgl_pencatatan || ''));
    });

    return enrichApiResponse({
      success: true,
      type: meta.type,
      list: list,
      summary: summary
    });
  } catch (err) {
    return enrichApiResponse({
      success: false,
      message: err && err.message ? err.message : 'Gagal memuat register mutasi kependudukan.',
      list: []
    });
  }
}

/**
 * Helper sanitasi array JSON (saksi, pengikut keluarga, anggota datang)
 * agar tidak menyimpan NIK plaintext di dalam field JSON.
 * @param {Array|string} rawList
 * @returns {Array}
 */
function sanitizeMutasiMemberList_(rawList) {
  var arr = Array.isArray(rawList) ? rawList : parseJsonSafe(rawList, []);
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, 50).map(function (entry) {
    if (!entry || typeof entry !== 'object') return entry;
    var out = {};
    Object.keys(entry).forEach(function (k) {
      var val = entry[k];
      if (k.toLowerCase().indexOf('nik') !== -1 || k.toLowerCase().indexOf('kk') !== -1) {
        var digits = normalizeIdentityDigits_(val);
        out[k] = digits ? maskIdentityNumber_(digits) : sanitizeSheetText(val, 80);
      } else {
        out[k] = (typeof val === 'string') ? sanitizeSheetText(val, 300) : val;
      }
    });
    return out;
  });
}

/**
 * Menyimpan (tambah atau perbarui) data mutasi kependudukan
 * (KELAHIRAN, KEMATIAN, PINDAH, DATANG) dengan enkripsi/masking NIK/KK.
 * @param {Object} payload
 * @param {Object} currentUser
 * @param {string} sessionToken
 * @returns {Object}
 */
function saveMutasiBackend(payload, currentUser, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
    assertCanOperateServiceModule(actor);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  if (!payload || typeof payload !== 'object') {
    return enrichApiResponse({ success: false, message: 'Payload data mutasi kependudukan tidak valid.' });
  }

  var meta;
  try {
    meta = getMutasiSheetMeta_(payload.type || payload.mutasi_type || payload.jenis_mutasi);
  } catch (typeErr) {
    return enrichApiResponse({ success: false, message: typeErr.message });
  }

  var tglCatatYmd = formatDateYMD(payload.tgl_pencatatan) || formatDateYMD(new Date());
  var tahunStr = String(tglCatatYmd.split('-')[0] || new Date().getFullYear()).trim();
  var expectedStamp = String(payload.expected_updated_at || '').trim();
  var statusInput = String(payload.status_proses || 'DIPROSES').trim().toUpperCase();
  if (DIGARSARI_KEPENDUDUKAN_CONFIG.ALLOWED_STATUS.indexOf(statusInput) === -1) {
    statusInput = 'DIPROSES';
  }

  var safeSubjekNama = '';
  var safePelaporNama = sanitizeSheetText(payload.pelapor_nama, 200);

  if (meta.type === 'KELAHIRAN') {
    safeSubjekNama = sanitizeSheetText(payload.nama_anak || payload.subjek_nama, 200);
    if (!safeSubjekNama) {
      return enrichApiResponse({ success: false, message: 'Nama anak yang dilahirkan wajib diisi.' });
    }
  } else if (meta.type === 'KEMATIAN') {
    safeSubjekNama = sanitizeSheetText(payload.nama_jenazah || payload.subjek_nama, 200);
    if (!safeSubjekNama) {
      return enrichApiResponse({ success: false, message: 'Nama lengkap almarhum/almarhumah wajib diisi.' });
    }
  } else {
    safeSubjekNama = sanitizeSheetText(payload.pemohon_nama || payload.subjek_nama, 200);
    if (!safeSubjekNama) {
      return enrichApiResponse({ success: false, message: 'Nama lengkap pemohon mutasi wajib diisi.' });
    }
  }

  var nikFieldsToCheck = [
    { key: 'ayah_nik', label: 'NIK Ayah' },
    { key: 'ibu_nik', label: 'NIK Ibu' },
    { key: 'nik', label: 'NIK Jenazah' },
    { key: 'pemohon_nik', label: 'NIK Pemohon' },
    { key: 'pelapor_nik', label: 'NIK Pelapor' }
  ];
  var nikBundles = {};

  for (var v = 0; v < nikFieldsToCheck.length; v++) {
    var fInfo = nikFieldsToCheck[v];
    var rawVal = String(payload[fInfo.key] || '').trim();
    var digits = normalizeIdentityDigits_(rawVal);
    if (digits) {
      if (!isValidIdentity16_(digits)) {
        return enrichApiResponse({
          success: false,
          code: 'VALIDATION_ERROR',
          message: fInfo.label + ' harus terdiri dari tepat 16 digit angka.'
        });
      }
      nikBundles[fInfo.key] = buildIdentityBundle_(digits);
    }
  }

  var kkDigits = normalizeIdentityDigits_(payload.no_kk || payload.no_kk_asal || '');
  var kkBundle = kkDigits ? buildIdentityBundle_(kkDigits) : null;

  var safeDriveFileId = isValidDriveId(payload.drive_file_id) ? String(payload.drive_file_id).trim() : '';
  var safeDriveUrl = safeDriveFileId ? sanitizeDriveFileUrl(safeDriveFileId, payload.drive_url) : '';
  var safeNoPengantar = sanitizeSheetText(payload.no_pengantar_desa, 120);
  var safeDokPendukung = sanitizeSheetText(payload.dokumen_pendukung, 500);
  var safeTemplateVersi = sanitizeSheetText(payload.template_versi || '1.0', 20);

  return executeIdempotentMutation(payload, actor, 'MUTASI_' + meta.type, function () {
    var ss = getSpreadsheet();
    if (!ss.getSheetByName(meta.sheetName)) {
      ensureSheetsExist(ss);
    }
    invalidateSheetCache(meta.sheetName);

    var sheet = ss.getSheetByName(meta.sheetName);
    var data = sheet.getDataRange().getValues();
    var actualHeaders = (data && data.length > 0) ? data[0] : getSchemaHeaders(meta.sheetName);
    var cols = resolveSheetColumnMap0(meta.sheetName, actualHeaders);
    var username = actor.username || actor.name;

    var buildRecordValues_ = function (existingRow, isUpdate) {
      var rowMap = {};
      var now = new Date();
      var noUrutFinal = isUpdate
        ? String(existingRow[cols.NO_URUT] || '001').trim()
        : resolveSafeNextNoUrut(sheet, tahunStr, cols.TGL_PENCATATAN, cols.NO_URUT, sanitizeSheetText(payload.no_urut, 30));

      var idFinal = isUpdate ? String(existingRow[cols.ID]).trim() : Utilities.getUuid();
      var noRegFinal = (isUpdate && String(existingRow[cols.NO_REGISTER] || '').trim() && payload.regenerate_number !== true)
        ? String(existingRow[cols.NO_REGISTER]).trim()
        : buildNomorRegisterMutasi_(meta.prefix, tahunStr, noUrutFinal);

      rowMap.ID = idFinal;
      rowMap.TAHUN = tahunStr;
      rowMap.NO_URUT = noUrutFinal;
      rowMap.NO_REGISTER = noRegFinal;
      rowMap.TGL_PENCATATAN = tglCatatYmd;
      rowMap.NO_PENGANTAR_DESA = safeNoPengantar || (isUpdate ? existingRow[cols.NO_PENGANTAR_DESA] : '');
      rowMap.DOKUMEN_PENDUKUNG = safeDokPendukung || (isUpdate ? existingRow[cols.DOKUMEN_PENDUKUNG] : '');
      rowMap.STATUS_PROSES = statusInput;
      rowMap.TEMPLATE_VERSI = safeTemplateVersi;
      rowMap.DRIVE_FILE_ID = safeDriveFileId || (isUpdate ? existingRow[cols.DRIVE_FILE_ID] : '');
      rowMap.DRIVE_URL = safeDriveUrl || (isUpdate ? existingRow[cols.DRIVE_URL] : '');
      rowMap.PENGUNGGAH = isUpdate ? (existingRow[cols.PENGUNGGAH] || username) : username;
      rowMap.CREATED_AT = isUpdate ? (existingRow[cols.CREATED_AT] || now) : now;
      if (cols.UPDATED_AT !== undefined) {
        rowMap.UPDATED_AT = now;
      }

      if (meta.type === 'KELAHIRAN') {
        var ayahB = nikBundles.ayah_nik;
        var ibuB = nikBundles.ibu_nik;
        var pelaporB = nikBundles.pelapor_nik;
        rowMap.NAMA_ANAK = safeSubjekNama;
        rowMap.JENIS_KELAMIN = sanitizeSheetText(payload.jenis_kelamin, 30);
        rowMap.KEWARGANEGARAAN = sanitizeSheetText(payload.kewarganegaraan || 'WNI', 40);
        rowMap.TEMPAT_DILAHIRKAN = sanitizeSheetText(payload.tempat_dilahirkan, 120);
        rowMap.TEMPAT_KELAHIRAN = sanitizeSheetText(payload.tempat_kelahiran, 200);
        rowMap.TGL_LAHIR = formatDateYMD(payload.tgl_lahir);
        rowMap.PUKUL_LAHIR = sanitizeSheetText(payload.pukul_lahir, 30);
        rowMap.JENIS_KELAHIRAN = sanitizeSheetText(payload.jenis_kelahiran || 'Tunggal', 60);
        rowMap.KELAHIRAN_KE = sanitizeSheetText(payload.kelahiran_ke || '1', 20);
        rowMap.PENOLONG_KELAHIRAN = sanitizeSheetText(payload.penolong_kelahiran, 120);
        rowMap.BERAT_GRAM = sanitizeSheetText(payload.berat_gram, 20);
        rowMap.PANJANG_CM = sanitizeSheetText(payload.panjang_cm, 20);
        rowMap.DUSUN = sanitizeSheetText(payload.dusun, 120);
        rowMap.AYAH_PENDUDUK_ID = sanitizeSheetText(payload.ayah_penduduk_id, 80);
        rowMap.AYAH_NAMA = sanitizeSheetText(payload.ayah_nama, 200);
        rowMap.AYAH_NIK_ENC = ayahB ? ayahB.enc : (isUpdate ? existingRow[cols.AYAH_NIK_ENC] : '');
        rowMap.AYAH_NIK_MASKED = ayahB ? ayahB.masked : (isUpdate ? existingRow[cols.AYAH_NIK_MASKED] : '');
        rowMap.IBU_PENDUDUK_ID = sanitizeSheetText(payload.ibu_penduduk_id, 80);
        rowMap.IBU_NAMA = sanitizeSheetText(payload.ibu_nama, 200);
        rowMap.IBU_NIK_ENC = ibuB ? ibuB.enc : (isUpdate ? existingRow[cols.IBU_NIK_ENC] : '');
        rowMap.IBU_NIK_MASKED = ibuB ? ibuB.masked : (isUpdate ? existingRow[cols.IBU_NIK_MASKED] : '');
        rowMap.PELAPOR_NAMA = safePelaporNama;
        rowMap.PELAPOR_NIK_MASKED = pelaporB ? pelaporB.masked : (isUpdate ? existingRow[cols.PELAPOR_NIK_MASKED] : '');
        rowMap.PELAPOR_HUBUNGAN = sanitizeSheetText(payload.pelapor_hubungan, 100);
        rowMap.SAKSI_JSON = JSON.stringify(sanitizeMutasiMemberList_(payload.saksi));
      } else if (meta.type === 'KEMATIAN') {
        var jenazahB = nikBundles.nik;
        var pelaporMatiB = nikBundles.pelapor_nik;
        rowMap.PENDUDUK_ID = sanitizeSheetText(payload.penduduk_id, 80);
        rowMap.NAMA_JENAZAH = safeSubjekNama;
        rowMap.NIK_ENC = jenazahB ? jenazahB.enc : (isUpdate ? existingRow[cols.NIK_ENC] : '');
        rowMap.NIK_MASKED = jenazahB ? jenazahB.masked : (isUpdate ? existingRow[cols.NIK_MASKED] : '');
        rowMap.NIK_HMAC = jenazahB ? jenazahB.hmac : (isUpdate ? existingRow[cols.NIK_HMAC] : '');
        rowMap.JENIS_KELAMIN = sanitizeSheetText(payload.jenis_kelamin, 30);
        rowMap.KEWARGANEGARAAN = sanitizeSheetText(payload.kewarganegaraan || 'WNI', 40);
        rowMap.TEMPAT_LAHIR = sanitizeSheetText(payload.tempat_lahir, 120);
        rowMap.TGL_LAHIR = formatDateYMD(payload.tgl_lahir);
        rowMap.UMUR_TAHUN = sanitizeSheetText(payload.umur_tahun, 20);
        rowMap.DUSUN = sanitizeSheetText(payload.dusun, 120);
        rowMap.ALAMAT_TERAKHIR = sanitizeSheetText(payload.alamat_terakhir, 400);
        rowMap.TGL_MENINGGAL = formatDateYMD(payload.tgl_meninggal);
        rowMap.PUKUL_MENINGGAL = sanitizeSheetText(payload.pukul_meninggal, 30);
        rowMap.TEMPAT_MENINGGAL = sanitizeSheetText(payload.tempat_meninggal, 200);
        rowMap.SEBAB_KEMATIAN = sanitizeSheetText(payload.sebab_kematian, 300);
        rowMap.YANG_MENERANGKAN = sanitizeSheetText(payload.yang_menerangkan, 150);
        rowMap.PELAPOR_NAMA = safePelaporNama;
        rowMap.PELAPOR_NIK_MASKED = pelaporMatiB ? pelaporMatiB.masked : (isUpdate ? existingRow[cols.PELAPOR_NIK_MASKED] : '');
        rowMap.PELAPOR_HUBUNGAN = sanitizeSheetText(payload.pelapor_hubungan, 100);
        rowMap.SAKSI_JSON = JSON.stringify(sanitizeMutasiMemberList_(payload.saksi));
      } else if (meta.type === 'PINDAH') {
        var pemohonPindahB = nikBundles.pemohon_nik;
        rowMap.PENDUDUK_ID = sanitizeSheetText(payload.penduduk_id, 80);
        rowMap.TGL_RENCANA_PINDAH = formatDateYMD(payload.tgl_rencana_pindah);
        rowMap.PEMOHON_NAMA = safeSubjekNama;
        rowMap.PEMOHON_NIK_ENC = pemohonPindahB ? pemohonPindahB.enc : (isUpdate ? existingRow[cols.PEMOHON_NIK_ENC] : '');
        rowMap.PEMOHON_NIK_MASKED = pemohonPindahB ? pemohonPindahB.masked : (isUpdate ? existingRow[cols.PEMOHON_NIK_MASKED] : '');
        rowMap.PEMOHON_NIK_HMAC = pemohonPindahB ? pemohonPindahB.hmac : (isUpdate ? existingRow[cols.PEMOHON_NIK_HMAC] : '');
        rowMap.JENIS_KELAMIN = sanitizeSheetText(payload.jenis_kelamin, 30);
        rowMap.KEWARGANEGARAAN = sanitizeSheetText(payload.kewarganegaraan || 'WNI', 40);
        rowMap.NO_KK_MASKED = kkBundle ? kkBundle.masked : (isUpdate ? existingRow[cols.NO_KK_MASKED] : '');
        rowMap.ALAMAT_ASAL = sanitizeSheetText(payload.alamat_asal, 400);
        rowMap.RT_RW_ASAL = sanitizeSheetText(payload.rt_rw_asal, 60);
        rowMap.DUSUN_ASAL = sanitizeSheetText(payload.dusun_asal, 120);
        rowMap.ALAMAT_TUJUAN = sanitizeSheetText(payload.alamat_tujuan, 400);
        rowMap.DESA_TUJUAN = sanitizeSheetText(payload.desa_tujuan, 150);
        rowMap.KEC_TUJUAN = sanitizeSheetText(payload.kec_tujuan, 150);
        rowMap.KAB_TUJUAN = sanitizeSheetText(payload.kab_tujuan, 150);
        rowMap.PROV_TUJUAN = sanitizeSheetText(payload.prov_tujuan, 150);
        rowMap.KLASIFIKASI_PINDAH = sanitizeSheetText(payload.klasifikasi_pindah, 120);
        rowMap.ALASAN_PINDAH = sanitizeSheetText(payload.alasan_pindah, 300);
        rowMap.JENIS_KEPINDAHAN = sanitizeSheetText(payload.jenis_kepindahan, 120);
        rowMap.JUMLAH_PINDAH = parseInt(String(payload.jumlah_pindah || '1').replace(/[^0-9]/g, ''), 10) || 1;
        rowMap.PENGIKUT_KELUARGA_JSON = JSON.stringify(sanitizeMutasiMemberList_(payload.pengikut_keluarga));
      } else {
        var pemohonDatangB = nikBundles.pemohon_nik;
        rowMap.TGL_KEDATANGAN = formatDateYMD(payload.tgl_kedatangan);
        rowMap.PEMOHON_NAMA = safeSubjekNama;
        rowMap.PEMOHON_NIK_ENC = pemohonDatangB ? pemohonDatangB.enc : (isUpdate ? existingRow[cols.PEMOHON_NIK_ENC] : '');
        rowMap.PEMOHON_NIK_MASKED = pemohonDatangB ? pemohonDatangB.masked : (isUpdate ? existingRow[cols.PEMOHON_NIK_MASKED] : '');
        rowMap.PEMOHON_NIK_HMAC = pemohonDatangB ? pemohonDatangB.hmac : (isUpdate ? existingRow[cols.PEMOHON_NIK_HMAC] : '');
        rowMap.JENIS_KELAMIN = sanitizeSheetText(payload.jenis_kelamin, 30);
        rowMap.KEWARGANEGARAAN = sanitizeSheetText(payload.kewarganegaraan || 'WNI', 40);
        rowMap.NO_KK_ASAL_MASKED = kkBundle ? kkBundle.masked : (isUpdate ? existingRow[cols.NO_KK_ASAL_MASKED] : '');
        rowMap.ALAMAT_ASAL = sanitizeSheetText(payload.alamat_asal, 400);
        rowMap.DESA_ASAL = sanitizeSheetText(payload.desa_asal, 150);
        rowMap.KEC_ASAL = sanitizeSheetText(payload.kec_asal, 150);
        rowMap.KAB_ASAL = sanitizeSheetText(payload.kab_asal, 150);
        rowMap.PROV_ASAL = sanitizeSheetText(payload.prov_asal, 150);
        rowMap.ALAMAT_TUJUAN = sanitizeSheetText(payload.alamat_tujuan, 400);
        rowMap.RT_RW_TUJUAN = sanitizeSheetText(payload.rt_rw_tujuan, 60);
        rowMap.DUSUN_TUJUAN = sanitizeSheetText(payload.dusun_tujuan, 120);
        rowMap.KLASIFIKASI_DATANG = sanitizeSheetText(payload.klasifikasi_datang, 120);
        rowMap.ALASAN_DATANG = sanitizeSheetText(payload.alasan_datang, 300);
        rowMap.JUMLAH_DATANG = parseInt(String(payload.jumlah_datang || '1').replace(/[^0-9]/g, ''), 10) || 1;
        rowMap.ANGGOTA_DATANG_JSON = JSON.stringify(sanitizeMutasiMemberList_(payload.anggota_datang));
        rowMap.NO_SKP_ASAL = sanitizeSheetText(payload.no_skp_asal, 120);
      }

      return {
        id: idFinal,
        no_register: noRegFinal,
        rowValues: buildSchemaRow(meta.sheetName, rowMap, isUpdate ? existingRow : [], actualHeaders)
      };
    };

    if (payload.id) {
      for (var i = 1; i < data.length; i++) {
        if (String(data[i][cols.ID] || '').trim() === String(payload.id).trim()) {
          var existingRow = data[i];
          var pengunggahExisting = String(existingRow[cols.PENGUNGGAH] || '').trim();
          if (pengunggahExisting && !isOwnerOrPrivileged(actor, pengunggahExisting, true)) {
            return {
              success: false,
              message: 'Akses Ditolak: Anda tidak memiliki hak mengubah data mutasi kependudukan ini.'
            };
          }

          var stampSource = (cols.UPDATED_AT !== undefined && existingRow[cols.UPDATED_AT])
            ? existingRow[cols.UPDATED_AT]
            : existingRow[cols.CREATED_AT];
          if (hasTimestampConflict(stampSource, expectedStamp)) {
            return {
              success: false,
              message: 'Konflik Data: Catatan mutasi ini baru saja diubah oleh pengguna lain. Muat ulang data terlebih dahulu.',
              _skipIdempotencyCache: true
            };
          }

          var updPack = buildRecordValues_(existingRow, true);
          if (safeDriveFileId) {
            safeReplaceDriveFile_(existingRow[cols.DRIVE_FILE_ID], safeDriveFileId);
          }
          sheet.getRange(i + 1, 1, 1, updPack.rowValues.length).setValues([updPack.rowValues]);

          var mappedUpd = mapMutasiRecord_(meta.type, updPack.rowValues, i, cols);
          delete mappedUpd._monthNum;

          logActivity(
            username,
            actor.name,
            'UPDATE_' + meta.logPrefix,
            meta.sheetName,
            updPack.id,
            'Memperbarui register ' + meta.type + ' ' + updPack.no_register + ' (' + safeSubjekNama + ')'
          );

          return {
            success: true,
            message: 'Data register ' + meta.type + ' berhasil diperbarui!',
            id: updPack.id,
            record: mappedUpd
          };
        }
      }
      return { success: false, message: 'Data mutasi kependudukan tidak ditemukan.' };
    }

    var insPack = buildRecordValues_(null, false);
    sheet.appendRow(insPack.rowValues);

    var mappedIns = mapMutasiRecord_(meta.type, insPack.rowValues, data.length, cols);
    delete mappedIns._monthNum;

    logActivity(
      username,
      actor.name,
      'ADD_' + meta.logPrefix,
      meta.sheetName,
      insPack.id,
      'Mencatat register ' + meta.type + ' ' + insPack.no_register + ' (' + safeSubjekNama + ')'
    );

    return {
      success: true,
      message: 'Catatan ' + meta.type + ' berhasil disimpan (' + insPack.no_register + ')!',
      id: insPack.id,
      record: mappedIns
    };
  });
}

/**
 * Menghapus catatan mutasi kependudukan (KELAHIRAN/KEMATIAN/PINDAH/DATANG)
 * beserta berkas Drive terkait bila ada.
 * @param {Object|string} payload
 * @param {string} sessionToken
 * @returns {Object}
 */
function deleteMutasiBackend(payload, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
    assertCanOperateServiceModule(actor);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  var p = (payload && typeof payload === 'object') ? payload : { id: payload };
  var recordId = String(p.id || p.recordId || '').trim();
  if (!recordId) {
    return enrichApiResponse({ success: false, message: 'ID catatan mutasi kependudukan wajib disertakan.' });
  }

  var meta;
  try {
    meta = getMutasiSheetMeta_(p.type || p.mutasi_type || 'KELAHIRAN');
  } catch (typeErr) {
    return enrichApiResponse({ success: false, message: typeErr.message });
  }

  return executeWithScriptLock(function () {
    var ss = getSpreadsheet();
    invalidateSheetCache(meta.sheetName);
    var sheet = ss.getSheetByName(meta.sheetName);
    if (!sheet) return { success: false, message: 'Tabel ' + meta.sheetName + ' tidak ditemukan.' };

    var data = sheet.getDataRange().getValues();
    var cols = resolveSheetColumnMap0(meta.sheetName, data[0]);
    var username = actor.username || actor.name;

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (String(row[cols.ID] || '').trim() !== recordId) continue;

      var pengunggah = String(row[cols.PENGUNGGAH] || '').trim();
      if (pengunggah && !isOwnerOrPrivileged(actor, pengunggah, true)) {
        return {
          success: false,
          message: 'Akses Ditolak: Anda tidak memiliki hak menghapus catatan mutasi ini.'
        };
      }

      if (cols.DRIVE_FILE_ID !== undefined && row[cols.DRIVE_FILE_ID]) {
        safeTrashDriveFile(row[cols.DRIVE_FILE_ID]);
      }

      var labelNo = String(row[cols.NO_REGISTER] || recordId);
      sheet.deleteRow(i + 1);

      logActivity(
        username,
        actor.name,
        'DELETE_' + meta.logPrefix,
        meta.sheetName,
        recordId,
        'Menghapus catatan ' + meta.type + ': ' + labelNo
      );

      return { success: true, message: 'Catatan mutasi ' + meta.type + ' berhasil dihapus.' };
    }

    return { success: false, message: 'Catatan mutasi kependudukan tidak ditemukan.' };
  });
}

/**
 * Menghasilkan rekapitulasi mutasi kependudukan tahunan & bulanan
 * (Kelahiran, Kematian, Pindah, Datang) untuk laporan / Buku Rekapitulasi.
 * @param {string|number} year
 * @param {string} sessionToken
 * @returns {Object}
 */
function getMutasiRekapBackend(year, sessionToken) {
  try {
    requireAuth(sessionToken);
    var actor = requireAuth(sessionToken);
    assertCanOperateServiceModule(actor);
    var ss = getSpreadsheet();
    var targetYearStr = String(year || new Date().getFullYear()).trim();

    var types = ['KELAHIRAN', 'KEMATIAN', 'PINDAH', 'DATANG'];
    var totals = { kelahiran: 0, kematian: 0, pindah: 0, datang: 0, totalMutasi: 0 };
    var months = [];
    for (var m = 0; m < 12; m++) {
      months.push({
        month: m + 1,
        kelahiran: 0,
        kematian: 0,
        pindah: 0,
        datang: 0
      });
    }

    types.forEach(function (tName) {
      var meta = getMutasiSheetMeta_(tName);
      if (!ss.getSheetByName(meta.sheetName)) return;
      var data = getSheetValuesCached(ss, meta.sheetName);
      if (!data || data.length < 2) return;
      var cols = resolveSheetColumnMap0(meta.sheetName, data[0]);

      for (var i = 1; i < data.length; i++) {
        var row = data[i];
        if (!row || (!row[cols.ID] && !row[cols.NO_REGISTER])) continue;
        var item = mapMutasiRecord_(tName, row, i, cols);
        if (targetYearStr && targetYearStr !== 'ALL' && item.tahun !== targetYearStr) continue;
        if (item.status_proses === 'BATAL') continue;

        var keyLower = tName.toLowerCase();
        totals[keyLower]++;
        totals.totalMutasi++;

        var mIdx = parseInt(item._monthNum || 0, 10);
        if (mIdx >= 1 && mIdx <= 12) {
          months[mIdx - 1][keyLower]++;
        }
      }
    });

    return enrichApiResponse({
      success: true,
      year: targetYearStr,
      totals: totals,
      monthly: months
    });
  } catch (err) {
    return enrichApiResponse({
      success: false,
      message: err && err.message ? err.message : 'Gagal memuat rekapitulasi mutasi kependudukan.'
    });
  }
}

/**
 * Mengambil detail satu catatan mutasi kependudukan berdasarkan ID & tipe.
 * @param {string} mutasiType
 * @param {string} recordId
 * @param {string} sessionToken
 * @returns {Object}
 */
function getMutasiDetailBackend(mutasiType, recordId, sessionToken) {
  try {
    var actor = requireAuth(sessionToken);
    assertCanOperateServiceModule(actor);

    var meta = getMutasiSheetMeta_(mutasiType || 'KELAHIRAN');
    var cleanId = String(recordId || '').trim();
    if (!cleanId) {
      return enrichApiResponse({
        success: false,
        code: 'VALIDATION_ERROR',
        message: 'ID catatan mutasi kependudukan wajib disertakan.'
      });
    }

    var ss = getSpreadsheet();
    if (!ss.getSheetByName(meta.sheetName)) {
      ensureSheetsExist(ss);
    }

    var data = getSheetValuesCached(ss, meta.sheetName);
    if (!data || data.length < 2) {
      return enrichApiResponse({
        success: false,
        message: 'Data mutasi kependudukan tidak ditemukan.'
      });
    }

    var cols = resolveSheetColumnMap0(meta.sheetName, data[0]);
    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (!row) continue;
      if (String(row[cols.ID] || '').trim() === cleanId) {
        var item = mapMutasiRecord_(meta.type, row, i, cols);
        delete item._monthNum;
        return enrichApiResponse({
          success: true,
          type: meta.type,
          record: item
        });
      }
    }

    return enrichApiResponse({
      success: false,
      message: 'Catatan mutasi kependudukan dengan ID tersebut tidak ditemukan.'
    });
  } catch (err) {
    return enrichApiResponse({
      success: false,
      message: err && err.message ? err.message : 'Gagal mengambil detail mutasi kependudukan.'
    });
  }
}

/**
 * Memperbarui status proses mutasi kependudukan (DRAFT / DIPROSES / SELESAI / BATAL)
 * secara aman dengan pencatatan audit log.
 * @param {Object} payload
 * @param {string} sessionToken
 * @returns {Object}
 */
function updateMutasiStatusBackend(payload, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
    assertCanOperateServiceModule(actor);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  var p = (payload && typeof payload === 'object') ? payload : {};
  var recordId = String(p.id || p.recordId || '').trim();
  var targetStatus = String(p.status_proses || p.status || '').trim().toUpperCase();
  var catatan = sanitizeSheetText(p.catatan || p.alasan || '', 500);

  if (!recordId) {
    return enrichApiResponse({
      success: false,
      code: 'VALIDATION_ERROR',
      message: 'ID catatan mutasi kependudukan wajib disertakan.'
    });
  }

  if (DIGARSARI_KEPENDUDUKAN_CONFIG.ALLOWED_STATUS.indexOf(targetStatus) === -1) {
    return enrichApiResponse({
      success: false,
      code: 'VALIDATION_ERROR',
      message: 'Status proses mutasi tidak valid.'
    });
  }

  var meta;
  try {
    meta = getMutasiSheetMeta_(p.type || p.mutasi_type || 'KELAHIRAN');
  } catch (typeErr) {
    return enrichApiResponse({ success: false, message: typeErr.message });
  }

  return executeIdempotentMutation(p, actor, 'STATUS_MUTASI_' + meta.type, function () {
    var ss = getSpreadsheet();
    if (!ss.getSheetByName(meta.sheetName)) {
      ensureSheetsExist(ss);
    }
    invalidateSheetCache(meta.sheetName);

    var sheet = ss.getSheetByName(meta.sheetName);
    var data = sheet.getDataRange().getValues();
    var actualHeaders = (data && data.length > 0) ? data[0] : getSchemaHeaders(meta.sheetName);
    var cols = resolveSheetColumnMap0(meta.sheetName, actualHeaders);
    var username = actor.username || actor.name;

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (!row || String(row[cols.ID] || '').trim() !== recordId) continue;

      var pengunggahExisting = String(row[cols.PENGUNGGAH] || '').trim();
      if (pengunggahExisting && !isOwnerOrPrivileged(actor, pengunggahExisting, true)) {
        return {
          success: false,
          message: 'Akses Ditolak: Anda tidak memiliki hak mengubah status mutasi kependudukan ini.'
        };
      }

      var now = new Date();
      var updateMap = {
        ID: recordId,
        STATUS_PROSES: targetStatus
      };
      if (cols.UPDATED_AT !== undefined) {
        updateMap.UPDATED_AT = now;
      }

      var updatedRow = buildSchemaRow(meta.sheetName, updateMap, row, actualHeaders);
      sheet.getRange(i + 1, 1, 1, updatedRow.length).setValues([updatedRow]);

      var mapped = mapMutasiRecord_(meta.type, updatedRow, i, cols);
      delete mapped._monthNum;

      var noRegLabel = String(row[cols.NO_REGISTER] || recordId);
      logActivity(
        username,
        actor.name,
        'STATUS_' + meta.logPrefix,
        meta.sheetName,
        recordId,
        'Mengubah status ' + meta.type + ' (' + noRegLabel + ') menjadi ' + targetStatus + (catatan ? (' | ' + catatan) : '')
      );

      return {
        success: true,
        message: 'Status mutasi ' + meta.type + ' berhasil diperbarui menjadi ' + targetStatus + '.',
        id: recordId,
        record: mapped
      };
    }

    return { success: false, message: 'Catatan mutasi kependudukan tidak ditemukan.' };
  });
}

/**
 * ============================================================================
 * IMPOR MASSAL BUKU INDUK PENDUDUK (CHUNKED BATCH UPSERT)
 * ============================================================================
 * Menerima array maksimal ~400 baris per panggilan dari browser, melakukan
 * validasi & enkripsi NIK/KK (buildIdentityBundle_), mencegah duplikat via
 * NIK_HMAC, dan menulis massal ke sheet PENDUDUK.
 * @param {Object} payload
 * @param {string} sessionToken
 * @returns {Object}
 */
function importPendudukBatchBackend(payload, sessionToken) {
  try {
    var actor = requireAuth(sessionToken, ['ADMIN']);
    var p = (payload && typeof payload === 'object') ? payload : {};
    var rows = Array.isArray(p.rows) ? p.rows : [];
    var duplicateMode = String(p.duplicateMode || 'SKIP').trim().toUpperCase();
    var sumberData = sanitizeSheetText(p.sumberData || 'IMPOR_CSV_EXCEL', 80);

    if (rows.length === 0) {
      return enrichApiResponse({
        success: false,
        code: 'VALIDATION_ERROR',
        message: 'Tidak ada baris data penduduk pada batch ini.'
      }, { includeRevision: false });
    }

    if (rows.length > 400) {
      return enrichApiResponse({
        success: false,
        code: 'VALIDATION_ERROR',
        message: 'Ukuran batch maksimal 400 baris per permintaan.'
      }, { includeRevision: false });
    }

    return executeWithScriptLock(function () {
      var ss = getSpreadsheet(false);
      var sheet = ss.getSheetByName('PENDUDUK');
      if (!sheet) {
        if (typeof ensureSheetsExist === 'function') {
          ensureSheetsExist(ss);
          sheet = ss.getSheetByName('PENDUDUK');
        }
        if (!sheet) {
          sheet = ss.insertSheet('PENDUDUK');
          var defHeaders = (typeof DIGARSARI_SCHEMA !== 'undefined' && DIGARSARI_SCHEMA.PENDUDUK && DIGARSARI_SCHEMA.PENDUDUK.headers)
            ? DIGARSARI_SCHEMA.PENDUDUK.headers
            : ['ID', 'NIK_ENC', 'NIK_HMAC', 'NIK_MASKED', 'NO_KK_MASKED', 'NO_KK_ENC', 'NAMA_LENGKAP', 'NAMA_PANGGILAN', 'JENIS_KELAMIN', 'TEMPAT_LAHIR', 'TGL_LAHIR', 'AGAMA', 'STATUS_PERKAWINAN', 'PEKERJAAN', 'PENDIDIKAN', 'DAPAT_MEMBACA_HURUF', 'KEWARGANEGARAAN', 'SHDK', 'ALAMAT', 'RT', 'RW', 'DUSUN', 'STATUS_PENDUDUK', 'SUMBER_DATA', 'KET', 'CREATED_AT', 'UPDATED_AT'];
          sheet.getRange(1, 1, 1, defHeaders.length).setValues([defHeaders]);
        }
      }

      var lastRow = sheet.getLastRow();
      var headerRow = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0];
      var cols = resolveSheetColumnMap0('PENDUDUK', headerRow);
      var totalCols = headerRow.length;

      // Indeks lookup O(1) membedakan baris lama di SHEET vs baris baru di BATCH memori
      var existingHmacToEntry = {};
      var existingValues = [];
      if (lastRow >= 2) {
        existingValues = sheet.getRange(2, 1, lastRow - 1, totalCols).getValues();
        var idxHmac = cols.NIK_HMAC !== undefined ? cols.NIK_HMAC : 2;
        for (var r = 0; r < existingValues.length; r++) {
          var hVal = String(existingValues[r][idxHmac] || '').trim().toLowerCase();
          if (hVal) {
            existingHmacToEntry[hVal] = { source: 'SHEET', index: r };
          }
        }
      }

      var now = new Date();
      var insertedCount = 0;
      var updatedCount = 0;
      var skippedCount = 0;
      var invalidCount = 0;
      var errorSamples = [];
      var newSheetRows = [];
      var modifiedExisting = false;

      var applyFieldsToRow_ = function (targetRow, dataObj) {
        if (dataObj.kkBundle.enc) {
          targetRow[cols.NO_KK_MASKED] = dataObj.kkBundle.masked;
          targetRow[cols.NO_KK_ENC] = dataObj.kkBundle.enc;
        }
        targetRow[cols.NAMA_LENGKAP] = dataObj.nama;
        if (dataObj.jkNorm) targetRow[cols.JENIS_KELAMIN] = dataObj.jkNorm;
        if (dataObj.tempatLahir) targetRow[cols.TEMPAT_LAHIR] = dataObj.tempatLahir;
        if (dataObj.tglLahir) targetRow[cols.TGL_LAHIR] = dataObj.tglLahir;
        if (dataObj.agama) targetRow[cols.AGAMA] = dataObj.agama;
        if (dataObj.statusKawin) targetRow[cols.STATUS_PERKAWINAN] = dataObj.statusKawin;
        if (dataObj.pekerjaan) targetRow[cols.PEKERJAAN] = dataObj.pekerjaan;
        if (dataObj.pendRaw) targetRow[cols.PENDIDIKAN] = dataObj.pendRaw;
        if (dataObj.shdk) targetRow[cols.SHDK] = dataObj.shdk;
        if (dataObj.alamat) targetRow[cols.ALAMAT] = dataObj.alamat;
        if (dataObj.rt) targetRow[cols.RT] = dataObj.rt;
        if (dataObj.rw) targetRow[cols.RW] = dataObj.rw;
        if (dataObj.dusun) targetRow[cols.DUSUN] = dataObj.dusun;
        if (dataObj.ketGabungan) targetRow[cols.KET] = dataObj.ketGabungan;
        targetRow[cols.UPDATED_AT] = now;
      };

      for (var i = 0; i < rows.length; i++) {
        var item = rows[i] || {};
        var lineNo = item._rowNum || (i + 1);
        var nikDigits = normalizeIdentityDigits_(item.nik);
        var kkDigits = normalizeIdentityDigits_(item.no_kk);
        var nama = sanitizeSheetText(item.nama_lengkap, 200).toUpperCase();

        if (!nama) {
          invalidCount++;
          if (errorSamples.length < 10) errorSamples.push('Baris ' + lineNo + ': Nama lengkap kosong.');
          continue;
        }

        if (!isValidIdentity16_(nikDigits)) {
          invalidCount++;
          if (errorSamples.length < 10) {
            errorSamples.push('Baris ' + lineNo + ' (' + nama + '): NIK tidak valid (' + (nikDigits.length || 0) + ' digit).');
          }
          continue;
        }

        var nikBundle = buildIdentityBundle_(nikDigits);
        var kkBundle = (kkDigits && isValidIdentity16_(kkDigits))
          ? buildIdentityBundle_(kkDigits)
          : { enc: '', masked: '', hmac: '' };

        var jkRaw = sanitizeSheetText(item.jenis_kelamin, 30).toUpperCase();
        var jkNorm = (jkRaw === 'L' || jkRaw.indexOf('LAKI') === 0)
          ? 'Laki-laki'
          : ((jkRaw === 'P' || jkRaw.indexOf('PEREMPUAN') === 0) ? 'Perempuan' : sanitizeSheetText(item.jenis_kelamin, 30));

        var pendRaw = sanitizeSheetText(item.pendidikan, 100);
        var dapatMembaca = /tidak|belum\s*sekolah|buta/i.test(pendRaw) ? 'Tidak' : 'Ya';

        var ortuParts = [];
        if (item.nama_ayah) ortuParts.push('Ayah: ' + sanitizeSheetText(item.nama_ayah, 150));
        if (item.nama_ibu) ortuParts.push('Ibu: ' + sanitizeSheetText(item.nama_ibu, 150));
        var ketGabungan = ortuParts.join(' | ');

        var cleanFields = {
          kkBundle: kkBundle,
          nama: nama,
          jkNorm: jkNorm,
          tempatLahir: sanitizeSheetText(item.tempat_lahir, 120),
          tglLahir: formatDateYMD(item.tgl_lahir) || sanitizeSheetText(item.tgl_lahir, 30),
          agama: sanitizeSheetText(item.agama, 50),
          statusKawin: sanitizeSheetText(item.status_perkawinan, 60),
          pekerjaan: sanitizeSheetText(item.pekerjaan, 120),
          pendRaw: pendRaw,
          shdk: sanitizeSheetText(item.shdk, 80),
          alamat: sanitizeSheetText(item.alamat, 300),
          rt: sanitizeSheetText(item.rt, 15),
          rw: sanitizeSheetText(item.rw, 15),
          dusun: sanitizeSheetText(item.dusun, 100),
          ketGabungan: ketGabungan
        };

        var hmacKey = nikBundle.hmac.toLowerCase();
        var existingEntry = existingHmacToEntry[hmacKey];

        if (existingEntry) {
          if (duplicateMode === 'UPDATE') {
            if (existingEntry.source === 'SHEET' && existingValues[existingEntry.index]) {
              applyFieldsToRow_(existingValues[existingEntry.index], cleanFields);
              modifiedExisting = true;
            } else if (existingEntry.source === 'BATCH' && newSheetRows[existingEntry.index]) {
              applyFieldsToRow_(newSheetRows[existingEntry.index], cleanFields);
            }
            updatedCount++;
          } else {
            skippedCount++;
          }
          continue;
        }

        var rowArr = new Array(totalCols).fill('');
        rowArr[cols.ID] = 'PND-' + Utilities.getUuid().substring(0, 8).toUpperCase();
        rowArr[cols.NIK_ENC] = nikBundle.enc;
        rowArr[cols.NIK_HMAC] = nikBundle.hmac;
        rowArr[cols.NIK_MASKED] = nikBundle.masked;
        rowArr[cols.NO_KK_MASKED] = kkBundle.masked;
        rowArr[cols.NO_KK_ENC] = kkBundle.enc;
        rowArr[cols.NAMA_LENGKAP] = cleanFields.nama;
        rowArr[cols.NAMA_PANGGILAN] = '';
        rowArr[cols.JENIS_KELAMIN] = cleanFields.jkNorm;
        rowArr[cols.TEMPAT_LAHIR] = cleanFields.tempatLahir;
        rowArr[cols.TGL_LAHIR] = cleanFields.tglLahir;
        rowArr[cols.AGAMA] = cleanFields.agama;
        rowArr[cols.STATUS_PERKAWINAN] = cleanFields.statusKawin;
        rowArr[cols.PEKERJAAN] = cleanFields.pekerjaan;
        rowArr[cols.PENDIDIKAN] = cleanFields.pendRaw;
        rowArr[cols.DAPAT_MEMBACA_HURUF] = dapatMembaca;
        rowArr[cols.KEWARGANEGARAAN] = 'WNI';
        rowArr[cols.SHDK] = cleanFields.shdk;
        rowArr[cols.ALAMAT] = cleanFields.alamat;
        rowArr[cols.RT] = cleanFields.rt;
        rowArr[cols.RW] = cleanFields.rw;
        rowArr[cols.DUSUN] = cleanFields.dusun;
        rowArr[cols.STATUS_PENDUDUK] = 'AKTIF';
        rowArr[cols.SUMBER_DATA] = sumberData;
        rowArr[cols.KET] = cleanFields.ketGabungan;
        rowArr[cols.CREATED_AT] = now;
        rowArr[cols.UPDATED_AT] = now;

        newSheetRows.push(rowArr);
        existingHmacToEntry[hmacKey] = { source: 'BATCH', index: newSheetRows.length - 1 };
        insertedCount++;
      }

      if (modifiedExisting && existingValues.length > 0) {
        sheet.getRange(2, 1, existingValues.length, totalCols).setValues(existingValues);
      }

      if (newSheetRows.length > 0) {
        var startInsertRow = sheet.getLastRow() + 1;
        sheet.getRange(startInsertRow, 1, newSheetRows.length, totalCols).setValues(newSheetRows);
      }

      if (typeof invalidateSheetCache === 'function') invalidateSheetCache('PENDUDUK');
      if (typeof bumpDbRevision === 'function') {
        bumpDbRevision();
      } else {
        PropertiesService.getScriptProperties().setProperty('DIGARSARI_DB_REVISION', String(Date.now()));
      }

      if (p.isLastBatch) {
        logActivity(
          actor.username,
          actor.name,
          'IMPORT_PENDUDUK',
          'PENDUDUK',
          'BATCH_COMPLETE',
          'Selesai impor massal penduduk (' + sumberData + ')'
        );
      }

      return enrichApiResponse({
        success: true,
        inserted: insertedCount,
        updated: updatedCount,
        skipped: skippedCount,
        invalid: invalidCount,
        errorSamples: errorSamples
      });
    });
  } catch (err) {
    return enrichApiResponse({
      success: false,
      message: err && err.message ? err.message : 'Gagal memproses batch impor penduduk.'
    }, { includeRevision: false });
  }
}
