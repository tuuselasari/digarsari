/**
 * ============================================================================
 * DIGARSARI BACKEND - LAYER 0: ENTRYPOINT & CENTRALIZED API GATEWAY
 * File: 00_Gateway.gs
 * Deskripsi:
 * - Web App Entry Point (doGet, include, testHtmlIncludes)
 * - Health Check (pingBackend)
 * - Single API Gateway (apiDispatch) dengan Default-Deny Auth Guard,
 *   Role-Based Route Guard, dan Anti-Spoofing Payload Sanitizer.
 * ============================================================================
 */

var GATEWAY_POLICY_ = {
  PUBLIC_ACTIONS: {
    'system:ping': true,
    'auth:google': true,
    'auth:login': true,
    'auth:restore': true,
    'auth:logout': true,
    'klasifikasi:list': true
  },

  ROLE_GUARDS: {
    'users:list': ['ADMIN'],
    'users:save': ['ADMIN'],

    'klasifikasi:save': ['ADMIN'],
    'klasifikasi:delete': ['ADMIN'],
    'config:save': ['ADMIN'],

    'system:saveConfig': ['ADMIN'],
    'system:saveTemplate': ['ADMIN'],

    'penduduk:importBatch': ['ADMIN'],
    'privacy:revealIdentity': ['ADMIN', 'SEKDES', 'KADES', 'KAUR', 'KASI'],

    'regulasi:list': ['ADMIN', 'SEKDES', 'KADES', 'KAUR', 'KASI'],
    'regulasi:save': ['ADMIN', 'SEKDES', 'KADES', 'KAUR', 'KASI'],
    'regulasi:status': ['ADMIN', 'SEKDES', 'KADES'],
    'regulasi:status:BERLAKU': ['ADMIN', 'SEKDES', 'KADES'],
    'regulasi:status:DIUBAH': ['ADMIN', 'SEKDES', 'KADES'],
    'regulasi:status:DICABUT': ['ADMIN', 'SEKDES', 'KADES'],
    'regulasi:status:DRAFT': ['ADMIN', 'SEKDES', 'KADES', 'KAUR'],
    'regulasi:delete': ['ADMIN', 'SEKDES', 'KADES']
  }
};

/* ------------------------------------------------------------------------- */
/* 1. WEB APP ENTRY POINT & HTML INCLUDE                                     */
/* ------------------------------------------------------------------------- */

function doGet(e) {
  try {
    return HtmlService.createTemplateFromFile('fe.04_LayoutNav').evaluate()
      .setTitle('DIGARSARI | Digital Archive Desa Selasari')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1.0');
  } catch (err) {
    var message = String(err && err.stack ? err.stack : err);
    return HtmlService.createHtmlOutput(
      '<h3>Error Sistem DIGARSARI:</h3><pre>' + escapeHtmlBasic_(message) + '</pre>'
    );
  }
}

function include(filename) {
  var cleanName = String(filename || '').trim();
  if (!cleanName) throw new Error('Nama file include tidak boleh kosong.');
  try {
    return HtmlService.createHtmlOutputFromFile(cleanName).getContent();
  } catch (err) {
    throw new Error('Gagal memuat partial HTML "' + cleanName + '": ' + (err && err.message ? err.message : err));
  }
}

