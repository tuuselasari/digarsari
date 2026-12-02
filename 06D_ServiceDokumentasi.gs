function mapDokumentasiRecord_(row, rowIndex, dCols) {
  var cols = dCols || getSchemaColumnMap0('DOKUMENTASI');
  var rowYear = String(row[cols.TAHUN] || '').trim();
  if (!rowYear && row[cols.TGL_KEGIATAN]) {
    rowYear = String(parseYearMonth(row[cols.TGL_KEGIATAN]).year || '');
  }
  var rawPhotos = parseJsonSafe(row[cols.DAFTAR_FOTO_JSON], []);
  var photos = sanitizeDokumentasiPhotosList(rawPhotos);
  var cleanFolderId = isValidDriveId(row[cols.FOLDER_DRIVE_ID]) ? String(row[cols.FOLDER_DRIVE_ID]).trim() : '';
  var cleanFolderUrl = sanitizeDriveFolderUrl(cleanFolderId, row[cols.FOLDER_DRIVE_URL]);

  return {
    id: String(row[cols.ID] || ('DOK-' + rowIndex)).trim(),
    type: 'DOKUMENTASI',
    tahun: rowYear,
    sumber_tipe: cleanDisplayCellText_(row[cols.SUMBER_TIPE], 'AGENDA'),
    id_referensi: String(row[cols.ID_REFERENSI] || '').trim(),
    nomor_referensi: cleanDisplayCellText_(row[cols.NOMOR_REFERENSI], '-'),
    judul_kegiatan: cleanDisplayCellText_(row[cols.JUDUL_KEGIATAN], '-'),
    tgl_kegiatan: formatDateYMD(row[cols.TGL_KEGIATAN]),
    lokasi_kegiatan: cleanDisplayCellText_(row[cols.LOKASI_KEGIATAN], '-'),
    deskripsi: cleanDisplayCellText_(row[cols.DESKRIPSI], ''),
    jumlah_foto: photos.length,
    photos: photos,
    folder_drive_id: cleanFolderId,
    folder_drive_url: cleanFolderUrl,
    pengunggah: cleanDisplayCellText_(row[cols.PENGUNGGAH], ''),
    created_at: row[cols.CREATED_AT] ? formatDateSafe(row[cols.CREATED_AT]) : '',
    updated_at: row[cols.UPDATED_AT] ? formatDateSafe(row[cols.UPDATED_AT]) : ''
  };
}

/* ------------------------------------------------------------------------- */
/* 2. MODUL GALERI DOKUMENTASI KEGIATAN                                      */
/* ------------------------------------------------------------------------- */

function getDokumentasiListBackend(year, sessionToken) {
  try {
    requireAuth(sessionToken);

    var ss = getSpreadsheet();
    if (!ss.getSheetByName('DOKUMENTASI')) ensureSheetsExist(ss);
    var targetYearStr = String(year || new Date().getFullYear()).trim();
    var data = getSheetValuesCached(ss, 'DOKUMENTASI');
    var dCols = resolveSheetColumnMap0('DOKUMENTASI', data[0]);
    var list = [];

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (!row[dCols.ID] && !row[dCols.JUDUL_KEGIATAN]) continue;
      var dObj = mapDokumentasiRecord_(row, i, dCols);
      if (!targetYearStr || targetYearStr === 'ALL' || dObj.tahun === targetYearStr) {
        if (!dObj.tahun) dObj.tahun = targetYearStr;
        list.push(dObj);
      }
    }

    list.sort(function (a, b) {
      return String(b.tgl_kegiatan || '').localeCompare(String(a.tgl_kegiatan || ''));
    });

    return enrichApiResponse({ success: true, list: list });
  } catch (err) {
    return enrichApiResponse({ success: false, message: err.message, list: [] });
  }
}

