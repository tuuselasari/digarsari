/* ------------------------------------------------------------------------- */
/* 1. MAPPER BARIS TERPUSAT (HEADER-AWARE & ALIAS-AWARE)                     */
/* ------------------------------------------------------------------------- */

function resolvePersuratanTimestampVal_(row, cols) {
  if (!row || !cols) return '';
  if (cols.UPDATED_AT !== undefined && row[cols.UPDATED_AT]) {
    return row[cols.UPDATED_AT];
  }
  return cols.CREATED_AT !== undefined ? row[cols.CREATED_AT] : '';
}

function ensurePersuratanUpdatedAtHeader_(sheet, sheetName, actualHeaders, cols) {
  if (!sheet || !cols || cols.UPDATED_AT !== undefined) return cols;
  var nextCol = (actualHeaders ? actualHeaders.length : sheet.getLastColumn()) + 1;
  sheet.getRange(1, nextCol).setValue('UPDATED_AT');
  if (Array.isArray(actualHeaders)) actualHeaders.push('UPDATED_AT');
  invalidateSheetCache(sheetName);
  return resolveSheetColumnMap0(sheetName, actualHeaders);
}

function mapSuratMasukRecord_(row, rowIndex, mIdx) {
  var cols = mIdx || getSchemaColumnMap0('SURAT_MASUK');
  var ym = parseYearMonth(row[cols.TGL_TERIMA]);
  var metaObj = parseJsonSafe(row[cols.METADATA_JSON], {});
  var noSurat = cleanDisplayCellText_(row[cols.NO_SURAT], '-');
  var kodeKlas = extractKodeKlasifikasiFromDoc_(
    metaObj,
    noSurat,
    cols.KODE_KLASIFIKASI !== undefined ? row[cols.KODE_KLASIFIKASI] : ''
  );
  var stampVal = resolvePersuratanTimestampVal_(row, cols);

  return {
    id: String(row[cols.ID] || ('SM-' + rowIndex)).trim(),
    type: 'MASUK',
    no_urut: cleanDisplayCellText_(row[cols.NO_URUT], String(rowIndex)),
    tahun: String(ym.year || ''),
    kategori: cleanDisplayCellText_(row[cols.KATEGORI], 'BIASA'),
    kode_klasifikasi: kodeKlas,
    tgl_utama: formatDateYMD(row[cols.TGL_TERIMA]),
    no_surat: noSurat,
    tgl_surat: formatDateYMD(row[cols.TGL_SURAT]),
    pihak: cleanDisplayCellText_(row[cols.PENGIRIM], '-'),
    ringkasan: cleanDisplayCellText_(row[cols.RINGKASAN], '-'),
    ket: cleanDisplayCellText_(row[cols.KETERANGAN], ''),
    metadata: metaObj,
    file_id: String(row[cols.FILE_ID] || '').trim(),
    file_url: String(row[cols.FILE_URL] || '').trim(),
    pengunggah: cleanDisplayCellText_(row[cols.PENGUNGGAH], ''),
    created_at: row[cols.CREATED_AT] ? formatDateYMD(row[cols.CREATED_AT]) : formatDateYMD(row[cols.TGL_TERIMA]),
    updated_stamp: stampVal ? formatDateSafe(stampVal) : '',
    _monthNum: ym.month || 0
  };
}

function mapSuratKeluarRecord_(row, rowIndex, kIdx) {
  var cols = kIdx || getSchemaColumnMap0('SURAT_KELUAR');
  var ym = parseYearMonth(row[cols.TGL_KIRIM]);
  var metaObj = parseJsonSafe(row[cols.METADATA_JSON], {});
  var noSurat = cleanDisplayCellText_(row[cols.NO_SURAT], '-');
  var kodeKlas = extractKodeKlasifikasiFromDoc_(
    metaObj,
    noSurat,
    cols.KODE_KLASIFIKASI !== undefined ? row[cols.KODE_KLASIFIKASI] : ''
  );
  var sifatRaw = String(metaObj.sifat_surat || metaObj.sifatSurat || '').trim().toUpperCase();
  if (!sifatRaw && noSurat.indexOf('/') !== -1) {
    var firstSeg = noSurat.split('/')[0].trim().toUpperCase();
    if (['B', 'T', 'R', 'SR'].indexOf(firstSeg) !== -1) sifatRaw = firstSeg;
  }
  var stampVal = resolvePersuratanTimestampVal_(row, cols);

  return {
    id: String(row[cols.ID] || ('SK-' + rowIndex)).trim(),
    type: 'KELUAR',
    no_urut: cleanDisplayCellText_(row[cols.NO_URUT], String(rowIndex)),
    tahun: String(ym.year || ''),
    kategori: cleanDisplayCellText_(row[cols.KATEGORI], 'BIASA'),
    kode_klasifikasi: kodeKlas,
    sifat_surat: sifatRaw || 'B',
    tgl_utama: formatDateYMD(row[cols.TGL_KIRIM]),
    no_surat: noSurat,
    tgl_surat: formatDateYMD(row[cols.TGL_SURAT]),
    pihak: cleanDisplayCellText_(row[cols.TUJUAN], '-'),
    ringkasan: cleanDisplayCellText_(row[cols.RINGKASAN], '-'),
    ket: cleanDisplayCellText_(row[cols.KETERANGAN], ''),
    metadata: metaObj,
    file_id: String(row[cols.FILE_ID] || '').trim(),
    file_url: String(row[cols.FILE_URL] || '').trim(),
    pengunggah: cleanDisplayCellText_(row[cols.PENGUNGGAH], ''),
    created_at: row[cols.CREATED_AT] ? formatDateYMD(row[cols.CREATED_AT]) : formatDateYMD(row[cols.TGL_KIRIM]),
    updated_stamp: stampVal ? formatDateSafe(stampVal) : '',
    _monthNum: ym.month || 0
  };
}

