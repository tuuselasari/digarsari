/**
 * ============================================================================
 * DIGARSARI BACKEND - LAYER 6D: REGISTRASI PRODUK HUKUM & REGULASI DESA
 * File: ServiceRegulasi.gs
 * Deskripsi:
 * - Manajemen Buku Register Peraturan di Desa, Keputusan Kepala Desa, dan
 *   Lembaran Desa / Berita Desa (REGULASI_DESA) berbasis header-aware
 *   (resolveSheetColumnMap0 / buildSchemaRow), selaras dengan:
 *   - Permendagri Nomor 47 Tahun 2016 (Lampiran A.1, A.2, A.9)
 *   - Perda Kabupaten Pangandaran Nomor 7 Tahun 2025 tentang Desa
 * - Sinkron penuh dengan 02_CoreRepository.gs (findRowById_, formatDateYMD,
 *   cleanDisplayCellText_, executeIdempotentMutation, executeWithScriptLock,
 *   hasTimestampConflict, resolveSafeNextNoUrut, logActivity, enrichApiResponse).
 * - Penentuan STATUS_HUKUM mematuhi ROLE_GUARDS pada 00_Gateway.gs.
 * ============================================================================
 */

var DIGARSARI_REGULASI_CONFIG = {
  ALLOWED_JENIS: [
    'PERATURAN_DESA',
    'PERKADES',
    'KEPUTUSAN_KADES',
    'LEMBARAN_DESA',
    'BERITA_DESA'
  ],
  ALLOWED_STATUS_HUKUM: ['DRAFT', 'BERLAKU', 'DIUBAH', 'DICABUT'],
  ALLOWED_PENGUNDANGAN: ['LEMBARAN_DESA', 'BERITA_DESA', 'NONE'],
  DEFAULT_STATUS_ROLE_MAP: {
    DRAFT: ['ADMIN', 'SEKDES', 'KADES', 'KAUR'],
    BERLAKU: ['ADMIN', 'SEKDES', 'KADES'],
    DIUBAH: ['ADMIN', 'SEKDES', 'KADES'],
    DICABUT: ['ADMIN', 'SEKDES', 'KADES']
  }
};

var BULAN_INDO_REGULASI_ = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

/**
 * Memformat tanggal YYYY-MM-DD (hasil formatDateYMD di 02_CoreRepository.gs)
 * menjadi format panjang bahasa Indonesia (contoh: "01 Desember 2026")
 * tanpa bergantung pada helper modul lain.
 * @param {*} rawDate
 * @returns {string}
 */
function formatTanggalIndoRegulasi_(rawDate) {
  if (!rawDate) return '';
  var ymd = formatDateYMD(rawDate);
  if (!ymd) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    var parts = ymd.split('-');
    var yearStr = parts[0];
    var monthIdx = parseInt(parts[1], 10) - 1;
    var dayStr = ('00' + parseInt(parts[2], 10)).slice(-2);
    if (monthIdx >= 0 && monthIdx < 12) {
      return dayStr + ' ' + BULAN_INDO_REGULASI_[monthIdx] + ' ' + yearStr;
    }
  }
  return ymd;
}

/**
 * Memeriksa hak akses role aktor terhadap penetapan STATUS_HUKUM
 * berdasarkan GATEWAY_POLICY_.ROLE_GUARDS (00_Gateway.gs).
 * @param {Object} actor
 * @param {string} targetStatus
 */
function assertAllowedStatusHukumByRole_(actor, targetStatus) {
  var status = String(targetStatus || 'DRAFT').trim().toUpperCase();
  var role = String((actor && actor.role) || '').trim().toUpperCase();

  if (!role) {
    throw new Error('AUTH_FORBIDDEN: Role pengguna tidak teridentifikasi untuk menetapkan status hukum.');
  }

  var allowedRoles = null;
  if (typeof GATEWAY_POLICY_ !== 'undefined' && GATEWAY_POLICY_ && GATEWAY_POLICY_.ROLE_GUARDS) {
    var guards = GATEWAY_POLICY_.ROLE_GUARDS;
    if (Array.isArray(guards['regulasi:status:' + status]) && guards['regulasi:status:' + status].length > 0) {
      allowedRoles = guards['regulasi:status:' + status];
    } else if (Array.isArray(guards['regulasi:status']) && guards['regulasi:status'].length > 0) {
      allowedRoles = guards['regulasi:status'];
    }
  }

  if (!allowedRoles) {
    allowedRoles = DIGARSARI_REGULASI_CONFIG.DEFAULT_STATUS_ROLE_MAP[status] || ['ADMIN', 'SEKDES', 'KADES'];
  }

  var normalizedAllowed = allowedRoles.map(function (r) {
    return String(r || '').trim().toUpperCase();
  });

  if (normalizedAllowed.indexOf(role) === -1) {
    throw new Error(
      'AUTH_FORBIDDEN: Akses Ditolak — Role "' + role + '" tidak berhak menetapkan STATUS_HUKUM "' +
      status + '" (diizinkan: ' + normalizedAllowed.join(', ') + ').'
    );
  }
}

