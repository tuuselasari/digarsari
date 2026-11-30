/**
 * ============================================================================
 * DIGARSARI BACKEND - LAYER 2: CORE REPOSITORY, LOCKING
 * File: 02_CoreRepository.gs
 * Deskripsi:
 * - Memoization pembacaan sheet, migrasi non-destruktif,
 *   locking, idempotency, sanitasi sel.
 * - Kompatibel penuh dengan header aktual Google Sheets produksi
 *   (USER_ID, ID_PEGAWAI, RINCIAN, DRIVE_FILE_ID, DRIVE_URL, DESCRIPTION, dll.).
 * ============================================================================
 */

var _EXEC_SHEET_VALUES_CACHE = {};

/* ------------------------------------------------------------------------- */
/* 1. WEB APP ENTRY POINT & HTML INCLUDE                                     */
/* ------------------------------------------------------------------------- */

/**
 * Meng-escape karakter HTML dasar untuk variabel dinamis template surat.
 * @param {*} str
 * @returns {string}
 */
function escapeHtmlBasic_(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Mencari baris berdasarkan ID pada array sheet 2D (baris 0 = header).
 * Mengembalikan { rowIndex1: number, rowIndex0: number, row: Array } atau null.
 * @param {Array<Array>} data
 * @param {number} idCol0
 * @param {string} targetId
 * @returns {{rowIndex1: number, rowIndex0: number, row: Array}|null}
 */
function findRowById_(data, idCol0, targetId) {
  var cleanId = String(targetId || '').trim();
  if (!cleanId || !Array.isArray(data) || idCol0 === undefined || idCol0 < 0) return null;
  for (var i = 1; i < data.length; i++) {
    if (data[i] && String(data[i][idCol0] || '').trim() === cleanId) {
      return { rowIndex1: i + 1, rowIndex0: i, row: data[i] };
    }
  }
  return null;
}

/* ------------------------------------------------------------------------- */
/* 2. SPREADSHEET RESOLUTION, MIGRATION & MEMOIZATION                        */
/* ------------------------------------------------------------------------- */

function getSpreadsheet(forceEnsureSheets) {
  var props = PropertiesService.getScriptProperties();
  var cachedId = String(props.getProperty(DIGARSARI_CONFIG.PROP_SPREADSHEET_ID) || '').trim();
  var ss = null;

  if (cachedId) {
    try {
      ss = SpreadsheetApp.openById(cachedId);
    } catch (openErr) {
      throw new Error(
        'DB_CONNECTION_ERROR: Gagal membuka database utama (ID: ' + cachedId + '). ' +
        'Pembuatan database otomatis dibatalkan untuk mencegah pemisahan data (split-brain). Detail: ' + openErr.message
      );
    }
    if (!ss) {
      throw new Error('DB_CONNECTION_ERROR: Instance Spreadsheet tidak ditemukan untuk ID: ' + cachedId + '.');
    }
  }

  if (!ss) {
    var files = DriveApp.getFilesByName(DIGARSARI_CONFIG.DEFAULT_SPREADSHEET_NAME);
    if (files.hasNext()) {
      var file = files.next();
      if (files.hasNext()) {
        throw new Error(
          'DB_AMBIGUOUS_ERROR: Ditemukan lebih dari satu file "' + DIGARSARI_CONFIG.DEFAULT_SPREADSHEET_NAME + '" di Google Drive. ' +
          'Tetapkan ID database aktif di Script Properties (' + DIGARSARI_CONFIG.PROP_SPREADSHEET_ID + ').'
        );
      }
      ss = SpreadsheetApp.openById(file.getId());
      props.setProperty(DIGARSARI_CONFIG.PROP_SPREADSHEET_ID, file.getId());
    } else {
      ss = SpreadsheetApp.create(DIGARSARI_CONFIG.DEFAULT_SPREADSHEET_NAME);
      props.setProperty(DIGARSARI_CONFIG.PROP_SPREADSHEET_ID, ss.getId());
      forceEnsureSheets = true;
    }
  }

  if (forceEnsureSheets) {
    ensureSheetsExist(ss);
  }

  return ss;
}

function getSheetValuesCached(ss, sheetName) {
  var key = String(sheetName || '').trim();
  if (!key) return [];
  if (Object.prototype.hasOwnProperty.call(_EXEC_SHEET_VALUES_CACHE, key)) {
    return _EXEC_SHEET_VALUES_CACHE[key];
  }
  var targetSs = ss || getSpreadsheet(false);
  var sheet = targetSs.getSheetByName(key);
  var values = sheet ? sheet.getDataRange().getValues() : [];
  _EXEC_SHEET_VALUES_CACHE[key] = values;
  return values;
}

function invalidateSheetCache(sheetName) {
  if (!sheetName) {
    _EXEC_SHEET_VALUES_CACHE = {};
    return;
  }
  delete _EXEC_SHEET_VALUES_CACHE[String(sheetName).trim()];
}

function generateInitialOneTimePassword_() {
  return 'DGS#' + Utilities.getUuid().replace(/-/g, '').substring(0, 10);
}

/**
 * Memeriksa apakah dua nama header dianggap setara (termasuk alias produksi).
 */
function areHeadersEquivalent_(h1, h2) {
  var a = String(h1 || '').trim().toUpperCase();
  var b = String(h2 || '').trim().toUpperCase();
  if (!a || !b) return false;
  if (a === b) return true;
  var aliasesA = DIGARSARI_COLUMN_ALIASES[a] || [a];
  return aliasesA.indexOf(b) !== -1;
}

function ensureSheetsExist(ss) {
  var targetSs = ss || getSpreadsheet(false);
  var schemaMap = DIGARSARI_SHEET_SCHEMA || {};

  Object.keys(schemaMap).forEach(function (schemaKey) {
    var def = schemaMap[schemaKey];
    if (!def || !def.sheetName || !Array.isArray(def.headers)) return;

    var sheetName = def.sheetName;
    var expectedHeaders = def.headers;
    var sheet = targetSs.getSheetByName(sheetName);

    if (!sheet) {
      sheet = targetSs.insertSheet(sheetName);
      sheet.appendRow(expectedHeaders);
      invalidateSheetCache(sheetName);

      if (sheetName === 'USERS') {
        var props = PropertiesService.getScriptProperties();
        var bootstrapAdminPass = props.getProperty('DIGARSARI_INITIAL_ADMIN_PASS') || generateInitialOneTimePassword_();
        props.setProperty('DIGARSARI_INITIAL_ADMIN_PASS', bootstrapAdminPass);

        sheet.appendRow([
          Utilities.getUuid(),
          'Administrator Desa',
          'admin',
          'admin@selasari.desa.id',
          computeSaltedPasswordHash(bootstrapAdminPass),
          'ADMIN',
          'AKTIF',
          ''
        ]);
      } else if (sheetName === 'CONFIG') {
        sheet.appendRow(['DESA', 'SELASARI', 'Nama Desa']);
        sheet.appendRow(['KODE_DESA', DIGARSARI_CONFIG.DEFAULT_KODE_DESA, 'Kode Desa Pangandaran langsung (tanpa kode kedudukan terpisah)']);
        sheet.appendRow(['ALAMAT', 'Jln. Raya Selasari No. 01 Kec. Parigi Kab. Pangandaran 46393', 'Alamat Kantor Desa']);
        sheet.appendRow(['KONTAK', 'Email: pemdesselasari@gmail.com | Website: https://selasari.desa.id', 'Kontak Resmi Desa']);
        sheet.appendRow(['KABUPATEN', 'PANGANDARAN', 'Nama Kabupaten pada kop surat']);
        sheet.appendRow(['KECAMATAN', 'PARIGI', 'Nama Kecamatan pada kop surat']);
        sheet.appendRow(['LOGO_URL', '', 'URL logo resmi desa untuk kop surat']);
        sheet.appendRow(['NAMA_KADES', 'UDIN TUGASWARA, A.Md.', 'Nama Kepala Desa']);
        sheet.appendRow(['NAMA_SEKDES', 'MUHAMAD YUSUP SIDIK', 'Nama Sekretaris Desa']);
        sheet.appendRow(['NAMA_KAUR_TUU', 'ATIP RUSMAYADI', 'Nama Kaur Tata Usaha & Umum']);
        sheet.appendRow(['DRIVE_SHARING_MODE', 'ANYONE_WITH_LINK', 'Kebijakan berbagi berkas Google Drive (ANYONE_WITH_LINK | DOMAIN_WITH_LINK | PRIVATE)']);
        sheet.appendRow(['SCHEMA_VERSION', DIGARSARI_CONFIG.SCHEMA_VERSION, 'Versi skema database DIGARSARI']);
      } else if (sheetName === 'PEGAWAI') {
        sheet.appendRow([Utilities.getUuid(), 'UDIN TUGASWARA, A.Md.', 'Kepala Desa Selasari', '1980-05-12', new Date()]);
        sheet.appendRow([Utilities.getUuid(), 'MUHAMAD YUSUP SIDIK', 'Sekretaris Desa', '1985-08-20', new Date()]);
        sheet.appendRow([Utilities.getUuid(), 'ATIP RUSMAYADI', 'Kaur Tata Usaha dan Umum', '1990-03-15', new Date()]);
      } else if (sheetName === 'KLASIFIKASI_ARSIP') {
        seedKlasifikasiArsipSheet_(sheet);
        invalidateSheetCache(sheetName);
      } else if (sheetName === 'TEMPLATE_SURAT') {
        seedSuratTemplatesSheet_(sheet);
        invalidateSheetCache(sheetName);
      }
    } else {
      if (sheetName === 'KLASIFIKASI_ARSIP' && sheet.getLastRow() <= 1) {
        seedKlasifikasiArsipSheet_(sheet);
        invalidateSheetCache(sheetName);
      }
      if (sheetName === 'TEMPLATE_SURAT') {
        var seededTpl = seedSuratTemplatesSheet_(sheet);
        if (seededTpl > 0) invalidateSheetCache(sheetName);
      }
      if (sheetName === 'CONFIG') {
        var existingConfig = sheet.getLastRow() > 1
          ? sheet.getRange(2, 1, sheet.getLastRow() - 1, Math.max(2, sheet.getLastColumn())).getValues()
          : [];
        var configKeys = {};
        existingConfig.forEach(function (row) { configKeys[String(row[0] || '').trim().toUpperCase()] = true; });
        var optionalKopConfig = [
          ['KODE_DESA', DIGARSARI_CONFIG.DEFAULT_KODE_DESA, 'Kode Desa Pangandaran langsung (tanpa kode kedudukan terpisah)'],
          ['KABUPATEN', 'PANGANDARAN', 'Nama Kabupaten pada kop surat'],
          ['KECAMATAN', 'PARIGI', 'Nama Kecamatan pada kop surat'],
          ['LOGO_URL', '', 'URL logo resmi desa untuk kop surat']
        ];
        optionalKopConfig.forEach(function (row) {
          if (!configKeys[row[0]]) sheet.appendRow(row);
        });
      }
      var lastCol = sheet.getLastColumn();
      if (lastCol > 0 && lastCol < expectedHeaders.length) {
        var currentHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
        var prefixMatches = true;
        for (var h = 0; h < currentHeaders.length; h++) {
          if (!areHeadersEquivalent_(currentHeaders[h], expectedHeaders[h])) {
            prefixMatches = false;
            break;
          }
        }
        if (prefixMatches) {
          var missingHeaders = expectedHeaders.slice(lastCol);
          sheet.getRange(1, lastCol + 1, 1, missingHeaders.length).setValues([missingHeaders]);
          invalidateSheetCache(sheetName);
        }
      }
    }
  });

  var cfgSheet = targetSs.getSheetByName('CONFIG');
  if (cfgSheet) {
    var cfgData = cfgSheet.getDataRange().getValues();
    var existingKeys = {};
    var schemaRowIdx = -1;
    var changedCfg = false;
    for (var c = 1; c < cfgData.length; c++) {
      var keyName = String(cfgData[c][0] || '').trim();
      if (keyName) existingKeys[keyName] = true;
      if (keyName === 'SCHEMA_VERSION') schemaRowIdx = c + 1;
    }
    if (!existingKeys['KODE_DESA']) {
      cfgSheet.appendRow(['KODE_DESA', DIGARSARI_CONFIG.DEFAULT_KODE_DESA, 'Kode Desa Pangandaran langsung (tanpa kode kedudukan terpisah)']);
      changedCfg = true;
    }
    if (!existingKeys['DRIVE_SHARING_MODE']) {
      cfgSheet.appendRow(['DRIVE_SHARING_MODE', 'ANYONE_WITH_LINK', 'Kebijakan berbagi berkas Google Drive (ANYONE_WITH_LINK | DOMAIN_WITH_LINK | PRIVATE)']);
      changedCfg = true;
    }
    if (schemaRowIdx === -1) {
      cfgSheet.appendRow(['SCHEMA_VERSION', DIGARSARI_CONFIG.SCHEMA_VERSION, 'Versi skema database DIGARSARI']);
      changedCfg = true;
    } else if (String(cfgData[schemaRowIdx - 1][1] || '').trim() !== DIGARSARI_CONFIG.SCHEMA_VERSION) {
      cfgSheet.getRange(schemaRowIdx, 2).setValue(DIGARSARI_CONFIG.SCHEMA_VERSION);
      changedCfg = true;
    }
    if (changedCfg) invalidateSheetCache('CONFIG');
  }
}

function getConfigBackend() {
  var cfg = { KODE_DESA: DIGARSARI_CONFIG.DEFAULT_KODE_DESA };
  try {
    var ss = getSpreadsheet(false);
    var data = getSheetValuesCached(ss, 'CONFIG');
    for (var i = 1; i < data.length; i++) {
      var k = String(data[i][0] || '').trim();
      if (k) cfg[k] = String(data[i][1] || '').trim();
    }
  } catch (err) { }
  if (!cfg.KODE_DESA) cfg.KODE_DESA = DIGARSARI_CONFIG.DEFAULT_KODE_DESA;
  return cfg;
}

function seedKlasifikasiArsipSheet_(sheet) {
  if (!sheet || !Array.isArray(DIGARSARI_KODE_KLASIFIKASI) || DIGARSARI_KODE_KLASIFIKASI.length === 0) {
    return 0;
  }
  var now = new Date();
  var rows = DIGARSARI_KODE_KLASIFIKASI.map(function (item, idx) {
    var code = String((item && item.code) || '').trim().toUpperCase();
    var rawLabel = String((item && item.label) || code).trim();
    var cleanUraian = rawLabel.replace(new RegExp('^' + code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*[—–-]\\s*', 'i'), '').trim() || rawLabel;
    return [
      'KLS-' + ('000' + (idx + 1)).slice(-4),
      code,
      cleanUraian,
      String((item && item.group) || 'PERBUP_35A').trim().toUpperCase(),
      String((item && item.ref) || 'Perbup Pangandaran 35.A/2018').trim(),
      idx + 1,
      'AKTIF',
      now,
      now
    ];
  });
  sheet.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
  return rows.length;
}

/**
 * Mengisi template awal berversi pada sheet TEMPLATE_SURAT jika masih kosong
 * atau menambahkan template baku yang belum ada secara non-destruktif.
 */
function seedSuratTemplatesSheet_(sheet) {
  if (!sheet || typeof getInitialSuratTemplates_ !== 'function') return 0;
  var templates = getInitialSuratTemplates_();
  if (!Array.isArray(templates) || templates.length === 0) return 0;

  var actualHeaders = sheet.getLastColumn() > 0
    ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
    : getSchemaHeaders('TEMPLATE_SURAT');

  var existingIds = {};
  if (sheet.getLastRow() > 1) {
    var existingRows = sheet.getRange(2, 1, sheet.getLastRow() - 1, Math.max(1, sheet.getLastColumn())).getValues();
    var idIdx = resolveHeaderIndex0(actualHeaders, 'ID');
    if (idIdx < 0) idIdx = 0;
    existingRows.forEach(function (r) {
      var rid = String((r && r[idIdx]) || '').trim();
      if (rid) existingIds[rid] = true;
    });
  }

  var addedCount = 0;
  templates.forEach(function (tpl) {
    if (!tpl || !tpl.ID || existingIds[tpl.ID]) return;
    var rowOut = buildSchemaRow('TEMPLATE_SURAT', tpl, [], actualHeaders);
    sheet.appendRow(rowOut);
    existingIds[tpl.ID] = true;
    addedCount++;
  });
  return addedCount;
}

function getFallbackKlasifikasiItems_(groupFilter) {
  var grp = String(groupFilter || '').trim().toUpperCase();
  var list = Array.isArray(DIGARSARI_KODE_KLASIFIKASI) ? DIGARSARI_KODE_KLASIFIKASI : [];
  return list
    .filter(function (row) {
      if (!row || !row.code) return false;
      if (!grp) return true;
      return String(row.group || '').trim().toUpperCase() === grp;
    })
    .map(function (row) {
      var code = String(row.code || '').trim().toUpperCase();
      var label = String(row.label || '').trim();
      if (label.toUpperCase().indexOf(code) !== 0) {
        label = code + ' — ' + label;
      }
      return {
        code: code,
        label: label,
        group: String(row.group || 'PERBUP_35A').trim().toUpperCase(),
        ref: String(row.ref || 'Perbup Pangandaran 35.A/2018').trim()
      };
    });
}

function getKodeKlasifikasiBackend(groupFilter, includeInactive) {
  var grp = String(groupFilter || '').trim().toUpperCase();
  var showInactive = Boolean(includeInactive);
  var source = 'FALLBACK_CONFIG';
  var items = [];

  try {
    var ss = getSpreadsheet(false);
    var data = getSheetValuesCached(ss, 'KLASIFIKASI_ARSIP');
    if (Array.isArray(data) && data.length > 1) {
      var headers = data[0];
      var cols = resolveSheetColumnMap0('KLASIFIKASI_ARSIP', headers);
      var idxId = cols.ID !== undefined ? cols.ID : 0;
      var idxKode = cols.KODE !== undefined ? cols.KODE : 1;
      var idxUraian = cols.URAIAN !== undefined ? cols.URAIAN : 2;
      var idxGrup = cols.GRUP !== undefined ? cols.GRUP : 3;
      var idxRujukan = cols.RUJUKAN !== undefined ? cols.RUJUKAN : 4;
      var idxUrutan = cols.URUTAN !== undefined ? cols.URUTAN : 5;
      var idxAktif = cols.AKTIF !== undefined ? cols.AKTIF : 6;

      var sheetRows = [];
      for (var i = 1; i < data.length; i++) {
        var row = data[i];
        if (!row) continue;
        var kode = String(row[idxKode] || '').trim().toUpperCase();
        if (!kode) continue;

        var aktifVal = idxAktif >= 0 ? String(row[idxAktif] || 'AKTIF').trim().toUpperCase() : 'AKTIF';
        var isNonAktif = (aktifVal === 'NONAKTIF' || aktifVal === 'TIDAK_AKTIF' || aktifVal === 'FALSE' || aktifVal === '0');
        if (isNonAktif && !showInactive) {
          continue;
        }

        var grupVal = idxGrup >= 0 ? String(row[idxGrup] || 'PERBUP_35A').trim().toUpperCase() : 'PERBUP_35A';
        if (grp && grupVal !== grp) continue;

        var uraian = idxUraian >= 0 ? String(row[idxUraian] || '').trim() : '';
        var rujukan = idxRujukan >= 0 ? String(row[idxRujukan] || '').trim() : '';
        var urutanRaw = idxUrutan >= 0 ? Number(row[idxUrutan]) : NaN;
        var urutanVal = !isNaN(urutanRaw) && urutanRaw > 0 ? urutanRaw : (i + 10000);

        var formattedLabel = uraian
          ? (uraian.toUpperCase().indexOf(kode) === 0 ? uraian : (kode + ' — ' + uraian))
          : kode;

        sheetRows.push({
          _order: urutanVal,
          _rowIndex: i,
          id: String(row[idxId] || ('KLS-' + i)).trim(),
          code: kode,
          kode: kode,
          uraian: uraian,
          label: formattedLabel,
          group: grupVal,
          grup: grupVal,
          ref: rujukan,
          rujukan: rujukan,
          urutan: urutanVal,
          aktif: isNonAktif ? 'NONAKTIF' : 'AKTIF'
        });
      }

      if (sheetRows.length > 0) {
        sheetRows.sort(function (a, b) {
          if (a._order !== b._order) return a._order - b._order;
          return a._rowIndex - b._rowIndex;
        });
        items = sheetRows.map(function (entry) {
          return {
            id: entry.id,
            code: entry.code,
            kode: entry.kode,
            uraian: entry.uraian,
            label: entry.label,
            group: entry.group,
            grup: entry.grup,
            ref: entry.ref,
            rujukan: entry.rujukan,
            urutan: entry.urutan,
            aktif: entry.aktif
          };
        });
        source = 'SHEET:KLASIFIKASI_ARSIP';
      }
    }
  } catch (err) {
    items = [];
  }

  if (items.length === 0) {
    items = getFallbackKlasifikasiItems_(grp);
    source = 'FALLBACK_CONFIG';
  }

  return enrichApiResponse({
    success: true,
    source: source,
    kodeDesa: DIGARSARI_CONFIG.DEFAULT_KODE_DESA,
    sifatSuratKeluar: DIGARSARI_CONFIG.ALLOWED_SIFAT_SURAT_KELUAR.slice(),
    items: items
  }, { includeRevision: false });
}

function formatNomorDokumenResmi(opts) {
  var o = opts && typeof opts === 'object' ? opts : {};
  var tipe = String(o.tipe || '').trim().toUpperCase();
  var kodeKlasifikasi = String(o.kodeKlasifikasi || 'TU.01.02').trim().toUpperCase();
  var noUrut = String(o.noUrut || '001').trim();
  var kodeDesa = String(o.kodeDesa || DIGARSARI_CONFIG.DEFAULT_KODE_DESA).trim();
  var tahun = String(o.tahun || new Date().getFullYear()).trim();
  var rawSifat = String(o.sifatSurat || 'B').trim().toUpperCase();
  var sifatValid = DIGARSARI_CONFIG.ALLOWED_SIFAT_SURAT_KELUAR.indexOf(rawSifat) !== -1 ? rawSifat : 'B';

  if (tipe === 'KELUAR') {
    return sifatValid + '/' + kodeKlasifikasi + '/' + noUrut + '/' + kodeDesa + '/' + tahun;
  }
  return kodeKlasifikasi + '/' + noUrut + '/' + kodeDesa + '/' + tahun;
}

/**
 * Menyimpan atau memperbarui entri pada sheet KLASIFIKASI_ARSIP (khusus ADMIN).
 */
function saveKlasifikasiBackend(payload, actor, sessionToken) {
  var p = (payload && typeof payload === 'object') ? payload : {};
  var currentActor = actor;
  if (!currentActor) {
    try {
      currentActor = requireAuth(sessionToken, ['ADMIN']);
    } catch (authErr) {
      return enrichApiResponse({
        success: false,
        code: 'AUTH_FORBIDDEN',
        message: authErr.message
      });
    }
  } else if (String(currentActor.role || '').trim().toUpperCase() !== 'ADMIN') {
    return enrichApiResponse({
      success: false,
      code: 'AUTH_FORBIDDEN',
      message: 'Akses Ditolak: Hanya Admin yang dapat mengelola KLASIFIKASI_ARSIP.'
    });
  }

  var kodeClean = sanitizeSheetText(String(p.kode || p.code || '').trim().toUpperCase(), 60);
  var uraianClean = sanitizeSheetText(String(p.uraian || p.label || '').trim(), 500);
  if (!kodeClean || !uraianClean) {
    return enrichApiResponse({
      success: false,
      code: 'VALIDATION_ERROR',
      message: 'Kode klasifikasi dan uraian wajib diisi.'
    });
  }

  var rawGrup = String(p.grup || p.group || 'PERBUP_35A').trim().toUpperCase();
  var grupClean = ['PERBUP_35A', 'PERMENDAGRI_83', 'LAINNYA'].indexOf(rawGrup) !== -1 ? rawGrup : 'LAINNYA';

  var defaultRujukan = grupClean === 'PERMENDAGRI_83'
    ? 'Permendagri 83/2022'
    : (grupClean === 'PERBUP_35A' ? 'Perbup Pangandaran 35.A/2018' : 'Ketentuan Lokal / Pelengkap');
  var rujukanClean = sanitizeSheetText(String(p.rujukan || p.ref || defaultRujukan).trim(), 200);

  var urutanNum = parseInt(String(p.urutan || '1').replace(/[^0-9]/g, ''), 10);
  if (isNaN(urutanNum) || urutanNum < 1) urutanNum = 1;

  var rawAktif = String(p.aktif || 'AKTIF').trim().toUpperCase();
  var aktifClean = (rawAktif === 'NONAKTIF' || rawAktif === 'TIDAK_AKTIF' || rawAktif === '0' || rawAktif === 'FALSE')
    ? 'NONAKTIF'
    : 'AKTIF';

  var requestedId = String(p.id || '').trim();

  return executeIdempotentMutation(p, currentActor, 'KLASIFIKASI_SAVE', function () {
    var ss = getSpreadsheet(true);
    ensureSheetsExist(ss);
    var sheet = ss.getSheetByName('KLASIFIKASI_ARSIP');
    if (!sheet) {
      throw new Error('Sheet KLASIFIKASI_ARSIP tidak ditemukan.');
    }

    var data = sheet.getDataRange().getValues();
    var actualHeaders = (data && data.length > 0) ? data[0] : getSchemaHeaders('KLASIFIKASI_ARSIP');
    var cols = resolveSheetColumnMap0('KLASIFIKASI_ARSIP', actualHeaders);

    var idxId = cols.ID !== undefined ? cols.ID : 0;
    var idxKode = cols.KODE !== undefined ? cols.KODE : 1;

    var matchedRowIndex = -1;
    var existingRecord = null;
    var existingRowArr = [];
    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (!row) continue;
      var rowId = String(row[idxId] || '').trim();
      var rowKode = String(row[idxKode] || '').trim().toUpperCase();
      if ((requestedId && rowId && rowId === requestedId) || (rowKode && rowKode === kodeClean)) {
        matchedRowIndex = i + 1;
        existingRowArr = row;
        existingRecord = mapRowToSchemaObject(row, 'KLASIFIKASI_ARSIP', actualHeaders);
        break;
      }
    }

    var now = new Date();
    var recordId = requestedId || (existingRecord && existingRecord.ID) || ('KLS-' + Utilities.getUuid().substring(0, 8).toUpperCase());
    var createdAt = (existingRecord && existingRecord.CREATED_AT) ? existingRecord.CREATED_AT : now;

    var recordMap = {
      ID: recordId,
      KODE: kodeClean,
      URAIAN: uraianClean,
      GRUP: grupClean,
      RUJUKAN: rujukanClean,
      URUTAN: urutanNum,
      AKTIF: aktifClean,
      CREATED_AT: createdAt,
      UPDATED_AT: now
    };

    var rowOut = buildSchemaRow('KLASIFIKASI_ARSIP', recordMap, existingRowArr, actualHeaders);

    if (matchedRowIndex > 0) {
      sheet.getRange(matchedRowIndex, 1, 1, rowOut.length).setValues([rowOut]);
    } else {
      sheet.appendRow(rowOut);
    }

    invalidateSheetCache('KLASIFIKASI_ARSIP');
    bumpDatabaseRevision();
    logActivity(
      currentActor.username || 'admin',
      currentActor.name || 'Administrator',
      matchedRowIndex > 0 ? 'UPDATE_KLASIFIKASI' : 'ADD_KLASIFIKASI',
      'KLASIFIKASI_ARSIP',
      recordId,
      kodeClean + ' (' + grupClean + ', ' + aktifClean + ')'
    );

    return {
      success: true,
      message: 'Kode klasifikasi ' + kodeClean + ' berhasil disimpan.',
      id: recordId,
      item: {
        id: recordId,
        code: kodeClean,
        kode: kodeClean,
        uraian: uraianClean,
        label: kodeClean + ' — ' + uraianClean,
        grup: grupClean,
        group: grupClean,
        rujukan: rujukanClean,
        ref: rujukanClean,
        urutan: urutanNum,
        aktif: aktifClean
      }
    };
  });
}

/**
 * Menghapus entri pada sheet KLASIFIKASI_ARSIP berdasarkan ID atau KODE (khusus ADMIN).
 */
function deleteKlasifikasiBackend(payload, actor, sessionToken) {
  var p = (payload && typeof payload === 'object') ? payload : {};
  var currentActor = actor;
  if (!currentActor) {
    try {
      currentActor = requireAuth(sessionToken, ['ADMIN']);
    } catch (authErr) {
      return enrichApiResponse({
        success: false,
        code: 'AUTH_FORBIDDEN',
        message: authErr.message
      });
    }
  } else if (String(currentActor.role || '').trim().toUpperCase() !== 'ADMIN') {
    return enrichApiResponse({
      success: false,
      code: 'AUTH_FORBIDDEN',
      message: 'Akses Ditolak: Hanya Admin yang dapat menghapus KLASIFIKASI_ARSIP.'
    });
  }

  var targetId = String(p.id || '').trim();
  var targetKode = String(p.kode || p.code || '').trim().toUpperCase();
  if (!targetId && !targetKode) {
    return enrichApiResponse({
      success: false,
      code: 'VALIDATION_ERROR',
      message: 'ID atau kode klasifikasi wajib disertakan untuk penghapusan.'
    });
  }

  return executeIdempotentMutation(p, currentActor, 'KLASIFIKASI_DELETE', function () {
    var ss = getSpreadsheet(false);
    var sheet = ss.getSheetByName('KLASIFIKASI_ARSIP');
    if (!sheet) {
      return { success: false, message: 'Sheet KLASIFIKASI_ARSIP tidak ditemukan.' };
    }

    var data = sheet.getDataRange().getValues();
    var actualHeaders = (data && data.length > 0) ? data[0] : getSchemaHeaders('KLASIFIKASI_ARSIP');
    var cols = resolveSheetColumnMap0('KLASIFIKASI_ARSIP', actualHeaders);

    var idxId = cols.ID !== undefined ? cols.ID : 0;
    var idxKode = cols.KODE !== undefined ? cols.KODE : 1;

    var deletedRowIndex = -1;
    var deletedKode = targetKode;
    var deletedId = targetId;

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (!row) continue;
      var rowId = String(row[idxId] || '').trim();
      var rowKode = String(row[idxKode] || '').trim().toUpperCase();
      if ((targetId && rowId === targetId) || (targetKode && rowKode === targetKode)) {
        deletedRowIndex = i + 1;
        deletedId = rowId || targetId;
        deletedKode = rowKode || targetKode;
        break;
      }
    }

    if (deletedRowIndex === -1) {
      return { success: false, message: 'Data klasifikasi tidak ditemukan.' };
    }

    sheet.deleteRow(deletedRowIndex);
    invalidateSheetCache('KLASIFIKASI_ARSIP');
    bumpDatabaseRevision();
    logActivity(
      currentActor.username || 'admin',
      currentActor.name || 'Administrator',
      'DELETE_KLASIFIKASI',
      'KLASIFIKASI_ARSIP',
      deletedId,
      'Menghapus kode klasifikasi ' + deletedKode
    );

    return {
      success: true,
      message: 'Kode klasifikasi ' + deletedKode + ' berhasil dihapus.',
      id: deletedId,
      kode: deletedKode
    };
  });
}

/**
 * Menyimpan atau memperbarui parameter pada sheet CONFIG (khusus ADMIN).
 */
function saveConfigItemBackend(payload, actor, sessionToken) {
  var p = (payload && typeof payload === 'object') ? payload : {};
  var currentActor = actor;
  if (!currentActor) {
    try {
      currentActor = requireAuth(sessionToken, ['ADMIN']);
    } catch (authErr) {
      return enrichApiResponse({
        success: false,
        code: 'AUTH_FORBIDDEN',
        message: authErr.message
      });
    }
  } else if (String(currentActor.role || '').trim().toUpperCase() !== 'ADMIN') {
    return enrichApiResponse({
      success: false,
      code: 'AUTH_FORBIDDEN',
      message: 'Akses Ditolak: Hanya Admin yang dapat mengubah CONFIG.'
    });
  }

  var keyClean = sanitizeSheetText(String(p.key || '').trim().toUpperCase(), 120);
  if (!keyClean) {
    return enrichApiResponse({
      success: false,
      code: 'VALIDATION_ERROR',
      message: 'KEY konfigurasi wajib diisi.'
    });
  }

  var valClean = sanitizeSheetText(String(p.value !== undefined && p.value !== null ? p.value : '').trim(), 2000);
  var ketClean = sanitizeSheetText(String(p.keterangan || p.description || '').trim(), 500);

  return executeIdempotentMutation(p, currentActor, 'CONFIG_SAVE', function () {
    var ss = getSpreadsheet(true);
    ensureSheetsExist(ss);
    var sheet = ss.getSheetByName('CONFIG');
    if (!sheet) {
      throw new Error('Sheet CONFIG tidak ditemukan.');
    }

    var data = sheet.getDataRange().getValues();
    var actualHeaders = (data && data.length > 0) ? data[0] : getSchemaHeaders('CONFIG');
    var matchedRowIndex = -1;
    var existingKet = '';
    var existingRowArr = [];

    for (var i = 1; i < data.length; i++) {
      var rowKey = String((data[i] && data[i][0]) || '').trim().toUpperCase();
      if (rowKey === keyClean) {
        matchedRowIndex = i + 1;
        existingRowArr = data[i];
        existingKet = String((data[i] && data[i][2]) || '').trim();
        break;
      }
    }

    var finalKet = ketClean || existingKet || 'Parameter konfigurasi sistem';
    var rowOut = buildSchemaRow('CONFIG', {
      KEY: keyClean,
      VALUE: valClean,
      DESCRIPTION: finalKet,
      KETERANGAN: finalKet
    }, existingRowArr, actualHeaders);

    if (matchedRowIndex > 0) {
      sheet.getRange(matchedRowIndex, 1, 1, rowOut.length).setValues([rowOut]);
    } else {
      sheet.appendRow(rowOut);
    }

    invalidateSheetCache('CONFIG');
    bumpDatabaseRevision();
    logActivity(
      currentActor.username || 'admin',
      currentActor.name || 'Administrator',
      'UPDATE_CONFIG',
      'CONFIG',
      keyClean,
      keyClean + ' = ' + valClean
    );

    return {
      success: true,
      message: 'Konfigurasi ' + keyClean + ' berhasil disimpan.',
      item: {
        key: keyClean,
        value: valClean,
        keterangan: finalKet,
        description: finalKet
      }
    };
  });
}

/* ------------------------------------------------------------------------- */
/* 3. REVISION TRACKING & STANDARDIZED API CONTRACT                          */
/* ------------------------------------------------------------------------- */

function getCurrentDatabaseRevision() {
  try {
    var props = PropertiesService.getScriptProperties();
    var rev = props.getProperty(DIGARSARI_CONFIG.PROP_DB_REV);
    if (!rev) rev = bumpDatabaseRevision();
    return String(rev);
  } catch (err) {
    return String(Date.now());
  }
}

function bumpDatabaseRevision() {
  try {
    var rev = String(Date.now()) + '_' + Utilities.getUuid().substring(0, 6);
    PropertiesService.getScriptProperties().setProperty(DIGARSARI_CONFIG.PROP_DB_REV, rev);
    return rev;
  } catch (err) {
    return String(Date.now());
  }
}

function classifyErrorCode(message) {
  var msg = String(message || '');
  if (msg.indexOf('AUTH_UNAUTHORIZED') !== -1) return 'AUTH_UNAUTHORIZED';
  if (msg.indexOf('AUTH_FORBIDDEN') !== -1 || msg.indexOf('Akses Ditolak') !== -1) return 'AUTH_FORBIDDEN';
  if (msg.indexOf('Konflik Data') !== -1) return 'CONFLICT';
  if (msg.indexOf('VALIDASI_BERKAS') !== -1 || msg.indexOf('wajib diisi') !== -1 || msg.indexOf('tidak valid') !== -1) return 'VALIDATION_ERROR';
  if (msg.indexOf('DB_CONNECTION_ERROR') !== -1 || msg.indexOf('DB_AMBIGUOUS_ERROR') !== -1) return 'DB_ERROR';
  return 'ERROR';
}

function enrichApiResponse(res, options) {
  var out = (res && typeof res === 'object') ? res : { success: false, message: 'Respons tidak valid.' };
  var isOk = Boolean(out.success);
  if (!out.code) {
    out.code = isOk ? 'OK' : classifyErrorCode(out.message);
  }
  if (!options || options.includeRevision !== false) {
    if (!out.revision) {
      out.revision = getCurrentDatabaseRevision();
    }
  }
  return out;
}


/* ------------------------------------------------------------------------- */
/* 4. LOCKING, IDEMPOTENCY & CONCURRENCY CONTROL                             */
/* ------------------------------------------------------------------------- */

function executeWithScriptLock(fn) {
  var lock = LockService.getScriptLock();
  var hasLock = false;
  try {
    hasLock = lock.tryLock(15000);
    if (!hasLock) {
      return enrichApiResponse({
        success: false,
        code: 'LOCK_TIMEOUT',
        message: 'Server sedang sibuk memproses permintaan lain. Silakan coba beberapa saat lagi.'
      }, { includeRevision: false });
    }
    return enrichApiResponse(fn());
  } catch (err) {
    return enrichApiResponse({
      success: false,
      message: 'Kesalahan eksekusi database: ' + err.message
    });
  } finally {
    if (hasLock) {
      try { lock.releaseLock(); } catch (e) { }
    }
  }
}

function executeIdempotentMutation(payload, actor, operationScope, mutationFn) {
  var reqId = (payload && payload.request_id) ? String(payload.request_id).trim() : '';
  var actorId = (actor && (actor.id || actor.username)) ? String(actor.id || actor.username).trim() : 'anon';

  if (!reqId) {
    return executeWithScriptLock(mutationFn);
  }

  var safeReqId = reqId.replace(/[^a-zA-Z0-9._:-]/g, '').substring(0, 80);
  if (!safeReqId) {
    return executeWithScriptLock(mutationFn);
  }

  var cacheKey = 'IDEMP_' + String(operationScope || 'MUT') + '_' + actorId + '_' + safeReqId;
  var cache = null;
  try {
    cache = CacheService.getScriptCache();
    var cachedRaw = cache.get(cacheKey);
    if (cachedRaw) {
      var cachedResult = JSON.parse(cachedRaw);
      if (cachedResult && cachedResult.success) {
        return enrichApiResponse(Object.assign({}, cachedResult, { idempotent_replay: true }));
      }
    }
  } catch (cacheReadErr) { }

  return executeWithScriptLock(function () {
    if (cache) {
      try {
        var recheckRaw = cache.get(cacheKey);
        if (recheckRaw) {
          var recheckResult = JSON.parse(recheckRaw);
          if (recheckResult && recheckResult.success) {
            return enrichApiResponse(Object.assign({}, recheckResult, { idempotent_replay: true }));
          }
        }
      } catch (recheckErr) { }
    }

    var outcome = enrichApiResponse(mutationFn());
    if (outcome && outcome.success && cache && !outcome._skipIdempotencyCache) {
      try {
        var serializable = {};
        Object.keys(outcome).forEach(function (k) {
          if (k.charAt(0) !== '_') serializable[k] = outcome[k];
        });
        cache.put(cacheKey, JSON.stringify(serializable), DIGARSARI_CONFIG.IDEMPOTENCY_TTL_SECONDS);
      } catch (cachePutErr) { }
    }
    return outcome;
  });
}

function hasTimestampConflict(storedTimestamp, expectedTimestamp) {
  var expected = String(expectedTimestamp || '').trim();
  if (!expected || !storedTimestamp) return false;

  var storedStr = formatDateSafe(storedTimestamp);
  var storedYmd = formatDateYMD(storedTimestamp);
  var expectedYmd = formatDateYMD(expected);

  if (expected === storedStr || expected === String(storedTimestamp).trim()) {
    return false;
  }
  if (expectedYmd && storedYmd && expectedYmd !== storedYmd) {
    return true;
  }
  return false;
}


/* ------------------------------------------------------------------------- */
/* 5. SANITASI TEKS, FORMATTER TANGGAL, AUTO-NUMBERING & AUDIT LOG           */
/* ------------------------------------------------------------------------- */

function sanitizeSheetText(val, maxLen) {
  if (val === null || val === undefined) return '';
  var str = String(val).trim();
  if (!str || str === '-') return str;
  var limit = (typeof maxLen === 'number' && maxLen > 0) ? maxLen : 2000;
  if (str.length > limit) {
    str = str.substring(0, limit);
  }
  if (/^[=+\-@\t\r]/.test(str)) {
    str = "'" + str;
  }
  return str;
}

function parseJsonSafe(raw, fallback) {
  var defVal = fallback !== undefined ? fallback : {};
  if (!raw) return defVal;
  if (typeof raw === 'object' && !(raw instanceof Date)) return raw;
  try {
    var parsed = JSON.parse(String(raw));
    return parsed !== null && parsed !== undefined ? parsed : defVal;
  } catch (e) {
    return defVal;
  }
}

/**
 * Membersihkan nilai sel teks/keterangan dari objek Date (GMT+0700) atau
 * string JSON mentah agar tidak pernah tampil berantakan di UI.
 */
function cleanDisplayCellText_(val, defaultVal) {
  var fallback = defaultVal !== undefined ? defaultVal : '';
  if (val === null || val === undefined || val === '') return fallback;
  if (val instanceof Date && !isNaN(val.getTime())) {
    return formatDateYMD(val);
  }
  var str = String(val).trim();
  if (!str) return fallback;
  if (/^[A-Za-z]{3}\s+[A-Za-z]{3}\s+\d{1,2}\s+\d{4}.*GMT[+-]\d{4}/i.test(str)) {
    return formatDateYMD(str);
  }
  if ((str.charAt(0) === '{' && str.charAt(str.length - 1) === '}') ||
      (str.charAt(0) === '[' && str.charAt(str.length - 1) === ']')) {
    try {
      var parsed = JSON.parse(str);
      if (parsed && typeof parsed === 'object') {
        return fallback;
      }
    } catch (e) { }
  }
  return str;
}

/**
 * Mengekstrak kode klasifikasi dari metadata, kolom khusus, atau pola nomor surat resmi.
 */
function extractKodeKlasifikasiFromDoc_(metaObj, nomorSurat, explicitColVal) {
  var explicit = String(explicitColVal || '').trim().toUpperCase();
  if (explicit && explicit !== '-') return explicit;

  if (metaObj && typeof metaObj === 'object') {
    var fromMeta = String(metaObj.kode_klasifikasi || metaObj.kodeKlasifikasi || metaObj.klasifikasi || '').trim().toUpperCase();
    if (fromMeta && fromMeta !== '-') return fromMeta;
  }

  var noStr = String(nomorSurat || '').trim().toUpperCase();
  if (!noStr || noStr === '-') return '';
  var parts = noStr.split('/').map(function (p) { return p.trim(); }).filter(Boolean);
  if (parts.length >= 4) {
    if (/^(B|T|R|SR)$/.test(parts[0]) && parts[1]) {
      return parts[1];
    }
    if (/^[A-Z0-9.]+$/.test(parts[0]) && parts[0].length <= 15) {
      return parts[0];
    }
  }
  return '';
}

function parseYearMonth(val) {
  if (!val) return { year: 0, month: 0 };
  if (val instanceof Date && !isNaN(val.getTime())) {
    return { year: val.getFullYear(), month: val.getMonth() + 1 };
  }
  var str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    var p1 = str.split('-');
    return { year: parseInt(p1[0], 10), month: parseInt(p1[1], 10) };
  }
  if (/^\d{2}-\d{2}-\d{4}/.test(str)) {
    var p2 = str.split('-');
    return { year: parseInt(p2[2], 10), month: parseInt(p2[1], 10) };
  }
  var d = new Date(str);
  if (!isNaN(d.getTime())) {
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  }
  return { year: 0, month: 0 };
}