function mapBeritaAcaraRecord_(row, rowIndex, bIdx) {
  var cols = bIdx || getSchemaColumnMap0('BERITA_ACARA');
  var rawDate = row[cols.TGL_BA] || row[cols.CREATED_AT] || new Date();
  var ym = parseYearMonth(rawDate);
  var idRaw = String(row[cols.ID] || '').trim();
  var metaObj = parseJsonSafe(row[cols.METADATA_JSON], {});
  var noBa = cleanDisplayCellText_(row[cols.NO_BA], '-');
  var kodeKlas = extractKodeKlasifikasiFromDoc_(
    metaObj,
    noBa,
    cols.KODE_KLASIFIKASI !== undefined ? row[cols.KODE_KLASIFIKASI] : ''
  );
  var stampVal = resolvePersuratanTimestampVal_(row, cols);

  return {
    id: idRaw || ('BA-ROW-' + (rowIndex + 1)),
    type: 'BERITA_ACARA',
    no_urut: cleanDisplayCellText_(row[cols.NO_URUT], String(rowIndex)),
    tahun: String(ym.year || ''),
    kategori: cleanDisplayCellText_(row[cols.KATEGORI], 'BERITA_ACARA'),
    kode_klasifikasi: kodeKlas,
    tgl_utama: formatDateYMD(row[cols.TGL_BA]),
    no_surat: noBa,
    tgl_surat: formatDateYMD(row[cols.TGL_BA]),
    pihak: '-',
    ringkasan: cleanDisplayCellText_(row[cols.RINGKASAN], '-'),
    ket: cleanDisplayCellText_(row[cols.KETERANGAN], ''),
    metadata: metaObj,
    file_id: String(row[cols.FILE_ID] || '').trim(),
    file_url: String(row[cols.FILE_URL] || '').trim(),
    pengunggah: cleanDisplayCellText_(row[cols.PENGUNGGAH], ''),
    created_at: row[cols.CREATED_AT] ? formatDateYMD(row[cols.CREATED_AT]) : formatDateYMD(row[cols.TGL_BA]),
    updated_stamp: stampVal ? formatDateSafe(stampVal) : '',
    _monthNum: ym.month || 0
  };
}

function getFormMetadataDefault(year, tipe, sessionToken) {
  try {
    requireAuth(sessionToken);

    var ss = getSpreadsheet();
    var sheetName = 'SURAT_MASUK';
    if (tipe === 'KELUAR') sheetName = 'SURAT_KELUAR';
    else if (tipe === 'BERITA_ACARA') sheetName = 'BERITA_ACARA';

    var sheet = ss.getSheetByName(sheetName);
    var yrStr = String(year || new Date().getFullYear()).trim();
    var yrInt = parseInt(yrStr, 10);
    var lastNoSurat = 'Belum ada data';
    var highestNoUrut = -1;

    if (sheet) {
      var data = getSheetValuesCached(ss, sheetName);
      var idxMap = resolveSheetColumnMap0(sheetName, data[0]);
      var tglColKey = tipe === 'KELUAR' ? 'TGL_KIRIM' : (tipe === 'BERITA_ACARA' ? 'TGL_BA' : 'TGL_TERIMA');
      var noSuratColKey = tipe === 'BERITA_ACARA' ? 'NO_BA' : 'NO_SURAT';
      var tglIndex = idxMap[tglColKey] !== undefined ? idxMap[tglColKey] : 3;
      var noUrutIndex = idxMap.NO_URUT !== undefined ? idxMap.NO_URUT : 1;
      var noSuratIndex = idxMap[noSuratColKey] !== undefined ? idxMap[noSuratColKey] : 4;

      for (var i = 1; i < data.length; i++) {
        if (data[i][tglIndex]) {
          var ym = parseYearMonth(data[i][tglIndex]);
          if (ym.year === yrInt) {
            var regVal = String(data[i][noSuratIndex] || '').trim();
            var rawNo = String(data[i][noUrutIndex] || '').replace(/[^0-9]/g, '');
            var parsedNo = parseInt(rawNo, 10);
            if (regVal && (!isNaN(parsedNo) ? parsedNo >= highestNoUrut : highestNoUrut < 0)) {
              highestNoUrut = !isNaN(parsedNo) ? parsedNo : highestNoUrut;
              lastNoSurat = regVal;
            }
          }
        }
      }
      var nextNo = resolveSafeNextNoUrut(sheet, yrStr, tglIndex, noUrutIndex, '001');
      return enrichApiResponse({ success: true, nextNo: nextNo, lastNoSurat: lastNoSurat });
    }

    return enrichApiResponse({ success: true, nextNo: '001', lastNoSurat: lastNoSurat });
  } catch (e) {
    return enrichApiResponse({ success: false, nextNo: '001', lastNoSurat: '-', message: e.message });
  }
}