/**
 * Mengembalikan label standar dan awalan nomor register berdasarkan jenis produk hukum.
 * @param {string} jenisProduk
 */
function getRegulasiMeta_(jenisProduk) {
  var j = String(jenisProduk || 'PERATURAN_DESA').trim().toUpperCase();
  switch (j) {
    case 'PERATURAN_DESA':
      return {
        kode: 'PERATURAN_DESA',
        label: 'Peraturan Desa (Perdes)',
        prefix: 'REG-A1',
        lampiran: 'Lampiran A.1',
        defaultKlas: '100.3.1'
      };
    case 'PERKADES':
      return {
        kode: 'PERKADES',
        label: 'Peraturan Kepala Desa (Perkades)',
        prefix: 'REG-A1P',
        lampiran: 'Lampiran A.1',
        defaultKlas: '100.3.1.1'
      };
    case 'KEPUTUSAN_KADES':
      return {
        kode: 'KEPUTUSAN_KADES',
        label: 'Keputusan Kepala Desa',
        prefix: 'REG-A2',
        lampiran: 'Lampiran A.2',
        defaultKlas: '100.3.2'
      };
    case 'LEMBARAN_DESA':
      return {
        kode: 'LEMBARAN_DESA',
        label: 'Lembaran Desa',
        prefix: 'REG-A9-LD',
        lampiran: 'Lampiran A.9',
        defaultKlas: '100.3.4'
      };
    case 'BERITA_DESA':
      return {
        kode: 'BERITA_DESA',
        label: 'Berita Desa',
        prefix: 'REG-A9-BD',
        lampiran: 'Lampiran A.9',
        defaultKlas: '100.3.4'
      };
    default:
      throw new Error('Jenis produk hukum/regulasi tidak valid: ' + j);
  }
}

/**
 * Menyusun nomor register regulasi desa standar (contoh: REG-A1/2026/001).
 */
function buildNomorRegisterRegulasi_(prefix, tahunStr, noUrut3) {
  var cleanPrefix = String(prefix || 'REG-HUK').trim();
  var cleanYear = String(tahunStr || new Date().getFullYear()).trim();
  var cleanUrut = ('000' + String(noUrut3 || '1').replace(/[^0-9]/g, '')).slice(-3);
  if (cleanUrut === '000') cleanUrut = '001';
  return cleanPrefix + '/' + cleanYear + '/' + cleanUrut;
}

/**
 * Menormalkan daftar lampiran JSON produk hukum secara aman.
 */
function sanitizeRegulasiLampiran_(rawLampiran) {
  var arr = Array.isArray(rawLampiran) ? rawLampiran : parseJsonSafe(rawLampiran, []);
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, 30).map(function (item) {
    if (!item || typeof item !== 'object') return null;
    var fId = isValidDriveId(item.file_id) ? String(item.file_id).trim() : '';
    return {
      file_id: fId,
      nama: sanitizeSheetText(item.nama || item.file_name || 'Lampiran', 220),
      keterangan: sanitizeSheetText(item.keterangan || '', 300),
      url: fId ? sanitizeDriveFileUrl(fId, item.url) : ''
    };
  }).filter(Boolean);
}

/**
 * Menormalkan riwayat perubahan status hukum menjadi array objek terurut.
 */
function normalizeRiwayatStatusRegulasi_(rawHistory) {
  var arr = Array.isArray(rawHistory) ? rawHistory : parseJsonSafe(rawHistory, []);
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, 50).map(function (h) {
    if (!h || typeof h !== 'object') return null;
    return {
      waktu: sanitizeSheetText(h.waktu || '', 50),
      status: sanitizeSheetText(h.status || 'DRAFT', 30).toUpperCase(),
      oleh: sanitizeSheetText(h.oleh || '', 150),
      catatan: sanitizeSheetText(h.catatan || '', 600),
      relasi_nomor: sanitizeSheetText(h.relasi_nomor || '', 150)
    };
  }).filter(Boolean);
}

/**
 * Mengonversi baris sheet REGULASI_DESA menjadi objek standar untuk UI & cetak.
 */
