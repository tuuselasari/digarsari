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
var _EXEC_SPREADSHEET_OBJ = null;
var _EXEC_SPREADSHEET_ID = '';
var _EXEC_SCHEMA_VERIFIED = false;
var _EXEC_SHEET_VERSIONS = {};

var _SHEET_CACHE_TTL_SEC = 1800;       // 30 menit cache nilai sheet (L2)
var _SHEET_CACHE_VER_TTL_SEC = 21600;  // 6 jam cache token versi & status skema
var _SHEET_CACHE_CHUNK_CHARS = 85000;  // Aman di bawah batas 100 KB per key CacheService
var _SHEET_CACHE_MAX_CHUNKS = 20;      // Batas aman payload L2 (~1.7 MB)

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

/**
 * Mengambil ScriptCache secara aman agar tidak melempar exception pada environment terbatas.
 * @returns {GoogleAppsScript.Cache.Cache|null}
 */
function getScriptCacheSafe_() {
  try {
    return (typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function')
      ? CacheService.getScriptCache()
      : null;
  } catch (err) {
    return null;
  }
}

/**
 * Mengubah nama sheet menjadi slug cache key yang aman dan bebas tabrakan.
 * @param {string} sheetName
 * @returns {string}
 */
function encodeSheetCacheSlug_(sheetName) {
  var clean = String(sheetName || '').trim();
  var safe = clean.replace(/[^A-Za-z0-9_]/g, '_');
  if (safe !== clean) {
    var h = 5381;
    for (var i = 0; i < clean.length; i++) {
      h = ((h << 5) + h) + clean.charCodeAt(i);
      h = h & 0x7fffffff;
    }
    safe = safe.slice(0, 40) + '_' + h.toString(36);
  }
  return safe;
}

/**
 * Menghasilkan token versi cache baru untuk invalidasi O(1) lintas eksekusi.
 * @returns {string}
 */
function nextSheetCacheVersionToken_() {
  return (new Date().getTime()).toString(36) + '_' + Math.random().toString(36).slice(2, 7);
}

/**
 * Membangun key ScriptCache untuk status verifikasi skema per Spreadsheet ID + SCHEMA_VERSION.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @returns {string}
 */
function getSchemaVerifiedCacheKey_(ss) {
  var ssId = '';
  try {
    ssId = (ss && typeof ss.getId === 'function') ? String(ss.getId() || '').trim() : _EXEC_SPREADSHEET_ID;
  } catch (e) {
    ssId = _EXEC_SPREADSHEET_ID;
  }
  var ver = String((DIGARSARI_CONFIG && DIGARSARI_CONFIG.SCHEMA_VERSION) || '1');
  return 'SCHEMA_OK_' + ver + '_' + (ssId || 'default');
}

/**
 * Menandai bahwa ensureSheetsExist telah terverifikasi pada versi skema aktif.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 */
function markSchemaVerified_(ss) {
  _EXEC_SCHEMA_VERIFIED = true;
  var cache = getScriptCacheSafe_();
  if (!cache) return;
  try {
    cache.put(getSchemaVerifiedCacheKey_(ss), '1', _SHEET_CACHE_VER_TTL_SEC);
  } catch (e) { }
}

/**
 * Memeriksa apakah verifikasi skema database sudah tercatat di L1 atau ScriptCache.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @returns {boolean}
 */
function isSchemaVerified_(ss) {
  if (_EXEC_SCHEMA_VERIFIED) return true;
  var cache = getScriptCacheSafe_();
  if (!cache) return false;
  try {
    if (cache.get(getSchemaVerifiedCacheKey_(ss)) === '1') {
      _EXEC_SCHEMA_VERIFIED = true;
      return true;
    }
  } catch (e) { }
  return false;
}

/**
 * Mengambil atau menginisialisasi token versi sheet pada L1 + ScriptCache.
 * @param {string} safeSlug
 * @param {GoogleAppsScript.Cache.Cache} cache
 * @returns {{ver: string, createdFresh: boolean}}
 */
function getOrInitSheetVersion_(safeSlug, cache) {
  if (Object.prototype.hasOwnProperty.call(_EXEC_SHEET_VERSIONS, safeSlug) && _EXEC_SHEET_VERSIONS[safeSlug]) {
    return { ver: _EXEC_SHEET_VERSIONS[safeSlug], createdFresh: false };
  }
  var verKey = 'SCV_' + safeSlug;
  var existingVer = cache.get(verKey);
  if (existingVer) {
    _EXEC_SHEET_VERSIONS[safeSlug] = String(existingVer);
    return { ver: _EXEC_SHEET_VERSIONS[safeSlug], createdFresh: false };
  }
  var freshVer = nextSheetCacheVersionToken_();
  _EXEC_SHEET_VERSIONS[safeSlug] = freshVer;
  try {
    cache.put(verKey, freshVer, _SHEET_CACHE_VER_TTL_SEC);
  } catch (e) { }
  return { ver: freshVer, createdFresh: true };
}

/**
 * Menyandikan nilai Date di matriks 2D menjadi marker JSON lossless { __d: epochMs }.
 * @param {Array<Array>} values
 * @returns {Array<Array>}
 */
function encodeSheetMatrixForCache_(values) {
  if (!Array.isArray(values)) return [];
  var out = new Array(values.length);
  for (var r = 0; r < values.length; r++) {
    var row = values[r];
    if (!Array.isArray(row)) {
      out[r] = row;
      continue;
    }
    var encodedRow = new Array(row.length);
    for (var c = 0; c < row.length; c++) {
      var cell = row[c];
      if (cell instanceof Date && !isNaN(cell.getTime())) {
        encodedRow[c] = { __d: cell.getTime() };
      } else {
        encodedRow[c] = cell;
      }
    }
    out[r] = encodedRow;
  }
  return out;
}

/**
 * Memulihkan marker { __d: epochMs } kembali menjadi instance Date agar kompatibel penuh.
 * @param {Array<Array>} matrix
 * @returns {Array<Array>}
 */
function decodeSheetMatrixFromCache_(matrix) {
  if (!Array.isArray(matrix)) return [];
  for (var r = 0; r < matrix.length; r++) {
    var row = matrix[r];
    if (!Array.isArray(row)) continue;
    for (var c = 0; c < row.length; c++) {
      var cell = row[c];
      if (cell && typeof cell === 'object' && typeof cell.__d === 'number') {
        row[c] = new Date(cell.__d);
      }
    }
  }
  return matrix;
}

/**
 * Membaca nilai sheet 2D dari cache L2 ScriptCache berversi (mendukung multi-chunk).
 * @param {string} sheetName
 * @returns {Array<Array>|null}
 */
function readSheetValuesFromL2_(sheetName) {
  var cache = getScriptCacheSafe_();
  if (!cache) return null;
  try {
    var safeSlug = encodeSheetCacheSlug_(sheetName);
    var verInfo = getOrInitSheetVersion_(safeSlug, cache);
    if (!verInfo || verInfo.createdFresh || !verInfo.ver) return null;

    var prefix = 'SC2_' + safeSlug + '_' + verInfo.ver + '_';
    var rawMeta = cache.get(prefix + 'M');
    if (!rawMeta) return null;

    var meta = JSON.parse(rawMeta);
    var count = meta && Number(meta.n);
    if (!count || count < 1 || count > _SHEET_CACHE_MAX_CHUNKS) return null;

    var chunkKeys = [];
    for (var i = 0; i < count; i++) {
      chunkKeys.push(prefix + i);
    }
    var chunkMap = cache.getAll(chunkKeys);
    if (!chunkMap) return null;

    var parts = new Array(count);
    for (var j = 0; j < count; j++) {
      var piece = chunkMap[prefix + j];
      if (typeof piece !== 'string') return null;
      parts[j] = piece;
    }

    var parsed = JSON.parse(parts.join(''));
    if (!Array.isArray(parsed)) return null;
    return decodeSheetMatrixFromCache_(parsed);
  } catch (err) {
    return null;
  }
}

/**
 * Menulis nilai sheet 2D ke cache L2 ScriptCache dalam potongan aman (<100 KB per key).
 * @param {string} sheetName
 * @param {Array<Array>} values
 * @returns {boolean}
 */
function writeSheetValuesToL2_(sheetName, values) {
  var cache = getScriptCacheSafe_();
  if (!cache || !Array.isArray(values)) return false;
  try {
    var safeSlug = encodeSheetCacheSlug_(sheetName);
    var verInfo = getOrInitSheetVersion_(safeSlug, cache);
    var ver = (verInfo && verInfo.ver) ? verInfo.ver : nextSheetCacheVersionToken_();
    _EXEC_SHEET_VERSIONS[safeSlug] = ver;

    var serialized = JSON.stringify(encodeSheetMatrixForCache_(values));
    var totalLen = serialized.length;
    var chunkCount = Math.max(1, Math.ceil(totalLen / _SHEET_CACHE_CHUNK_CHARS));
    if (chunkCount > _SHEET_CACHE_MAX_CHUNKS) {
      return false;
    }

    var prefix = 'SC2_' + safeSlug + '_' + ver + '_';
    var putMap = {};
    putMap[prefix + 'M'] = JSON.stringify({ n: chunkCount, t: new Date().getTime() });
    for (var i = 0; i < chunkCount; i++) {
      putMap[prefix + i] = serialized.slice(i * _SHEET_CACHE_CHUNK_CHARS, (i + 1) * _SHEET_CACHE_CHUNK_CHARS);
    }

    cache.putAll(putMap, _SHEET_CACHE_TTL_SEC);
    return true;
  } catch (err) {
    return false;
  }
}

function getSpreadsheet(forceEnsureSheets) {
  var props = PropertiesService.getScriptProperties();
  var cachedId = String(props.getProperty(DIGARSARI_CONFIG.PROP_SPREADSHEET_ID) || '').trim();
  var ss = null;
  var newlyCreated = false;

  if (_EXEC_SPREADSHEET_OBJ && cachedId && _EXEC_SPREADSHEET_ID === cachedId) {
    ss = _EXEC_SPREADSHEET_OBJ;
  } else if (cachedId) {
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
    _EXEC_SPREADSHEET_OBJ = ss;
    _EXEC_SPREADSHEET_ID = cachedId;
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
      _EXEC_SPREADSHEET_OBJ = ss;
      _EXEC_SPREADSHEET_ID = file.getId();
    } else {
      ss = SpreadsheetApp.create(DIGARSARI_CONFIG.DEFAULT_SPREADSHEET_NAME);
      props.setProperty(DIGARSARI_CONFIG.PROP_SPREADSHEET_ID, ss.getId());
      _EXEC_SPREADSHEET_OBJ = ss;
      _EXEC_SPREADSHEET_ID = ss.getId();
      newlyCreated = true;
      forceEnsureSheets = true;
    }
  }

  if (forceEnsureSheets && (newlyCreated || !isSchemaVerified_(ss))) {
    ensureSheetsExist(ss);
  }

  return ss;
}

