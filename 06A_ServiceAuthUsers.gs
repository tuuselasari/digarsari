/**
 * ============================================================================
 * DIGARSARI BACKEND - AUTH ENDPOINTS & USER MANAGEMENT
 * File: 06A_ServiceAuthUsers.gs
 * ============================================================================
 */

function restoreLoginSession(token) {
  if (!token) return enrichApiResponse({ success: false, code: 'AUTH_UNAUTHORIZED', message: 'Token tidak ditemukan' }, { includeRevision: false });
  try {
    var user = validateSessionToken(token);
    if (user) {
      return enrichApiResponse({ success: true, user: user });
    }
    return enrichApiResponse({ success: false, code: 'AUTH_UNAUTHORIZED', message: 'Sesi telah kadaluarsa' }, { includeRevision: false });
  } catch (err) {
    return enrichApiResponse({ success: false, message: 'Gagal memulihkan sesi: ' + err.message }, { includeRevision: false });
  }
}

function revokeLoginSession(token) {
  if (!token) return enrichApiResponse({ success: true }, { includeRevision: false });
  try {
    CacheService.getScriptCache().remove('SESSION_' + String(token).trim());
    return enrichApiResponse({ success: true }, { includeRevision: false });
  } catch (err) {
    return enrichApiResponse({ success: false, message: err.message }, { includeRevision: false });
  }
}

function authenticateGoogleUser() {
  try {
    var email = Session.getActiveUser().getEmail();
    if (!email) {
      return enrichApiResponse({
        success: false,
        message: 'Email Google tidak terdeteksi otomatis pada mode akses publik. Silakan gunakan Username & Password.'
      }, { includeRevision: false });
    }

    var ss = getSpreadsheet(true);
    var data = getSheetValuesCached(ss, 'USERS');
    if (!data || data.length === 0) return enrichApiResponse({ success: false, message: 'Tabel USERS tidak ditemukan di database.' }, { includeRevision: false });

    var actualHeaders = data[0] || getSchemaHeaders('USERS');
    var uCols = resolveSheetColumnMap0('USERS', actualHeaders);

    for (var i = 1; i < data.length; i++) {
      var dbEmail = String(data[i][uCols.EMAIL] || '').trim().toLowerCase();
      if (dbEmail === email.toLowerCase()) {
        var status = String(data[i][uCols.STATUS] || 'AKTIF').toUpperCase();
        if (status !== 'AKTIF') {
          return enrichApiResponse({ success: false, message: 'Akun Google (' + email + ') ini telah dinonaktifkan.' }, { includeRevision: false });
        }

        try {
          var sheet = ss.getSheetByName('USERS');
          var lastLoginCol1 = getColIndex1('USERS', 'LAST_LOGIN', actualHeaders);
          if (sheet && lastLoginCol1 > 0) sheet.getRange(i + 1, lastLoginCol1).setValue(new Date());
          invalidateSheetCache('USERS');
        } catch (e) { }

        var userObj = {
          id: String(data[i][uCols.ID]),
          name: String(data[i][uCols.NAMA]),
          username: String(data[i][uCols.USERNAME]),
          email: dbEmail,
          role: String(data[i][uCols.ROLE] || 'STAF').toUpperCase()
        };

        var token = 'TK_' + Utilities.getUuid();
        storeUserSession_(token, userObj, getUserSessionVersion_(userObj.id));

        logActivity(userObj.username, userObj.name, 'LOGIN_GOOGLE', 'USERS', userObj.id, 'Login sukses dengan akun Google (' + email + ')');
        return enrichApiResponse({ success: true, user: userObj, sessionToken: token, message: 'Login Google Berhasil! Mengalihkan...' });
      }
    }
    return enrichApiResponse({ success: false, message: 'Email Google (' + email + ') belum terdaftar di tabel USERS. Silakan hubungi Administrator.' }, { includeRevision: false });
  } catch (err) {
    return enrichApiResponse({ success: false, message: 'Kesalahan SSO Google: ' + err.message }, { includeRevision: false });
  }
}