function mapRegulasiRecord_(row, rowIndex, cols) {
  var m = cols || getSchemaColumnMap0('REGULASI_DESA');
  var jenisKode = String(row[m.JENIS_PRODUK] || 'PERATURAN_DESA').trim().toUpperCase();
  var meta;
  try {
    meta = getRegulasiMeta_(jenisKode);
  } catch (e) {
    meta = {
      kode: jenisKode || 'PERATURAN_DESA',
      label: jenisKode || 'Produk Hukum Desa',
      prefix: 'REG-HUK',
      lampiran: 'Lampiran A.1',
      defaultKlas: '100.3.1'
    };
  }

  var tglPenetapanYmd = formatDateYMD(row[m.TGL_PENETAPAN]);
  var tglKesepakatanYmd = formatDateYMD(row[m.TGL_KESEPAKATAN_BPD]);
  var tglPengundanganYmd = formatDateYMD(row[m.TGL_PENGUNDANGAN]);
  var ym = parseYearMonth(tglPenetapanYmd || tglPengundanganYmd);
  var tahunVal = String(row[m.TAHUN] || row[m.TAHUN_DOKUMEN] || ym.year || new Date().getFullYear()).trim();

  var nomorDokumenClean = cleanDisplayCellText_(row[m.NOMOR_DOKUMEN], '-');
  var kodeKlasCol = (m.KODE_KLASIFIKASI !== undefined) ? row[m.KODE_KLASIFIKASI] : '';
  var kodeKlasifikasi = extractKodeKlasifikasiFromDoc_(null, nomorDokumenClean, kodeKlasCol) || meta.defaultKlas;

  var riwayatArr = normalizeRiwayatStatusRegulasi_(row[m.RIWAYAT_STATUS_JSON]);
  var lampiranArr = sanitizeRegulasiLampiran_(row[m.LAMPIRAN_JSON]);
  var fileUtamaId = isValidDriveId(row[m.FILE_UTAMA_ID]) ? String(row[m.FILE_UTAMA_ID]).trim() : '';
  var fileUtamaUrl = fileUtamaId ? sanitizeDriveFileUrl(fileUtamaId, row[m.FILE_UTAMA_URL]) : '';

  var rawStatus = String(row[m.STATUS_HUKUM] || 'DRAFT').trim().toUpperCase();
  var statusValid = DIGARSARI_REGULASI_CONFIG.ALLOWED_STATUS_HUKUM.indexOf(rawStatus) !== -1
    ? rawStatus
    : 'DRAFT';

  return {
    id: String(row[m.ID] || ('REG-' + rowIndex)).trim(),
    type: 'REGULASI',
    tahun: tahunVal,
    no_urut: cleanDisplayCellText_(row[m.NO_URUT], ('000' + rowIndex).slice(-3)),
    no_register: cleanDisplayCellText_(row[m.NO_REGISTER], '-'),
    kode_klasifikasi: kodeKlasifikasi,
    jenis_produk: meta.kode,
    jenis_produk_label: meta.label,
    lampiran_buku: meta.lampiran,
    nomor_dokumen: nomorDokumenClean,
    tahun_dokumen: cleanDisplayCellText_(row[m.TAHUN_DOKUMEN], tahunVal),
    tgl_penetapan: tglPenetapanYmd,
    tgl_penetapan_indo: formatTanggalIndoRegulasi_(tglPenetapanYmd),
    tgl_kesepakatan_bpd: tglKesepakatanYmd,
    tgl_kesepakatan_bpd_indo: formatTanggalIndoRegulasi_(tglKesepakatanYmd),
    no_tgl_dilaporkan: cleanDisplayCellText_(row[m.NO_TGL_DILAPORKAN], ''),
    judul_tentang: cleanDisplayCellText_(row[m.JUDUL_TENTANG], '-'),
    ringkasan: cleanDisplayCellText_(row[m.RINGKASAN], ''),
    status_hukum: statusValid,
    relasi_produk_id: String(row[m.RELASI_PRODUK_ID] || '').trim(),
    relasi_nomor_dokumen: cleanDisplayCellText_(row[m.RELASI_NOMOR_DOKUMEN], ''),
    jenis_pengundangan: String(row[m.JENIS_PENGUNDANGAN] || 'NONE').trim().toUpperCase(),
    nomor_lembaran_berita: cleanDisplayCellText_(row[m.NOMOR_LEMBARAN_BERITA], ''),
    tgl_pengundangan: tglPengundanganYmd,
    tgl_pengundangan_indo: formatTanggalIndoRegulasi_(tglPengundanganYmd),
    riwayat_status: riwayatArr,
    file_utama_id: fileUtamaId,
    file_utama_url: fileUtamaUrl,
    lampiran: lampiranArr,
    ket: cleanDisplayCellText_(row[m.KET], ''),
    template_versi: cleanDisplayCellText_(row[m.TEMPLATE_VERSI], '1.0'),
    pengunggah: cleanDisplayCellText_(row[m.PENGUNGGAH], ''),
    updated_stamp: (m.UPDATED_AT !== undefined && row[m.UPDATED_AT])
      ? formatDateSafe(row[m.UPDATED_AT])
      : (row[m.CREATED_AT] ? formatDateSafe(row[m.CREATED_AT]) : ''),
    _monthNum: ym.month || 0
  };
}

/**
 * Mengambil daftar produk hukum & regulasi desa berdasarkan tahun, jenis, status, atau kata kunci.
 */
