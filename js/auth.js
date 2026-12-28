/* 健身计划 · 本机账号（离线，不联网）
   密码：优先 PBKDF2-SHA256；file:// 或 http 局域网等非安全上下文回退到内置 SHA-256 迭代。
   数据：fitplan.auth.v1 存账号与会话；每个账号的数据在 fitplan.db.v2.<userId>。 */
window.FITAuth = (function () {
  'use strict';
  var AKEY = 'fitplan.auth.v1';
  var LEGACY_KEY = 'fitplan.db.v1';
  var ITER = 150000;
  var JS_ITER = 12000;
  var memory = null;

  // ---------- 工具 ----------
  function toHex(buf) {
    var b = new Uint8Array(buf), s = '';
    for (var i = 0; i < b.length; i++) s += ('0' + b[i].toString(16)).slice(-2);
    return s;
  }
  function randHex(n) {
    var a = new Uint8Array(n);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(a);
    else for (var i = 0; i < n; i++) a[i] = Math.floor(Math.random() * 256);
    return toHex(a.buffer);
  }
  function hasSubtle() {
    return !!(window.crypto && window.crypto.subtle && window.crypto.subtle.importKey);
  }

  // 纯 JS SHA-256（非安全上下文回退用）
  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  function sha256(str) {
    var bytes = [], i, c, h = [
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ];
    for (i = 0; i < str.length; i++) {
      c = str.charCodeAt(i);
      if (c < 0x80) bytes.push(c);
      else if (c < 0x800) { bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63)); }
      else { bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)); }
    }
    var l = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    bytes.push(0, 0, 0, 0, (l >>> 24) & 255, (l >>> 16) & 255, (l >>> 8) & 255, l & 255);
    var w = new Array(64);
    for (var off = 0; off < bytes.length; off += 64) {
      for (i = 0; i < 16; i++) w[i] = (bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) | (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3];
      for (i = 16; i < 64; i++) {
        var s0 = (w[i - 15] >>> 7 | w[i - 15] << 25) ^ (w[i - 15] >>> 18 | w[i - 15] << 14) ^ (w[i - 15] >>> 3);
        var s1 = (w[i - 2] >>> 17 | w[i - 2] << 15) ^ (w[i - 2] >>> 19 | w[i - 2] << 13) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      var a = h[0], b = h[1], cc = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
      for (i = 0; i < 64; i++) {
        var S1 = (e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7);
        var ch = (e & f) ^ (~e & g);
        var t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
        var S0 = (a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10);
        var maj = (a & b) ^ (a & cc) ^ (b & cc);
        var t2 = (S0 + maj) | 0;
        hh = g; g = f; f = e; e = (d + t1) | 0; d = cc; cc = b; b = a; a = (t1 + t2) | 0;
      }
      h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + cc) | 0; h[3] = (h[3] + d) | 0;
      h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
    }
    return h.map(function (x) { return ('00000000' + (x >>> 0).toString(16)).slice(-8); }).join('');
  }
  function sha256Iter(salt, pw, iter) {
    var v = sha256(salt + '|' + pw + '|0');
    for (var i = 1; i <= iter; i++) v = sha256(v + salt + '|' + pw + '|' + i);
    return v;
  }

  // 返回 Promise<{salt, hash, algo}>
  function hashPassword(pw, salt, algo) {
    salt = salt || randHex(16);
    if (hasSubtle()) {
      var enc = new TextEncoder();
      return window.crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits'])
        .then(function (key) {
          return window.crypto.subtle.deriveBits(
            { name: 'PBKDF2', salt: enc.encode(salt), iterations: ITER, hash: 'SHA-256' }, key, 256);
        })
        .then(function (bits) { return { salt: salt, hash: toHex(bits), algo: 'pbkdf2' }; })
        .catch(function () { return { salt: salt, hash: sha256Iter(salt, pw, JS_ITER), algo: 'sha256js' }; });
    }
    return Promise.resolve({ salt: salt, hash: sha256Iter(salt, pw, JS_ITER), algo: 'sha256js' });
  }

  function verify(pw, user) {
    if (!user) return Promise.resolve(false);
    return hashPassword(pw, user.salt).then(function (r) { return r.hash === user.hash; });
  }

  // ---------- 存储 ----------
  var MIRROR_KEY = 'fitplan.auth.mirror.v1';
  function readAll() {
    if (memory) return memory;
    var raw = null;
    try { raw = window.localStorage.getItem(AKEY); } catch (e) { raw = null; }
    try {
      if (raw) {
        var first = JSON.parse(raw);
        if (first && Array.isArray(first.users) && first.users.length) { memory = first; }
      }
      if (!memory) {
        raw = window.localStorage.getItem(MIRROR_KEY);
        memory = raw ? JSON.parse(raw) : { v: 1, users: [], sessionUserId: null, prefs: {} };
      }
    } catch (e) {
      memory = { v: 1, users: [], sessionUserId: null, prefs: {} };
    }
    if (!Array.isArray(memory.users)) memory.users = [];
    if (!memory.prefs) memory.prefs = {};
    return memory;
  }
  function idbPut(a) {
    try {
      var req = window.indexedDB.open('fitplan-meta', 1);
      req.onupgradeneeded = function () { req.result.createObjectStore('kv'); };
      req.onsuccess = function () {
        try {
          var tx = req.result.transaction('kv', 'readwrite');
          tx.objectStore('kv').put(a, 'auth');
        } catch (e) {}
      };
    } catch (e) {}
  }
  function writeAll(a) {
    memory = a;
    try {
      window.localStorage.setItem(AKEY, JSON.stringify(a));
      window.localStorage.setItem(MIRROR_KEY, JSON.stringify(a));
    } catch (e) { /* 隐私模式等，内存可用 */ }
    idbPut(a);
    return a;
  }

  // 启动时兜底：localStorage 丢了账号（换域/被清理）时，从 IndexedDB 镜像找回来
  function restoreMirror(cb) {
    var a = readAll();
    if (a.users && a.users.length) { cb(false); return; }
    try {
      var req = window.indexedDB.open('fitplan-meta', 1);
      req.onupgradeneeded = function () { req.result.createObjectStore('kv'); };
      req.onsuccess = function () {
        try {
          var g = req.result.transaction('kv', 'readonly').objectStore('kv').get('auth');
          g.onsuccess = function () {
            var m = g.result;
            if (m && Array.isArray(m.users) && m.users.length) { writeAll(m); cb(true); }
            else cb(false);
          };
          g.onerror = function () { cb(false); };
        } catch (e) { cb(false); }
      };
      req.onerror = function () { cb(false); };
    } catch (e) { cb(false); }
  }

  // 全部备份：账号 + 每个账号的数据（fitplan.db.v2.*）
  function exportAll() {
    var a = readAll();
    var dbs = {};
    try {
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        if (k && k.indexOf('fitplan.db.v2.') === 0) dbs[k] = window.localStorage.getItem(k);
      }
    } catch (e) {}
    return JSON.stringify({ app: 'fitplan', type: 'full-backup', v: 2, exportedAt: new Date().toISOString(), auth: a, dbs: dbs });
  }
  function importAll(text) {
    var obj = JSON.parse(text);
    if (!obj || !obj.auth || !Array.isArray(obj.auth.users)) throw new Error('文件格式不对：没有找到账号数据');
    var a = obj.auth;
    a.v = 1;
    if (!a.prefs) a.prefs = {};
    if (!a.users) a.users = [];
    writeAll(a);
    var dbs = obj.dbs || {};
    Object.keys(dbs).forEach(function (k) {
      try { window.localStorage.setItem(k, dbs[k]); } catch (e) {}
    });
    // 备份是完整快照：本机多出来的旧档案库要清掉，否则恢复完还留着别人的旧数据
    try {
      var stale = [];
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        if (k && k.indexOf('fitplan.db.v2.') === 0 && !dbs[k]) stale.push(k);
      }
      stale.forEach(function (k) { try { window.localStorage.removeItem(k); } catch (e) {} });
    } catch (e) {}
    return a;
  }

  function hasUsers() { return readAll().users.length > 0; }
  function list() { return readAll().users.map(function (u) { return { id: u.id, username: u.username, displayName: u.displayName, createdAt: u.createdAt }; }); }
  function findUser(username) {
    var n = String(username || '').trim().toLowerCase();
    return readAll().users.filter(function (u) { return u.username.toLowerCase() === n; })[0] || null;
  }
  function current() {
    var a = readAll();
    if (!a.sessionUserId) return null;
    return a.users.filter(function (u) { return u.id === a.sessionUserId; })[0] || null;
  }
  function currentId() { var u = current(); return u ? u.id : null; }

  function validate(username, pw) {
    var n = String(username || '').trim();
    if (n.length < 2 || n.length > 20) throw new Error('用户名需要 2–20 个字');
    if (!/^[\w\u4e00-\u9fa5.@-]+$/.test(n)) throw new Error('用户名只能用中英文、数字、下划线');
    if (String(pw || '').length < 6) throw new Error('密码至少 6 位');
    return n;
  }

  // 把旧版 v1 数据迁移到某个账号（仅当该账号还没有数据且存在旧数据时）
  function migrateLegacy(userId) {
    var old = null;
    try { old = window.localStorage.getItem(LEGACY_KEY); } catch (e) { old = null; }
    if (!old) return Promise.resolve(false);
    var target = 'fitplan.db.v2.' + userId;
    try { if (window.localStorage.getItem(target)) return Promise.resolve(false); } catch (e) { return Promise.resolve(false); }
    try {
      var db = JSON.parse(old);
      if (!db || !db.profiles || !db.profiles.length) return Promise.resolve(false);
      db.v = 2;
      window.localStorage.setItem(target, JSON.stringify(db));
      return Promise.resolve(true);
    } catch (e) { return Promise.resolve(false); }
  }

  function register(username, pw, displayName) {
    return Promise.resolve().then(function () {
      var n = validate(username, pw);
      if (findUser(n)) throw new Error('这个用户名已经注册过了');
      return hashPassword(pw);
    }).then(function (h) {
      var a = readAll();
      var u = {
        id: 'u_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        username: String(username).trim(),
        displayName: String(displayName || username).trim().slice(0, 20),
        salt: h.salt, hash: h.hash, algo: h.algo,
        createdAt: new Date().toISOString()
      };
      a.users.push(u);
      a.sessionUserId = u.id;
      writeAll(a);
      return migrateLegacy(u.id).then(function (migrated) {
        return { user: u, migrated: migrated };
      });
    });
  }

  function login(username, pw) {
    return Promise.resolve().then(function () {
      var u = findUser(username);
      if (!u) throw new Error('没有这个用户名，先注册吧');
      return verify(pw, u).then(function (ok) {
        if (!ok) throw new Error('密码不对');
        var a = readAll(); a.sessionUserId = u.id; writeAll(a);
        return u;
      });
    });
  }

  function logout() {
    var a = readAll(); a.sessionUserId = null; writeAll(a);
  }

  function changePassword(oldPw, newPw) {
    return Promise.resolve().then(function () {
      var u = current();
      if (!u) throw new Error('还没登录');
      if (String(newPw || '').length < 6) throw new Error('新密码至少 6 位');
      return verify(oldPw, u).then(function (ok) {
        if (!ok) throw new Error('旧密码不对');
        return hashPassword(newPw);
      }).then(function (h) {
        var a = readAll();
        var t = a.users.filter(function (x) { return x.id === u.id; })[0];
        t.salt = h.salt; t.hash = h.hash; t.algo = h.algo;
        writeAll(a);
        return true;
      });
    });
  }

  function deleteAccount(pw) {
    return Promise.resolve().then(function () {
      var u = current();
      if (!u) throw new Error('还没登录');
      return verify(pw, u).then(function (ok) {
        if (!ok) throw new Error('密码不对');
        var a = readAll();
        a.users = a.users.filter(function (x) { return x.id !== u.id; });
        if (a.sessionUserId === u.id) a.sessionUserId = null;
        writeAll(a);
        try { window.localStorage.removeItem('fitplan.db.v2.' + u.id); } catch (e) {}
        return true;
      });
    });
  }

  function prefs() { return readAll().prefs || {}; }
  function setPrefs(patch) {
    var a = readAll();
    a.prefs = Object.assign({}, a.prefs || {}, patch);
    writeAll(a);
    return a.prefs;
  }
  function userPrefs() {
    var a = readAll();
    var uid = a.sessionUserId || 'guest';
    a.userPrefs = a.userPrefs || {};
    a.userPrefs[uid] = a.userPrefs[uid] || {};
    return a.userPrefs[uid];
  }
  function setUserPrefs(patch) {
    var a = readAll();
    a.userPrefs = a.userPrefs || {};
    var uid = a.sessionUserId || 'guest';
    a.userPrefs[uid] = Object.assign({}, a.userPrefs[uid] || {}, patch);
    writeAll(a);
    return a.userPrefs[uid];
  }

  return {
    hasUsers: hasUsers, list: list, current: current, currentId: currentId,
    register: register, login: login, logout: logout,
    changePassword: changePassword, deleteAccount: deleteAccount,
    prefs: prefs, setPrefs: setPrefs, userPrefs: userPrefs, setUserPrefs: setUserPrefs,
    migrateLegacy: migrateLegacy, _sha256: sha256, _hashPassword: hashPassword,
    exportAll: exportAll, importAll: importAll, restoreMirror: restoreMirror
  };
})();
