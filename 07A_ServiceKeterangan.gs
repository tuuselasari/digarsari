/**
 * ============================================================================
 * DIGARSARI BACKEND - LAYER 6B: BUKU REGISTER KETERANGAN & GENERATOR SURAT
 * File: ServiceKeterangan.gs
 * Deskripsi:
 * - Manajemen Buku Register Keterangan (KETERANGAN) berbasis header-aware
 *   (resolveSheetColumnMap0 / buildSchemaRow).
 * - Penomoran standar Desa Selasari tanpa inisial sifat:
 *   {klasifikasi}/{no_urut}-Ket./{kode_desa}/{tahun}
 *   Contoh: 400.12.1/001-Ket./01.2006/2026 (NO_REGISTER = NO_SURAT).
 * - Integrasi enkripsi & indeks HMAC untuk NIK pemohon, serta auto-lookup
 *   data & NIK 16 digit warga dari PENDUDUK untuk pengisian form pelayanan.
 * - Rendering template surat keterangan dari TEMPLATE_SURAT dengan variabel
 *   standar & field dinamis (DATA_TAMBAHAN_JSON).
 * - Siklus hidup status dokumen: DRAFT -> TERBIT dan BATAL (dengan alasan).
 * ============================================================================
 */

var DIGARSARI_KETERANGAN_CONFIG = {
  ALLOWED_STATUS: ['DRAFT', 'TERBIT', 'BATAL'],
  SIGN_OFF_ROLES: ['ADMIN', 'SEKDES', 'KADES', 'KAUR', 'KASI']
};

/**
 * Mengubah angka bulan (1-12) menjadi format Romawi standar naskah dinas.
 */
function toRomanMonthKeterangan_(monthNum) {
  var romans = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  var m = parseInt(monthNum, 10);
  return (m >= 1 && m <= 12) ? romans[m - 1] : 'I';
}

/**
 * Memformat tanggal YYYY-MM-DD menjadi format Indonesia (contoh: 29 November 2026).
 */
function formatTanggalIndoKeterangan_(ymdStr) {
  var clean = formatDateYMD(ymdStr);
  if (!clean) return '';
  var parts = clean.split('-');
  if (parts.length !== 3) return clean;
  var yr = parseInt(parts[0], 10);
  var mo = parseInt(parts[1], 10);
  var dy = parseInt(parts[2], 10);
  var bulanNama = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];
  var namaBulan = (mo >= 1 && mo <= 12) ? bulanNama[mo - 1] : parts[1];
  return dy + ' ' + namaBulan + ' ' + yr;
}

/**
 * Mengambil kode desa dari sheet CONFIG (default: 01.2006 untuk Desa Selasari).
 */
function getKodeDesaKeterangan_(ss) {
  try {
    if (typeof getConfigMap === 'function') {
      var cfg = getConfigMap();
      if (cfg && cfg.KODE_DESA) return String(cfg.KODE_DESA).trim();
    }
    var targetSs = ss || getSpreadsheet();
    var cfgData = getSheetValuesCached(targetSs, 'CONFIG');
    if (cfgData && cfgData.length >= 2) {
      for (var i = 1; i < cfgData.length; i++) {
        if (String(cfgData[i][0] || '').trim().toUpperCase() === 'KODE_DESA') {
          var v = String(cfgData[i][1] || '').trim();
          if (v) return v;
        }
      }
    }
  } catch (e) {}
  return '01.2006';
}

/**
 * Mengambil daftar template surat aktif yang relevan untuk modul KETERANGAN.
 */
function getActiveKeteranganTemplatesBackend(sessionToken) {
  try {
    var actor = requireAuth(sessionToken);
    assertCanOperateServiceModule(actor);

    var ss = getSpreadsheet();
    if (!ss.getSheetByName('TEMPLATE_SURAT')) {
      ensureSheetsExist(ss);
    }
    var data = getSheetValuesCached(ss, 'TEMPLATE_SURAT');
    if (!data || data.length < 2) {
      return enrichApiResponse({ success: true, templates: [] });
    }

    var cols = resolveSheetColumnMap0('TEMPLATE_SURAT', data[0]);
    var list = [];

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (!row) continue;
      var kategori = String(row[cols.KATEGORI_MODUL] || '').trim().toUpperCase();
      var statusTpl = String(row[cols.STATUS_TEMPLATE] || 'AKTIF').trim().toUpperCase();
      if (kategori !== 'SURAT_KETERANGAN' || statusTpl !== 'AKTIF') continue;

      var schemaRaw = row[cols.SCHEMA_FIELD_JSON];
      var schemaFields = parseJsonSafe(schemaRaw, []);
      if (!Array.isArray(schemaFields)) schemaFields = [];

      list.push({
        id: String(row[cols.ID] || '').trim(),
        kode_jenis: String(row[cols.KODE_JENIS] || '').trim(),
        nama_template: cleanDisplayCellText_(row[cols.NAMA_TEMPLATE], '-'),
        kategori_modul: kategori,
        kode_klasifikasi: String(row[cols.KODE_KLASIFIKASI] || '400.12.1').trim(),
        dasar_hukum: cleanDisplayCellText_(row[cols.DASAR_HUKUM], ''),
        nomor_regulasi: cleanDisplayCellText_(row[cols.NOMOR_REGULASI], ''),
        tahun_regulasi: cleanDisplayCellText_(row[cols.TAHUN_REGULASI], ''),
        pasal_lampiran: cleanDisplayCellText_(row[cols.PASAL_LAMPIRAN], ''),
        versi: cleanDisplayCellText_(row[cols.VERSI], '1.0'),
        tgl_mulai_berlaku: formatDateYMD(row[cols.TGL_MULAI_BERLAKU]),
        status_template: statusTpl,
        verifikasi_regulasi: cleanDisplayCellText_(row[cols.VERIFIKASI_REGULASI], 'OPERASIONAL_DESA'),
        schema_fields: schemaFields,
        body_template_html: String(row[cols.BODY_TEMPLATE_HTML] || ''),
        ukuran_kertas: cleanDisplayCellText_(row[cols.UKURAN_KERTAS], 'A4'),
        orientasi: cleanDisplayCellText_(row[cols.ORIENTASI], 'PORTRAIT')
      });
    }

    return enrichApiResponse({
      success: true,
      templates: list
    });
  } catch (err) {
    return enrichApiResponse({
      success: false,
      message: err && err.message ? err.message : 'Gagal memuat template surat keterangan.',
      templates: []
    });
  }
}

