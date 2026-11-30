/**
 * ============================================================================
 * DIGARSARI BACKEND - LAYER 5: DOMAIN SERVICES
 * File: ServiceDomain.gs
 * Deskripsi:
 * - Dashboard Statistics & Monthly Analytics
 * - CRUD Surat Masuk, Surat Keluar, & Berita Acara (Header-Aware Mapping)
 * - Bukti Pengiriman / Ekspedisi & Verifikasi Pimpinan
 * ============================================================================
 */

/* ------------------------------------------------------------------------- */
/* 2. DASHBOARD, STATISTIK & AGENDA SERVICE                                  */
/* ------------------------------------------------------------------------- */

function checkDatabaseRevisionBackend(sessionToken) {
  try {
    requireAuth(sessionToken);
    return enrichApiResponse({ success: true, revision: getCurrentDatabaseRevision() });
  } catch (err) {
    return enrichApiResponse({ success: false, message: err.message });
  }
}

function readAllAgendaRecordsSinglePass(ss, targetYearStr) {
  var masukData = getSheetValuesCached(ss, 'SURAT_MASUK');
  var keluarData = getSheetValuesCached(ss, 'SURAT_KELUAR');
  var baData = getSheetValuesCached(ss, 'BERITA_ACARA');

  var mIdx = resolveSheetColumnMap0('SURAT_MASUK', masukData[0]);
  var kIdx = resolveSheetColumnMap0('SURAT_KELUAR', keluarData[0]);
  var bIdx = resolveSheetColumnMap0('BERITA_ACARA', baData[0]);

  var list = [];
  var totalAllYears = 0;

  var matchYear = function (rowYr) {
    return (!targetYearStr || targetYearStr === 'ALL' || rowYr === targetYearStr || rowYr.indexOf(targetYearStr) !== -1 || rowYr === '0' || rowYr === '');
  };

  for (var m = 1; m < masukData.length; m++) {
    var rowM = masukData[m];
    if (rowM[mIdx.ID] || rowM[mIdx.NO_URUT] || rowM[mIdx.TGL_TERIMA] || rowM[mIdx.NO_SURAT]) {
      totalAllYears++;
      var recM = mapSuratMasukRecord_(rowM, m, mIdx);
      if (matchYear(recM.tahun)) {
        if (!recM.tahun) recM.tahun = targetYearStr;
        list.push(recM);
      }
    }
  }

  for (var k = 1; k < keluarData.length; k++) {
    var rowK = keluarData[k];
    if (rowK[kIdx.ID] || rowK[kIdx.NO_URUT] || rowK[kIdx.TGL_KIRIM] || rowK[kIdx.NO_SURAT]) {
      totalAllYears++;
      var recK = mapSuratKeluarRecord_(rowK, k, kIdx);
      if (matchYear(recK.tahun)) {
        if (!recK.tahun) recK.tahun = targetYearStr;
        list.push(recK);
      }
    }
  }

  for (var b = 1; b < baData.length; b++) {
    var rowB = baData[b];
    if (rowB[bIdx.ID] || rowB[bIdx.NO_URUT] || rowB[bIdx.TGL_BA] || rowB[bIdx.NO_BA] || rowB[bIdx.RINGKASAN]) {
      totalAllYears++;
      var recB = mapBeritaAcaraRecord_(rowB, b, bIdx);
      if (matchYear(recB.tahun)) {
        if (!recB.tahun) recB.tahun = targetYearStr;
        list.push(recB);
      }
    }
  }

  list.sort(function (a, b) {
    var numA = parseInt(String(a.no_urut || '').replace(/[^0-9]/g, ''), 10);
    var numB = parseInt(String(b.no_urut || '').replace(/[^0-9]/g, ''), 10);
    var isNumA = !isNaN(numA);
    var isNumB = !isNaN(numB);

    if (isNumA && isNumB && numA !== numB) return numA - numB;
    if (isNumA && !isNumB) return -1;
    if (!isNumA && isNumB) return 1;

    var strComp = String(a.no_urut || '').localeCompare(String(b.no_urut || ''));
    if (strComp !== 0) return strComp;

    return String(a.tgl_utama || '').localeCompare(String(b.tgl_utama || ''));
  });

  return { list: list, totalAllYears: totalAllYears };
}

