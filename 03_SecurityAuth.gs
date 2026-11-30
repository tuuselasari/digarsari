/**
 * ============================================================================
 * DIGARSARI BACKEND - LAYER 3: SECURITY, SESSION CACHE & RBAC GUARDS
 * File: 03_SecurityAuth.gs
 * Deskripsi:
 * - Salted SHA-256 password hashing dengan auto-migration dari legacy hash.
 * - Rate limiting login (brute-force protection).
 * - Session cache dengan per-user version revocation instan (DIGARSARI_UVER_*).
 * - Otorisasi berbasis peran (RBAC) terpusat lintas seluruh modul.
 * ============================================================================
 */

/* ------------------------------------------------------------------------- */
/* 1. CRYPTOGRAPHY & PASSWORD HASHING                                        */
/* ------------------------------------------------------------------------- */

function computeSHA256(input) {
  var rawHash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(input || ''), Utilities.Charset.UTF_8);
  var txtHash = '';
  for (var i = 0; i < rawHash.length; i++) {
    var hashVal = rawHash[i];
    if (hashVal < 0) hashVal += 256;
    if (hashVal.toString(16).length === 1) txtHash += '0';
    txtHash += hashVal.toString(16);
  }
  return txtHash;
}

function computeSaltedPasswordHash(plainPassword, existingSalt) {
  var salt = existingSalt || Utilities.getUuid().replace(/-/g, '').substring(0, 16);
  var digest = computeSHA256(salt + ':' + String(plainPassword || ''));
  return salt + ':' + digest;
}

function verifyPasswordHash(plainPassword, storedHash) {
  var stored = String(storedHash || '').trim();
  if (!stored || !plainPassword) return { valid: false, needsUpgrade: false };

  if (stored.indexOf(':') !== -1) {
    var parts = stored.split(':');
    var salt = parts[0];
    var expected = computeSaltedPasswordHash(plainPassword, salt);
    return { valid: (expected === stored), needsUpgrade: false };
  }

  var legacyDigest = computeSHA256(plainPassword);
  return { valid: (legacyDigest === stored), needsUpgrade: (legacyDigest === stored) };
}

/* ------------------------------------------------------------------------- */
/* 2. SESSION MANAGEMENT, RATE LIMIT & RBAC GUARDS                           */
/* ------------------------------------------------------------------------- */

function getUserSessionVersion_(userId) {
  var cleanId = String(userId || '').trim();
  if (!cleanId) return '1';
  try {
    var ver = PropertiesService.getScriptProperties().getProperty('DIGARSARI_UVER_' + cleanId);
    return ver ? String(ver) : '1';
  } catch (err) {
    return '1';
  }
}

function bumpUserSessionVersion_(userId) {
  var cleanId = String(userId || '').trim();
  if (!cleanId) return '1';
  var newVer = String(Date.now()) + '_' + Utilities.getUuid().substring(0, 4);
  try {
    PropertiesService.getScriptProperties().setProperty('DIGARSARI_UVER_' + cleanId, newVer);
  } catch (err) { }
  return newVer;
}

function checkLoginRateLimit_(usernameKey) {
  if (!usernameKey) return { blocked: false };
  try {
    var raw = CacheService.getScriptCache().get('LOGIN_FAIL_' + usernameKey);
    if (!raw) return { blocked: false };
    var state = JSON.parse(raw);
    if (state && state.count >= DIGARSARI_CONFIG.MAX_LOGIN_ATTEMPTS) {
      return {
        blocked: true,
        message: 'Terlalu banyak percobaan login gagal. Akun dikunci sementara selama 5 menit demi keamanan.'
      };
    }
  } catch (err) { }
  return { blocked: false };
}

function recordFailedLoginAttempt_(usernameKey) {
  if (!usernameKey) return 1;
  try {
    var cache = CacheService.getScriptCache();
    var key = 'LOGIN_FAIL_' + usernameKey;
    var raw = cache.get(key);
    var count = 1;
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed.count === 'number') {
        count = parsed.count + 1;
      }
    }
    cache.put(key, JSON.stringify({ count: count, lastFail: Date.now() }), DIGARSARI_CONFIG.LOGIN_LOCKOUT_SECONDS);
    return count;
  } catch (err) {
    return 1;
  }
}

function clearLoginRateLimit_(usernameKey) {
  if (!usernameKey) return;
  try {
    CacheService.getScriptCache().remove('LOGIN_FAIL_' + usernameKey);
  } catch (err) { }
}