/**
 * Mencari data warga di sheet PENDUDUK menggunakan indeks HMAC NIK atau nama/ID,
 * serta mendekripsi NIK 16 digit (nik_plain) agar otomatis terisi di form pelayanan.
 */
function lookupPendudukForKeteranganBackend(queryPayload, sessionToken) {
  try {
    var actor = requireAuth(sessionToken);
    assertCanOperateServiceModule(actor);

    var p = (queryPayload && typeof queryPayload === 'object') ? queryPayload : { q: queryPayload };
    var rawQuery = String(p.nik || p.q || p.query || '').trim();
    if (!rawQuery) {
      return enrichApiResponse({ success: false, message: 'Masukkan NIK 16 digit atau nama warga untuk pencarian.' });
    }

    var ss = getSpreadsheet();
    if (!ss.getSheetByName('PENDUDUK')) {
      ensureSheetsExist(ss);
    }
    var data = getSheetValuesCached(ss, 'PENDUDUK');
    if (!data || data.length < 2) {
      return enrichApiResponse({ success: true, found: false, matches: [], message: 'Data induk penduduk belum tersedia.' });
    }

    var cols = resolveSheetColumnMap0('PENDUDUK', data[0]);
    var digits = normalizeIdentityDigits_(rawQuery);
    var isExact16Nik = (digits.length === 16);
    var targetHmac = isExact16Nik ? computeIdentitySearchHmac_(digits) : '';
    var lowerQuery = rawQuery.toLowerCase();
    var matches = [];

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (!row) continue;

      var rowId = String(row[cols.ID] || '').trim();
      var rowNikEnc = cols.NIK_ENC !== undefined ? String(row[cols.NIK_ENC] || '').trim() : '';
      var rowHmac = cols.NIK_HMAC !== undefined ? String(row[cols.NIK_HMAC] || '').trim() : '';
      var rowMasked = cols.NIK_MASKED !== undefined ? String(row[cols.NIK_MASKED] || '').trim() : '';
      var rowKkMasked = cols.NO_KK_MASKED !== undefined ? String(row[cols.NO_KK_MASKED] || '').trim() : '';
      var rowNama = String(row[cols.NAMA_LENGKAP] || '').trim();
      var rowJk = String(row[cols.JENIS_KELAMIN] || '').trim();
      var rowTmpLahir = String(row[cols.TEMPAT_LAHIR] || '').trim();
      var rowTglLahir = formatDateYMD(row[cols.TGL_LAHIR]);
      var rowAgama = String(row[cols.AGAMA] || '').trim();
      var rowStatusKawin = String(row[cols.STATUS_PERKAWINAN] || '').trim();
      var rowPekerjaan = String(row[cols.PEKERJAAN] || '').trim();
      var rowKewarganegaraan = String(row[cols.KEWARGANEGARAAN] || 'WNI').trim();
      var rowAlamat = String(row[cols.ALAMAT] || '').trim();
      var rowRt = String(row[cols.RT] || '').trim();
      var rowRw = String(row[cols.RW] || '').trim();
      var rowDusun = String(row[cols.DUSUN] || '').trim();
      var rowStatusPenduduk = String(row[cols.STATUS_PENDUDUK] || 'TETAP').trim();

      var isMatch = false;
      if (isExact16Nik) {
        isMatch = Boolean(targetHmac && rowHmac && rowHmac === targetHmac);
      } else {
        isMatch = Boolean(
          (rowNama && rowNama.toLowerCase().indexOf(lowerQuery) !== -1) ||
          (rowId && rowId.toLowerCase() === lowerQuery)
        );
      }

      if (isMatch) {
        var nikPlain = '';
        if (rowNikEnc && typeof decryptIdentityValue_ === 'function') {
          try {
            nikPlain = String(decryptIdentityValue_(rowNikEnc) || '').trim();
          } catch (eDec) {
            nikPlain = '';
          }
        }
        if (!nikPlain && isExact16Nik) {
          nikPlain = digits;
        }

        var ttlGabung = [rowTmpLahir, rowTglLahir ? formatTanggalIndoKeterangan_(rowTglLahir) : ''].filter(Boolean).join(', ');
        var alamatLengkap = rowAlamat;
        if (rowRt || rowRw) {
          alamatLengkap += (alamatLengkap ? ', ' : '') + 'RT ' + (rowRt || '-') + ' / RW ' + (rowRw || '-');
        }
        if (rowDusun) {
          alamatLengkap += (alamatLengkap ? ', ' : '') + 'Dusun ' + rowDusun;
        }

        matches.push({
          penduduk_id: rowId,
          nama_lengkap: rowNama,
          nik_plain: nikPlain,
          nik_masked: rowMasked || (nikPlain && typeof maskIdentityDigits_ === 'function' ? maskIdentityDigits_(nikPlain) : '****'),
          no_kk_masked: rowKkMasked || '',
          jenis_kelamin: rowJk,
          tempat_lahir: rowTmpLahir,
          tgl_lahir: rowTglLahir,
          ttl: ttlGabung,
          agama: rowAgama,
          status_perkawinan: rowStatusKawin,
          pekerjaan: rowPekerjaan,
          kewarganegaraan: rowKewarganegaraan,
          alamat: alamatLengkap,
          rt: rowRt,
          rw: rowRw,
          dusun: rowDusun,
          status_penduduk: rowStatusPenduduk
        });
      }

      if (matches.length >= 15) break;
    }

    return enrichApiResponse({
      success: true,
      found: matches.length > 0,
      matches: matches
    });
  } catch (err) {
    return enrichApiResponse({
      success: false,
      message: err && err.message ? err.message : 'Gagal melakukan pencarian data penduduk.',
      found: false,
      matches: []
    });
  }
}

/**
 * Mengonversi baris sheet KETERANGAN menjadi objek standar untuk UI & cetak.
 */