/**
 * Mengambil seluruh isi sheet 2D dengan cache dua lapis:
 * L1 memori per eksekusi -> L2 ScriptCache berversi & terpecah chunk -> Google Sheets.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet|null} ss
 * @param {string} sheetName
 * @param {{bypassCache?: boolean}=} options
 * @returns {Array<Array>}
 */
function getSheetValuesCached(ss, sheetName, options) {
  var key = String(sheetName || '').trim();
  if (!key) return [];
  var bypass = !!(options && options.bypassCache);

  if (!bypass) {
    if (Object.prototype.hasOwnProperty.call(_EXEC_SHEET_VALUES_CACHE, key)) {
      return _EXEC_SHEET_VALUES_CACHE[key];
    }
    var l2Values = readSheetValuesFromL2_(key);
    if (l2Values !== null) {
      _EXEC_SHEET_VALUES_CACHE[key] = l2Values;
      return l2Values;
    }
  }

  var targetSs = ss || getSpreadsheet(false);
  var sheet = targetSs.getSheetByName(key);
  var values = sheet ? sheet.getDataRange().getValues() : [];
  _EXEC_SHEET_VALUES_CACHE[key] = values;
  writeSheetValuesToL2_(key, values);
  return values;
}

/**
 * Menginvalidasi cache nilai sheet pada L1 dan menaikkan token versi sheet pada L2.
 * @param {string=} sheetName Kosongkan untuk menginvalidasi seluruh sheet terdaftar.
 */