/* ------------------------------------------------------------------------- */
/* 3. CRUD DOKUMEN ARSIP (SURAT MASUK, SURAT KELUAR, BERITA ACARA)           */
/* ------------------------------------------------------------------------- */

function saveDokumenBackend(payload, currentUser, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
    assertCanMutateArchive(actor);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  if (!payload || typeof payload !== 'object') {
    return enrichApiResponse({ success: false, message: 'Payload dokumen tidak valid.' });
  }

  var tipeArsip = String(payload.tipe_arsip || 'MASUK').trim().toUpperCase();
  if (['MASUK', 'KELUAR', 'BERITA_ACARA'].indexOf(tipeArsip) === -1) {
    return enrichApiResponse({ success: false, message: 'Tipe arsip tidak valid.' });
  }

  var yr = payload.tgl_utama ? String(payload.tgl_utama).split('-')[0] : new Date().getFullYear().toString();
  var uploaded = { driveFileId: '', driveUrl: '' };
  var isNewlyUploadedDriveFile = false;

  if (payload.file_base64 && payload.file_name) {
    try {
      uploaded = uploadArchiveFileToDrive(Object.assign({}, payload, { tipe_arsip: tipeArsip }), yr);
      isNewlyUploadedDriveFile = Boolean(uploaded.driveFileId);
    } catch (valErr) {
      return enrichApiResponse({ success: false, message: valErr.message });
    }
  } else if (payload.drive_file_id || payload.file_id) {
    uploaded = resolveDriveFileLinkPayload(payload);
  }

  var driveFileId = uploaded.driveFileId;
  var driveUrl = uploaded.driveUrl;

  var safeNoUrutInput = sanitizeSheetText(payload.no_urut, 30);
  var kat = sanitizeSheetText((payload.kategori || '').trim() || (tipeArsip === 'BERITA_ACARA' ? 'BERITA_ACARA' : 'BIASA'), 60);
  var safeTglUtama = sanitizeSheetText(payload.tgl_utama, 30);
  var safeNoSurat = sanitizeSheetText(payload.no_surat, 150);
  var safeTglSurat = sanitizeSheetText(payload.tgl_surat, 30);
  var safePihak = sanitizeSheetText(payload.pihak, 250);
  var safeRingkasan = sanitizeSheetText(payload.ringkasan, 1500);
  var safeKeterangan = sanitizeSheetText(payload.keterangan, 1500);
  var expectedStamp = String(payload.expected_updated_at || '').trim();

  var incomingMeta = Object.assign({}, (payload.metadata_khusus && typeof payload.metadata_khusus === 'object') ? payload.metadata_khusus : {});
  var kodeKlasInput = String(payload.kode_klasifikasi || incomingMeta.kode_klasifikasi || '').trim().toUpperCase();
  if (!kodeKlasInput && tipeArsip !== 'MASUK') {
    kodeKlasInput = extractKodeKlasifikasiFromDoc_(incomingMeta, safeNoSurat, '');
  }
  if (kodeKlasInput) {
    incomingMeta.kode_klasifikasi = kodeKlasInput;
  }
  if (tipeArsip === 'KELUAR') {
    var sifatInput = String(payload.sifat_surat || incomingMeta.sifat_surat || '').trim().toUpperCase();
    if (!sifatInput && safeNoSurat.indexOf('/') !== -1) {
      var seg0 = safeNoSurat.split('/')[0].trim().toUpperCase();
      if (['B', 'T', 'R', 'SR'].indexOf(seg0) !== -1) sifatInput = seg0;
    }
    incomingMeta.sifat_surat = ['B', 'T', 'R', 'SR'].indexOf(sifatInput) !== -1 ? sifatInput : 'B';
  }

  var result = executeIdempotentMutation(payload, actor, 'DOKUMEN', function () {
    var ss = getSpreadsheet();
    var sheetName = 'SURAT_MASUK';
    if (tipeArsip === 'KELUAR') sheetName = 'SURAT_KELUAR';
    else if (tipeArsip === 'BERITA_ACARA') sheetName = 'BERITA_ACARA';

    invalidateSheetCache(sheetName);
    var sheet = ss.getSheetByName(sheetName);
    var username = actor.username || actor.name;

    if (tipeArsip === 'BERITA_ACARA') {
      var dataBA = sheet.getDataRange().getValues();
      var actualHeadersBA = (dataBA && dataBA.length > 0) ? dataBA[0].slice() : getSchemaHeaders('BERITA_ACARA');
      var schemaColsBA = resolveSheetColumnMap0('BERITA_ACARA', actualHeadersBA);
      schemaColsBA = ensurePersuratanUpdatedAtHeader_(sheet, 'BERITA_ACARA', actualHeadersBA, schemaColsBA);

      if (payload.id) {
        var targetRowIndex = -1;

        for (var b = 1; b < dataBA.length; b++) {
          var dbId = String(dataBA[b][schemaColsBA.ID] || '').trim();
          var fallbackId = 'BA-ROW-' + (b + 1);

          if (dbId === String(payload.id).trim() || fallbackId === String(payload.id).trim()) {
            targetRowIndex = b + 1;
            break;
          }
        }

        if (targetRowIndex !== -1) {
          var rowData = dataBA[targetRowIndex - 1];
          var pengunggahExisting = String(rowData[schemaColsBA.PENGUNGGAH] || '').trim();
          if (pengunggahExisting && !isOwnerOrPrivileged(actor, pengunggahExisting, false)) {
            return {
              success: false,
              message: 'Akses Ditolak: Hanya Admin atau penginput (' + pengunggahExisting + ') yang dapat mengubah Berita Acara ini.',
              _rollbackDrive: isNewlyUploadedDriveFile
            };
          }
          if (hasTimestampConflict(resolvePersuratanTimestampVal_(rowData, schemaColsBA), expectedStamp)) {
            return { success: false, message: 'Konflik Data: Berita Acara ini baru saja diubah oleh pengguna lain. Muat ulang data terlebih dahulu sebelum menyimpan.', _rollbackDrive: isNewlyUploadedDriveFile, _skipIdempotencyCache: true };
          }

          var validId = String(rowData[schemaColsBA.ID] || payload.id).trim();
          if (!validId || validId.indexOf('BA-ROW-') === 0) {
            validId = Utilities.getUuid();
          }

          var existingBaMeta = parseJsonSafe(rowData[schemaColsBA.METADATA_JSON], {});
          var mergedBaMeta = Object.assign({}, existingBaMeta, incomingMeta);
          var oldBaFileId = String(rowData[schemaColsBA.FILE_ID] || '').trim();
          var finalBaFileId = driveFileId || oldBaFileId;
          var finalBaFileUrl = driveFileId ? driveUrl : String(rowData[schemaColsBA.FILE_URL] || '');
          var nowBa = new Date();

          var updatedBaRow = buildSchemaRow('BERITA_ACARA', {
            ID: validId,
            NO_URUT: safeNoUrutInput || String(rowData[schemaColsBA.NO_URUT] || '').trim(),
            KATEGORI: kat,
            KODE_KLASIFIKASI: kodeKlasInput || mergedBaMeta.kode_klasifikasi || '',
            TGL_BA: safeTglUtama,
            NO_BA: safeNoSurat,
            RINGKASAN: safeRingkasan,
            KETERANGAN: safeKeterangan,
            RINCIAN: JSON.stringify(mergedBaMeta),
            METADATA_JSON: JSON.stringify(mergedBaMeta),
            DRIVE_FILE_ID: finalBaFileId,
            FILE_ID: finalBaFileId,
            DRIVE_URL: finalBaFileUrl,
            FILE_URL: finalBaFileUrl,
            PENGUNGGAH: rowData[schemaColsBA.PENGUNGGAH] || username,
            CREATED_AT: rowData[schemaColsBA.CREATED_AT] || nowBa,
            UPDATED_AT: nowBa
          }, rowData, actualHeadersBA);
          sheet.getRange(targetRowIndex, 1, 1, updatedBaRow.length).setValues([updatedBaRow]);

          if (isNewlyUploadedDriveFile && oldBaFileId && oldBaFileId !== driveFileId) {
            safeTrashDriveFile(oldBaFileId);
          }

          logActivity(username, actor.name, 'UPDATE_DOKUMEN', 'BERITA_ACARA', validId, 'Mengubah Berita Acara: ' + safeNoSurat);
          return { success: true, message: 'Dokumen Berita Acara berhasil diperbarui!', id: validId };
        }
      }

      var safeNoUrutBA = resolveSafeNextNoUrut(sheet, yr, schemaColsBA.TGL_BA, schemaColsBA.NO_URUT, safeNoUrutInput);
      var baId = Utilities.getUuid();
      var nowBaNew = new Date();
      var newBaRow = buildSchemaRow('BERITA_ACARA', {
        ID: baId,
        NO_URUT: safeNoUrutBA,
        KATEGORI: kat,
        KODE_KLASIFIKASI: kodeKlasInput || '',
        TGL_BA: safeTglUtama,
        NO_BA: safeNoSurat,
        RINGKASAN: safeRingkasan,
        KETERANGAN: safeKeterangan,
        RINCIAN: JSON.stringify(incomingMeta),
        METADATA_JSON: JSON.stringify(incomingMeta),
        DRIVE_FILE_ID: driveFileId,
        FILE_ID: driveFileId,
        DRIVE_URL: driveUrl,
        FILE_URL: driveUrl,
        PENGUNGGAH: username,
        CREATED_AT: nowBaNew,
        UPDATED_AT: nowBaNew
      }, [], actualHeadersBA);
      sheet.appendRow(newBaRow);

      logActivity(username, actor.name, 'ADD_DOKUMEN', 'BERITA_ACARA', baId, 'Menambah Berita Acara baru (No.' + safeNoUrutBA + '): ' + safeNoSurat);
      return { success: true, message: 'Berita Acara baru berhasil disimpan (No. Urut ' + safeNoUrutBA + ')!', id: baId };
    }

    var tglMainColKey = (tipeArsip === 'KELUAR') ? 'TGL_KIRIM' : 'TGL_TERIMA';
    var pihakColKey = (tipeArsip === 'KELUAR') ? 'TUJUAN' : 'PENGIRIM';
    var data = sheet.getDataRange().getValues();
    var actualHeaders = (data && data.length > 0) ? data[0].slice() : getSchemaHeaders(sheetName);
    var schemaCols = resolveSheetColumnMap0(sheetName, actualHeaders);
    schemaCols = ensurePersuratanUpdatedAtHeader_(sheet, sheetName, actualHeaders, schemaCols);

    if (payload.id) {
      for (var i = 1; i < data.length; i++) {
        if (String(data[i][schemaCols.ID]) === String(payload.id)) {
          var existingRow = data[i];
          var pengunggahDoc = String(existingRow[schemaCols.PENGUNGGAH] || '').trim();
          if (pengunggahDoc && !isOwnerOrPrivileged(actor, pengunggahDoc, false)) {
            return {
              success: false,
              message: 'Akses Ditolak: Hanya Admin atau penginput (' + pengunggahDoc + ') yang dapat mengubah dokumen ini.',
              _rollbackDrive: isNewlyUploadedDriveFile
            };
          }
          if (hasTimestampConflict(resolvePersuratanTimestampVal_(existingRow, schemaCols), expectedStamp)) {
            return { success: false, message: 'Konflik Data: Dokumen ini baru saja diubah oleh pengguna lain. Muat ulang data terlebih dahulu sebelum menyimpan.', _rollbackDrive: isNewlyUploadedDriveFile, _skipIdempotencyCache: true };
          }

          var existingMeta = parseJsonSafe(existingRow[schemaCols.METADATA_JSON], {});
          var mergedMeta = Object.assign({}, existingMeta, incomingMeta);

          var oldDocFileId = String(existingRow[schemaCols.FILE_ID] || '').trim();
          var finalDocFileId = driveFileId || oldDocFileId;
          var finalDocFileUrl = driveFileId ? driveUrl : String(existingRow[schemaCols.FILE_URL] || '');
          var nowDoc = new Date();

          var docPayloadMap = {
            ID: existingRow[schemaCols.ID],
            NO_URUT: safeNoUrutInput || String(existingRow[schemaCols.NO_URUT] || '').trim(),
            KATEGORI: kat,
            KODE_KLASIFIKASI: kodeKlasInput || mergedMeta.kode_klasifikasi || '',
            NO_SURAT: safeNoSurat,
            TGL_SURAT: safeTglSurat,
            RINGKASAN: safeRingkasan,
            KETERANGAN: safeKeterangan,
            RINCIAN: JSON.stringify(mergedMeta),
            METADATA_JSON: JSON.stringify(mergedMeta),
            DRIVE_FILE_ID: finalDocFileId,
            FILE_ID: finalDocFileId,
            DRIVE_URL: finalDocFileUrl,
            FILE_URL: finalDocFileUrl,
            PENGUNGGAH: existingRow[schemaCols.PENGUNGGAH] || username,
            CREATED_AT: existingRow[schemaCols.CREATED_AT] || nowDoc,
            UPDATED_AT: nowDoc
          };
          docPayloadMap[tglMainColKey] = safeTglUtama;
          docPayloadMap[pihakColKey] = safePihak;

          var updatedDocRow = buildSchemaRow(sheetName, docPayloadMap, existingRow, actualHeaders);
          sheet.getRange(i + 1, 1, 1, updatedDocRow.length).setValues([updatedDocRow]);

          if (isNewlyUploadedDriveFile && oldDocFileId && oldDocFileId !== driveFileId) {
            safeTrashDriveFile(oldDocFileId);
          }

          logActivity(username, actor.name, 'UPDATE_DOKUMEN', sheetName, payload.id, 'Mengubah arsip: ' + safeNoSurat);
          return { success: true, message: 'Dokumen Arsip berhasil diperbarui!', id: existingRow[schemaCols.ID] };
        }
      }
      return { success: false, message: 'Dokumen tidak ditemukan (kemungkinan telah dihapus pengguna lain).', _rollbackDrive: isNewlyUploadedDriveFile };
    }

    var safeNoUrut = resolveSafeNextNoUrut(sheet, yr, schemaCols[tglMainColKey], schemaCols.NO_URUT, safeNoUrutInput);
    var docId = Utilities.getUuid();
    var nowDocNew = new Date();
    var newDocMap = {
      ID: docId,
      NO_URUT: safeNoUrut,
      KATEGORI: kat,
      KODE_KLASIFIKASI: kodeKlasInput || '',
      NO_SURAT: safeNoSurat,
      TGL_SURAT: safeTglSurat,
      RINGKASAN: safeRingkasan,
      KETERANGAN: safeKeterangan,
      RINCIAN: JSON.stringify(incomingMeta),
      METADATA_JSON: JSON.stringify(incomingMeta),
      DRIVE_FILE_ID: driveFileId,
      FILE_ID: driveFileId,
      DRIVE_URL: driveUrl,
      FILE_URL: driveUrl,
      PENGUNGGAH: username,
      CREATED_AT: nowDocNew,
      UPDATED_AT: nowDocNew
    };
    newDocMap[tglMainColKey] = safeTglUtama;
    newDocMap[pihakColKey] = safePihak;

    sheet.appendRow(buildSchemaRow(sheetName, newDocMap, [], actualHeaders));

    logActivity(username, actor.name, 'ADD_DOKUMEN', sheetName, docId, 'Menambah Arsip baru (No.' + safeNoUrut + '): ' + safeNoSurat);
    return { success: true, message: 'Dokumen baru berhasil disimpan (No. Urut ' + safeNoUrut + ')!', id: docId };
  });

  if (isNewlyUploadedDriveFile && driveFileId && (!result || !result.success || result._rollbackDrive)) {
    safeTrashDriveFile(driveFileId);
  }
  if (result && result._rollbackDrive) {
    delete result._rollbackDrive;
  }

  return enrichApiResponse(result);
}

