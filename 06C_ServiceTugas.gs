function mapTugasRecord_(row, rowIndex, tCols) {
  var cols = tCols || getSchemaColumnMap0('TUGAS');
  var tglSptVal = row[cols.TGL_SPT] || '';
  var ym = parseYearMonth(tglSptVal);
  var nomorSpt = cleanDisplayCellText_(row[cols.NOMOR_SPT], '');
  var kodeKlas = extractKodeKlasifikasiFromDoc_(
    null,
    nomorSpt,
    cols.KODE_KLASIFIKASI !== undefined ? row[cols.KODE_KLASIFIKASI] : ''
  );
  var stampSource = (cols.UPDATED_AT !== undefined && row[cols.UPDATED_AT]) ? row[cols.UPDATED_AT] : row[cols.CREATED_AT];

  return {
    id: String(row[cols.ID] || ('TGS-' + rowIndex)).trim(),
    type: 'TUGAS',
    no_urut: cleanDisplayCellText_(row[cols.NO_URUT], String(rowIndex)),
    tahun: String(ym.year || ''),
    kode_klasifikasi: kodeKlas,
    sumber_dasar: cleanDisplayCellText_(row[cols.SUMBER_DASAR], 'INSTRUKSI_KADES'),
    id_surat_masuk: String(row[cols.ID_SURAT_MASUK] || '').trim(),
    dasar_tugas: cleanDisplayCellText_(row[cols.DASAR_TUGAS], ''),
    nomor_spt: nomorSpt,
    tgl_spt: formatDateYMD(tglSptVal),
    maksud_tugas: cleanDisplayCellText_(row[cols.MAKSUD_TUGAS], ''),
    tgl_berangkat: formatDateYMD(row[cols.TGL_BERANGKAT]),
    tgl_kembali: formatDateYMD(row[cols.TGL_KEMBALI]),
    waktu_kegiatan: cleanDisplayCellText_(row[cols.WAKTU_KEGIATAN], '08.00 WIB s.d selesai'),
    tempat_berangkat: cleanDisplayCellText_(row[cols.TEMPAT_BERANGKAT], 'Kantor Desa Selasari'),
    tempat_tujuan: cleanDisplayCellText_(row[cols.TEMPAT_TUJUAN], ''),
    alat_angkutan: cleanDisplayCellText_(row[cols.ALAT_ANGKUTAN], 'Kendaraan Pribadi'),
    pelaksana_utama: cleanDisplayCellText_(row[cols.PELAKSANA_UTAMA], ''),
    pelaksana_jabatan: cleanDisplayCellText_(row[cols.PELAKSANA_JABATAN], ''),
    pelaksana_tgl_lahir: formatDateYMD(row[cols.PELAKSANA_TGL_LAHIR]),
    pengikut: parseJsonSafe(row[cols.PENGIKUT_JSON], []),
    ttd_delegasi: cleanDisplayCellText_(row[cols.TTD_DELEGASI], 'KADES'),
    hasil_kegiatan: cleanDisplayCellText_(row[cols.HASIL_KEGIATAN], ''),
    pengunggah: cleanDisplayCellText_(row[cols.PENGUNGGAH], ''),
    created_at: row[cols.CREATED_AT] ? formatDateSafe(row[cols.CREATED_AT]) : '',
    updated_stamp: stampSource ? formatDateSafe(stampSource) : ''
  };
}

/* ------------------------------------------------------------------------- */
/* 1. MODUL SURAT TUGAS (SPT), SPPD & PELAKSANA (PEGAWAI)                    */
/* ------------------------------------------------------------------------- */