function mapKeteranganRecord_(row, rowIndex, cols) {
  var m = cols || getSchemaColumnMap0('KETERANGAN');
  var tglSuratYmd = formatDateYMD(row[m.TGL_SURAT]);
  var tglRegYmd = formatDateYMD(row[m.TGL_REGISTER]) || tglSuratYmd;
  var ym = parseYearMonth(tglSuratYmd || tglRegYmd);
  var tahunVal = String(row[m.TAHUN] || ym.year || new Date().getFullYear()).trim();
  var extraObj = parseJsonSafe(row[m.DATA_TAMBAHAN_JSON], {});
  if (!extraObj || typeof extraObj !== 'object') extraObj = {};

  var noSuratVal = cleanDisplayCellText_(row[m.NO_SURAT], '');
  var noRegVal = cleanDisplayCellText_(row[m.NO_REGISTER], '');
  var nomorSinkron = noSuratVal || noRegVal || '-';

  return {
    id: String(row[m.ID] || ('KET-' + rowIndex)).trim(),
    type: 'KETERANGAN',
    tahun: tahunVal,
    no_urut: cleanDisplayCellText_(row[m.NO_URUT], ('000' + rowIndex).slice(-3)),
    no_register: nomorSinkron,
    no_surat: nomorSinkron,
    tgl_register: tglRegYmd,
    tgl_surat: tglSuratYmd,
    tgl_surat_indo: formatTanggalIndoKeterangan_(tglSuratYmd),
    kode_jenis: String(row[m.KODE_JENIS] || '').trim(),
    jenis_keterangan: cleanDisplayCellText_(row[m.JENIS_KETERANGAN], 'Surat Keterangan'),
    template_id: String(row[m.TEMPLATE_ID] || '').trim(),
    template_versi: cleanDisplayCellText_(row[m.TEMPLATE_VERSI], '1.0'),
    penduduk_id: String(row[m.PENDUDUK_ID] || '').trim(),
    pemohon_nama: cleanDisplayCellText_(row[m.PEMOHON_NAMA], '-'),
    pemohon_nik_masked: String(row[m.PEMOHON_NIK_MASKED] || '').trim(),
    has_nik_enc: Boolean(m.PEMOHON_NIK_ENC !== undefined && String(row[m.PEMOHON_NIK_ENC] || '').trim()),
    pemohon_ttl: cleanDisplayCellText_(row[m.PEMOHON_TTL], ''),
    pemohon_jk: cleanDisplayCellText_(row[m.PEMOHON_JK], ''),
    pemohon_pekerjaan: cleanDisplayCellText_(row[m.PEMOHON_PEKERJAAN], ''),
    pemohon_alamat: cleanDisplayCellText_(row[m.PEMOHON_ALAMAT], ''),
    data_tambahan: extraObj,
    keperluan: cleanDisplayCellText_(row[m.KEPERLUAN], '-'),
    status_dokumen: String(row[m.STATUS_DOKUMEN] || 'DRAFT').trim().toUpperCase(),
    ttd_delegasi: String(row[m.TTD_DELEGASI] || 'KADES').trim().toUpperCase(),
    diperiksa_oleh: cleanDisplayCellText_(row[m.DIPERIKSA_OLEH], ''),
    diterbitkan_oleh: cleanDisplayCellText_(row[m.DITERBITKAN_OLEH], ''),
    diterbitkan_at: row[m.DITERBITKAN_AT] ? formatDateSafe(row[m.DITERBITKAN_AT]) : '',
    alasan_batal: cleanDisplayCellText_(row[m.ALASAN_BATAL], ''),
    dibatalkan_oleh: cleanDisplayCellText_(row[m.DIBATALKAN_OLEH], ''),
    dibatalkan_at: row[m.DIBATALKAN_AT] ? formatDateSafe(row[m.DIBATALKAN_AT]) : '',
    arsip_surat_keluar_id: String(row[m.ARSIP_SURAT_KELUAR_ID] || '').trim(),
    drive_file_id: String(row[m.DRIVE_FILE_ID] || '').trim(),
    drive_url: String(row[m.DRIVE_URL] || '').trim(),
    pengunggah: cleanDisplayCellText_(row[m.PENGUNGGAH], ''),
    updated_stamp: row[m.UPDATED_AT] ? formatDateSafe(row[m.UPDATED_AT]) : (row[m.CREATED_AT] ? formatDateSafe(row[m.CREATED_AT]) : ''),
    _monthNum: ym.month || 0
  };
}

/**
 * Mengambil daftar register keterangan berdasarkan tahun, status, atau kata kunci.
 */
function getKeteranganListBackend(filters, sessionToken) {
  try {
    var actor = requireAuth(sessionToken);
    assertCanOperateServiceModule(actor);

    var f = (filters && typeof filters === 'object') ? filters : {};
    var targetYearStr = String(f.year || new Date().getFullYear()).trim();
    var statusFilter = String(f.status || 'ALL').trim().toUpperCase();
    var jenisFilter = String(f.kode_jenis || 'ALL').trim().toUpperCase();
    var qFilter = String(f.q || f.query || '').trim().toLowerCase();

    var ss = getSpreadsheet();
    if (!ss.getSheetByName('KETERANGAN')) {
      ensureSheetsExist(ss);
    }
    var data = getSheetValuesCached(ss, 'KETERANGAN');
    if (!data || data.length < 2) {
      return enrichApiResponse({ success: true, list: [], summary: { total: 0, draft: 0, terbit: 0, batal: 0 } });
    }

    var cols = resolveSheetColumnMap0('KETERANGAN', data[0]);
    var list = [];
    var summary = { total: 0, draft: 0, terbit: 0, batal: 0 };

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (!row || (!row[cols.ID] && !row[cols.PEMOHON_NAMA] && !row[cols.NO_SURAT])) continue;

      var item = mapKeteranganRecord_(row, i, cols);
      if (targetYearStr && targetYearStr !== 'ALL' && item.tahun !== targetYearStr) {
        continue;
      }

      summary.total++;
      if (item.status_dokumen === 'TERBIT') summary.terbit++;
      else if (item.status_dokumen === 'BATAL') summary.batal++;
      else summary.draft++;

      if (statusFilter && statusFilter !== 'ALL' && item.status_dokumen !== statusFilter) {
        continue;
      }
      if (jenisFilter && jenisFilter !== 'ALL' && item.kode_jenis.toUpperCase() !== jenisFilter) {
        continue;
      }
      if (qFilter) {
        var hay = [
          item.no_register, item.no_surat, item.jenis_keterangan,
          item.pemohon_nama, item.pemohon_nik_masked, item.keperluan, item.pemohon_alamat
        ].join(' ').toLowerCase();
        if (hay.indexOf(qFilter) === -1) continue;
      }

      delete item._monthNum;
      list.push(item);
    }

    list.sort(function (a, b) {
      var numA = parseInt(String(a.no_urut || '').replace(/[^0-9]/g, ''), 10);
      var numB = parseInt(String(b.no_urut || '').replace(/[^0-9]/g, ''), 10);
      if (!isNaN(numA) && !isNaN(numB) && numA !== numB) return numB - numA;
      return String(b.tgl_surat || '').localeCompare(String(a.tgl_surat || ''));
    });

    return enrichApiResponse({
      success: true,
      list: list,
      summary: summary
    });
  } catch (err) {
    return enrichApiResponse({
      success: false,
      message: err && err.message ? err.message : 'Gagal memuat register surat keterangan.',
      list: []
    });
  }
}