function storeUserSession_(token, userObj, sessionVer) {
  var payload = {
    id: userObj.id,
    name: userObj.name,
    username: userObj.username,
    email: userObj.email,
    role: userObj.role,
    ver: sessionVer || getUserSessionVersion_(userObj.id)
  };
  CacheService.getScriptCache().put('SESSION_' + token, JSON.stringify(payload), DIGARSARI_CONFIG.SESSION_TTL_SECONDS);
}

function validateSessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  var cleanToken = String(token).trim();
  if (!cleanToken) return null;

  try {
    var cache = CacheService.getScriptCache();
    var cached = cache.get('SESSION_' + cleanToken);
    if (!cached) return null;

    var sessionData = JSON.parse(cached);
    if (!sessionData || !sessionData.id || !sessionData.username) return null;

    var expectedVer = getUserSessionVersion_(sessionData.id);
    var tokenVer = sessionData.ver ? String(sessionData.ver) : '1';
    if (tokenVer !== expectedVer) {
      try { cache.remove('SESSION_' + cleanToken); } catch (rmErr) { }
      return null;
    }

    cache.put('SESSION_' + cleanToken, JSON.stringify(sessionData), DIGARSARI_CONFIG.SESSION_TTL_SECONDS);
    return {
      id: String(sessionData.id),
      name: String(sessionData.name),
      username: String(sessionData.username),
      email: String(sessionData.email || ''),
      role: String(sessionData.role || 'STAF').toUpperCase()
    };
  } catch (err) {
    return null;
  }
}

function requireAuth(sessionToken, allowedRoles) {
  var user = validateSessionToken(sessionToken);
  if (!user) {
    throw new Error('AUTH_UNAUTHORIZED: Sesi Anda tidak valid atau telah berakhir. Silakan login kembali.');
  }

  if (Array.isArray(allowedRoles) && allowedRoles.length > 0) {
    var userRole = String(user.role || '').toUpperCase();
    var normalizedAllowed = allowedRoles.map(function (r) { return String(r).toUpperCase(); });
    if (normalizedAllowed.indexOf(userRole) === -1) {
      throw new Error('AUTH_FORBIDDEN: Akses ditolak. Fitur ini hanya diizinkan untuk role: ' + normalizedAllowed.join(', ') + '.');
    }
  }

  return user;
}

function assertCanMutateArchive(actor) {
  if (!actor) {
    throw new Error('AUTH_UNAUTHORIZED: Sesi Anda tidak valid atau telah berakhir. Silakan login kembali.');
  }
  var role = String(actor.role || '').toUpperCase();
  if (role === 'SEKDES' || role === 'KADES') {
    throw new Error('Akses Ditolak: Sekdes & Kades hanya memiliki hak akses Lihat (View).');
  }
}

function isOwnerOrPrivileged(user, ownerStr, allowLeadership) {
  if (!user) return false;
  var role = String(user.role || '').toUpperCase();
  if (role === 'ADMIN') return true;
  if (allowLeadership && (role === 'KADES' || role === 'SEKDES')) return true;

  var uName = String(user.username || '').trim().toLowerCase();
  var fName = String(user.name || '').trim().toLowerCase();
  var owner = String(ownerStr || '').trim().toLowerCase();

  return (owner !== '' && (owner === uName || owner === fName));
}

function assertCanOperateServiceModule(actor, options) {
  if (!actor) {
    throw new Error('AUTH_UNAUTHORIZED: Sesi Anda tidak valid atau telah berakhir. Silakan login kembali.');
  }
  var role = String(actor.role || '').trim().toUpperCase();
  var allowed = ['ADMIN', 'SEKDES', 'KADES', 'KAUR', 'KASI', 'STAF', 'KADUS'];
  if (allowed.indexOf(role) === -1) {
    throw new Error('AUTH_FORBIDDEN: Role ' + role + ' tidak diizinkan mengakses modul administrasi desa.');
  }
  var opts = (options && typeof options === 'object') ? options : {};
  if (opts.requireSignOffAuthority && ['ADMIN', 'SEKDES', 'KADES', 'KAUR', 'KASI'].indexOf(role) === -1) {
    throw new Error('AUTH_FORBIDDEN: Penerbitan/pengesahan dokumen hanya diizinkan untuk Pimpinan/Kaur/Kasi/Admin.');
  }
  if (opts.requireLawPromulgation && ['ADMIN', 'SEKDES', 'KADES'].indexOf(role) === -1) {
    throw new Error('AUTH_FORBIDDEN: Pengundangan Lembaran/Berita Desa atau pencabutan produk hukum hanya diizinkan untuk Admin, Sekdes, atau Kades.');
  }
  return true;
}