function getTugasAndPegawaiBackend(year, sessionToken) {
  try {
    requireAuth(sessionToken);

    var ss = getSpreadsheet();
    if (!ss.getSheetByName('TUGAS') || !ss.getSheetByName('PEGAWAI')) {
      ensureSheetsExist(ss);
    }

    var targetYearStr = String(year || new Date().getFullYear()).trim();
    var tugasList = [];
    var pegawaiList = [];

    var dataT = getSheetValuesCached(ss, 'TUGAS');
    var tCols = resolveSheetColumnMap0('TUGAS', dataT[0]);
    for (var i = 1; i < dataT.length; i++) {
      var row = dataT[i];
      if (row[tCols.ID] || row[tCols.NOMOR_SPT] || row[tCols.TGL_SPT]) {
        var tObj = mapTugasRecord_(row, i, tCols);
        if (!targetYearStr || targetYearStr === 'ALL' || tObj.tahun === targetYearStr || tObj.tahun === '0' || tObj.tahun === '') {
          if (!tObj.tahun) tObj.tahun = targetYearStr;
          tugasList.push(tObj);
        }
      }
    }

    var dataP = getSheetValuesCached(ss, 'PEGAWAI');
    var pCols = resolveSheetColumnMap0('PEGAWAI', dataP[0]);
    for (var p = 1; p < dataP.length; p++) {
      var pRow = dataP[p];
      if (pRow[pCols.ID] || pRow[pCols.NAMA]) {
        pegawaiList.push({
          id: String(pRow[pCols.ID] || ('PEG-' + p)).trim(),
          nama: cleanDisplayCellText_(pRow[pCols.NAMA], ''),
          jabatan: cleanDisplayCellText_(pRow[pCols.JABATAN], ''),
          tgl_lahir: formatDateYMD(pRow[pCols.TGL_LAHIR])
        });
      }
    }

    return enrichApiResponse({
      success: true,
      tugas: tugasList,
      pegawai: pegawaiList
    });
  } catch (err) {
    return enrichApiResponse({ success: false, message: err.message, tugas: [], pegawai: [] });
  }
}