function getRegulasiListBackend(filters, sessionToken) {
  try {
    var actor = requireAuth(sessionToken);
    if (typeof assertCanOperateServiceModule === 'function') {
      assertCanOperateServiceModule(actor);
    }

    var f = (filters && typeof filters === 'object') ? filters : {};
    var targetYearStr = String(f.year || new Date().getFullYear()).trim();
    var jenisFilter = String(f.jenis_produk || f.jenis || 'ALL').trim().toUpperCase();
    var statusFilter = String(f.status_hukum || f.status || 'ALL').trim().toUpperCase();
    var qFilter = String(f.q || f.query || '').trim().toLowerCase();

    var ss = getSpreadsheet(false);
    if (!ss.getSheetByName('REGULASI_DESA')) {
      ensureSheetsExist(ss);
    }

    var data = getSheetValuesCached(ss, 'REGULASI_DESA');
    if (!data || data.length < 2) {
      return enrichApiResponse({
        success: true,
        list: [],
        summary: { total: 0, berlaku: 0, draft: 0, diubah: 0, dicabut: 0 }
      });
    }

    var cols = resolveSheetColumnMap0('REGULASI_DESA', data[0]);
    var list = [];
    var summary = { total: 0, berlaku: 0, draft: 0, diubah: 0, dicabut: 0 };

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (!row || (!row[cols.ID] && !row[cols.NOMOR_DOKUMEN] && !row[cols.JUDUL_TENTANG])) continue;

      var item = mapRegulasiRecord_(row, i, cols);
      if (targetYearStr && targetYearStr !== 'ALL' && item.tahun !== targetYearStr) {
        continue;
      }

      summary.total++;
      if (item.status_hukum === 'BERLAKU') summary.berlaku++;
      else if (item.status_hukum === 'DIUBAH') summary.diubah++;
      else if (item.status_hukum === 'DICABUT') summary.dicabut++;
      else summary.draft++;

      if (jenisFilter && jenisFilter !== 'ALL' && item.jenis_produk !== jenisFilter) {
        continue;
      }
      if (statusFilter && statusFilter !== 'ALL' && item.status_hukum !== statusFilter) {
        continue;
      }
      if (qFilter) {
        var hay = [
          item.no_register, item.nomor_dokumen, item.jenis_produk_label,
          item.judul_tentang, item.ringkasan, item.nomor_lembaran_berita,
          item.relasi_nomor_dokumen, item.ket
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
      return String(b.tgl_penetapan || '').localeCompare(String(a.tgl_penetapan || ''));
    });

    return enrichApiResponse({
      success: true,
      list: list,
      summary: summary
    });
  } catch (err) {
    return enrichApiResponse({
      success: false,
      message: err && err.message ? err.message : 'Gagal memuat register produk hukum desa.',
      list: []
    });
  }
}

/**
 * Menyimpan (tambah atau perbarui) data produk hukum/regulasi desa ke REGULASI_DESA.
 * Penentuan STATUS_HUKUM diperiksa terhadap ROLE_GUARDS pada 00_Gateway.gs.
 */