/**
 * Mencari definisi template berdasarkan template_id atau kode_jenis.
 */
function resolveSuratTemplateRecord_(ss, templateId, kodeJenis) {
  var data = getSheetValuesCached(ss, 'TEMPLATE_SURAT');
  if (!data || data.length < 2) return null;
  var cols = resolveSheetColumnMap0('TEMPLATE_SURAT', data[0]);
  var tId = String(templateId || '').trim();
  var kJenis = String(kodeJenis || '').trim().toUpperCase();

  for (var i = 1; i < data.length; i++) {
    var row = data[i];
    if (!row) continue;
    var rId = String(row[cols.ID] || '').trim();
    var rKode = String(row[cols.KODE_JENIS] || '').trim().toUpperCase();
    if ((tId && rId === tId) || (kJenis && rKode === kJenis)) {
      return {
        id: rId,
        kode_jenis: rKode,
        nama_template: String(row[cols.NAMA_TEMPLATE] || 'Surat Keterangan').trim(),
        kode_klasifikasi: String(row[cols.KODE_KLASIFIKASI] || '400.12.1').trim(),
        dasar_hukum: String(row[cols.DASAR_HUKUM] || '').trim(),
        versi: String(row[cols.VERSI] || '1.0').trim(),
        body_template_html: String(row[cols.BODY_TEMPLATE_HTML] || ''),
        schema_fields: parseJsonSafe(row[cols.SCHEMA_FIELD_JSON], [])
      };
    }
  }
  return null;
}

/**
 * Membentuk format nomor surat keterangan standar Desa Selasari tanpa inisial sifat:
 * {klasifikasi}/{no_urut}-Ket./{kode_desa}/{tahun}
 * Contoh: 400.12.1/001-Ket./01.2006/2026
 */
function formatNomorSuratKeterangan_(kodeKlasifikasi, noUrut3Digit, kodeDesa, tahun) {
  var klas = String(kodeKlasifikasi || '400.12.1').trim() || '400.12.1';
  var urutClean = String(noUrut3Digit || '1').replace(/[^0-9]/g, '');
  var urut = ('000' + (urutClean || '1')).slice(-3);
  if (urut === '000') urut = '001';
  var desaCode = String(kodeDesa || '').trim() || getKodeDesaKeterangan_();
  var thn = String(tahun || new Date().getFullYear()).trim();
  return klas + '/' + urut + '-Ket./' + desaCode + '/' + thn;
}

/**
 * Menyusun nomor register & nomor surat resmi yang identik (NO_REGISTER = NO_SURAT):
 * {klasifikasi}/{no_urut}-Ket./{kode_desa}/{tahun}
 */
function buildNomorSuratKeterangan_(kodeKlasifikasi, noUrut3, tglSuratYmd, kodeDesa) {
  var ym = parseYearMonth(tglSuratYmd || new Date());
  var tahun = String(ym.year || new Date().getFullYear());
  var nomorResmi = formatNomorSuratKeterangan_(kodeKlasifikasi, noUrut3, kodeDesa, tahun);

  return {
    no_register: nomorResmi,
    no_surat: nomorResmi
  };
}

/**
 * Merender naskah surat keterangan siap cetak/pratinjau dari template + data record.
 */
function renderKeteranganDocumentHtml_(ss, recordObj) {
  var tpl = resolveSuratTemplateRecord_(ss, recordObj.template_id, recordObj.kode_jenis);
  var bodyRaw = (tpl && tpl.body_template_html)
    ? tpl.body_template_html
    : 'Menerangkan bahwa pemohon tersebut di atas adalah warga Desa Selasari, Kecamatan Parigi, Kabupaten Pangandaran, yang memerlukan surat keterangan ini untuk keperluan: {{keperluan}}.';

  var extra = (recordObj.data_tambahan && typeof recordObj.data_tambahan === 'object') ? recordObj.data_tambahan : {};
  var vars = {
    NO_SURAT: recordObj.no_surat || recordObj.no_register || '-',
    NO_REGISTER: recordObj.no_register || recordObj.no_surat || '-',
    NO_URUT: recordObj.no_urut || '001',
    KLASIFIKASI: (tpl && tpl.kode_klasifikasi) ? tpl.kode_klasifikasi : '400.12.1',
    TGL_SURAT: recordObj.tgl_surat || '',
    TGL_SURAT_INDO: recordObj.tgl_surat_indo || formatTanggalIndoKeterangan_(recordObj.tgl_surat),
    BULAN_ROMAWI: toRomanMonthKeterangan_(parseYearMonth(recordObj.tgl_surat || new Date()).month),
    TAHUN: recordObj.tahun || String(new Date().getFullYear()),
    NAMA: recordObj.pemohon_nama || '-',
    NIK_MASKED: recordObj.pemohon_nik_masked || '****',
    TTL: recordObj.pemohon_ttl || '-',
    JK: recordObj.pemohon_jk || '-',
    PEKERJAAN: recordObj.pemohon_pekerjaan || '-',
    ALAMAT: recordObj.pemohon_alamat || '-',
    KEPERLUAN: recordObj.keperluan || '-',
    JENIS_KETERANGAN: recordObj.jenis_keterangan || 'Surat Keterangan'
  };

  Object.keys(extra).forEach(function (k) {
    vars[String(k).toUpperCase()] = String(extra[k] === undefined || extra[k] === null ? '' : extra[k]);
    vars[String(k).toLowerCase()] = String(extra[k] === undefined || extra[k] === null ? '' : extra[k]);
  });

  var renderedBody = bodyRaw.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, function (_, key) {
    if (vars[key] !== undefined && vars[key] !== '') return escapeHtmlBasic_(vars[key]);
    var upperKey = String(key).toUpperCase();
    if (vars[upperKey] !== undefined && vars[upperKey] !== '') return escapeHtmlBasic_(vars[upperKey]);
    return '-';
  });

  return {
    rendered_html: renderedBody,
    template_meta: tpl ? {
      id: tpl.id,
      kode_jenis: tpl.kode_jenis,
      nama_template: tpl.nama_template,
      kode_klasifikasi: tpl.kode_klasifikasi,
      dasar_hukum: tpl.dasar_hukum,
      versi: tpl.versi
    } : null
  };
}