function saveTugasBackend(payload, currentUser, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
    assertCanMutateArchive(actor);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  if (!payload || typeof payload !== 'object') {
    return enrichApiResponse({ success: false, message: 'Payload Surat Tugas tidak valid.' });
  }

  var safeNoUrutInput = sanitizeSheetText(payload.no_urut, 30);
  var safeSumberDasar = sanitizeSheetText(payload.sumber_dasar, 80);
  var safeIdSuratMasuk = sanitizeSheetText(payload.id_surat_masuk, 120);
  var safeDasarTugas = sanitizeSheetText(payload.dasar_tugas, 1000);
  var safeNomorSpt = sanitizeSheetText(payload.nomor_spt, 150);
  var safeTglSpt = sanitizeSheetText(payload.tgl_spt, 30);
  var safeMaksudTugas = sanitizeSheetText(payload.maksud_tugas, 1500);
  var safeTglBerangkat = sanitizeSheetText(payload.tgl_berangkat, 30);
  var safeTglKembali = sanitizeSheetText(payload.tgl_kembali, 30);
  var safeWaktuKegiatan = sanitizeSheetText(payload.waktu_kegiatan, 150);
  var safeTempatBerangkat = sanitizeSheetText(payload.tempat_berangkat, 250);
  var safeTempatTujuan = sanitizeSheetText(payload.tempat_tujuan, 250);
  var safeAlatAngkutan = sanitizeSheetText(payload.alat_angkutan, 150);
  var safePelaksanaUtama = sanitizeSheetText(payload.pelaksana_utama, 200);
  var safePelaksanaJabatan = sanitizeSheetText(payload.pelaksana_jabatan, 200);
  var safePelaksanaTglLahir = sanitizeSheetText(payload.pelaksana_tgl_lahir, 30);
  var safeTtdDelegasi = sanitizeSheetText(payload.ttd_delegasi, 60);
  var safeHasilKegiatan = sanitizeSheetText(payload.hasil_kegiatan, 2000);
  var expectedStamp = String(payload.expected_updated_at || '').trim();

  var rawPengikut = Array.isArray(payload.pengikut) ? payload.pengikut : [];
  var sanitizedPengikut = rawPengikut.map(function (p) {
    if (!p || typeof p !== 'object') return p;
    var copy = {};
    Object.keys(p).forEach(function (k) {
      copy[k] = (typeof p[k] === 'string') ? sanitizeSheetText(p[k], 300) : p[k];
    });
    return copy;
  });
  var pengikutJson = JSON.stringify(sanitizedPengikut);

  return executeIdempotentMutation(payload, actor, 'TUGAS', function () {
    var ss = getSpreadsheet();
    if (!ss.getSheetByName('TUGAS')) ensureSheetsExist(ss);
    invalidateSheetCache('TUGAS');
    var sheet = ss.getSheetByName('TUGAS');
    var data = sheet.getDataRange().getValues();
    var actualHeaders = (data && data.length > 0) ? data[0] : getSchemaHeaders('TUGAS');
    var tCols = resolveSheetColumnMap0('TUGAS', actualHeaders);
    var username = actor.username || actor.name;

    if (payload.id) {
      for (var i = 1; i < data.length; i++) {
        if (String(data[i][tCols.ID]) === String(payload.id)) {
          var existingRow = data[i];
          var existingCreator = String(existingRow[tCols.PENGUNGGAH] || '').trim();
          if (!isOwnerOrPrivileged(actor, existingCreator, false)) {
            return { success: false, message: 'Akses Ditolak: Hanya Admin atau pembuat (' + (existingCreator || '-') + ') yang dapat mengubah Surat Tugas ini.' };
          }
          var stampVal = (tCols.UPDATED_AT !== undefined && existingRow[tCols.UPDATED_AT]) ? existingRow[tCols.UPDATED_AT] : existingRow[tCols.CREATED_AT];
          if (hasTimestampConflict(stampVal, expectedStamp)) {
            return { success: false, message: 'Konflik Data: Surat Tugas ini baru saja diubah oleh pengguna lain. Muat ulang data terlebih dahulu.', _skipIdempotencyCache: true };
          }

          var now = new Date();
          var updatedTugasRow = buildSchemaRow('TUGAS', {
            ID: existingRow[tCols.ID],
            NO_URUT: safeNoUrutInput || String(existingRow[tCols.NO_URUT] || '').trim(),
            SUMBER_DASAR: safeSumberDasar,
            ID_SURAT_MASUK: safeIdSuratMasuk,
            DASAR_TUGAS: safeDasarTugas,
            NOMOR_SPT: safeNomorSpt,
            TGL_SPT: safeTglSpt,
            MAKSUD_TUGAS: safeMaksudTugas,
            TGL_BERANGKAT: safeTglBerangkat,
            TGL_KEMBALI: safeTglKembali,
            WAKTU_KEGIATAN: safeWaktuKegiatan,
            TEMPAT_BERANGKAT: safeTempatBerangkat,
            TEMPAT_TUJUAN: safeTempatTujuan,
            ALAT_ANGKUTAN: safeAlatAngkutan,
            PELAKSANA_UTAMA: safePelaksanaUtama,
            PELAKSANA_JABATAN: safePelaksanaJabatan,
            PELAKSANA_TGL_LAHIR: safePelaksanaTglLahir,
            PENGIKUT_JSON: pengikutJson,
            TTD_DELEGASI: safeTtdDelegasi,
            HASIL_KEGIATAN: safeHasilKegiatan,
            PENGUNGGAH: existingRow[tCols.PENGUNGGAH] || username,
            CREATED_AT: existingRow[tCols.CREATED_AT] || now,
            UPDATED_AT: now
          }, existingRow, actualHeaders);
          sheet.getRange(i + 1, 1, 1, updatedTugasRow.length).setValues([updatedTugasRow]);

          logActivity(username, actor.name, 'UPDATE_TUGAS', 'TUGAS', payload.id, 'Mengubah Surat Tugas: ' + safeNomorSpt);
          return { success: true, message: 'Surat Tugas berhasil diperbarui!', id: payload.id };
        }
      }
      return { success: false, message: 'Surat Tugas tidak ditemukan (mungkin telah dihapus pengguna lain).' };
    }

    var yr = safeTglSpt ? safeTglSpt.split('-')[0] : new Date().getFullYear().toString();
    var safeNoUrut = resolveSafeNextNoUrut(sheet, yr, tCols.TGL_SPT, tCols.NO_URUT, safeNoUrutInput);
    var finalNomorSpt = safeNomorSpt;
    if (safeNoUrut !== safeNoUrutInput && finalNomorSpt && finalNomorSpt.indexOf('/' + safeNoUrutInput + '-') !== -1) {
      finalNomorSpt = finalNomorSpt.replace('/' + safeNoUrutInput + '-', '/' + safeNoUrut + '-');
    }

    var newId = Utilities.getUuid();
    var nowNew = new Date();
    sheet.appendRow(buildSchemaRow('TUGAS', {
      ID: newId,
      NO_URUT: safeNoUrut,
      SUMBER_DASAR: safeSumberDasar,
      ID_SURAT_MASUK: safeIdSuratMasuk,
      DASAR_TUGAS: safeDasarTugas,
      NOMOR_SPT: finalNomorSpt,
      TGL_SPT: safeTglSpt,
      MAKSUD_TUGAS: safeMaksudTugas,
      TGL_BERANGKAT: safeTglBerangkat,
      TGL_KEMBALI: safeTglKembali,
      WAKTU_KEGIATAN: safeWaktuKegiatan,
      TEMPAT_BERANGKAT: safeTempatBerangkat,
      TEMPAT_TUJUAN: safeTempatTujuan,
      ALAT_ANGKUTAN: safeAlatAngkutan,
      PELAKSANA_UTAMA: safePelaksanaUtama,
      PELAKSANA_JABATAN: safePelaksanaJabatan,
      PELAKSANA_TGL_LAHIR: safePelaksanaTglLahir,
      PENGIKUT_JSON: pengikutJson,
      TTD_DELEGASI: safeTtdDelegasi,
      HASIL_KEGIATAN: safeHasilKegiatan,
      PENGUNGGAH: username,
      CREATED_AT: nowNew,
      UPDATED_AT: nowNew
    }, [], actualHeaders));

    logActivity(username, actor.name, 'ADD_TUGAS', 'TUGAS', newId, 'Menambah Surat Tugas baru: ' + finalNomorSpt);
    return { success: true, message: 'Surat Tugas baru berhasil disimpan (' + finalNomorSpt + ')!', id: newId };
  });
}