function saveRegulasiBackend(payload, currentUser, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
    if (typeof assertCanOperateServiceModule === 'function') {
      assertCanOperateServiceModule(actor);
    }
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  if (!payload || typeof payload !== 'object') {
    return enrichApiResponse({ success: false, message: 'Payload data produk hukum desa tidak valid.' });
  }

  var meta;
  try {
    meta = getRegulasiMeta_(payload.jenis_produk || payload.jenis || 'PERATURAN_DESA');
  } catch (typeErr) {
    return enrichApiResponse({ success: false, message: typeErr.message });
  }

  var safeJudul = sanitizeSheetText(payload.judul_tentang || payload.judul, 500);
  if (!safeJudul) {
    return enrichApiResponse({ success: false, message: 'Judul / uraian tentang produk hukum wajib diisi.' });
  }

  var tglPenetapanYmd = formatDateYMD(payload.tgl_penetapan) || formatDateYMD(new Date());
  var tahunStr = String(payload.tahun_dokumen || tglPenetapanYmd.split('-')[0] || new Date().getFullYear()).trim();
  var expectedStamp = String(payload.expected_updated_at || '').trim();

  var statusHukumInput = String(payload.status_hukum || 'DRAFT').trim().toUpperCase();
  if (DIGARSARI_REGULASI_CONFIG.ALLOWED_STATUS_HUKUM.indexOf(statusHukumInput) === -1) {
    return enrichApiResponse({
      success: false,
      code: 'VALIDATION_ERROR',
      message: 'Status hukum tidak valid. Gunakan: DRAFT, BERLAKU, DIUBAH, atau DICABUT.'
    });
  }

  try {
    assertAllowedStatusHukumByRole_(actor, statusHukumInput);
  } catch (roleErr) {
    return enrichApiResponse({ success: false, message: roleErr.message });
  }

  var jenisPengundanganInput = String(payload.jenis_pengundangan || 'NONE').trim().toUpperCase();
  if (DIGARSARI_REGULASI_CONFIG.ALLOWED_PENGUNDANGAN.indexOf(jenisPengundanganInput) === -1) {
    jenisPengundanganInput = 'NONE';
  }

  var safeFileUtamaId = isValidDriveId(payload.file_utama_id) ? String(payload.file_utama_id).trim() : '';
  var safeFileUtamaUrl = safeFileUtamaId ? sanitizeDriveFileUrl(safeFileUtamaId, payload.file_utama_url) : '';
  var lampiranClean = sanitizeRegulasiLampiran_(payload.lampiran);

  return executeIdempotentMutation(payload, actor, 'REGULASI', function () {
    var ss = getSpreadsheet(false);
    if (!ss.getSheetByName('REGULASI_DESA')) {
      ensureSheetsExist(ss);
    }
    invalidateSheetCache('REGULASI_DESA');

    var sheet = ss.getSheetByName('REGULASI_DESA');
    var data = sheet.getDataRange().getValues();
    var actualHeaders = (data && data.length > 0) ? data[0] : getSchemaHeaders('REGULASI_DESA');
    var cols = resolveSheetColumnMap0('REGULASI_DESA', actualHeaders);
    var username = actor.username || actor.name;
    var actorLabel = actor.name + ' (' + String(actor.role || '').toUpperCase() + ')';

    var safeNomorDok = sanitizeSheetText(payload.nomor_dokumen, 150);
    var safeTglKesepakatan = formatDateYMD(payload.tgl_kesepakatan_bpd);
    var safeNoTglDilaporkan = sanitizeSheetText(payload.no_tgl_dilaporkan, 200);
    var safeRingkasan = sanitizeSheetText(payload.ringkasan, 2000);
    var safeRelasiId = sanitizeSheetText(payload.relasi_produk_id, 100);
    var safeRelasiNomor = sanitizeSheetText(payload.relasi_nomor_dokumen, 150);
    var safeNomorLembaran = sanitizeSheetText(payload.nomor_lembaran_berita, 150);
    var safeTglPengundangan = formatDateYMD(payload.tgl_pengundangan);
    var safeKet = sanitizeSheetText(payload.ket || payload.keterangan, 1000);
    var safeTemplateVersi = sanitizeSheetText(payload.template_versi || '1.0', 20);

    if (payload.id) {
      var found = findRowById_(data, cols.ID, payload.id);
      if (!found) {
        return { success: false, message: 'Data produk hukum desa tidak ditemukan.' };
      }

      var existingRow = found.row;
      var pengunggahExisting = String(existingRow[cols.PENGUNGGAH] || '').trim();
      if (pengunggahExisting && typeof isOwnerOrPrivileged === 'function' && !isOwnerOrPrivileged(actor, pengunggahExisting, true)) {
        return {
          success: false,
          message: 'Akses Ditolak: Anda tidak memiliki hak mengubah register produk hukum ini.'
        };
      }

      var stampSource = (cols.UPDATED_AT !== undefined && existingRow[cols.UPDATED_AT])
        ? existingRow[cols.UPDATED_AT]
        : existingRow[cols.CREATED_AT];
      if (hasTimestampConflict(stampSource, expectedStamp)) {
        return {
          success: false,
          message: 'Konflik Data: Produk hukum ini baru saja diubah oleh pengguna lain. Muat ulang data terlebih dahulu.',
          _skipIdempotencyCache: true
        };
      }

      var prevStatus = String(existingRow[cols.STATUS_HUKUM] || 'DRAFT').trim().toUpperCase();
      var riwayatArr = normalizeRiwayatStatusRegulasi_(existingRow[cols.RIWAYAT_STATUS_JSON]);
      var nowUpd = new Date();

      if (prevStatus !== statusHukumInput) {
        riwayatArr.push({
          waktu: formatDateSafe(nowUpd),
          status: statusHukumInput,
          oleh: actorLabel,
          catatan: sanitizeSheetText(payload.catatan_status || ('Perubahan status dari ' + prevStatus + ' ke ' + statusHukumInput), 400),
          relasi_nomor: safeRelasiNomor
        });
      }

      var noUrutExisting = String(existingRow[cols.NO_URUT] || '001').trim();
      var noRegExisting = String(existingRow[cols.NO_REGISTER] || '').trim()
        || buildNomorRegisterRegulasi_(meta.prefix, tahunStr, noUrutExisting);

      var updatedRow = buildSchemaRow('REGULASI_DESA', {
        ID: existingRow[cols.ID],
        TAHUN: tahunStr,
        NO_URUT: noUrutExisting,
        NO_REGISTER: noRegExisting,
        JENIS_PRODUK: meta.kode,
        NOMOR_DOKUMEN: safeNomorDok,
        TAHUN_DOKUMEN: tahunStr,
        TGL_PENETAPAN: tglPenetapanYmd,
        TGL_KESEPAKATAN_BPD: safeTglKesepakatan,
        NO_TGL_DILAPORKAN: safeNoTglDilaporkan,
        JUDUL_TENTANG: safeJudul,
        RINGKASAN: safeRingkasan,
        STATUS_HUKUM: statusHukumInput,
        RELASI_PRODUK_ID: safeRelasiId,
        RELASI_NOMOR_DOKUMEN: safeRelasiNomor,
        JENIS_PENGUNDANGAN: jenisPengundanganInput,
        NOMOR_LEMBARAN_BERITA: safeNomorLembaran,
        TGL_PENGUNDANGAN: safeTglPengundangan,
        RIWAYAT_STATUS_JSON: JSON.stringify(riwayatArr),
        FILE_UTAMA_ID: safeFileUtamaId || String(existingRow[cols.FILE_UTAMA_ID] || '').trim(),
        FILE_UTAMA_URL: safeFileUtamaId ? safeFileUtamaUrl : String(existingRow[cols.FILE_UTAMA_URL] || '').trim(),
        LAMPIRAN_JSON: JSON.stringify(lampiranClean),
        KET: safeKet,
        TEMPLATE_VERSI: safeTemplateVersi,
        PENGUNGGAH: existingRow[cols.PENGUNGGAH] || username,
        CREATED_AT: existingRow[cols.CREATED_AT] || nowUpd,
        UPDATED_AT: nowUpd
      }, existingRow, actualHeaders);

      sheet.getRange(found.rowIndex1, 1, 1, updatedRow.length).setValues([updatedRow]);

      if (safeFileUtamaId && typeof safeReplaceDriveFile_ === 'function') {
        safeReplaceDriveFile_(existingRow[cols.FILE_UTAMA_ID], safeFileUtamaId);
      }
      var oldLampiranArr = sanitizeRegulasiLampiran_(existingRow[cols.LAMPIRAN_JSON]);
      var newLampiranMap = {};
      lampiranClean.forEach(function (att) {
        if (att && att.file_id) newLampiranMap[att.file_id] = true;
      });
      oldLampiranArr.forEach(function (oldAtt) {
        if (oldAtt && oldAtt.file_id && !newLampiranMap[oldAtt.file_id] && typeof safeTrashDriveFile === 'function') {
          safeTrashDriveFile(oldAtt.file_id);
        }
      });

      var mappedUpd = mapRegulasiRecord_(updatedRow, found.rowIndex0, cols);
      delete mappedUpd._monthNum;

      logActivity(
        username,
        actor.name,
        'UPDATE_REGULASI',
        'REGULASI_DESA',
        existingRow[cols.ID],
        'Memperbarui ' + meta.label + ' (' + noRegExisting + '): ' + safeJudul
      );

      return {
        success: true,
        message: 'Data ' + meta.label + ' berhasil diperbarui!',
        id: existingRow[cols.ID],
        record: mappedUpd
      };
    }

    var safeNoUrut = resolveSafeNextNoUrut(sheet, tahunStr, cols.TGL_PENETAPAN, cols.NO_URUT, sanitizeSheetText(payload.no_urut, 30));
    var noRegNew = buildNomorRegisterRegulasi_(meta.prefix, tahunStr, safeNoUrut);
    var newId = Utilities.getUuid();
    var nowNew = new Date();

    var initialRiwayat = [{
      waktu: formatDateSafe(nowNew),
      status: statusHukumInput,
      oleh: actorLabel,
      catatan: sanitizeSheetText(payload.catatan_status || 'Pencatatan awal produk hukum desa', 400),
      relasi_nomor: safeRelasiNomor
    }];

    var newRow = buildSchemaRow('REGULASI_DESA', {
      ID: newId,
      TAHUN: tahunStr,
      NO_URUT: safeNoUrut,
      NO_REGISTER: noRegNew,
      JENIS_PRODUK: meta.kode,
      NOMOR_DOKUMEN: safeNomorDok,
      TAHUN_DOKUMEN: tahunStr,
      TGL_PENETAPAN: tglPenetapanYmd,
      TGL_KESEPAKATAN_BPD: safeTglKesepakatan,
      NO_TGL_DILAPORKAN: safeNoTglDilaporkan,
      JUDUL_TENTANG: safeJudul,
      RINGKASAN: safeRingkasan,
      STATUS_HUKUM: statusHukumInput,
      RELASI_PRODUK_ID: safeRelasiId,
      RELASI_NOMOR_DOKUMEN: safeRelasiNomor,
      JENIS_PENGUNDANGAN: jenisPengundanganInput,
      NOMOR_LEMBARAN_BERITA: safeNomorLembaran,
      TGL_PENGUNDANGAN: safeTglPengundangan,
      RIWAYAT_STATUS_JSON: JSON.stringify(initialRiwayat),
      FILE_UTAMA_ID: safeFileUtamaId,
      FILE_UTAMA_URL: safeFileUtamaUrl,
      LAMPIRAN_JSON: JSON.stringify(lampiranClean),
      KET: safeKet,
      TEMPLATE_VERSI: safeTemplateVersi,
      PENGUNGGAH: username,
      CREATED_AT: nowNew,
      UPDATED_AT: nowNew
    }, [], actualHeaders);

    sheet.appendRow(newRow);

    var mappedNew = mapRegulasiRecord_(newRow, data.length, cols);
    delete mappedNew._monthNum;

    logActivity(
      username,
      actor.name,
      'ADD_REGULASI',
      'REGULASI_DESA',
      newId,
      'Mencatat ' + meta.label + ' (' + noRegNew + '): ' + safeJudul
    );

    return {
      success: true,
      message: meta.label + ' berhasil dicatat (' + noRegNew + ')!',
      id: newId,
      record: mappedNew
    };
  });
}