function deleteDokumenBackend(id, type, currentUser, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
    assertCanMutateArchive(actor);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  if (!id || String(id).trim() === '') {
    return enrichApiResponse({ success: false, message: 'ID dokumen tidak valid.' });
  }

  return executeWithScriptLock(function () {
    var ss = getSpreadsheet();
    var sheetName = 'SURAT_MASUK';
    if (type === 'KELUAR') sheetName = 'SURAT_KELUAR';
    else if (type === 'BERITA_ACARA') sheetName = 'BERITA_ACARA';

    invalidateSheetCache(sheetName);
    var sheet = ss.getSheetByName(sheetName);
    if (!sheet) return { success: false, message: 'Tabel tidak ditemukan.' };

    var data = sheet.getDataRange().getValues();
    var sCols = resolveSheetColumnMap0(sheetName, data[0]);
    var username = actor.username || actor.name;

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      var dbId = String(row[sCols.ID] || '').trim();
      var fallbackId = 'BA-ROW-' + (i + 1);

      if (dbId === String(id).trim() || fallbackId === String(id).trim()) {
        var pengunggah = String(row[sCols.PENGUNGGAH] || '').trim();
        if (pengunggah && !isOwnerOrPrivileged(actor, pengunggah, false)) {
          return {
            success: false,
            message: 'Akses Ditolak: Hanya Admin atau penginput (' + pengunggah + ') yang dapat menghapus dokumen ini.'
          };
        }

        safeTrashDriveFile(row[sCols.FILE_ID]);
        if (type === 'KELUAR' && row[sCols.METADATA_JSON]) {
          var metaObj = parseJsonSafe(row[sCols.METADATA_JSON], {});
          if (metaObj && metaObj.bukti_file_id) {
            safeTrashDriveFile(metaObj.bukti_file_id);
          }
        }

        var noSuratKey = (type === 'BERITA_ACARA') ? 'NO_BA' : 'NO_SURAT';
        var noSurat = String(row[sCols[noSuratKey]]);
        sheet.deleteRow(i + 1);
        logActivity(username, actor.name, 'DELETE_DOKUMEN', sheetName, id, 'Menghapus dokumen: ' + noSurat);
        return { success: true, message: 'Dokumen beserta berkas terkait berhasil dihapus.' };
      }
    }
    return { success: false, message: 'Dokumen tidak ditemukan (mungkin sudah dihapus oleh pengguna lain).' };
  });
}