function buildMonthlyAnalyticsBreakdown_(recentAgenda, tugasData, tCols, targetYearStr) {
  var monthNames = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  var buckets = [];
  for (var m = 0; m < 12; m++) {
    buckets.push({
      month: m + 1,
      label: monthNames[m],
      masuk: 0,
      keluar: 0,
      beritaAcara: 0,
      tugas: 0
    });
  }

  var agendaList = Array.isArray(recentAgenda) ? recentAgenda : [];
  for (var i = 0; i < agendaList.length; i++) {
    var item = agendaList[i];
    var mNum = parseInt(item && item._monthNum ? item._monthNum : 0, 10);
    if (mNum >= 1 && mNum <= 12) {
      var targetBucket = buckets[mNum - 1];
      if (item.type === 'MASUK') targetBucket.masuk++;
      else if (item.type === 'KELUAR') targetBucket.keluar++;
      else if (item.type === 'BERITA_ACARA') targetBucket.beritaAcara++;
    }
  }

  if (Array.isArray(tugasData) && tCols) {
    var yrClean = String(targetYearStr || '').trim();
    for (var t = 1; t < tugasData.length; t++) {
      var tRow = tugasData[t];
      if (!tRow || (!tRow[tCols.ID] && !tRow[tCols.NOMOR_SPT] && !tRow[tCols.TGL_SPT])) continue;
      var tDate = tRow[tCols.TGL_SPT] || tRow[tCols.TGL_BERANGKAT] || '';
      var ymT = parseYearMonth(tDate);
      var rowYrT = String(ymT.year || '');
      if (!yrClean || yrClean === 'ALL' || rowYrT === yrClean) {
        var tMonth = parseInt(ymT.month || 0, 10);
        if (tMonth >= 1 && tMonth <= 12) {
          buckets[tMonth - 1].tugas++;
        }
      }
    }
  }

  return buckets;
}

function getDashboardStatsBackend(year, sessionToken) {
  try {
    var actor = requireAuth(sessionToken);
    var ss = getSpreadsheet();
    var targetYearStr = String(year || new Date().getFullYear()).trim();
    var currentMonthInt = new Date().getMonth() + 1;

    var parsed = readAllAgendaRecordsSinglePass(ss, targetYearStr);
    var recentAgenda = parsed.list;
    var tugasData = getSheetValuesCached(ss, 'TUGAS');
    var tCols = resolveSheetColumnMap0('TUGAS', tugasData[0]);
    var monthlyAnalytics = buildMonthlyAnalyticsBreakdown_(recentAgenda, tugasData, tCols, targetYearStr);

    var masukYear = 0, masukMonth = 0;
    var keluarYear = 0, keluarMonth = 0;
    var baYear = 0, baMonth = 0;

    for (var i = 0; i < recentAgenda.length; i++) {
      var item = recentAgenda[i];
      if (item.type === 'MASUK') {
        masukYear++;
        if (item._monthNum === currentMonthInt) masukMonth++;
      } else if (item.type === 'KELUAR') {
        keluarYear++;
        if (item._monthNum === currentMonthInt) keluarMonth++;
      } else if (item.type === 'BERITA_ACARA') {
        baYear++;
        if (item._monthNum === currentMonthInt) baMonth++;
      }
      delete item._monthNum;
    }

    var usersList = [];
    if (String(actor.role || '').toUpperCase() === 'ADMIN') {
      var usersRes = getUsersBackend(actor, sessionToken);
      usersList = usersRes.users || [];
    }
    var appConfig = getConfigBackend();

    var logData = getSheetValuesCached(ss, 'LOG_AKTIVITAS');
    var logIdx = resolveSheetColumnMap0('LOG_AKTIVITAS', logData[0]);
    var recentLogs = [];
    for (var k = logData.length - 1; k >= 1 && recentLogs.length < DIGARSARI_CONFIG.MAX_DASHBOARD_LOGS; k--) {
      if (logData[k][logIdx.ID] || logData[k][logIdx.WAKTU] || logData[k][logIdx.AKTIVITAS]) {
        recentLogs.push({
          id: String(logData[k][logIdx.ID] || k),
          waktu: formatDateSafe(logData[k][logIdx.WAKTU]),
          user: String(logData[k][logIdx.USERNAME] || logData[k][logIdx.NAMA] || 'system'),
          aktivitas: String(logData[k][logIdx.AKTIVITAS] || '-'),
          ket: String(logData[k][logIdx.KETERANGAN] || logData[k][logIdx.TARGET_SHEET] || '-')
        });
      }
    }

    return enrichApiResponse({
      success: true,
      revision: getCurrentDatabaseRevision(),
      users: usersList,
      config: appConfig,
      stats: {
        masukYear: masukYear,
        masukMonth: masukMonth,
        keluarYear: keluarYear,
        keluarMonth: keluarMonth,
        baYear: baYear,
        baMonth: baMonth,
        totalDocs: parsed.totalAllYears,
        recentAgenda: recentAgenda,
        recentLogs: recentLogs,
        totalLogsCount: Math.max(0, logData.length - 1),
        monthlyAnalytics: monthlyAnalytics
      }
    });
  } catch (err) {
    return enrichApiResponse({ success: false, message: err.message });
  }
}