/**
 * Mengubah status hukum produk hukum desa (DRAFT -> BERLAKU / DIUBAH / DICABUT)
 * dan mencatat pengundangan Lembaran Desa / Berita Desa bila disertakan.
 * Mematuhi ROLE_GUARDS pada 00_Gateway.gs serta mencegah penimpaan saat konflik timestamp.
 */
function ubahStatusRegulasiBackend(payload, sessionToken) {
  var actor;
  var p = (payload && typeof payload === 'object') ? payload : {};
  var recordId = String(p.id || p.recordId || '').trim();
  var targetStatus = String(p.status_hukum || p.status || '').trim().toUpperCase();
  var catatan = sanitizeSheetText(p.catatan || p.alasan || '', 600);
  var relasiNomor = sanitizeSheetText(p.relasi_nomor_dokumen || '', 150);
  var relasiId = sanitizeSheetText(p.relasi_produk_id || '', 100);

  if (!recordId) {
    return enrichApiResponse({ success: false, code: 'VALIDATION_ERROR', message: 'ID produk hukum wajib disertakan.' });
  }
  if (DIGARSARI_REGULASI_CONFIG.ALLOWED_STATUS_HUKUM.indexOf(targetStatus) === -1) {
    return enrichApiResponse({
      success: false,
      code: 'VALIDATION_ERROR',
      message: 'Status hukum tidak valid. Gunakan: DRAFT, BERLAKU, DIUBAH, atau DICABUT.'
    });
  }

  try {
    actor = requireAuth(sessionToken);
    assertAllowedStatusHukumByRole_(actor, targetStatus);
    if (typeof assertCanOperateServiceModule === 'function' && targetStatus !== 'DRAFT') {
      assertCanOperateServiceModule(actor, { requireLawPromulgation: true });
    }
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  if ((targetStatus === 'DICABUT' || targetStatus === 'DIUBAH') && (!catatan || catatan.length < 5)) {
    return enrichApiResponse({
      success: false,
      code: 'VALIDATION_ERROR',
      message: 'Catatan dasar perubahan/pencabutan wajib diisi minimal 5 karakter.'
    });
  }

  return executeIdempotentMutation(p, actor, 'STATUS_REGULASI', function () {
    var ss = getSpreadsheet(false);
    invalidateSheetCache('REGULASI_DESA');
    var sheet = ss.getSheetByName('REGULASI_DESA');
    if (!sheet) {
      return { success: false, message: 'Tabel REGULASI_DESA tidak ditemukan.' };
    }

    var data = sheet.getDataRange().getValues();
    var actualHeaders = (data && data.length > 0) ? data[0] : getSchemaHeaders('REGULASI_DESA');
    var cols = resolveSheetColumnMap0('REGULASI_DESA', actualHeaders);
    var found = findRowById_(data, cols.ID, recordId);

    if (!found) {
      return { success: false, message: 'Data produk hukum desa tidak ditemukan.' };
    }

    var row = found.row;
    var stampSource = (cols.UPDATED_AT !== undefined && row[cols.UPDATED_AT])
      ? row[cols.UPDATED_AT]
      : row[cols.CREATED_AT];
    if (hasTimestampConflict(stampSource, p.expected_updated_at)) {
      return {
        success: false,
        message: 'Konflik Data: Status produk hukum ini baru saja diubah oleh pengguna lain. Muat ulang data terlebih dahulu.',
        _skipIdempotencyCache: true
      };
    }

    var username = actor.username || actor.name;
    var actorLabel = actor.name + ' (' + String(actor.role || '').toUpperCase() + ')';
    var now = new Date();

    var riwayatArr = normalizeRiwayatStatusRegulasi_(row[cols.RIWAYAT_STATUS_JSON]);
    riwayatArr.push({
      waktu: formatDateSafe(now),
      status: targetStatus,
      oleh: actorLabel,
      catatan: catatan || ('Penetapan status ' + targetStatus),
      relasi_nomor: relasiNomor
    });

    var jenisPengundangan = p.jenis_pengundangan
      ? String(p.jenis_pengundangan).trim().toUpperCase()
      : String(row[cols.JENIS_PENGUNDANGAN] || 'NONE').trim().toUpperCase();
    if (DIGARSARI_REGULASI_CONFIG.ALLOWED_PENGUNDANGAN.indexOf(jenisPengundangan) === -1) {
      jenisPengundangan = 'NONE';
    }

    var nomorLembaran = p.nomor_lembaran_berita !== undefined
      ? sanitizeSheetText(p.nomor_lembaran_berita, 150)
      : String(row[cols.NOMOR_LEMBARAN_BERITA] || '').trim();
    var tglPengundangan = p.tgl_pengundangan !== undefined
      ? formatDateYMD(p.tgl_pengundangan)
      : formatDateYMD(row[cols.TGL_PENGUNDANGAN]);

    var updatedRow = buildSchemaRow('REGULASI_DESA', {
      ID: recordId,
      STATUS_HUKUM: targetStatus,
      RELASI_PRODUK_ID: relasiId || String(row[cols.RELASI_PRODUK_ID] || '').trim(),
      RELASI_NOMOR_DOKUMEN: relasiNomor || String(row[cols.RELASI_NOMOR_DOKUMEN] || '').trim(),
      JENIS_PENGUNDANGAN: jenisPengundangan,
      NOMOR_LEMBARAN_BERITA: nomorLembaran,
      TGL_PENGUNDANGAN: tglPengundangan,
      RIWAYAT_STATUS_JSON: JSON.stringify(riwayatArr),
      UPDATED_AT: now
    }, row, actualHeaders);

    sheet.getRange(found.rowIndex1, 1, 1, updatedRow.length).setValues([updatedRow]);

    var mapped = mapRegulasiRecord_(updatedRow, found.rowIndex0, cols);
    delete mapped._monthNum;

    logActivity(
      username,
      actor.name,
      'STATUS_REGULASI',
      'REGULASI_DESA',
      recordId,
      'Mengubah status ' + String(row[cols.NO_REGISTER] || recordId) + ' menjadi ' + targetStatus + (catatan ? (' (' + catatan + ')') : '')
    );

    return {
      success: true,
      message: 'Status hukum berhasil diperbarui menjadi ' + targetStatus + '.',
      id: recordId,
      record: mapped
    };
  });
}

/**
 * Menghapus data produk hukum desa beserta file Drive utama dan lampiran bila ada.
 */
function deleteRegulasiBackend(id, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
    if (typeof assertCanOperateServiceModule === 'function') {
      assertCanOperateServiceModule(actor, { requireLawPromulgation: true });
    }
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  var recordId = String(id || '').trim();
  if (!recordId) {
    return enrichApiResponse({ success: false, code: 'VALIDATION_ERROR', message: 'ID produk hukum desa tidak valid.' });
  }

  return executeWithScriptLock(function () {
    var ss = getSpreadsheet(false);
    invalidateSheetCache('REGULASI_DESA');
    var sheet = ss.getSheetByName('REGULASI_DESA');
    if (!sheet) {
      return { success: false, message: 'Tabel REGULASI_DESA tidak ditemukan.' };
    }

    var data = sheet.getDataRange().getValues();
    var cols = resolveSheetColumnMap0('REGULASI_DESA', data[0]);
    var found = findRowById_(data, cols.ID, recordId);
    if (!found) {
      return { success: false, message: 'Data produk hukum desa tidak ditemukan.' };
    }

    var row = found.row;
    var username = actor.username || actor.name;

    if (cols.FILE_UTAMA_ID !== undefined && row[cols.FILE_UTAMA_ID] && typeof safeTrashDriveFile === 'function') {
      safeTrashDriveFile(row[cols.FILE_UTAMA_ID]);
    }
    if (cols.LAMPIRAN_JSON !== undefined && row[cols.LAMPIRAN_JSON] && typeof safeTrashDriveFile === 'function') {
      var lampiranToTrash = sanitizeRegulasiLampiran_(row[cols.LAMPIRAN_JSON]);
      lampiranToTrash.forEach(function (att) {
        if (att && att.file_id) safeTrashDriveFile(att.file_id);
      });
    }

    var labelNo = String(row[cols.NO_REGISTER] || recordId);
    sheet.deleteRow(found.rowIndex1);

    logActivity(
      username,
      actor.name,
      'DELETE_REGULASI',
      'REGULASI_DESA',
      recordId,
      'Menghapus register produk hukum: ' + labelNo
    );

    return { success: true, message: 'Register produk hukum desa berhasil dihapus.' };
  });
}