function authenticateUserPass(username, password) {
  try {
    var cleanUsername = String(username || '').trim();
    if (!cleanUsername || !password) {
      return enrichApiResponse({ success: false, message: 'Username dan password wajib diisi.' }, { includeRevision: false });
    }

    var rateKey = cleanUsername.toLowerCase();
    var limitCheck = checkLoginRateLimit_(rateKey);
    if (limitCheck.blocked) {
      return enrichApiResponse({ success: false, message: limitCheck.message }, { includeRevision: false });
    }

    var ss = getSpreadsheet(true);
    var data = getSheetValuesCached(ss, 'USERS');
    if (!data || data.length === 0) return enrichApiResponse({ success: false, message: 'Tabel USERS tidak ditemukan.' }, { includeRevision: false });

    var actualHeaders = data[0] || getSchemaHeaders('USERS');
    var uCols = resolveSheetColumnMap0('USERS', actualHeaders);

    for (var i = 1; i < data.length; i++) {
      var dbUser = String(data[i][uCols.USERNAME] || '').trim();
      var dbPass = String(data[i][uCols.PASSWORD_HASH] || '').trim();
      if (dbUser === cleanUsername) {
        var check = verifyPasswordHash(password, dbPass);
        if (check.valid) {
          var status = String(data[i][uCols.STATUS] || 'AKTIF').toUpperCase();
          if (status !== 'AKTIF') {
            return enrichApiResponse({ success: false, message: 'Akun ini telah dinonaktifkan.' }, { includeRevision: false });
          }

          try {
            var sheet = ss.getSheetByName('USERS');
            if (sheet) {
              if (check.needsUpgrade) {
                var passCol1 = getColIndex1('USERS', 'PASSWORD_HASH', actualHeaders);
                if (passCol1 > 0) sheet.getRange(i + 1, passCol1).setValue(computeSaltedPasswordHash(password));
              }
              var lastLoginCol1 = getColIndex1('USERS', 'LAST_LOGIN', actualHeaders);
              if (lastLoginCol1 > 0) sheet.getRange(i + 1, lastLoginCol1).setValue(new Date());
            }
            invalidateSheetCache('USERS');
          } catch (e) { }

          clearLoginRateLimit_(rateKey);

          var userObj = {
            id: String(data[i][uCols.ID]),
            name: String(data[i][uCols.NAMA]),
            username: dbUser,
            email: String(data[i][uCols.EMAIL] || ''),
            role: String(data[i][uCols.ROLE] || 'STAF').toUpperCase()
          };

          var token = 'TK_' + Utilities.getUuid();
          storeUserSession_(token, userObj, getUserSessionVersion_(userObj.id));

          logActivity(userObj.username, userObj.name, 'LOGIN_PASS', 'USERS', userObj.id, 'Login sukses dengan username & password');
          return enrichApiResponse({ success: true, user: userObj, sessionToken: token, message: 'Login Berhasil! Mengalihkan...' });
        }
      }
    }

    var failCount = recordFailedLoginAttempt_(rateKey);
    if (failCount >= DIGARSARI_CONFIG.MAX_LOGIN_ATTEMPTS) {
      logActivity(cleanUsername, cleanUsername, 'LOGIN_LOCKED', 'USERS', '', 'Akun dikunci sementara 5 menit setelah ' + failCount + 'x gagal login');
      return enrichApiResponse({ success: false, message: 'Terlalu banyak percobaan login gagal. Akun dikunci sementara selama 5 menit demi keamanan.' }, { includeRevision: false });
    }

    return enrichApiResponse({ success: false, message: 'Username atau password salah.' }, { includeRevision: false });
  } catch (err) {
    return enrichApiResponse({ success: false, message: 'Kesalahan Autentikasi: ' + err.message }, { includeRevision: false });
  }
}