function formatDateYMD(val) {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, Session.getScriptTimeZone() || 'Asia/Jakarta', 'yyyy-MM-dd');
  }
  var str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  if (/^\d{2}-\d{2}-\d{4}$/.test(str)) {
    var p = str.split('-');
    return p[2] + '-' + p[1] + '-' + p[0];
  }
  var d = new Date(str);
  if (!isNaN(d.getTime())) {
    return Utilities.formatDate(d, Session.getScriptTimeZone() || 'Asia/Jakarta', 'yyyy-MM-dd');
  }
  return str;
}

function formatDateSafe(val) {
  if (!val) return '';
  var d = (val instanceof Date) ? val : new Date(val);
  if (isNaN(d.getTime())) return String(val);
  return Utilities.formatDate(d, Session.getScriptTimeZone() || 'Asia/Jakarta', 'dd-MM-yyyy HH:mm:ss');
}

function resolveSafeNextNoUrut(sheet, yearStr, dateColIndex, noUrutColIndex, requestedNo) {
  var yrInt = parseInt(String(yearStr || new Date().getFullYear()), 10);
  var maxNum = 0;

  if (sheet) {
    var data = sheet.getDataRange().getValues();
    for (var i = 1; i < data.length; i++) {
      var dVal = data[i][dateColIndex];
      if (!dVal) continue;
      var ym = parseYearMonth(dVal);
      if (ym.year === yrInt || String(ym.year) === String(yearStr)) {
        var rawNo = String(data[i][noUrutColIndex] || '').replace(/[^0-9]/g, '');
        var parsedNo = parseInt(rawNo, 10);
        if (!isNaN(parsedNo) && parsedNo > maxNum) {
          maxNum = parsedNo;
        }
      }
    }
  }

  var candidate = maxNum + 1;
  if (requestedNo) {
    var reqClean = String(requestedNo).replace(/[^0-9]/g, '');
    var reqNum = parseInt(reqClean, 10);
    if (!isNaN(reqNum) && reqNum > maxNum) {
      candidate = reqNum;
    }
  }

  return ('00' + candidate).slice(-3);
}