function deleteTugasBackend(id, currentUser, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken);
    assertCanMutateArchive(actor);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  if (!id || String(id).trim() === '') {
    return enrichApiResponse({ success: false, message: 'ID Surat Tugas tidak valid.' });
  }

  return executeWithScriptLock(function () {
    var ss = getSpreadsheet();
    invalidateSheetCache('TUGAS');
    var sheet = ss.getSheetByName('TUGAS');
    if (!sheet) return { success: false, message: 'Tabel TUGAS tidak ditemukan.' };

    var data = sheet.getDataRange().getValues();
    var tCols = resolveSheetColumnMap0('TUGAS', data[0]);
    var username = actor.username || actor.name;

    for (var i = 1; i < data.length; i++) {
      if (String(data[i][tCols.ID]) === String(id)) {
        var existingCreator = String(data[i][tCols.PENGUNGGAH] || '').trim();
        if (!isOwnerOrPrivileged(actor, existingCreator, false)) {
          return { success: false, message: 'Akses Ditolak: Hanya Admin atau pembuat (' + (existingCreator || '-') + ') yang dapat menghapus Surat Tugas ini.' };
        }

        var nomorSpt = String(data[i][tCols.NOMOR_SPT]);
        sheet.deleteRow(i + 1);
        logActivity(username, actor.name, 'DELETE_TUGAS', 'TUGAS', id, 'Menghapus Surat Tugas: ' + nomorSpt);
        return { success: true, message: 'Surat Tugas berhasil dihapus.' };
      }
    }
    return { success: false, message: 'Surat Tugas tidak ditemukan.' };
  });
}