function updateMyProfileBackend(payload, currentUser, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  return executeIdempotentMutation(payload, actor, 'PROFILE', function () {
    invalidateSheetCache('USERS');
    var sheet = getSpreadsheet().getSheetByName('USERS');
    if (!sheet) return { success: false, message: 'Tabel USERS tidak ditemukan.' };
    var data = sheet.getDataRange().getValues();
    var actualHeaders = data[0] || getSchemaHeaders('USERS');
    var uCols = resolveSheetColumnMap0('USERS', actualHeaders);

    var newName = sanitizeSheetText((payload && payload.name) || '', 150);
    var newEmail = sanitizeSheetText((payload && payload.email) || '', 150);
    var newPass = String((payload && payload.password) || '').trim();
    if (!newName) return { success: false, message: 'Nama lengkap wajib diisi.' };

    for (var i = 1; i < data.length; i++) {
      if (String(data[i][uCols.ID]) === String(actor.id)) {
        var existingRow = data[i];
        var nextPasswordHash = existingRow[uCols.PASSWORD_HASH];
        if (newPass !== '') {
          if (newPass.length < 6) {
            return { success: false, message: 'Password baru minimal 6 karakter.' };
          }
          nextPasswordHash = computeSaltedPasswordHash(newPass);
        }

        var updatedProfileRow = buildSchemaRow('USERS', {
          USER_ID: existingRow[uCols.ID],
          ID: existingRow[uCols.ID],
          NAMA_PENGGUNA: newName,
          NAMA: newName,
          USERNAME: existingRow[uCols.USERNAME],
          EMAIL_GOOGLE: newEmail,
          EMAIL: newEmail,
          PASSWORD_HASH: nextPasswordHash,
          ROLE: existingRow[uCols.ROLE],
          STATUS: existingRow[uCols.STATUS],
          TERAKHIR_LOGIN: existingRow[uCols.LAST_LOGIN],
          LAST_LOGIN: existingRow[uCols.LAST_LOGIN]
        }, existingRow, actualHeaders);
        sheet.getRange(i + 1, 1, 1, updatedProfileRow.length).setValues([updatedProfileRow]);

        var updatedUser = {
          id: actor.id,
          name: newName,
          username: actor.username,
          email: newEmail,
          role: actor.role
        };

        var activeToken = String(sessionToken).trim();
        var sessionVer = getUserSessionVersion_(actor.id);
        try {
          var cache = CacheService.getScriptCache();
          if (newPass !== '') {
            cache.remove('SESSION_' + activeToken);
            activeToken = 'TK_' + Utilities.getUuid();
            sessionVer = bumpUserSessionVersion_(actor.id);
          }
          storeUserSession_(activeToken, updatedUser, sessionVer);
        } catch (cacheErr) { }

        logActivity(actor.username, newName, 'UPDATE_PROFILE', 'USERS', actor.id, 'Memperbarui profil mandiri');
        return {
          success: true,
          message: 'Profil Anda berhasil diperbarui!',
          user: updatedUser,
          sessionToken: activeToken
        };
      }
    }
    return { success: false, message: 'Data user tidak ditemukan di database.' };
  });
}

function getUsersBackend(currentUser, sessionToken) {
  try {
    requireAuth(sessionToken, ['ADMIN']);

    var ss = getSpreadsheet();
    var data = getSheetValuesCached(ss, 'USERS');
    if (!data || data.length === 0) return enrichApiResponse({ success: false, message: 'Tabel USERS tidak ditemukan.' });

    var uCols = resolveSheetColumnMap0('USERS', data[0]);
    var users = [];
    for (var i = 1; i < data.length; i++) {
      if (data[i][uCols.ID] || data[i][uCols.NAMA] || data[i][uCols.USERNAME]) {
        users.push({
          id: String(data[i][uCols.ID] || i),
          name: String(data[i][uCols.NAMA] || '-'),
          username: String(data[i][uCols.USERNAME] || '-'),
          email: String(data[i][uCols.EMAIL] || '-'),
          role: String(data[i][uCols.ROLE] || 'STAF').toUpperCase(),
          status: String(data[i][uCols.STATUS] || 'AKTIF').toUpperCase(),
          last_login: data[i][uCols.LAST_LOGIN] ? formatDateSafe(data[i][uCols.LAST_LOGIN]) : '-'
        });
      }
    }
    return enrichApiResponse({ success: true, users: users });
  } catch (err) {
    return enrichApiResponse({ success: false, message: err.message });
  }
}