/**
 * Menyimpan (tambah atau perbarui) entri Buku Register Keterangan ke sheet KETERANGAN.
 */
function saveKeteranganBackend(payload, currentUser, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
    assertCanOperateServiceModule(actor);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  if (!payload || typeof payload !== 'object') {
    return enrichApiResponse({ success: false, message: 'Payload data surat keterangan tidak valid.' });
  }

  var safePemohonNama = sanitizeSheetText(payload.pemohon_nama, 200);
  var safeKeperluan = sanitizeSheetText(payload.keperluan, 1500);
  if (!safePemohonNama) {
    return enrichApiResponse({ success: false, message: 'Nama lengkap pemohon wajib diisi.' });
  }
  if (!safeKeperluan) {
    return enrichApiResponse({ success: false, message: 'Keperluan penerbitan surat keterangan wajib diisi.' });
  }

  var rawNikInput = String(payload.pemohon_nik || payload.nik || '').trim();
  var nikDigits = normalizeIdentityDigits_(rawNikInput);
  if (nikDigits && !isValidIdentity16_(nikDigits)) {
    return enrichApiResponse({
      success: false,
      code: 'VALIDATION_ERROR',
      message: 'NIK pemohon harus terdiri dari tepat 16 digit angka.'
    });
  }

  var tglSuratYmd = formatDateYMD(payload.tgl_surat) || formatDateYMD(new Date());
  var tglRegYmd = formatDateYMD(payload.tgl_register) || tglSuratYmd;
  var tahunStr = String(tglSuratYmd.split('-')[0] || new Date().getFullYear()).trim();
  var expectedStamp = String(payload.expected_updated_at || '').trim();

  var rawExtra = (payload.data_tambahan && typeof payload.data_tambahan === 'object')
    ? payload.data_tambahan
    : parseJsonSafe(payload.data_tambahan_json, {});
  var cleanExtra = {};
  if (rawExtra && typeof rawExtra === 'object') {
    Object.keys(rawExtra).forEach(function (k) {
      var cleanKey = sanitizeSheetText(k, 80);
      if (!cleanKey) return;
      var val = rawExtra[k];
      cleanExtra[cleanKey] = (typeof val === 'string') ? sanitizeSheetText(val, 1000) : val;
    });
  }

  return executeIdempotentMutation(payload, actor, 'KETERANGAN', function () {
    var ss = getSpreadsheet();
    if (!ss.getSheetByName('KETERANGAN') || !ss.getSheetByName('TEMPLATE_SURAT')) {
      ensureSheetsExist(ss);
    }
    invalidateSheetCache('KETERANGAN');

    var sheet = ss.getSheetByName('KETERANGAN');
    var data = sheet.getDataRange().getValues();
    var actualHeaders = (data && data.length > 0) ? data[0] : getSchemaHeaders('KETERANGAN');
    var cols = resolveSheetColumnMap0('KETERANGAN', actualHeaders);
    var username = actor.username || actor.name;
    var kodeDesaCfg = getKodeDesaKeterangan_(ss);

    var tpl = resolveSuratTemplateRecord_(ss, payload.template_id, payload.kode_jenis);
    var kodeJenis = sanitizeSheetText(payload.kode_jenis || (tpl && tpl.kode_jenis) || 'SK_DOMISILI', 60).toUpperCase();
    var jenisKet = sanitizeSheetText(payload.jenis_keterangan || (tpl && tpl.nama_template) || 'Surat Keterangan', 200);
    var templateId = sanitizeSheetText(payload.template_id || (tpl && tpl.id) || '', 80);
    var templateVersi = sanitizeSheetText(payload.template_versi || (tpl && tpl.versi) || '1.0', 20);
    var kodeKlas = sanitizeSheetText((tpl && tpl.kode_klasifikasi) || payload.kode_klasifikasi || '400.12.1', 30);

    var safePemohonTtl = sanitizeSheetText(payload.pemohon_ttl, 150);
    var safePemohonJk = sanitizeSheetText(payload.pemohon_jk, 30);
    var safePemohonPekerjaan = sanitizeSheetText(payload.pemohon_pekerjaan, 150);
    var safePemohonAlamat = sanitizeSheetText(payload.pemohon_alamat, 500);
    var safePendudukId = sanitizeSheetText(payload.penduduk_id, 80);
    var safeTtdDelegasi = sanitizeSheetText(payload.ttd_delegasi || 'KADES', 30).toUpperCase();
    if (['KADES', 'SEKDES', 'PLT'].indexOf(safeTtdDelegasi) === -1) safeTtdDelegasi = 'KADES';

    var safeDriveFileId = isValidDriveId(payload.drive_file_id) ? String(payload.drive_file_id).trim() : '';
    var safeDriveUrl = safeDriveFileId ? sanitizeDriveFileUrl(safeDriveFileId, payload.drive_url) : '';

    var nikBundle = nikDigits ? buildIdentityBundle_(nikDigits) : null;

    if (payload.id) {
      for (var i = 1; i < data.length; i++) {
        if (String(data[i][cols.ID] || '').trim() === String(payload.id).trim()) {
          var existingRow = data[i];
          var existingStatus = String(existingRow[cols.STATUS_DOKUMEN] || 'DRAFT').trim().toUpperCase();
          if (existingStatus === 'BATAL') {
            return {
              success: false,
              code: 'INVALID_TRANSITION',
              message: 'Dokumen yang sudah berstatus BATAL tidak dapat diubah kembali.'
            };
          }

          var pengunggahExisting = String(existingRow[cols.PENGUNGGAH] || '').trim();
          if (pengunggahExisting && !isOwnerOrPrivileged(actor, pengunggahExisting, true)) {
            return {
              success: false,
              message: 'Akses Ditolak: Anda tidak memiliki hak mengubah register surat keterangan ini.'
            };
          }

          var stampSource = (cols.UPDATED_AT !== undefined && existingRow[cols.UPDATED_AT]) ? existingRow[cols.UPDATED_AT] : existingRow[cols.CREATED_AT];
          if (hasTimestampConflict(stampSource, expectedStamp)) {
            return {
              success: false,
              message: 'Konflik Data: Register surat keterangan ini baru saja diubah oleh pengguna lain. Muat ulang data terlebih dahulu.',
              _skipIdempotencyCache: true
            };
          }

          var existingExtra = parseJsonSafe(existingRow[cols.DATA_TAMBAHAN_JSON], {});
          if (!existingExtra || typeof existingExtra !== 'object') existingExtra = {};
          var mergedExtra = Object.assign({}, existingExtra, cleanExtra);

          var existingNoUrut = String(existingRow[cols.NO_URUT] || '001').trim();
          var nomorPair = buildNomorSuratKeterangan_(
            kodeKlas,
            existingNoUrut,
            tglSuratYmd,
            kodeDesaCfg
          );

          // Sinkronkan NO_REGISTER dan NO_SURAT sesuai klasifikasi/tanggal terbaru saat DRAFT atau jika diminta
          var finalNoReg = nomorPair.no_register;
          var finalNoSurat = nomorPair.no_surat;
          if (existingStatus === 'TERBIT' && payload.regenerate_number !== true) {
            var curSurat = String(existingRow[cols.NO_SURAT] || existingRow[cols.NO_REGISTER] || '').trim();
            if (curSurat) {
              finalNoReg = curSurat;
              finalNoSurat = curSurat;
            }
          }

          var finalNikEnc = nikBundle ? nikBundle.enc : String(existingRow[cols.PEMOHON_NIK_ENC] || '').trim();
          var finalNikMasked = nikBundle ? nikBundle.masked : String(existingRow[cols.PEMOHON_NIK_MASKED] || '').trim();
          var finalNikHmac = nikBundle ? nikBundle.hmac : String(existingRow[cols.PEMOHON_NIK_HMAC] || '').trim();

          var nowUpd = new Date();
          var updatedRow = buildSchemaRow('KETERANGAN', {
            ID: existingRow[cols.ID],
            TAHUN: tahunStr,
            NO_URUT: existingNoUrut,
            NO_REGISTER: finalNoReg,
            NO_SURAT: finalNoSurat,
            TGL_REGISTER: tglRegYmd,
            TGL_SURAT: tglSuratYmd,
            KODE_JENIS: kodeJenis,
            JENIS_KETERANGAN: jenisKet,
            TEMPLATE_ID: templateId || existingRow[cols.TEMPLATE_ID],
            TEMPLATE_VERSI: templateVersi || existingRow[cols.TEMPLATE_VERSI],
            PENDUDUK_ID: safePendudukId || existingRow[cols.PENDUDUK_ID],
            PEMOHON_NAMA: safePemohonNama,
            PEMOHON_NIK_ENC: finalNikEnc,
            PEMOHON_NIK_MASKED: finalNikMasked,
            PEMOHON_NIK_HMAC: finalNikHmac,
            PEMOHON_TTL: safePemohonTtl,
            PEMOHON_JK: safePemohonJk,
            PEMOHON_PEKERJAAN: safePemohonPekerjaan,
            PEMOHON_ALAMAT: safePemohonAlamat,
            DATA_TAMBAHAN_JSON: JSON.stringify(mergedExtra),
            KEPERLUAN: safeKeperluan,
            STATUS_DOKUMEN: existingStatus,
            TTD_DELEGASI: safeTtdDelegasi,
            DIPERIKSA_OLEH: sanitizeSheetText(payload.diperiksa_oleh || existingRow[cols.DIPERIKSA_OLEH] || '', 150),
            DITERBITKAN_OLEH: existingRow[cols.DITERBITKAN_OLEH] || '',
            DITERBITKAN_AT: existingRow[cols.DITERBITKAN_AT] || '',
            ALASAN_BATAL: existingRow[cols.ALASAN_BATAL] || '',
            DIBATALKAN_OLEH: existingRow[cols.DIBATALKAN_OLEH] || '',
            DIBATALKAN_AT: existingRow[cols.DIBATALKAN_AT] || '',
            ARSIP_SURAT_KELUAR_ID: existingRow[cols.ARSIP_SURAT_KELUAR_ID] || '',
            DRIVE_FILE_ID: safeDriveFileId || existingRow[cols.DRIVE_FILE_ID] || '',
            DRIVE_URL: safeDriveUrl || existingRow[cols.DRIVE_URL] || '',
            PENGUNGGAH: existingRow[cols.PENGUNGGAH] || username,
            CREATED_AT: existingRow[cols.CREATED_AT] || nowUpd,
            UPDATED_AT: nowUpd
          }, existingRow, actualHeaders);

          if (safeDriveFileId) {
            safeReplaceDriveFile_(existingRow[cols.DRIVE_FILE_ID], safeDriveFileId);
          }
          sheet.getRange(i + 1, 1, 1, updatedRow.length).setValues([updatedRow]);

          var mappedUpd = mapKeteranganRecord_(updatedRow, i, cols);
          delete mappedUpd._monthNum;
          var renderedUpd = renderKeteranganDocumentHtml_(ss, mappedUpd);

          logActivity(
            username,
            actor.name,
            'UPDATE_KETERANGAN',
            'KETERANGAN',
            existingRow[cols.ID],
            'Memperbarui register keterangan ' + finalNoSurat + ' (' + jenisKet + ' - ' + safePemohonNama + ')'
          );

          return {
            success: true,
            message: 'Register surat keterangan berhasil diperbarui!',
            id: existingRow[cols.ID],
            record: mappedUpd,
            rendered: renderedUpd
          };
        }
      }
      return { success: false, message: 'Data register surat keterangan tidak ditemukan.' };
    }

    var safeNoUrut = resolveSafeNextNoUrut(sheet, tahunStr, cols.TGL_SURAT, cols.NO_URUT, sanitizeSheetText(payload.no_urut, 30));
    var extraNew = Object.assign({}, cleanExtra);

    var nomorNew = buildNomorSuratKeterangan_(kodeKlas, safeNoUrut, tglSuratYmd, kodeDesaCfg);
    var newId = Utilities.getUuid();
    var nowNew = new Date();

    var newRow = buildSchemaRow('KETERANGAN', {
      ID: newId,
      TAHUN: tahunStr,
      NO_URUT: safeNoUrut,
      NO_REGISTER: nomorNew.no_register,
      NO_SURAT: nomorNew.no_surat,
      TGL_REGISTER: tglRegYmd,
      TGL_SURAT: tglSuratYmd,
      KODE_JENIS: kodeJenis,
      JENIS_KETERANGAN: jenisKet,
      TEMPLATE_ID: templateId,
      TEMPLATE_VERSI: templateVersi,
      PENDUDUK_ID: safePendudukId,
      PEMOHON_NAMA: safePemohonNama,
      PEMOHON_NIK_ENC: nikBundle ? nikBundle.enc : '',
      PEMOHON_NIK_MASKED: nikBundle ? nikBundle.masked : '',
      PEMOHON_NIK_HMAC: nikBundle ? nikBundle.hmac : '',
      PEMOHON_TTL: safePemohonTtl,
      PEMOHON_JK: safePemohonJk,
      PEMOHON_PEKERJAAN: safePemohonPekerjaan,
      PEMOHON_ALAMAT: safePemohonAlamat,
      DATA_TAMBAHAN_JSON: JSON.stringify(extraNew),
      KEPERLUAN: safeKeperluan,
      STATUS_DOKUMEN: 'DRAFT',
      TTD_DELEGASI: safeTtdDelegasi,
      DIPERIKSA_OLEH: sanitizeSheetText(payload.diperiksa_oleh || '', 150),
      DITERBITKAN_OLEH: '',
      DITERBITKAN_AT: '',
      ALASAN_BATAL: '',
      DIBATALKAN_OLEH: '',
      DIBATALKAN_AT: '',
      ARSIP_SURAT_KELUAR_ID: '',
      DRIVE_FILE_ID: safeDriveFileId,
      DRIVE_URL: safeDriveUrl,
      PENGUNGGAH: username,
      CREATED_AT: nowNew,
      UPDATED_AT: nowNew
    }, [], actualHeaders);

    sheet.appendRow(newRow);

    var mappedNew = mapKeteranganRecord_(newRow, data.length, cols);
    delete mappedNew._monthNum;
    var renderedNew = renderKeteranganDocumentHtml_(ss, mappedNew);

    logActivity(
      username,
      actor.name,
      'ADD_KETERANGAN',
      'KETERANGAN',
      newId,
      'Menambah register keterangan ' + nomorNew.no_surat + ' (' + jenisKet + ' - ' + safePemohonNama + ')'
    );

    return {
      success: true,
      message: 'Draft surat keterangan berhasil dicatat (' + nomorNew.no_surat + ')!',
      id: newId,
      record: mappedNew,
      rendered: renderedNew
    };
  });
}