function invalidateSheetCache(sheetName) {
  var cache = getScriptCacheSafe_();
  if (!sheetName) {
    _EXEC_SHEET_VALUES_CACHE = {};
    var bulkVerUpdates = {};
    var seenSlugs = {};
    var schemaMap = (typeof DIGARSARI_SHEET_SCHEMA !== 'undefined' && DIGARSARI_SHEET_SCHEMA) ? DIGARSARI_SHEET_SCHEMA : {};
    Object.keys(schemaMap).forEach(function (k) {
      var def = schemaMap[k];
      if (!def || !def.sheetName) return;
      var slug = encodeSheetCacheSlug_(def.sheetName);
      var tok = nextSheetCacheVersionToken_();
      _EXEC_SHEET_VERSIONS[slug] = tok;
      bulkVerUpdates['SCV_' + slug] = tok;
      seenSlugs[slug] = true;
    });
    Object.keys(_EXEC_SHEET_VERSIONS).forEach(function (slug) {
      if (!seenSlugs[slug]) {
        var tok = nextSheetCacheVersionToken_();
        _EXEC_SHEET_VERSIONS[slug] = tok;
        bulkVerUpdates['SCV_' + slug] = tok;
      }
    });
    if (cache && Object.keys(bulkVerUpdates).length > 0) {
      try { cache.putAll(bulkVerUpdates, _SHEET_CACHE_VER_TTL_SEC); } catch (e) { }
    }
    return;
  }

  var key = String(sheetName).trim();
  if (!key) return;
  delete _EXEC_SHEET_VALUES_CACHE[key];
  var singleSlug = encodeSheetCacheSlug_(key);
  var nextVer = nextSheetCacheVersionToken_();
  _EXEC_SHEET_VERSIONS[singleSlug] = nextVer;
  if (cache) {
    try { cache.put('SCV_' + singleSlug, nextVer, _SHEET_CACHE_VER_TTL_SEC); } catch (e) { }
  }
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
  markSchemaVerified_(targetSs);
}