function saveOrUpdateUserBackend(payload, currentUser, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken, ['ADMIN']);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  return executeIdempotentMutation(payload, actor, 'USER', function () {
    invalidateSheetCache('USERS');
    var sheet = getSpreadsheet().getSheetByName('USERS');
    if (!sheet) return { success: false, message: 'Tabel USERS tidak ditemukan.' };
    var data = sheet.getDataRange().getValues();
    var actualHeaders = data[0] || getSchemaHeaders('USERS');
    var uCols = resolveSheetColumnMap0('USERS', actualHeaders);

    var nameVal = sanitizeSheetText((payload && payload.name) || '', 150);
    var usernameVal = sanitizeSheetText((payload && payload.username) || '', 100);
    var emailVal = sanitizeSheetText((payload && payload.email) || '', 150);
    var passwordVal = String((payload && payload.password) || '').trim();
    if (!nameVal || !usernameVal) {
      return { success: false, message: 'Nama lengkap dan username wajib diisi.' };
    }

    var validRoles = ['ADMIN', 'SEKDES', 'KADES', 'KAUR', 'KASI', 'STAF', 'KADUS'];
    var roleVal = String((payload && payload.role) || 'STAF').toUpperCase();
    if (validRoles.indexOf(roleVal) === -1) roleVal = 'STAF';

    for (var c = 1; c < data.length; c++) {
      var existingId = String(data[c][uCols.ID]);
      var existingUsername = String(data[c][uCols.USERNAME] || '').trim().toLowerCase();
      if (existingUsername === usernameVal.toLowerCase() && existingId !== String((payload && payload.id) || '')) {
        return { success: false, message: "Username '" + usernameVal + "' sudah digunakan oleh pengguna lain." };
      }
    }

    if (payload && payload.id) {
      for (var i = 1; i < data.length; i++) {
        if (String(data[i][uCols.ID]) === String(payload.id)) {
          var existingRow = data[i];
          if (passwordVal !== '' && passwordVal.length < 6) {
            return { success: false, message: 'Password baru minimal 6 karakter.' };
          }
          var nextStatus = payload.status
            ? (String(payload.status).trim().toUpperCase() === 'NONAKTIF' ? 'NONAKTIF' : 'AKTIF')
            : (existingRow[uCols.STATUS] || 'AKTIF');

          var updatedUserRow = buildSchemaRow('USERS', {
            USER_ID: existingRow[uCols.ID],
            ID: existingRow[uCols.ID],
            NAMA_PENGGUNA: nameVal,
            NAMA: nameVal,
            USERNAME: usernameVal,
            EMAIL_GOOGLE: emailVal,
            EMAIL: emailVal,
            PASSWORD_HASH: passwordVal !== '' ? computeSaltedPasswordHash(passwordVal) : existingRow[uCols.PASSWORD_HASH],
            ROLE: roleVal,
            STATUS: nextStatus,
            TERAKHIR_LOGIN: existingRow[uCols.LAST_LOGIN] || '',
            LAST_LOGIN: existingRow[uCols.LAST_LOGIN] || ''
          }, existingRow, actualHeaders);
          sheet.getRange(i + 1, 1, 1, updatedUserRow.length).setValues([updatedUserRow]);

          bumpUserSessionVersion_(payload.id);

          logActivity(actor.username, actor.name, 'UPDATE_USER', 'USERS', payload.id, 'Memperbarui akun ' + usernameVal + ' (Role: ' + roleVal + ')');
          return { success: true, message: 'Pengguna berhasil diperbarui!' };
        }
      }
      return { success: false, message: 'Data pengguna tidak ditemukan (kemungkinan telah dihapus oleh Admin lain).' };
    }

    if (passwordVal.length < 6) {
      return { success: false, message: 'Password wajib diisi minimal 6 karakter untuk pembuatan akun pengguna baru.' };
    }

    var newId = Utilities.getUuid();
    sheet.appendRow(buildSchemaRow('USERS', {
      USER_ID: newId,
      ID: newId,
      NAMA_PENGGUNA: nameVal,
      NAMA: nameVal,
      USERNAME: usernameVal,
      EMAIL_GOOGLE: emailVal,
      EMAIL: emailVal,
      PASSWORD_HASH: computeSaltedPasswordHash(passwordVal),
      ROLE: roleVal,
      STATUS: 'AKTIF',
      TERAKHIR_LOGIN: '',
      LAST_LOGIN: ''
    }, [], actualHeaders));

    logActivity(actor.username, actor.name, 'ADD_USER', 'USERS', newId, 'Menambahkan akun ' + usernameVal + ' (Role: ' + roleVal + ')');
    return { success: true, message: 'Pengguna baru berhasil ditambahkan!' };
  });
}

/* ------------------------------------------------------------------------- */
/* 4. PENGATURAN SISTEM: CONFIG DESA & MASTER KLASIFIKASI / TEMPLATE SURAT   */
/* ------------------------------------------------------------------------- */

/**
 * Menyimpan perubahan konfigurasi sistem (sheet CONFIG) secara massal.
 */