function fetchAllAgendaBackend(year, sessionToken) {
  try {
    requireAuth(sessionToken);
    var ss = getSpreadsheet();
    var targetYearStr = String(year || new Date().getFullYear()).trim();
    var parsed = readAllAgendaRecordsSinglePass(ss, targetYearStr);
    parsed.list.forEach(function (item) { delete item._monthNum; });
    return enrichApiResponse({
      success: true,
      list: parsed.list,
      totalAllYears: parsed.totalAllYears
    });
  } catch (err) {
    return enrichApiResponse({
      success: false,
      message: err.message,
      list: []
    });
  }
}

/* ------------------------------------------------------------------------- */
/* 3. CROSS-MODULE DOCUMENT RELATIONAL RESOLVER (DOCUMENT HUB)               */
/* ------------------------------------------------------------------------- */

function getRelatedDocumentsBundleBackend(sourceType, recordId, sessionToken) {
  try {
    requireAuth(sessionToken);

    var cleanType = String(sourceType || '').trim().toUpperCase();
    var cleanId = String(recordId || '').trim();
    if (!cleanType || !cleanId) {
      return enrichApiResponse({ success: false, message: 'Parameter dokumen sumber tidak lengkap.' });
    }

    var ss = getSpreadsheet();
    var masukData = getSheetValuesCached(ss, 'SURAT_MASUK');
    var keluarData = getSheetValuesCached(ss, 'SURAT_KELUAR');
    var baData = getSheetValuesCached(ss, 'BERITA_ACARA');
    var tugasData = getSheetValuesCached(ss, 'TUGAS');
    var dokData = getSheetValuesCached(ss, 'DOKUMENTASI');

    var mIdx = resolveSheetColumnMap0('SURAT_MASUK', masukData[0]);
    var kIdx = resolveSheetColumnMap0('SURAT_KELUAR', keluarData[0]);
    var bIdx = resolveSheetColumnMap0('BERITA_ACARA', baData[0]);
    var tCols = resolveSheetColumnMap0('TUGAS', tugasData[0]);
    var dCols = resolveSheetColumnMap0('DOKUMENTASI', dokData[0]);

    var primaryRecord = null;
    var relatedSuratMasuk = null;
    var relatedTugasList = [];
    var relatedDokumentasiList = [];
    var relatedBeritaAcaraList = [];

    if (cleanType === 'MASUK') {
      for (var m = 1; m < masukData.length; m++) {
        var mId = String(masukData[m][mIdx.ID] || ('SM-' + m)).trim();
        if (mId === cleanId) {
          primaryRecord = mapSuratMasukRecord_(masukData[m], m, mIdx);
          delete primaryRecord._monthNum;
          relatedSuratMasuk = primaryRecord;
          break;
        }
      }
    } else if (cleanType === 'KELUAR') {
      for (var k = 1; k < keluarData.length; k++) {
        var kId = String(keluarData[k][kIdx.ID] || ('SK-' + k)).trim();
        if (kId === cleanId) {
          primaryRecord = mapSuratKeluarRecord_(keluarData[k], k, kIdx);
          delete primaryRecord._monthNum;
          break;
        }
      }
    } else if (cleanType === 'BERITA_ACARA') {
      for (var b = 1; b < baData.length; b++) {
        var bId = String(baData[b][bIdx.ID] || '').trim();
        var bFallback = 'BA-ROW-' + (b + 1);
        if (bId === cleanId || bFallback === cleanId) {
          primaryRecord = mapBeritaAcaraRecord_(baData[b], b, bIdx);
          delete primaryRecord._monthNum;
          break;
        }
      }
    } else if (cleanType === 'TUGAS') {
      for (var t = 1; t < tugasData.length; t++) {
        var tId = String(tugasData[t][tCols.ID] || ('TGS-' + t)).trim();
        if (tId === cleanId) {
          primaryRecord = mapTugasRecord_(tugasData[t], t, tCols);
          break;
        }
      }
    } else if (cleanType === 'DOKUMENTASI') {
      for (var d = 1; d < dokData.length; d++) {
        var dId = String(dokData[d][dCols.ID] || ('DOK-' + d)).trim();
        if (dId === cleanId) {
          primaryRecord = mapDokumentasiRecord_(dokData[d], d, dCols);
          break;
        }
      }
    }

    if (!primaryRecord) {
      return enrichApiResponse({ success: false, message: 'Data dokumen tidak ditemukan di database.' });
    }

    var refIdsToMatch = {};
    var refNosToMatch = {};
    var isValidMatchableNo = function (v) {
      var s = String(v || '').trim();
      return s !== '' && s !== '-' && s !== '--' && s.length >= 3;
    };
    refIdsToMatch[primaryRecord.id] = true;
    if (isValidMatchableNo(primaryRecord.no_surat)) refNosToMatch[primaryRecord.no_surat.toLowerCase()] = true;
    if (isValidMatchableNo(primaryRecord.nomor_spt)) refNosToMatch[primaryRecord.nomor_spt.toLowerCase()] = true;
    if (isValidMatchableNo(primaryRecord.nomor_referensi)) refNosToMatch[primaryRecord.nomor_referensi.toLowerCase()] = true;

    var linkedSmId = primaryRecord.id_surat_masuk ||
      (primaryRecord.metadata && primaryRecord.metadata.id_surat_masuk) ||
      (cleanType === 'DOKUMENTASI' ? primaryRecord.id_referensi : '');

    if (linkedSmId && !relatedSuratMasuk) {
      for (var sm = 1; sm < masukData.length; sm++) {
        var smRowId = String(masukData[sm][mIdx.ID] || ('SM-' + sm)).trim();
        if (smRowId === String(linkedSmId).trim()) {
          relatedSuratMasuk = mapSuratMasukRecord_(masukData[sm], sm, mIdx);
          delete relatedSuratMasuk._monthNum;
          refIdsToMatch[relatedSuratMasuk.id] = true;
          if (isValidMatchableNo(relatedSuratMasuk.no_surat)) {
            refNosToMatch[relatedSuratMasuk.no_surat.toLowerCase()] = true;
          }
          break;
        }
      }
    }

    for (var ti = 1; ti < tugasData.length; ti++) {
      var tObj = mapTugasRecord_(tugasData[ti], ti, tCols);
      if (cleanType === 'TUGAS' && tObj.id === primaryRecord.id) continue;
      var matchBySmId = (tObj.id_surat_masuk && refIdsToMatch[tObj.id_surat_masuk]);
      var matchByNo = false;
      if (tObj.dasar_tugas) {
        var dasarLower = tObj.dasar_tugas.toLowerCase();
        Object.keys(refNosToMatch).forEach(function (noKey) {
          if (noKey && dasarLower.indexOf(noKey) !== -1) matchByNo = true;
        });
      }
      if (matchBySmId || matchByNo) {
        relatedTugasList.push(tObj);
        refIdsToMatch[tObj.id] = true;
        if (isValidMatchableNo(tObj.nomor_spt)) refNosToMatch[tObj.nomor_spt.toLowerCase()] = true;
      }
    }

    for (var bi = 1; bi < baData.length; bi++) {
      var bObj = mapBeritaAcaraRecord_(baData[bi], bi, bIdx);
      delete bObj._monthNum;
      if (cleanType === 'BERITA_ACARA' && bObj.id === primaryRecord.id) continue;
      var baMeta = bObj.metadata || {};
      var matchBaId = (baMeta.id_referensi && refIdsToMatch[baMeta.id_referensi]) || (baMeta.id_surat_masuk && refIdsToMatch[baMeta.id_surat_masuk]);
      var matchBaNo = (baMeta.nomor_referensi && refNosToMatch[String(baMeta.nomor_referensi).toLowerCase()]);
      if (matchBaId || matchBaNo) {
        relatedBeritaAcaraList.push(bObj);
        refIdsToMatch[bObj.id] = true;
      }
    }

    for (var di = 1; di < dokData.length; di++) {
      var dObj = mapDokumentasiRecord_(dokData[di], di, dCols);
      if (cleanType === 'DOKUMENTASI' && dObj.id === primaryRecord.id) continue;
      var matchDokId = (dObj.id_referensi && refIdsToMatch[dObj.id_referensi]);
      var matchDokNo = (dObj.nomor_referensi && refNosToMatch[String(dObj.nomor_referensi).toLowerCase()]);
      if (matchDokId || matchDokNo) {
        relatedDokumentasiList.push(dObj);
      }
    }

    var attendanceInfo = {
      label: 'Keterangan',
      delegated: false,
      formattedText: '',
      keteranganText: '',
      dihadiriOlehText: '',
      menugaskanText: ''
    };

    var ketRaw = '';
    if (primaryRecord && primaryRecord.ket && String(primaryRecord.ket).trim() !== '' && String(primaryRecord.ket).trim() !== '-') {
      ketRaw = String(primaryRecord.ket).trim();
    } else if (relatedSuratMasuk && relatedSuratMasuk.ket && String(relatedSuratMasuk.ket).trim() !== '' && String(relatedSuratMasuk.ket).trim() !== '-') {
      ketRaw = String(relatedSuratMasuk.ket).trim();
    }

    var dihadiriKeluarText = '';
    if (cleanType === 'KELUAR' && primaryRecord && primaryRecord.pihak && String(primaryRecord.pihak).trim() !== '' && String(primaryRecord.pihak).trim() !== '-') {
      dihadiriKeluarText = String(primaryRecord.pihak).replace(/^Kepada\s*:\s*/i, '').trim();
    }

    var menugaskanSptText = '';
    var primaryTugas = (cleanType === 'TUGAS') ? primaryRecord : (relatedTugasList.length > 0 ? relatedTugasList[0] : null);
    if (primaryTugas && primaryTugas.pelaksana_utama && String(primaryTugas.pelaksana_utama).trim() !== '') {
      var pNama = String(primaryTugas.pelaksana_utama).trim();
      var pJab = String(primaryTugas.pelaksana_jabatan || '').trim();
      menugaskanSptText = pJab ? (pNama + ' (' + pJab + ')') : pNama;
    }

    attendanceInfo.keteranganText = ketRaw;
    attendanceInfo.dihadiriOlehText = dihadiriKeluarText;
    attendanceInfo.menugaskanText = menugaskanSptText;

    if (menugaskanSptText) {
      attendanceInfo.label = 'Menugaskan';
      attendanceInfo.delegated = true;
      attendanceInfo.formattedText = menugaskanSptText;
    } else if (dihadiriKeluarText) {
      attendanceInfo.label = 'Dihadiri oleh';
      attendanceInfo.delegated = false;
      attendanceInfo.formattedText = dihadiriKeluarText;
    } else if (ketRaw) {
      attendanceInfo.label = 'Keterangan';
      attendanceInfo.delegated = false;
      attendanceInfo.formattedText = ketRaw;
    }

    return enrichApiResponse({
      success: true,
      sourceType: cleanType,
      primaryRecord: primaryRecord,
      relatedSuratMasuk: relatedSuratMasuk,
      relatedTugasList: relatedTugasList,
      relatedBeritaAcaraList: relatedBeritaAcaraList,
      relatedDokumentasiList: relatedDokumentasiList,
      attendanceInfo: attendanceInfo
    });
  } catch (err) {
    return enrichApiResponse({ success: false, message: 'Gagal memuat dokumen terkait: ' + err.message });
  }
}