/**
 * Menerbitkan dokumen keterangan (DRAFT -> TERBIT) murni pada KETERANGAN
 * dan memastikan NO_REGISTER sama persis dengan NO_SURAT.
 */
function terbitkanKeteranganBackend(payload, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
    assertCanOperateServiceModule(actor, { requireSignOffAuthority: true });
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  var p = (payload && typeof payload === 'object') ? payload : { id: payload };
  var recordId = String(p.id || p.recordId || '').trim();
  if (!recordId) {
    return enrichApiResponse({ success: false, message: 'ID register surat keterangan wajib disertakan.' });
  }

  return executeIdempotentMutation(p, actor, 'TERBIT_KETERANGAN', function () {
    var ss = getSpreadsheet();
    invalidateSheetCache('KETERANGAN');

    var sheet = ss.getSheetByName('KETERANGAN');
    if (!sheet) return { success: false, message: 'Tabel KETERANGAN tidak ditemukan.' };

    var data = sheet.getDataRange().getValues();
    var actualHeaders = data[0] || getSchemaHeaders('KETERANGAN');
    var cols = resolveSheetColumnMap0('KETERANGAN', actualHeaders);
    var username = actor.username || actor.name;
    var kodeDesaCfg = getKodeDesaKeterangan_(ss);

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (String(row[cols.ID] || '').trim() !== recordId) continue;

      var statusNow = String(row[cols.STATUS_DOKUMEN] || 'DRAFT').trim().toUpperCase();
      if (statusNow === 'BATAL') {
        return { success: false, code: 'INVALID_TRANSITION', message: 'Surat yang sudah dibatalkan tidak dapat diterbitkan.' };
      }

      var now = new Date();
      var approverLabel = actor.name + ' (' + String(actor.role || '').toUpperCase() + ')';
      var tglTerbitYmd = formatDateYMD(p.tgl_surat) || formatDateYMD(row[cols.TGL_SURAT]) || formatDateYMD(now);
      var tahunStr = String(tglTerbitYmd.split('-')[0] || new Date().getFullYear());

      var tpl = resolveSuratTemplateRecord_(ss, row[cols.TEMPLATE_ID], row[cols.KODE_JENIS]);
      var kodeKlas = (tpl && tpl.kode_klasifikasi) ? tpl.kode_klasifikasi : '400.12.1';
      var urutNum = String(row[cols.NO_URUT] || '001').trim();
      var noSuratTerbit = formatNomorSuratKeterangan_(kodeKlas, urutNum, kodeDesaCfg, tahunStr);

      var jenisKet = String(row[cols.JENIS_KETERANGAN] || 'Surat Keterangan').trim();
      var pemohonNama = String(row[cols.PEMOHON_NAMA] || '-').trim();

      var updatedRow = buildSchemaRow('KETERANGAN', {
        ID: recordId,
        TAHUN: tahunStr,
        NO_REGISTER: noSuratTerbit,
        NO_SURAT: noSuratTerbit,
        TGL_SURAT: tglTerbitYmd,
        STATUS_DOKUMEN: 'TERBIT',
        DITERBITKAN_OLEH: approverLabel,
        DITERBITKAN_AT: now,
        UPDATED_AT: now
      }, row, actualHeaders);

      sheet.getRange(i + 1, 1, 1, updatedRow.length).setValues([updatedRow]);

      var mapped = mapKeteranganRecord_(updatedRow, i, cols);
      delete mapped._monthNum;
      var rendered = renderKeteranganDocumentHtml_(ss, mapped);

      logActivity(
        username,
        actor.name,
        'TERBIT_KETERANGAN',
        'KETERANGAN',
        recordId,
        'Menerbitkan ' + jenisKet + ' (' + noSuratTerbit + ') untuk ' + pemohonNama
      );

      return {
        success: true,
        message: 'Surat keterangan berhasil diterbitkan (' + noSuratTerbit + ')!',
        id: recordId,
        record: mapped,
        rendered: rendered
      };
    }

    return { success: false, message: 'Data register surat keterangan tidak ditemukan.' };
  });
}