/* ------------------------------------------------------------------------- */
/* 4. BUKTI PENGIRIMAN / EKSPEDISI & VERIFIKASI PIMPINAN                     */
/* ------------------------------------------------------------------------- */

function uploadBuktiTerimaBackend(payload, currentUser, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
    assertCanMutateArchive(actor);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  if (!payload || typeof payload !== 'object' || !payload.doc_id) {
    return enrichApiResponse({ success: false, message: 'ID Surat Keluar tidak valid.' });
  }

  return executeIdempotentMutation(payload, actor, 'BUKTI', function () {
    var ss = getSpreadsheet();
    invalidateSheetCache('SURAT_KELUAR');
    var sheet = ss.getSheetByName('SURAT_KELUAR');
    if (!sheet) return { success: false, message: 'Tabel SURAT_KELUAR tidak ditemukan.' };

    var data = sheet.getDataRange().getValues();
    var actualHeaders = data[0] || getSchemaHeaders('SURAT_KELUAR');
    var skCols = resolveSheetColumnMap0('SURAT_KELUAR', actualHeaders);
    var targetRow = -1;
    var rowValues = null;

    for (var i = 1; i < data.length; i++) {
      if (String(data[i][skCols.ID]) === String(payload.doc_id)) {
        targetRow = i + 1;
        rowValues = data[i];
        break;
      }
    }

    if (targetRow === -1) {
      return { success: false, message: 'Dokumen Surat Keluar tidak ditemukan.' };
    }

    var existingMeta = parseJsonSafe(rowValues[skCols.METADATA_JSON], {});
    var oldBuktiFileId = existingMeta.bukti_file_id || '';
    var buktiFileId = oldBuktiFileId;
    var buktiFileUrl = existingMeta.bukti_file_url || '';
    var newlyUploadedBuktiId = '';

    if (payload.file_base64 && payload.file_name) {
      var tglUtamaStr = formatDateYMD(rowValues[skCols.TGL_KIRIM]) || formatDateYMD(new Date());
      var yr = tglUtamaStr.split('-')[0] || new Date().getFullYear().toString();
      var uploadPayload = {
        file_base64: payload.file_base64,
        file_name: payload.file_name,
        mime_type: payload.mime_type || '',
        tgl_utama: tglUtamaStr,
        no_urut: String(rowValues[skCols.NO_URUT] || '001'),
        pihak: 'BUKTI_' + String(rowValues[skCols.TUJUAN] || 'TUJUAN'),
        tipe_arsip: 'BUKTI_TERIMA'
      };
      var uploaded;
      try {
        uploaded = uploadArchiveFileToDrive(uploadPayload, yr);
      } catch (valErr) {
        return { success: false, message: valErr.message };
      }
      if (uploaded.driveFileId) {
        newlyUploadedBuktiId = uploaded.driveFileId;
        buktiFileId = uploaded.driveFileId;
        buktiFileUrl = uploaded.driveUrl;
      }
    }

    if (!buktiFileId) {
      return { success: false, message: 'Silakan unggah berkas foto/scan Pengantar atau Ekspedisi yang sudah ditandatangani.' };
    }

    var username = actor.username || actor.name;
    existingMeta.bukti_status = 'MENUNGGU_VERIFIKASI';
    existingMeta.bukti_jenis = sanitizeSheetText(payload.jenis_dokumen || 'Surat Pengantar & Ekspedisi', 120);
    existingMeta.bukti_penerima = sanitizeSheetText(payload.nama_penerima || '', 150);
    existingMeta.bukti_tgl_terima = sanitizeSheetText(payload.tgl_terima || formatDateYMD(new Date()), 30);
    existingMeta.bukti_catatan = sanitizeSheetText(payload.catatan || '', 1000);
    existingMeta.bukti_file_id = buktiFileId;
    existingMeta.bukti_file_url = buktiFileUrl;
    existingMeta.bukti_uploaded_by = username;
    existingMeta.bukti_uploaded_at = formatDateSafe(new Date());
    existingMeta.bukti_verified_by = '';
    existingMeta.bukti_verified_at = '';
    existingMeta.bukti_verif_note = '';

    try {
      var headersUpload = actualHeaders.slice();
      skCols = ensurePersuratanUpdatedAtHeader_(sheet, 'SURAT_KELUAR', headersUpload, skCols);
      var metaCol1 = getColIndex1('SURAT_KELUAR', 'METADATA_JSON', headersUpload);
      sheet.getRange(targetRow, metaCol1).setValue(JSON.stringify(existingMeta));
      if (skCols.UPDATED_AT !== undefined) {
        sheet.getRange(targetRow, skCols.UPDATED_AT + 1).setValue(new Date());
      }
    } catch (writeErr) {
      if (newlyUploadedBuktiId) safeTrashDriveFile(newlyUploadedBuktiId);
      return { success: false, message: 'Gagal menyimpan metadata bukti pengiriman: ' + writeErr.message };
    }

    if (newlyUploadedBuktiId && oldBuktiFileId && oldBuktiFileId !== newlyUploadedBuktiId) {
      safeTrashDriveFile(oldBuktiFileId);
    }

    var noSurat = String(rowValues[skCols.NO_SURAT] || '-');
    logActivity(username, actor.name, 'UPLOAD_BUKTI_TERIMA', 'SURAT_KELUAR', payload.doc_id, 'Mengunggah bukti pengiriman Surat Keluar: ' + noSurat + ' (Menunggu verifikasi pimpinan)');

    return {
      success: true,
      message: 'Bukti pengiriman berhasil diunggah! Menunggu verifikasi dari Sekdes, Kades, atau Admin.',
      metadata: existingMeta
    };
  });
}