function testHtmlIncludes() {
  var partials = [
    'fe.01_Styles',
    'fe.02_ApiStore',
    'fe.03_UiHelpers',
    'fe.03B_DomainControllers',
    'fe.05_Dashboard',
    'fe.06_Persuratan',
    'fe.06B_BukuAdministrasi',
    'fe.07_SuratTugas',
    'fe.08_Dokumentasi',
    'fe.09_Keterangan',
    'fe.10_Kependudukan',
    'fe.11_Regulasi',
    'fe.12_AdminUtility',
    'fe.13_ModalsHub',
    'fe.14_ModalsDomain',
    'fe.15_ExportPrint'
  ];
  var report = [];

  partials.forEach(function (name) {
    var content = HtmlService.createHtmlOutputFromFile(name).getContent();
    report.push({ file: name + '.html', status: 'OK', characters: content.length });
  });

  var rendered = HtmlService.createTemplateFromFile('fe.04_LayoutNav').evaluate();
  var result = {
    success: true,
    schemaVersion: DIGARSARI_CONFIG.SCHEMA_VERSION,
    defaultKodeDesa: DIGARSARI_CONFIG.DEFAULT_KODE_DESA,
    partialCount: report.length,
    renderedHtmlCharacters: rendered.getContent().length,
    partials: report
  };
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

function pingBackend() {
  return enrichApiResponse({
    success: true,
    status: 'OK',
    schemaVersion: (typeof DIGARSARI_CONFIG !== 'undefined' && DIGARSARI_CONFIG.SCHEMA_VERSION)
      ? DIGARSARI_CONFIG.SCHEMA_VERSION
      : '2.0',
    defaultKodeDesa: (typeof DIGARSARI_CONFIG !== 'undefined' && DIGARSARI_CONFIG.DEFAULT_KODE_DESA)
      ? DIGARSARI_CONFIG.DEFAULT_KODE_DESA
      : '01.2006',
    serverTime: formatDateSafe(new Date())
  });
}

/* ------------------------------------------------------------------------- */
/* 2. PAYLOAD SANITIZER & SINGLE API GATEWAY (apiDispatch)                   */
/* ------------------------------------------------------------------------- */

function sanitizeGatewayPayload_(rawPayload) {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    return (rawPayload !== undefined && rawPayload !== null) ? { value: rawPayload } : {};
  }
  var clean = Object.assign({}, rawPayload);
  if (clean.user !== undefined) delete clean.user;
  if (clean.currentUser !== undefined) delete clean.currentUser;
  if (clean._actor !== undefined) delete clean._actor;
  return clean;
}

function apiDispatch(action, payload, sessionToken) {
  try {
    var act = String(action || '').trim();
    if (!act) {
      return enrichApiResponse({
        success: false,
        code: 'INVALID_ACTION',
        message: 'Nama aksi API tidak boleh kosong.'
      }, { includeRevision: false });
    }

    var p = sanitizeGatewayPayload_(payload);
    var isPublic = Boolean(GATEWAY_POLICY_.PUBLIC_ACTIONS[act]);
    var actor = null;

    if (!isPublic) {
      var allowedRoles = GATEWAY_POLICY_.ROLE_GUARDS[act] || null;
      actor = requireAuth(sessionToken, allowedRoles);
    }

    return routeGatewayAction_(act, p, sessionToken, actor);
  } catch (err) {
    return enrichApiResponse({
      success: false,
      message: err && err.message ? err.message : 'Kesalahan pada API Gateway.'
    }, { includeRevision: false });
  }
}