/**
 * Membatalkan dokumen keterangan dengan alasan pembatalan wajib (minimal 5 karakter).
 */
function batalkanKeteranganBackend(payload, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
    assertCanOperateServiceModule(actor, { requireSignOffAuthority: true });
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  var p = (payload && typeof payload === 'object') ? payload : {};
  var recordId = String(p.id || p.recordId || '').trim();
  var alasan = sanitizeSheetText(p.alasan_batal || p.reason || '', 1000);
  var statusNow = String(row[cols.STATUS_DOKUMEN] || 'DRAFT').trim().toUpperCase();

  if (statusNow === 'BATAL') {
    return {
      success: false,
      code: 'INVALID_TRANSITION',
      message: 'Surat keterangan ini sudah berstatus BATAL sebelumnya.'
    };
  }

  if (!recordId) {
    return enrichApiResponse({ success: false, message: 'ID register surat keterangan wajib disertakan.' });
  }
  if (!alasan || alasan.length < 5) {
    return enrichApiResponse({
      success: false,
      code: 'VALIDATION_ERROR',
      message: 'Alasan pembatalan wajib diisi minimal 5 karakter.'
    });
    
  }

  return executeIdempotentMutation(p, actor, 'BATAL_KETERANGAN', function () {
    var ss = getSpreadsheet();
    invalidateSheetCache('KETERANGAN');
    var sheet = ss.getSheetByName('KETERANGAN');
    if (!sheet) return { success: false, message: 'Tabel KETERANGAN tidak ditemukan.' };

    var data = sheet.getDataRange().getValues();
    var actualHeaders = data[0] || getSchemaHeaders('KETERANGAN');
    var cols = resolveSheetColumnMap0('KETERANGAN', actualHeaders);
    var username = actor.username || actor.name;

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (String(row[cols.ID] || '').trim() !== recordId) continue;

      var now = new Date();
      var cancellerLabel = actor.name + ' (' + String(actor.role || '').toUpperCase() + ')';
      var updatedRow = buildSchemaRow('KETERANGAN', {
        ID: recordId,
        STATUS_DOKUMEN: 'BATAL',
        ALASAN_BATAL: alasan,
        DIBATALKAN_OLEH: cancellerLabel,
        DIBATALKAN_AT: now,
        UPDATED_AT: now
      }, row, actualHeaders);

      sheet.getRange(i + 1, 1, 1, updatedRow.length).setValues([updatedRow]);

      var mapped = mapKeteranganRecord_(updatedRow, i, cols);
      delete mapped._monthNum;

      logActivity(
        username,
        actor.name,
        'BATAL_KETERANGAN',
        'KETERANGAN',
        recordId,
        'Membatalkan register ' + String(row[cols.NO_SURAT] || row[cols.NO_REGISTER] || recordId) + ' | Alasan: ' + alasan
      );

      return {
        success: true,
        message: 'Surat keterangan berhasil dibatalkan.',
        id: recordId,
        record: mapped
      };
    }

    return { success: false, message: 'Data register surat keterangan tidak ditemukan.' };
  });
}

