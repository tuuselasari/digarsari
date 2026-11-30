/**
 * ============================================================================
 * DIGARSARI BACKEND - LAYER 3: GOOGLE DRIVE STORAGE SERVICE
 * File: 04_DriveService.gs
 * Deskripsi:
 * - Manajemen hierarki folder DIGARSARI_ARCHIVE / {TAHUN} / {BULAN} / {TIPE}.
 * - Validasi berkas unggahan (whitelist MIME, ekstensi, batas ukuran byte).
 * - Penyatuan kebijakan akses sharing file (CONFIG.DRIVE_SHARING_MODE).
 * - Perbaikan bug return value driveFileId/driveUrl & penghapusan aman (Trash).
 * ============================================================================
 */

function isValidDriveId(idStr) {
  var cleanId = String(idStr || '').trim();
  return /^[a-zA-Z0-9_-]{10,120}$/.test(cleanId);
}

function isValidGoogleDriveId(idStr) {
  return isValidDriveId(idStr);
}

/**
 * Mengambil atau membuat folder induk DIGARSARI_ARCHIVE secara aman.
 */
function getOrCreateArchiveRootFolder_() {
  var rootName = DIGARSARI_CONFIG.ARCHIVE_ROOT_FOLDER || 'DIGARSARI_ARCHIVE';
  var iter = DriveApp.getFoldersByName(rootName);
  return iter.hasNext() ? iter.next() : DriveApp.createFolder(rootName);
}

/**
 * Helper pembantu untuk membuat atau mengambil subfolder anak.
 */
function getOrCreateSubFolder_(parentFolder, subName) {
  var cleanName = String(subName || '').trim();
  var iter = parentFolder.getFoldersByName(cleanName);
  return iter.hasNext() ? iter.next() : parentFolder.createFolder(cleanName);
}

/**
 * Membuat atau mengambil folder arsip surat terstruktur:
 * DIGARSARI_ARCHIVE / {TAHUN} / {TIPE_ARSIP}
 */
function getOrCreateArchiveFolder(yearStr, tipeArsip) {
  var yr = String(yearStr || new Date().getFullYear()).trim();
  var tipeClean = String(tipeArsip || 'UMUM').trim().toUpperCase();
  var folderMap = {
    'MASUK': 'SURAT_MASUK',
    'KELUAR': 'SURAT_KELUAR',
    'BERITA_ACARA': 'BERITA_ACARA',
    'BUKTI_TERIMA': 'BUKTI_PENGIRIMAN'
  };
  var subFolderName = folderMap[tipeClean] || tipeClean;

  var rootFolder = getOrCreateArchiveRootFolder_();
  var yearFolder = getOrCreateSubFolder_(rootFolder, yr);
  return getOrCreateSubFolder_(yearFolder, subFolderName);
}

/**
 * Membuat atau mengambil folder album dokumentasi kegiatan:
 * DIGARSARI_ARCHIVE / {TAHUN} / {BULAN} / DOKUMENTASI / {YYYYMMDD}_{JUDUL}
 */
function getOrCreateDokumentasiFolder(tglKegiatanStr, folderTitle) {
  var cleanDate = formatDateYMD(tglKegiatanStr) || formatDateYMD(new Date());
  var dateParts = cleanDate.split('-');
  var yearStr = dateParts[0] || new Date().getFullYear().toString();
  var monthStr = dateParts[1] || '01';

  var rootFolder = getOrCreateArchiveRootFolder_();
  var yearFolder = getOrCreateSubFolder_(rootFolder, yearStr);
  var monthFolder = getOrCreateSubFolder_(yearFolder, monthStr);
  var dokTypeFolder = getOrCreateSubFolder_(monthFolder, 'DOKUMENTASI');

  var compactDate = cleanDate.replace(/-/g, '');
  var safeTitle = String(folderTitle || 'KEGIATAN').replace(/[^a-zA-Z0-9_\- ]/g, '_').substring(0, 45).trim();
  var albumFolderName = compactDate + '_' + safeTitle;

  return getOrCreateSubFolder_(dokTypeFolder, albumFolderName);
}

/**
 * Memverifikasi bahwa suatu folder berada di dalam hierarki direktori induk DIGARSARI_ARCHIVE.
 */
function isFolderInsideArchiveRoot_(folder, archiveRootId) {
  var visited = {};
  var queue = [{ folder: folder, depth: 0 }];
  while (queue.length > 0) {
    var current = queue.shift();
    if (!current || !current.folder || current.depth > 12) continue;
    var curId = current.folder.getId();
    if (curId === archiveRootId) return true;
    if (visited[curId]) continue;
    visited[curId] = true;

    var parents = current.folder.getParents();
    while (parents.hasNext()) {
      var p = parents.next();
      if (p && !p.isTrashed()) {
        if (p.getId() === archiveRootId) return true;
        queue.push({ folder: p, depth: current.depth + 1 });
      }
    }
  }
  return false;
}