function isFileReferencedInSheets_(ss, fileId) {
  var cleanId = String(fileId || '').trim();
  if (!cleanId) return false;

  var dData = getSheetValuesCached(ss, 'DOKUMENTASI');
  if (dData && dData.length >= 2) {
    var dCols = resolveSheetColumnMap0('DOKUMENTASI', dData[0]);
    for (var i = 1; i < dData.length; i++) {
      if (String(dData[i][dCols.DAFTAR_FOTO_JSON] || '').indexOf(cleanId) !== -1) {
        return true;
      }
    }
  }

  var arsipSheets = ['SURAT_MASUK', 'SURAT_KELUAR', 'BERITA_ACARA'];
  for (var s = 0; s < arsipSheets.length; s++) {
    var sName = arsipSheets[s];
    var vals = getSheetValuesCached(ss, sName);
    if (!vals || vals.length < 2) continue;
    var sCols = resolveSheetColumnMap0(sName, vals[0]);
    for (var r = 1; r < vals.length; r++) {
      if (
        String(vals[r][sCols.FILE_ID] || '').indexOf(cleanId) !== -1 ||
        String(vals[r][sCols.METADATA_JSON] || '').indexOf(cleanId) !== -1
      ) {
        return true;
      }
    }
  }
  return false;
}

function cleanupOrphanDokumentasiUploadsBackend(photoIds, folderId, sessionToken) {
  try {
    var actor = requireAuth(sessionToken);
    assertCanMutateArchive(actor);

    var ss = getSpreadsheet(false);
    var archiveIter = DriveApp.getFoldersByName(DIGARSARI_CONFIG.ARCHIVE_ROOT_FOLDER || 'DIGARSARI_ARCHIVE');
    if (!archiveIter.hasNext()) {
      return enrichApiResponse({ success: true, cleaned: 0 });
    }
    var archiveRootId = archiveIter.next().getId();

    var idsList = Array.isArray(photoIds) ? photoIds : [];
    var cleanedCount = 0;

    idsList.forEach(function (rawId) {
      var cleanId = String(rawId || '').trim();
      if (!isValidDriveId(cleanId)) return;
      if (isFileReferencedInSheets_(ss, cleanId)) return;

      try {
        var f = DriveApp.getFileById(cleanId);
        if (!f || f.isTrashed()) return;
        var parents = f.getParents();
        var insideArchive = false;
        while (parents.hasNext()) {
          var p = parents.next();
          if (p && !p.isTrashed() && isFolderInsideArchiveRoot_(p, archiveRootId)) {
            insideArchive = true;
            break;
          }
        }
        if (insideArchive) {
          try { f.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); } catch (revErr) { }
          f.setTrashed(true);
          cleanedCount++;
        }
      } catch (fErr) { }
    });

    var cleanFolderId = String(folderId || '').trim();
    if (isValidDriveId(cleanFolderId)) {
      var dData = getSheetValuesCached(ss, 'DOKUMENTASI');
      var dCols = resolveSheetColumnMap0('DOKUMENTASI', dData[0]);
      var folderInUse = false;
      for (var i = 1; i < dData.length; i++) {
        if (String(dData[i][dCols.FOLDER_DRIVE_ID] || '').trim() === cleanFolderId) {
          folderInUse = true;
          break;
        }
      }
      if (!folderInUse) {
        try {
          var fol = DriveApp.getFolderById(cleanFolderId);
          if (fol && !fol.isTrashed() && isFolderInsideArchiveRoot_(fol, archiveRootId)) {
            if (!fol.getFiles().hasNext() && !fol.getFolders().hasNext()) {
              fol.setTrashed(true);
            }
          }
        } catch (folErr) { }
      }
    }

    return enrichApiResponse({ success: true, cleaned: cleanedCount });
  } catch (err) {
    return enrichApiResponse({ success: false, message: err.message });
  }
}