/**
 * Menghapus record register keterangan (hanya untuk DRAFT atau pemilik/pimpinan,
 * sekaligus membersihkan file Drive terkait jika ada).
 */
function deleteKeteranganBackend(id, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
    assertCanOperateServiceModule(actor);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  var recordId = String(id || '').trim();
  if (!recordId) {
    return enrichApiResponse({ success: false, message: 'ID register surat keterangan tidak valid.' });
  }

  return executeWithScriptLock(function () {
    var ss = getSpreadsheet();
    invalidateSheetCache('KETERANGAN');
    var sheet = ss.getSheetByName('KETERANGAN');
    if (!sheet) return { success: false, message: 'Tabel KETERANGAN tidak ditemukan.' };

    var data = sheet.getDataRange().getValues();
    var cols = resolveSheetColumnMap0('KETERANGAN', data[0]);
    var username = actor.username || actor.name;

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (String(row[cols.ID] || '').trim() !== recordId) continue;

      var statusDoc = String(row[cols.STATUS_DOKUMEN] || 'DRAFT').trim().toUpperCase();
      if (statusDoc === 'TERBIT' && String(actor.role || '').toUpperCase() !== 'ADMIN') {
        return {
          success: false,
          message: 'Dokumen yang sudah berstatus TERBIT tidak dapat dihapus langsung; gunakan fitur Batalkan Surat.'
        };
      }

      var pengunggah = String(row[cols.PENGUNGGAH] || '').trim();
      if (pengunggah && !isOwnerOrPrivileged(actor, pengunggah, true)) {
        return {
          success: false,
          message: 'Akses Ditolak: Anda tidak memiliki hak menghapus register surat keterangan ini.'
        };
      }

      if (cols.DRIVE_FILE_ID !== undefined && row[cols.DRIVE_FILE_ID]) {
        safeTrashDriveFile(row[cols.DRIVE_FILE_ID]);
      }

      var labelNo = String(row[cols.NO_SURAT] || row[cols.NO_REGISTER] || recordId);
      sheet.deleteRow(i + 1);

      logActivity(
        username,
        actor.name,
        'DELETE_KETERANGAN',
        'KETERANGAN',
        recordId,
        'Menghapus register surat keterangan: ' + labelNo
      );

      return { success: true, message: 'Data register surat keterangan berhasil dihapus.' };
    }

    return { success: false, message: 'Data register surat keterangan tidak ditemukan.' };
  });
}