function getConfigBackend() {
  var cfg = { KODE_DESA: DIGARSARI_CONFIG.DEFAULT_KODE_DESA };
  try {
    var data = getSheetValuesCached(null, 'CONFIG');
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
    var data = getSheetValuesCached(null, 'KLASIFIKASI_ARSIP');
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

/**
 * Sanitasi HTML naskah template surat di sisi server (defense-in-depth):
 * menghapus tag eksekusi, atribut event handler (on*), dan URI/CSS berbahaya.
 */
function sanitizeTemplateHtmlServer_(rawHtml) {
  var html = String(rawHtml === null || rawHtml === undefined ? '' : rawHtml).trim();
  if (!html) return '';

  var prev;
  do {
    prev = html;
    html = html
      .replace(/<\s*(script|style|iframe|object|embed|svg|math|noscript|template|textarea|title)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
      .replace(/<\s*\/?\s*(script|style|iframe|object|embed|svg|math|noscript|template|textarea|title|form|input|button|select|option|link|meta|base)\b[^>]*>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '');
  } while (html !== prev);

  html = html.replace(/<([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, function (_, tagName, attrs) {
    var cleanAttrs = String(attrs || '')
      .replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s+(?:srcdoc|formaction|xlink:href)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/(?:javascript|vbscript)\s*:/gi, '')
      .replace(/data\s*:\s*text\/html/gi, '')
      .replace(/expression\s*\(/gi, '');
    return '<' + tagName + cleanAttrs + '>';
  });

  return html.trim();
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

/**
 * Mengubah angka bulan (1-12) menjadi format Romawi standar naskah dinas.
 * @param {number|string} monthNum
 * @returns {string}
 */
function toRomanMonth(monthNum) {
  var romans = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  var m = parseInt(monthNum, 10);
  return (m >= 1 && m <= 12) ? romans[m - 1] : 'I';
}

/**
 * Memformat tanggal (Date/ISO/YYYY-MM-DD) menjadi format Indonesia (mis. "29 November 2026" atau "01 Desember 2026").
 * @param {*} val
 * @param {{padDay?: boolean}=} options
 * @returns {string}
 */
function formatTanggalIndo(val, options) {
  var clean = formatDateYMD(val);
  if (!clean) return '';
  var parts = clean.split('-');
  if (parts.length !== 3) return clean;
  var yr = parseInt(parts[0], 10);
  var mo = parseInt(parts[1], 10);
  var dy = parseInt(parts[2], 10);
  if (isNaN(yr) || isNaN(mo) || isNaN(dy)) return clean;
  var bulanNama = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];
  var namaBulan = (mo >= 1 && mo <= 12) ? bulanNama[mo - 1] : parts[1];
  var dayStr = (options && options.padDay) ? ('00' + dy).slice(-2) : String(dy);
  return dayStr + ' ' + namaBulan + ' ' + yr;
}

/**
 * Menormalkan teks alamat untuk deteksi duplikasi (huruf kecil, tanpa tanda baca, dan tanpa nol di depan angka RT/RW).
 * @param {*} raw
 * @returns {string}
 */
function normalizeAlamatCmp_(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/[,./-]+/g, ' ')
    .replace(/\bdsn\b/g, 'dusun')
    .replace(/\b(rt|rw)\s*0*(\d+)\b/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Membakukan alamat menjadi format "Dusun ... RT ... RW ..." dan mencegah duplikasi dengan kolom ALAMAT.
 * @param {*} rawAlamat
 * @param {*} rt
 * @param {*} rw
 * @param {*} dusun
 * @returns {string}
 */
function formatAlamatDusunRtRw(rawAlamat, rt, rw, dusun) {
  var alamatClean = String(rawAlamat || '').replace(/\s+/g, ' ').trim();
  var dusunClean = String(dusun || '').replace(/\s+/g, ' ').trim();
  var rtClean = String(rt || '').replace(/\s+/g, ' ').trim();
  var rwClean = String(rw || '').replace(/\s+/g, ' ').trim();

  var dusunPart = '';
  if (dusunClean) {
    dusunPart = /^(dusun|dsn\.?)\b/i.test(dusunClean)
      ? ('Dusun ' + dusunClean.replace(/^(dusun|dsn\.?)\s*/i, '').trim())
      : ('Dusun ' + dusunClean);
  }
  var rtPart = '';
  if (rtClean && rtClean !== '-') {
    rtPart = /^rt\b/i.test(rtClean) ? ('RT ' + rtClean.replace(/^rt\s*/i, '').trim()) : ('RT ' + rtClean);
  }
  var rwPart = '';
  if (rwClean && rwClean !== '-') {
    rwPart = /^rw\b/i.test(rwClean) ? ('RW ' + rwClean.replace(/^rw\s*/i, '').trim()) : ('RW ' + rwClean);
  }

  var wilayahStr = [dusunPart, rtPart, rwPart].filter(Boolean).join(' ');
  if (!alamatClean) return wilayahStr;
  if (!wilayahStr) return alamatClean;

  var normAlamat = normalizeAlamatCmp_(alamatClean);
  var normWilayah = normalizeAlamatCmp_(wilayahStr);
  if (normAlamat === normWilayah) return wilayahStr;
  if (normAlamat.indexOf(normWilayah) !== -1) return alamatClean;
  return alamatClean + ', ' + wilayahStr;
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