function saveSystemConfigBackend(payload, sessionToken) {
  try {
    var actor = requireAuth(sessionToken, ['ADMIN']);
    var p = (payload && typeof payload === 'object') ? payload : {};
    var configMap = (p.config && typeof p.config === 'object') ? p.config : p;

    var allowedKeys = [
      'KABUPATEN', 'KECAMATAN', 'DESA', 'KODE_DESA', 'ALAMAT', 'KONTAK', 'LOGO_URL',
      'NAMA_KADES', 'NIP_KADES', 'NAMA_SEKDES', 'NIP_SEKDES', 'NAMA_KAUR_TUU',
      'KODE_POS', 'EMAIL_DESA', 'WEBSITE_DESA', 'DRIVE_SHARING_MODE'
    ];

    return executeWithScriptLock(function () {
      var ss = getSpreadsheet(false);
      var sheet = ss.getSheetByName('CONFIG');
      if (!sheet) {
        sheet = ss.insertSheet('CONFIG');
        sheet.getRange(1, 1, 1, 3).setValues([['KEY', 'VALUE', 'KETERANGAN']]);
      }

      var lastRow = sheet.getLastRow();
      var values = lastRow >= 1 ? sheet.getRange(1, 1, lastRow, Math.max(sheet.getLastColumn(), 2)).getValues() : [['KEY', 'VALUE']];
      var keyToRowIdx = {};
      for (var r = 1; r < values.length; r++) {
        var k = String(values[r][0] || '').trim().toUpperCase();
        if (k) keyToRowIdx[k] = r + 1;
      }

      var updatedKeys = [];
      for (var i = 0; i < allowedKeys.length; i++) {
        var key = allowedKeys[i];
        if (configMap[key] === undefined) continue;
        var cleanVal = sanitizeSheetText(String(configMap[key] || ''), 500);
        if (keyToRowIdx[key]) {
          sheet.getRange(keyToRowIdx[key], 2).setValue(cleanVal);
        } else {
          sheet.appendRow([key, cleanVal]);
        }
        updatedKeys.push(key);
      }

      if (typeof invalidateSheetCache === 'function') invalidateSheetCache('CONFIG');
      if (typeof bumpDatabaseRevision === 'function') bumpDatabaseRevision();

      logActivity(
        actor.username,
        actor.name,
        'UPDATE_CONFIG',
        'CONFIG',
        'SYSTEM_CONFIG',
        'Memperbarui pengaturan sistem: ' + updatedKeys.join(', ')
      );

      var freshData = sheet.getDataRange().getValues();
      var latestConfig = {};
      for (var j = 1; j < freshData.length; j++) {
        var fk = String(freshData[j][0] || '').trim().toUpperCase();
        if (fk) latestConfig[fk] = String(freshData[j][1] || '').trim();
      }

      return enrichApiResponse({
        success: true,
        message: 'Konfigurasi sistem berhasil disimpan!',
        config: latestConfig
      });
    });
  } catch (err) {
    return enrichApiResponse({
      success: false,
      message: err && err.message ? err.message : 'Gagal menyimpan konfigurasi sistem.'
    }, { includeRevision: false });
  }
}

/**
 * Mengambil seluruh daftar klasifikasi & template surat (aktif maupun nonaktif).
 */