function logActivity(username, name, aktivitas, targetSheet, targetId, keterangan) {
  try {
    var ss = getSpreadsheet(false);
    var sheet = ss.getSheetByName('LOG_AKTIVITAS');
    if (!sheet) {
      ensureSheetsExist(ss);
      sheet = ss.getSheetByName('LOG_AKTIVITAS');
    }
    if (targetSheet) {
      invalidateSheetCache(targetSheet);
    }
    if (sheet) {
      var lastCol = Math.max(1, sheet.getLastColumn());
      var actualHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
      var logRow = buildSchemaRow('LOG_AKTIVITAS', {
        ID: Utilities.getUuid(),
        WAKTU: new Date(),
        USERNAME: sanitizeSheetText(username || 'system', 100),
        NAMA: sanitizeSheetText(name || 'System', 150),
        AKTIVITAS: sanitizeSheetText(aktivitas || 'EVENT', 80),
        JENIS_DOKUMEN: sanitizeSheetText(targetSheet || '', 80),
        TARGET_SHEET: sanitizeSheetText(targetSheet || '', 80),
        ID_DOKUMEN: sanitizeSheetText(targetId || '', 120),
        TARGET_ID: sanitizeSheetText(targetId || '', 120),
        KETERANGAN: sanitizeSheetText(keterangan || '', 1000)
      }, [], actualHeaders);
      sheet.appendRow(logRow);
      invalidateSheetCache('LOG_AKTIVITAS');
    }

    var mutationEvents = [
      'ADD_DOKUMEN', 'UPDATE_DOKUMEN', 'DELETE_DOKUMEN',
      'UPLOAD_BUKTI_TERIMA', 'APPROVE_BUKTI_TERIMA', 'REJECT_BUKTI_TERIMA',
      'ADD_TUGAS', 'UPDATE_TUGAS', 'DELETE_TUGAS',
      'ADD_PEGAWAI', 'UPDATE_PEGAWAI', 'DELETE_PEGAWAI',
      'ADD_DOKUMENTASI', 'UPDATE_DOKUMENTASI', 'DELETE_DOKUMENTASI',
      'ADD_KETERANGAN', 'UPDATE_KETERANGAN', 'TERBIT_KETERANGAN', 'BATAL_KETERANGAN', 'DELETE_KETERANGAN',
      'ADD_KELAHIRAN', 'UPDATE_KELAHIRAN', 'DELETE_KELAHIRAN',
      'ADD_KEMATIAN', 'UPDATE_KEMATIAN', 'DELETE_KEMATIAN',
      'ADD_PINDAH', 'UPDATE_PINDAH', 'DELETE_PINDAH',
      'ADD_DATANG', 'UPDATE_DATANG', 'DELETE_DATANG',
      'ADD_REGULASI', 'UPDATE_REGULASI', 'STATUS_REGULASI', 'DELETE_REGULASI',
      'ADD_USER', 'UPDATE_USER', 'UPDATE_PROFILE'
    ];
    if (mutationEvents.indexOf(String(aktivitas || '').toUpperCase()) !== -1) {
      bumpDatabaseRevision();
    }
  } catch (err) { }
}