function savePegawaiBackend(payload, currentUser, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken, ['ADMIN', 'KADES', 'SEKDES', 'KAUR']);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  if (!payload || typeof payload !== 'object') {
    return enrichApiResponse({ success: false, message: 'Payload pelaksana tugas tidak valid.' });
  }

  var safeNama = sanitizeSheetText(payload.nama, 200);
  var safeJabatan = sanitizeSheetText(payload.jabatan, 200);
  var safeTglLahir = sanitizeSheetText(payload.tgl_lahir, 30);

  if (!safeNama || !safeJabatan) {
    return enrichApiResponse({ success: false, message: 'Nama dan jabatan pelaksana tugas wajib diisi.' });
  }

  return executeIdempotentMutation(payload, actor, 'PEGAWAI', function () {
    var ss = getSpreadsheet();
    if (!ss.getSheetByName('PEGAWAI')) ensureSheetsExist(ss);
    invalidateSheetCache('PEGAWAI');
    var sheet = ss.getSheetByName('PEGAWAI');
    var data = sheet.getDataRange().getValues();
    var actualHeaders = (data && data.length > 0) ? data[0] : getSchemaHeaders('PEGAWAI');
    var pCols = resolveSheetColumnMap0('PEGAWAI', actualHeaders);
    var username = actor.username || actor.name;

    if (payload.id) {
      for (var i = 1; i < data.length; i++) {
        if (String(data[i][pCols.ID]) === String(payload.id)) {
          var existingRow = data[i];
          var updatedPegRow = buildSchemaRow('PEGAWAI', {
            ID_PEGAWAI: existingRow[pCols.ID],
            ID: existingRow[pCols.ID],
            NAMA_LENGKAP: safeNama,
            NAMA: safeNama,
            JABATAN: safeJabatan,
            TANGGAL_LAHIR: safeTglLahir,
            TGL_LAHIR: safeTglLahir,
            CREATED_AT: existingRow[pCols.CREATED_AT] || new Date()
          }, existingRow, actualHeaders);
          sheet.getRange(i + 1, 1, 1, updatedPegRow.length).setValues([updatedPegRow]);

          logActivity(username, actor.name, 'UPDATE_PEGAWAI', 'PEGAWAI', payload.id, 'Memperbarui pelaksana tugas: ' + safeNama);
          return { success: true, message: 'Data pelaksana tugas berhasil diperbarui!' };
        }
      }
      return { success: false, message: 'Data pelaksana tugas tidak ditemukan (mungkin telah dihapus pengguna lain).' };
    }

    var newId = Utilities.getUuid();
    sheet.appendRow(buildSchemaRow('PEGAWAI', {
      ID_PEGAWAI: newId,
      ID: newId,
      NAMA_LENGKAP: safeNama,
      NAMA: safeNama,
      JABATAN: safeJabatan,
      TANGGAL_LAHIR: safeTglLahir,
      TGL_LAHIR: safeTglLahir,
      CREATED_AT: new Date()
    }, [], actualHeaders));
    logActivity(username, actor.name, 'ADD_PEGAWAI', 'PEGAWAI', newId, 'Menambah pelaksana tugas: ' + safeNama);
    return { success: true, message: 'Pelaksana tugas baru berhasil ditambahkan!' };
  });
}

function deletePegawaiBackend(id, currentUser, sessionToken) {
  var actor;
  try {
    actor = requireAuth(sessionToken, ['ADMIN', 'KADES', 'SEKDES', 'KAUR']);
  } catch (authErr) {
    return enrichApiResponse({ success: false, message: authErr.message });
  }

  if (!id || String(id).trim() === '') {
    return enrichApiResponse({ success: false, message: 'ID pelaksana tugas tidak valid.' });
  }

  return executeWithScriptLock(function () {
    var ss = getSpreadsheet();
    invalidateSheetCache('PEGAWAI');
    var sheet = ss.getSheetByName('PEGAWAI');
    if (!sheet) return { success: false, message: 'Tabel PEGAWAI tidak ditemukan.' };
    var data = sheet.getDataRange().getValues();
    var pCols = resolveSheetColumnMap0('PEGAWAI', data[0]);
    var username = actor.username || actor.name;

    for (var i = 1; i < data.length; i++) {
      if (String(data[i][pCols.ID]) === String(id)) {
        var namaPeg = String(data[i][pCols.NAMA] || '-');
        sheet.deleteRow(i + 1);
        logActivity(username, actor.name, 'DELETE_PEGAWAI', 'PEGAWAI', id, 'Menghapus pelaksana tugas: ' + namaPeg);
        return { success: true, message: 'Data pelaksana tugas berhasil dihapus.' };
      }
    }
    return { success: false, message: 'Data tidak ditemukan.' };
  });
}