function listAllTemplatesAdminBackend(payload, sessionToken) {
  try {
    requireAuth(sessionToken, ['ADMIN']);
    var data = getSheetValuesCached(null, 'TEMPLATE_SURAT');
    if (!data || data.length === 0) {
      var ss = getSpreadsheet(false);
      if (!ss.getSheetByName('TEMPLATE_SURAT') && typeof ensureSheetsExist === 'function') {
        ensureSheetsExist(ss);
      }
      data = getSheetValuesCached(ss, 'TEMPLATE_SURAT', { bypassCache: true });
    }
    var headers = (data && data.length > 0) ? data[0] : getSchemaHeaders('TEMPLATE_SURAT');
    var cols = resolveSheetColumnMap0('TEMPLATE_SURAT', headers);
    var list = [];

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      var kode = String(row[cols.KODE_JENIS] || '').trim();
      if (!kode) continue;
      list.push({
        id: String(row[cols.ID] || '').trim(),
        kode_jenis: kode,
        nama_template: String(row[cols.NAMA_TEMPLATE] || '').trim(),
        kategori_modul: String(row[cols.KATEGORI_MODUL] || 'SURAT_KETERANGAN').trim(),
        kode_klasifikasi: String(row[cols.KODE_KLASIFIKASI] || '').trim(),
        dasar_hukum: String(row[cols.DASAR_HUKUM] || '').trim(),
        nomor_regulasi: String(row[cols.NOMOR_REGULASI] || '').trim(),
        tahun_regulasi: String(row[cols.TAHUN_REGULASI] || '').trim(),
        pasal_lampiran: String(row[cols.PASAL_LAMPIRAN] || '').trim(),
        versi: String(row[cols.VERSI] || '1.0').trim(),
        status_template: String(row[cols.STATUS_TEMPLATE] || 'AKTIF').trim().toUpperCase(),
        verifikasi_regulasi: String(row[cols.VERIFIKASI_REGULASI] || 'OPERASIONAL_DESA').trim(),
        schema_field_json: String(row[cols.SCHEMA_FIELD_JSON] || '[]').trim(),
        body_template_html: String(row[cols.BODY_TEMPLATE_HTML] || '').trim(),
        ukuran_kertas: String(row[cols.UKURAN_KERTAS] || 'A4').trim(),
        orientasi: String(row[cols.ORIENTASI] || 'PORTRAIT').trim()
      });
    }

    return enrichApiResponse({
      success: true,
      list: list
    }, { includeRevision: false });
  } catch (err) {
    return enrichApiResponse({
      success: false,
      message: err && err.message ? err.message : 'Gagal memuat daftar klasifikasi & template.'
    }, { includeRevision: false });
  }
}

/**
 * Menambah atau memperbarui kode klasifikasi & template surat pada sheet TEMPLATE_SURAT.
 */