function routeGatewayAction_(act, p, sessionToken, actor) {
  switch (act) {
    // --- PUBLIC & AUTHENTICATION ---
    case 'system:ping':
      return pingBackend();
    case 'auth:google':
      return authenticateGoogleUser();
    case 'auth:login':
      return authenticateUserPass(p.username, p.password);
    case 'auth:restore':
      return restoreLoginSession(sessionToken || p.token);
    case 'auth:logout':
      return revokeLoginSession(sessionToken || p.token);
    case 'auth:updateProfile':
      return updateMyProfileBackend(p, actor, sessionToken);

    // --- USER MANAGEMENT ---
    case 'users:list':
      return getUsersBackend(actor, sessionToken);
    case 'users:save':
      return saveOrUpdateUserBackend(p, actor, sessionToken);

    // --- SYSTEM, CONFIG & KLASIFIKASI ---
    case 'system:revision':
      return checkDatabaseRevisionBackend(sessionToken);
    case 'dashboard:stats':
      return getDashboardStatsBackend(p.year, sessionToken);

    case 'klasifikasi:list':
      return getKodeKlasifikasiBackend(p.group, p.includeInactive);
    case 'klasifikasi:save':
      return saveKlasifikasiBackend(p, actor, sessionToken);
    case 'klasifikasi:delete':
      return deleteKlasifikasiBackend(p, actor, sessionToken);

    case 'config:save':
      return saveConfigItemBackend(p, actor, sessionToken);
    case 'system:saveConfig':
      return saveSystemConfigBackend(p, sessionToken);
    case 'system:listTemplates':
      return listAllTemplatesAdminBackend(p, sessionToken);
    case 'system:saveTemplate':
      return saveTemplateKlasifikasiBackend(p, sessionToken);

    // --- DOKUMEN ARSIP & BUKTI EKSPEDISI ---
    case 'dokumen:list':
      return fetchAllAgendaBackend(p.year, sessionToken);
    case 'dokumen:nextMeta':
      return getFormMetadataDefault(p.year, p.tipe, sessionToken);
    case 'dokumen:save':
      return saveDokumenBackend(p, actor, sessionToken);
    case 'dokumen:delete':
      return deleteDokumenBackend(p.id, p.type, actor, sessionToken);

    case 'bukti:upload':
      return uploadBuktiTerimaBackend(p, actor, sessionToken);
    case 'bukti:verify':
      return verifyBuktiTerimaBackend(p, actor, sessionToken);

    case 'drive:listFiles':
      return listDriveFilesForArsipBackend(sessionToken, p.queryText, p.folderId);

    // --- SURAT TUGAS & PELAKSANA (PEGAWAI) ---
    case 'tugas:listAll':
      return getTugasAndPegawaiBackend(p.year, sessionToken);
    case 'tugas:save':
      return saveTugasBackend(p, actor, sessionToken);
    case 'tugas:delete':
      return deleteTugasBackend(p.id, actor, sessionToken);
    case 'pegawai:save':
      return savePegawaiBackend(p, actor, sessionToken);
    case 'pegawai:delete':
      return deletePegawaiBackend(p.id, actor, sessionToken);

    // --- GALERI DOKUMENTASI KEGIATAN ---
    case 'dokumentasi:list':
      return getDokumentasiListBackend(p.year, sessionToken);
    case 'dokumentasi:uploadPhoto':
      return uploadSingleDokumentasiPhotoBackend(p, actor, sessionToken);
    case 'dokumentasi:saveMetadata':
      return saveDokumentasiMetadataBackend(p, actor, sessionToken);
    case 'dokumentasi:delete':
      return deleteDokumentasiBackend(p.id, actor, sessionToken);
    case 'dokumentasi:cleanupOrphans':
      return cleanupOrphanDokumentasiUploadsBackend(p.photoIds, p.folderId, sessionToken);

    // --- CROSS-MODULE DOCUMENT HUB & PRIVACY ---
    case 'hub:related':
      return getRelatedDocumentsBundleBackend(p.sourceType, p.recordId, sessionToken);

    case 'privacy:revealIdentity':
      return revealIdentityBackend(p, sessionToken);

    // --- LAYANAN SURAT KETERANGAN ---
    case 'keterangan:templates':
      return getActiveKeteranganTemplatesBackend(sessionToken);
    case 'keterangan:lookupPenduduk':
      return lookupPendudukForKeteranganBackend(p, sessionToken);
    case 'keterangan:list':
      return getKeteranganListBackend(p, sessionToken);
    case 'keterangan:save':
      return saveKeteranganBackend(p, actor, sessionToken);
    case 'keterangan:terbitkan':
      return terbitkanKeteranganBackend(p, sessionToken);
    case 'keterangan:batalkan':
      return batalkanKeteranganBackend(p, sessionToken);
    case 'keterangan:delete':
      return deleteKeteranganBackend(p.id, sessionToken);

    // --- MUTASI KEPENDUDUKAN & IMPOR PENDUDUK ---
    case 'penduduk:importBatch':
      return importPendudukBatchBackend(p, sessionToken);

    case 'mutasi:list':
      return getMutasiListBackend(p, sessionToken);
    case 'mutasi:getDetail':
      return getMutasiDetailBackend(p.type || p.mutasi_type, p.id || p.recordId, sessionToken);
    case 'mutasi:save':
      return saveMutasiBackend(p, actor, sessionToken);
    case 'mutasi:updateStatus':
      return updateMutasiStatusBackend(p, sessionToken);
    case 'mutasi:delete':
      return deleteMutasiBackend(p, sessionToken);
    case 'mutasi:rekap':
      return getMutasiRekapBackend(p.year, sessionToken);

    // --- REGULASI & PRODUK HUKUM DESA ---
    case 'regulasi:list':
      return getRegulasiListBackend(p, sessionToken);
    case 'regulasi:save':
      return saveRegulasiBackend(p, actor, sessionToken);
    case 'regulasi:status':
      return ubahStatusRegulasiBackend(p, sessionToken);
    case 'regulasi:delete':
      return deleteRegulasiBackend(p.id, sessionToken);

    default:
      return enrichApiResponse({
        success: false,
        code: 'UNKNOWN_ACTION',
        message: 'Aksi API tidak dikenali: ' + act
      }, { includeRevision: false });
  }
}