function verifyBuktiTerimaBackend(payload, currentUser, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken, ['SEKDES', 'KADES', 'ADMIN']);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  var role = String(actor.role || '').toUpperCase();
  if (!payload || typeof payload !== 'object' || !payload.doc_id) {
    return enrichApiResponse({ success: false, message: 'ID Surat Keluar tidak valid.' });
  }

  return executeIdempotentMutation(payload, actor, 'VERIF_BUKTI', function () {
    var ss = getSpreadsheet();
    invalidateSheetCache('SURAT_KELUAR');
    var sheet = ss.getSheetByName('SURAT_KELUAR');
    if (!sheet) return { success: false, message: 'Tabel SURAT_KELUAR tidak ditemukan.' };

    var data = sheet.getDataRange().getValues();
    var actualHeaders = data[0] || getSchemaHeaders('SURAT_KELUAR');
    var skCols = resolveSheetColumnMap0('SURAT_KELUAR', actualHeaders);
    var targetRow = -1;
    var rowValues = null;

    for (var i = 1; i < data.length; i++) {
      if (String(data[i][skCols.ID]) === String(payload.doc_id)) {
        targetRow = i + 1;
        rowValues = data[i];
        break;
      }
    }

    if (targetRow === -1) {
      return { success: false, message: 'Dokumen Surat Keluar tidak ditemukan.' };
    }

    var existingMeta = parseJsonSafe(rowValues[skCols.METADATA_JSON], {});
    if (!existingMeta.bukti_file_id) {
      return { success: false, message: 'Belum ada berkas bukti pengiriman yang diunggah untuk dokumen ini.' };
    }

    var isApproved = (payload.decision === 'APPROVE');
    var username = actor.username || actor.name;
    var approverLabel = actor.name + ' (' + role + ')';
    var cleanVerifNote = sanitizeSheetText(payload.verif_note || '', 1000);

    existingMeta.bukti_status = isApproved ? 'TERKIRIM' : 'DITOLAK';
    existingMeta.bukti_verified_by = approverLabel;
    existingMeta.bukti_verified_at = formatDateSafe(new Date());
    existingMeta.bukti_verif_note = cleanVerifNote;

    var headersVerify = actualHeaders.slice();
    skCols = ensurePersuratanUpdatedAtHeader_(sheet, 'SURAT_KELUAR', headersVerify, skCols);
    var metaCol1 = getColIndex1('SURAT_KELUAR', 'METADATA_JSON', headersVerify);
    sheet.getRange(targetRow, metaCol1).setValue(JSON.stringify(existingMeta));
    if (skCols.UPDATED_AT !== undefined) {
      sheet.getRange(targetRow, skCols.UPDATED_AT + 1).setValue(new Date());
    }

    var noSurat = String(rowValues[skCols.NO_SURAT] || '-');
    var logAction = isApproved ? 'APPROVE_BUKTI_TERIMA' : 'REJECT_BUKTI_TERIMA';
    var logDesc = isApproved
      ? ('Menyetujui bukti pengiriman Surat Keluar: ' + noSurat + ' (Status: Terkirim)')
      : ('Menolak bukti pengiriman Surat Keluar: ' + noSurat + ' (Alasan: ' + (cleanVerifNote || '-') + ')');

    logActivity(username, actor.name, logAction, 'SURAT_KELUAR', payload.doc_id, logDesc);

    return {
      success: true,
      message: isApproved
        ? 'Bukti pengiriman disetujui! Status surat kini terverifikasi Terkirim.'
        : 'Bukti pengiriman ditolak. Pengunggah diminta memperbaiki/mengunggah ulang berkas.',
      metadata: existingMeta
    };
  });
}