function saveTemplateKlasifikasiBackend(payload, sessionToken) {
  try {
    var actor = requireAuth(sessionToken, ['ADMIN']);
    var p = (payload && typeof payload === 'object') ? payload : {};

    var kodeJenis = sanitizeSheetText(p.kode_jenis, 60).toUpperCase().replace(/\s+/g, '_');
    var namaTemplate = sanitizeSheetText(p.nama_template, 200);
    var kodeKlasifikasi = sanitizeSheetText(p.kode_klasifikasi, 40);

    if (!kodeJenis || !namaTemplate || !kodeKlasifikasi) {
      return enrichApiResponse({
        success: false,
        code: 'VALIDATION_ERROR',
        message: 'Kode Jenis, Nama Jenis Surat, dan Kode Klasifikasi wajib diisi.'
      }, { includeRevision: false });
    }

    return executeWithScriptLock(function () {
      var ss = getSpreadsheet(false);
      var sheet = ss.getSheetByName('TEMPLATE_SURAT');
      if (!sheet) {
        if (typeof ensureSheetsExist === 'function') ensureSheetsExist(ss);
        sheet = ss.getSheetByName('TEMPLATE_SURAT');
      }

      var data = sheet.getDataRange().getValues();
      var headers = data[0] || getSchemaHeaders('TEMPLATE_SURAT');
      var cols = resolveSheetColumnMap0('TEMPLATE_SURAT', headers);
      var now = new Date();

      var schemaJsonStr = '[]';
      if (Array.isArray(p.schema_fields)) {
        schemaJsonStr = JSON.stringify(p.schema_fields);
      } else if (typeof p.schema_field_json === 'string' && p.schema_field_json.trim()) {
        try {
          JSON.parse(p.schema_field_json);
          schemaJsonStr = p.schema_field_json.trim();
        } catch (e) {
          return { success: false, message: 'Format JSON Field Tambahan tidak valid.' };
        }
      }

      var kategoriModul = sanitizeSheetText(p.kategori_modul || 'SURAT_KETERANGAN', 50).toUpperCase();
      var statusTpl = sanitizeSheetText(p.status_template || 'AKTIF', 30).toUpperCase();
      if (['AKTIF', 'NONAKTIF'].indexOf(statusTpl) === -1) statusTpl = 'AKTIF';

      var rowPayload = {
        KODE_JENIS: kodeJenis,
        NAMA_TEMPLATE: namaTemplate,
        KATEGORI_MODUL: kategoriModul,
        KODE_KLASIFIKASI: kodeKlasifikasi,
        DASAR_HUKUM: sanitizeSheetText(p.dasar_hukum || 'Permendagri Nomor 47 Tahun 2016', 400),
        NOMOR_REGULASI: sanitizeSheetText(p.nomor_regulasi || 'Permendagri 47/2016', 150),
        TAHUN_REGULASI: sanitizeSheetText(p.tahun_regulasi || String(new Date().getFullYear()), 10),
        PASAL_LAMPIRAN: sanitizeSheetText(p.pasal_lampiran || '', 200),
        VERSI: sanitizeSheetText(p.versi || '1.0', 20),
        STATUS_TEMPLATE: statusTpl,
        VERIFIKASI_REGULASI: sanitizeSheetText(p.verifikasi_regulasi || 'OPERASIONAL_DESA', 50),
        SCHEMA_FIELD_JSON: schemaJsonStr,
        BODY_TEMPLATE_HTML: (typeof sanitizeTemplateHtmlServer_ === 'function')
          ? sanitizeTemplateHtmlServer_(p.body_template_html)
          : String(p.body_template_html || '').trim(),
        UKURAN_KERTAS: sanitizeSheetText(p.ukuran_kertas || 'A4', 20).toUpperCase(),
        ORIENTASI: sanitizeSheetText(p.orientasi || 'PORTRAIT', 20).toUpperCase(),
        UPDATED_AT: now
      };

      if (p.id) {
        for (var i = 1; i < data.length; i++) {
          if (String(data[i][cols.ID] || '').trim() === String(p.id).trim()) {
            rowPayload.ID = data[i][cols.ID];
            rowPayload.TGL_MULAI_BERLAKU = data[i][cols.TGL_MULAI_BERLAKU] || formatDateYMD(now);
            rowPayload.CREATED_AT = data[i][cols.CREATED_AT] || now;
            var updatedRow = buildSchemaRow('TEMPLATE_SURAT', rowPayload, data[i], headers);
            sheet.getRange(i + 1, 1, 1, updatedRow.length).setValues([updatedRow]);

            if (typeof invalidateSheetCache === 'function') invalidateSheetCache('TEMPLATE_SURAT');
            if (typeof bumpDatabaseRevision === 'function') bumpDatabaseRevision();

            logActivity(actor.username, actor.name, 'UPDATE_KLASIFIKASI', 'TEMPLATE_SURAT', rowPayload.ID,
              'Memperbarui klasifikasi ' + kodeKlasifikasi + ' (' + namaTemplate + ')');

            return enrichApiResponse({
              success: true,
              message: 'Klasifikasi & template surat berhasil diperbarui!'
            });
          }
        }
        return enrichApiResponse({ success: false, message: 'Data template tidak ditemukan.' }, { includeRevision: false });
      }

      for (var d = 1; d < data.length; d++) {
        if (String(data[d][cols.KODE_JENIS] || '').trim().toUpperCase() === kodeJenis) {
          return enrichApiResponse({
            success: false,
            code: 'DUPLICATE_ENTRY',
            message: 'Kode Jenis "' + kodeJenis + '" sudah terdaftar. Gunakan kode lain atau edit template yang sudah ada.'
          }, { includeRevision: false });
        }
      }

      var newId = 'TPL-' + kodeJenis + '-' + Utilities.getUuid().substring(0, 4).toUpperCase();
      rowPayload.ID = newId;
      rowPayload.TGL_MULAI_BERLAKU = formatDateYMD(now);
      rowPayload.CREATED_AT = now;

      var newRow = buildSchemaRow('TEMPLATE_SURAT', rowPayload, [], headers);
      sheet.appendRow(newRow);

      if (typeof invalidateSheetCache === 'function') invalidateSheetCache('TEMPLATE_SURAT');
      if (typeof bumpDatabaseRevision === 'function') bumpDatabaseRevision();

      logActivity(actor.username, actor.name, 'ADD_KLASIFIKASI', 'TEMPLATE_SURAT', newId,
        'Menambah klasifikasi baru ' + kodeKlasifikasi + ' (' + namaTemplate + ')');

      return enrichApiResponse({
        success: true,
        message: 'Klasifikasi & template baru berhasil ditambahkan!'
      });
    });
  } catch (err) {
    return enrichApiResponse({
      success: false,
      message: err && err.message ? err.message : 'Gagal menyimpan klasifikasi surat.'
    }, { includeRevision: false });
  }
}