/**
 * Kebijakan tunggal penerapan izin berbagi berkas Google Drive sesuai CONFIG.DRIVE_SHARING_MODE.
 */
function applyConfiguredDriveSharing(fileOrFolder) {
  if (!fileOrFolder) return;
  try {
    var mode = 'ANYONE_WITH_LINK';
    if (typeof getConfigValue === 'function') {
      mode = String(getConfigValue('DRIVE_SHARING_MODE', 'ANYONE_WITH_LINK')).trim().toUpperCase();
    } else if (typeof DIGARSARI_CONFIG !== 'undefined' && DIGARSARI_CONFIG.DRIVE_SHARING_MODE) {
      mode = String(DIGARSARI_CONFIG.DRIVE_SHARING_MODE).trim().toUpperCase();
    }

    if (mode === 'PRIVATE') {
      fileOrFolder.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    } else if (mode === 'DOMAIN_WITH_LINK') {
      fileOrFolder.setSharing(DriveApp.Access.DOMAIN_WITH_LINK, DriveApp.Permission.VIEW);
    } else {
      fileOrFolder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    }
  } catch (e) {
    Logger.log('Peringatan applyConfiguredDriveSharing: ' + e.message);
  }
}

/**
 * Validasi whitelist MIME type, ekstensi, dan ukuran byte berkas unggahan.
 */
function validateAndBuildUploadBlob(base64Raw, fileName, options) {
  options = options || {};
  var maxBytes = options.maxBytes || (15 * 1024 * 1024); // Default 15 MB
  var allowedExts = options.allowedExts || ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'doc', 'docx'];
  var allowedMimes = options.allowedMimes || [
    'application/pdf',
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ];

  var cleanName = String(fileName || '').trim();
  if (!cleanName || !base64Raw) {
    throw new Error('VALIDASI_BERKAS: Nama berkas atau konten tidak valid.');
  }

  var ext = cleanName.indexOf('.') !== -1 ? cleanName.split('.').pop().toLowerCase().trim() : '';
  if (!ext || allowedExts.indexOf(ext) === -1) {
    throw new Error('VALIDASI_BERKAS: Format berkas (.' + (ext || 'unknown') + ') tidak diizinkan. Gunakan: ' + allowedExts.join(', ').toUpperCase() + '.');
  }

  var detectedMime = '';
  var base64Payload = String(base64Raw);
  if (base64Payload.indexOf('data:') === 0 && base64Payload.indexOf(';base64,') !== -1) {
    detectedMime = base64Payload.substring(5, base64Payload.indexOf(';base64,')).toLowerCase().trim();
    base64Payload = base64Payload.split(',')[1];
  } else if (options.mimeType) {
    detectedMime = String(options.mimeType).toLowerCase().trim();
  }

  if (detectedMime && allowedMimes.indexOf(detectedMime) === -1) {
    throw new Error('VALIDASI_BERKAS: Tipe MIME (' + detectedMime + ') tidak diizinkan.');
  }

  var decodedBytes = Utilities.base64Decode(base64Payload);
  if (!decodedBytes || decodedBytes.length === 0) {
    throw new Error('VALIDASI_BERKAS: Berkas kosong atau rusak.');
  }
  if (decodedBytes.length > maxBytes) {
    var maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    throw new Error('VALIDASI_BERKAS: Ukuran berkas melebihi batas maksimal ' + maxMb + ' MB.');
  }

  return Utilities.newBlob(decodedBytes, detectedMime || null, cleanName);
}

/**
 * Mengunggah berkas arsip ke Google Drive dengan validasi ketat dan mengembalikan
 * properti standar { driveFileId, driveUrl, file_id, file_url }.
 */
function uploadArchiveFileToDrive(payload, yearStr) {
  var rawFileName = String(payload.file_name || '').trim();
  var mimeType = String(payload.mime_type || '').trim();

  var mimeToExtMap = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'application/pdf': '.pdf',
    'application/msword': '.doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx'
  };
  var extFromMime = mimeToExtMap[mimeType.toLowerCase()] || '';
  var fileName = rawFileName || ('Arsip_' + (payload.no_surat || Date.now()) + (extFromMime || '.pdf'));
  if (rawFileName && extFromMime && !/\.[a-z0-9]{2,5}$/i.test(rawFileName)) {
    fileName = rawFileName + extFromMime;
  }

  var blob = validateAndBuildUploadBlob(payload.file_base64, fileName, {
    maxBytes: 15 * 1024 * 1024,
    mimeType: mimeType
  });

  var tipeFolder = payload.tipe_arsip || payload.type || 'UMUM';
  var targetFolder = getOrCreateArchiveFolder(yearStr, tipeFolder);
  var file = targetFolder.createFile(blob);

  applyConfiguredDriveSharing(file);

  var fId = file.getId();
  var fUrl = file.getUrl();

  return {
    driveFileId: fId,
    driveUrl: fUrl,
    file_id: fId,
    file_url: fUrl
  };
}