function listDriveFilesForArsipBackend(sessionToken, queryText, folderId) {
  try {
    requireAuth(sessionToken);

    var archiveIter = DriveApp.getFoldersByName(DIGARSARI_CONFIG.ARCHIVE_ROOT_FOLDER || 'DIGARSARI_ARCHIVE');
    if (!archiveIter.hasNext()) {
      return enrichApiResponse({
        success: true,
        currentFolderId: '',
        currentFolderName: 'DIGARSARI_ARCHIVE',
        folders: [],
        files: []
      });
    }

    var archiveRoot = archiveIter.next();
    var archiveRootId = archiveRoot.getId();
    var qClean = String(queryText || '').trim().toLowerCase();
    var targetFolder = archiveRoot;

    if (folderId && String(folderId).trim() !== '') {
      var cleanFolderId = String(folderId).trim();
      if (!isValidDriveId(cleanFolderId)) {
        return enrichApiResponse({ success: false, message: 'ID folder Google Drive tidak valid.' });
      }
      if (cleanFolderId !== archiveRootId) {
        var candidateFolder = DriveApp.getFolderById(cleanFolderId);
        if (!candidateFolder || candidateFolder.isTrashed()) {
          return enrichApiResponse({ success: false, message: 'Folder arsip tidak ditemukan atau telah dihapus.' });
        }
        if (!isFolderInsideArchiveRoot_(candidateFolder, archiveRootId)) {
          return enrichApiResponse({ success: false, message: 'Akses Ditolak: Folder berada di luar direktori DIGARSARI_ARCHIVE.' });
        }
        targetFolder = candidateFolder;
      }
    }

    var files = targetFolder.getFiles();
    var items = [];
    var count = 0;

    while (files.hasNext() && count < 60) {
      var f = files.next();
      if (f.isTrashed()) continue;
      var name = f.getName() || '';
      var mime = f.getMimeType() || '';

      if (qClean && name.toLowerCase().indexOf(qClean) === -1) {
        continue;
      }

      items.push({
        id: f.getId(),
        name: name,
        mimeType: mime,
        updated: f.getLastUpdated() ? Utilities.formatDate(f.getLastUpdated(), Session.getScriptTimeZone() || 'Asia/Jakarta', 'dd-MM-yyyy') : '-'
      });
      count++;
    }

    var subFolders = [];
    var folders = targetFolder.getFolders();
    while (folders.hasNext()) {
      var sub = folders.next();
      if (sub.isTrashed()) continue;
      subFolders.push({
        id: sub.getId(),
        name: sub.getName()
      });
    }

    return enrichApiResponse({
      success: true,
      currentFolderId: targetFolder.getId(),
      currentFolderName: targetFolder.getName(),
      folders: subFolders,
      files: items
    });
  } catch (err) {
    return enrichApiResponse({
      success: false,
      message: err && err.message ? err.message : 'Gagal membaca daftar berkas dari Google Drive.'
    });
  }
}