function uploadSingleDokumentasiPhotoBackend(payload, currentUser, sessionToken) {
  try {
    var actor = requireAuth(sessionToken);
    assertCanMutateArchive(actor);

    if (!payload || typeof payload !== 'object' || !payload.file_base64 || !payload.file_name) {
      return enrichApiResponse({ success: false, message: 'Data foto tidak valid.' });
    }

    if (payload.album_id) {
      var ss = getSpreadsheet();
      if (!ss.getSheetByName('DOKUMENTASI')) ensureSheetsExist(ss);
      var data = getSheetValuesCached(ss, 'DOKUMENTASI');
      var dCols = resolveSheetColumnMap0('DOKUMENTASI', data[0]);
      for (var i = 1; i < data.length; i++) {
        if (String(data[i][dCols.ID]) === String(payload.album_id)) {
          var existingUploader = String(data[i][dCols.PENGUNGGAH] || '').trim();
          if (!isOwnerOrPrivileged(actor, existingUploader, false)) {
            return enrichApiResponse({ success: false, message: 'Akses Ditolak: Hanya Admin atau pengunggah album ini yang dapat menambah foto.' });
          }
          break;
        }
      }
    }

    var blob = validateAndBuildUploadBlob(payload.file_base64, payload.file_name, {
      maxBytes: 8 * 1024 * 1024,
      mimeType: payload.mime_type || 'image/jpeg',
      allowedExts: ['jpg', 'jpeg', 'png', 'webp'],
      allowedMimes: ['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
    });

    var tglClean = formatDateYMD(payload.tgl_kegiatan) || formatDateYMD(new Date());
    var targetFolder = null;
    if (payload.folder_drive_id && isValidDriveId(payload.folder_drive_id)) {
      try {
        var candidateFolder = DriveApp.getFolderById(String(payload.folder_drive_id).trim());
        var archiveIter = DriveApp.getFoldersByName(DIGARSARI_CONFIG.ARCHIVE_ROOT_FOLDER || 'DIGARSARI_ARCHIVE');
        if (candidateFolder && !candidateFolder.isTrashed() && archiveIter.hasNext()) {
          var archiveRootId = archiveIter.next().getId();
          if (isFolderInsideArchiveRoot_(candidateFolder, archiveRootId)) {
            targetFolder = candidateFolder;
          }
        }
      } catch (e) {
        targetFolder = null;
      }
    }
    if (!targetFolder) {
      targetFolder = getOrCreateDokumentasiFolder(tglClean, payload.judul_kegiatan || 'Kegiatan');
    }

    var compactDate = tglClean.replace(/-/g, '');
    var seq = ('00' + (payload.index || 1)).slice(-3);
    var ext = payload.file_name.indexOf('.') !== -1 ? payload.file_name.split('.').pop() : 'jpg';

    var file = targetFolder.createFile(blob);
    var fileId = file.getId();

    var customFileName = compactDate + '_' + seq + '_' + fileId + '.' + ext;
    file.setName(customFileName);

    applyConfiguredDriveSharing(file);

    return enrichApiResponse({
      success: true,
      folder_drive_id: targetFolder.getId(),
      folder_drive_url: targetFolder.getUrl(),
      photo: {
        file_id: fileId,
        file_name: customFileName,
        caption: sanitizeSheetText(payload.caption || '', 300),
        thumb_url: 'https://drive.google.com/thumbnail?id=' + fileId + '&sz=w800',
        preview_url: 'https://drive.google.com/file/d/' + fileId + '/preview',
        uploaded_at: formatDateSafe(new Date())
      }
    });
  } catch (err) {
    return enrichApiResponse({ success: false, message: 'Gagal mengunggah foto: ' + err.message });
  }
}

function saveDokumentasiMetadataBackend(payload, currentUser, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
    assertCanMutateArchive(actor);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  if (!payload || typeof payload !== 'object') {
    return enrichApiResponse({ success: false, message: 'Payload dokumentasi tidak valid.' });
  }

  var expectedStamp = String(payload.expected_updated_at || '').trim();

  return executeIdempotentMutation(payload, actor, 'DOKUMENTASI', function () {
    var ss = getSpreadsheet();
    invalidateSheetCache('DOKUMENTASI');
    if (!ss.getSheetByName('DOKUMENTASI')) ensureSheetsExist(ss);
    var sheet = ss.getSheetByName('DOKUMENTASI');
    var data = sheet.getDataRange().getValues();
    var actualHeaders = (data && data.length > 0) ? data[0] : getSchemaHeaders('DOKUMENTASI');
    var dCols = resolveSheetColumnMap0('DOKUMENTASI', actualHeaders);

    var rawPhotos = Array.isArray(payload.photos) ? payload.photos : [];
    if (rawPhotos.length > DIGARSARI_CONFIG.MAX_DOKUMENTASI_PHOTOS) {
      return { success: false, message: 'Maksimum ' + DIGARSARI_CONFIG.MAX_DOKUMENTASI_PHOTOS + ' foto diperbolehkan untuk setiap kegiatan.' };
    }

    var photos = sanitizeDokumentasiPhotosList(rawPhotos);
    var cleanFolderId = isValidDriveId(payload.folder_drive_id) ? String(payload.folder_drive_id).trim() : '';
    var cleanFolderUrl = sanitizeDriveFolderUrl(cleanFolderId, payload.folder_drive_url);

    var tglStr = formatDateYMD(payload.tgl_kegiatan) || formatDateYMD(new Date());
    var yrStr = tglStr.split('-')[0] || new Date().getFullYear().toString();
    var username = actor.username || actor.name;
    var photosJson = JSON.stringify(photos);

    var safeSumberTipe = sanitizeSheetText(payload.sumber_tipe || 'AGENDA', 50);
    var safeIdRef = sanitizeSheetText(payload.id_referensi || '', 100);
    var safeNoRef = sanitizeSheetText(payload.nomor_referensi || '-', 150);
    var safeJudul = sanitizeSheetText(payload.judul_kegiatan || '-', 300);
    var safeLokasi = sanitizeSheetText(payload.lokasi_kegiatan || '-', 250);
    var safeDeskripsi = sanitizeSheetText(payload.deskripsi || '', 2000);

    if (payload.id) {
      for (var i = 1; i < data.length; i++) {
        if (String(data[i][dCols.ID]) === String(payload.id)) {
          var existingRow = data[i];
          var existingUploader = String(existingRow[dCols.PENGUNGGAH] || '').trim();
          if (!isOwnerOrPrivileged(actor, existingUploader, false)) {
            return { success: false, message: 'Akses Ditolak: Hanya Admin atau pengunggah (' + (existingUploader || '-') + ') yang dapat mengubah album ini.' };
          }
          if (hasTimestampConflict(existingRow[dCols.UPDATED_AT], expectedStamp)) {
            return { success: false, message: 'Konflik Data: Album dokumentasi ini baru saja diubah oleh pengguna lain. Muat ulang galeri terlebih dahulu.', _skipIdempotencyCache: true };
          }

          var oldPhotos = parseJsonSafe(existingRow[dCols.DAFTAR_FOTO_JSON], []);
          var newIdsMap = {};
          photos.forEach(function (p) { if (p && p.file_id) newIdsMap[p.file_id] = true; });
          oldPhotos.forEach(function (op) {
            if (op && op.file_id && !newIdsMap[op.file_id]) {
              safeTrashDriveFile(op.file_id);
            }
          });

          var resolvedFolderId = cleanFolderId || (isValidDriveId(existingRow[dCols.FOLDER_DRIVE_ID]) ? String(existingRow[dCols.FOLDER_DRIVE_ID]).trim() : '');
          var resolvedFolderUrl = resolvedFolderId
            ? sanitizeDriveFolderUrl(resolvedFolderId, cleanFolderId ? cleanFolderUrl : existingRow[dCols.FOLDER_DRIVE_URL])
            : '';

          var updatedAlbumRow = buildSchemaRow('DOKUMENTASI', {
            ID: existingRow[dCols.ID],
            TAHUN: yrStr,
            SUMBER_TIPE: safeSumberTipe,
            ID_REFERENSI: safeIdRef,
            NOMOR_REFERENSI: safeNoRef,
            JUDUL_KEGIATAN: safeJudul,
            TGL_KEGIATAN: tglStr,
            LOKASI_KEGIATAN: safeLokasi,
            DESKRIPSI: safeDeskripsi,
            JUMLAH_FOTO: photos.length,
            DAFTAR_FOTO_JSON: photosJson,
            FOLDER_DRIVE_ID: resolvedFolderId,
            FOLDER_DRIVE_URL: resolvedFolderUrl,
            PENGUNGGAH: existingRow[dCols.PENGUNGGAH] || username,
            CREATED_AT: existingRow[dCols.CREATED_AT] || new Date(),
            UPDATED_AT: new Date()
          }, existingRow, actualHeaders);
          sheet.getRange(i + 1, 1, 1, updatedAlbumRow.length).setValues([updatedAlbumRow]);

          logActivity(username, actor.name, 'UPDATE_DOKUMENTASI', 'DOKUMENTASI', payload.id, 'Memperbarui album dokumentasi: ' + safeJudul + ' (' + photos.length + ' foto)');
          return { success: true, message: 'Album dokumentasi kegiatan berhasil disimpan!', id: payload.id };
        }
      }
      return { success: false, message: 'Album dokumentasi tidak ditemukan (mungkin telah dihapus pengguna lain).' };
    }

    var newId = Utilities.getUuid();
    sheet.appendRow(buildSchemaRow('DOKUMENTASI', {
      ID: newId,
      TAHUN: yrStr,
      SUMBER_TIPE: safeSumberTipe,
      ID_REFERENSI: safeIdRef,
      NOMOR_REFERENSI: safeNoRef,
      JUDUL_KEGIATAN: safeJudul,
      TGL_KEGIATAN: tglStr,
      LOKASI_KEGIATAN: safeLokasi,
      DESKRIPSI: safeDeskripsi,
      JUMLAH_FOTO: photos.length,
      DAFTAR_FOTO_JSON: photosJson,
      FOLDER_DRIVE_ID: cleanFolderId,
      FOLDER_DRIVE_URL: cleanFolderUrl,
      PENGUNGGAH: username,
      CREATED_AT: new Date(),
      UPDATED_AT: new Date()
    }, [], actualHeaders));

    logActivity(username, actor.name, 'ADD_DOKUMENTASI', 'DOKUMENTASI', newId, 'Menambah album dokumentasi baru: ' + safeJudul + ' (' + photos.length + ' foto)');
    return { success: true, message: 'Album dokumentasi baru berhasil dibuat!', id: newId };
  });
}

function deleteDokumentasiBackend(id, currentUser, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
    assertCanMutateArchive(actor);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  if (!id || String(id).trim() === '') {
    return enrichApiResponse({ success: false, message: 'ID dokumentasi tidak valid.' });
  }

  return executeWithScriptLock(function () {
    var ss = getSpreadsheet();
    invalidateSheetCache('DOKUMENTASI');
    var sheet = ss.getSheetByName('DOKUMENTASI');
    if (!sheet) return { success: false, message: 'Tabel DOKUMENTASI tidak ditemukan.' };

    var data = sheet.getDataRange().getValues();
    var dCols = resolveSheetColumnMap0('DOKUMENTASI', data[0]);
    var username = actor.username || actor.name;

    for (var i = 1; i < data.length; i++) {
      if (String(data[i][dCols.ID]) === String(id)) {
        var existingUploader = String(data[i][dCols.PENGUNGGAH] || '').trim();
        if (!isOwnerOrPrivileged(actor, existingUploader, false)) {
          return { success: false, message: 'Akses Ditolak: Hanya Admin atau pengunggah (' + (existingUploader || '-') + ') yang dapat menghapus album ini.' };
        }

        var judul = String(data[i][dCols.JUDUL_KEGIATAN] || '-');
        var folderId = String(data[i][dCols.FOLDER_DRIVE_ID] || '').trim();
        if (folderId && isValidDriveId(folderId)) {
          try {
            var albumFolder = DriveApp.getFolderById(folderId);
            var albumFiles = albumFolder.getFiles();
            while (albumFiles.hasNext()) {
              var af = albumFiles.next();
              try { af.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); } catch (revErr) { }
              af.setTrashed(true);
            }
            albumFolder.setTrashed(true);
          } catch (fErr) { }
        }
        sheet.deleteRow(i + 1);
        logActivity(username, actor.name, 'DELETE_DOKUMENTASI', 'DOKUMENTASI', id, 'Menghapus album dokumentasi: ' + judul);
        return { success: true, message: 'Album dokumentasi beserta foldernya berhasil dihapus.' };
      }
    }
    return { success: false, message: 'Data dokumentasi tidak ditemukan.' };
  });
}