/**
 * Memvalidasi dan menautkan berkas Google Drive yang sudah ada di dalam DIGARSARI_ARCHIVE.
 */
function resolveDriveFileLinkPayload(payload) {
  var rawDriveId = String((payload && (payload.drive_file_id || payload.file_id)) || '').trim();
  if (!rawDriveId || !isValidDriveId(rawDriveId)) return { driveFileId: '', driveUrl: '' };
  try {
    var existingFile = DriveApp.getFileById(rawDriveId);
    if (!existingFile || existingFile.isTrashed()) {
      return { driveFileId: '', driveUrl: '' };
    }

    var archiveIter = DriveApp.getFoldersByName(DIGARSARI_CONFIG.ARCHIVE_ROOT_FOLDER || 'DIGARSARI_ARCHIVE');
    if (archiveIter.hasNext()) {
      var archiveRootId = archiveIter.next().getId();
      var parents = existingFile.getParents();
      var isAllowed = false;
      while (parents.hasNext()) {
        var p = parents.next();
        if (p && !p.isTrashed() && isFolderInsideArchiveRoot_(p, archiveRootId)) {
          isAllowed = true;
          break;
        }
      }
      if (!isAllowed) {
        return { driveFileId: '', driveUrl: '' };
      }
    }

    // Pastikan akses view berkas sesuai kebijakan konfigurasi saat ditautkan ke arsip
    applyConfiguredDriveSharing(existingFile);

    return { driveFileId: existingFile.getId(), driveUrl: existingFile.getUrl() };
  } catch (err) {
    return { driveFileId: '', driveUrl: '' };
  }
}

/**
 * Mencabut akses publik dan memindahkan berkas Drive ke Trash secara aman.
 */
function safeTrashDriveFile(fileId) {
  var cleanId = String(fileId || '').trim();
  if (!cleanId || !isValidDriveId(cleanId)) return;
  try {
    var file = DriveApp.getFileById(cleanId);
    try {
      file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    } catch (revokeErr) { }
    file.setTrashed(true);
  } catch (err) {
    Logger.log('Gagal memindahkan berkas Drive ke Trash (' + cleanId + '): ' + err.message);
  }
}

/**
 * Memvalidasi dan menormalkan URL pratinjau berkas Google Drive berdasarkan File ID.
 * @param {string} fileId
 * @param {string} fileUrl
 * @returns {string}
 */
function sanitizeDriveFileUrl(fileId, fileUrl) {
  var cleanId = isValidDriveId(fileId) ? String(fileId).trim() : '';
  if (!cleanId) return '';
  var raw = String(fileUrl || '').trim();
  if (
    raw &&
    /^https:\/\/(drive|docs)\.google\.com\//i.test(raw) &&
    raw.indexOf(cleanId) !== -1
  ) {
    return raw;
  }
  return 'https://drive.google.com/file/d/' + cleanId + '/view';
}

/**
 * Memindahkan berkas Drive lama ke sampah jika digantikan dengan berkas baru yang berbeda.
 * @param {string} oldFileId
 * @param {string} newFileId
 */
function safeReplaceDriveFile_(oldFileId, newFileId) {
  var oldClean = String(oldFileId || '').trim();
  var newClean = String(newFileId || '').trim();
  if (oldClean && newClean && oldClean !== newClean && isValidDriveId(oldClean)) {
    safeTrashDriveFile(oldClean);
  }
}

function sanitizeDriveFolderUrl(folderId, rawUrl) {
  var cleanId = String(folderId || '').trim();
  var candidate = String(rawUrl || '').trim();
  if (/^https:\/\/drive\.google\.com\/drive\/(u\/\d+\/)?folders\/[a-zA-Z0-9_-]+/i.test(candidate)) {
    return candidate;
  }
  if (isValidDriveId(cleanId)) {
    return 'https://drive.google.com/drive/folders/' + encodeURIComponent(cleanId);
  }
  return '';
}

function sanitizeDokumentasiPhotosList(rawPhotos) {
  if (!Array.isArray(rawPhotos)) return [];
  var sanitized = [];
  for (var i = 0; i < rawPhotos.length; i++) {
    var item = rawPhotos[i];
    if (!item || typeof item !== 'object') continue;
    var cleanFileId = String(item.file_id || '').trim();
    if (!isValidDriveId(cleanFileId)) continue;

    var encodedId = encodeURIComponent(cleanFileId);
    sanitized.push({
      file_id: cleanFileId,
      file_name: sanitizeSheetText(item.file_name || '', 180),
      caption: sanitizeSheetText(item.caption || '', 300),
      thumb_url: 'https://drive.google.com/thumbnail?id=' + encodedId + '&sz=w800',
      preview_url: 'https://drive.google.com/file/d/' + encodedId + '/preview',
      uploaded_at: String(item.uploaded_at || '')
    });
  }
  return sanitized;
}
