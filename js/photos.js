/* 健身计划 · 照片对比（IndexedDB，压缩后存 dataURL，不上传） */
window.FITPhotos = (function () {
  'use strict';
  var DB = 'fitplan.photos', STORE = 'shots', ver = 1, conn = null, mem = [];

  function open() {
    return new Promise(function (res, rej) {
      if (conn) return res(conn);
      if (!window.indexedDB) return rej(new Error('no-idb'));
      var rq = indexedDB.open(DB, ver);
      rq.onupgradeneeded = function () {
        var db = rq.result;
        if (!db.objectStoreNames.contains(STORE)) {
          var st = db.createObjectStore(STORE, { keyPath: 'id' });
          st.createIndex('date', 'date');
        }
      };
      rq.onsuccess = function () { conn = rq.result; res(conn); };
      rq.onerror = function () { rej(rq.error); };
    });
  }

  function tx(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (res, rej) {
        var t = db.transaction(STORE, mode), st = t.objectStore(STORE), out;
        out = fn(st);
        t.oncomplete = function () { res(out && out.result !== undefined ? out.result : out); };
        t.onerror = function () { rej(t.error); };
      });
    });
  }

  /* 压缩：长边 720px，JPEG 0.72，避免手机内存爆 */
  function compress(file) {
    return new Promise(function (res, rej) {
      if (!file || !/^image\//.test(file.type)) return rej(new Error('not-image'));
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var max = 720, w = img.width, h = img.height;
        if (w > max || h > max) {
          var r = Math.min(max / w, max / h);
          w = Math.round(w * r); h = Math.round(h * r);
        }
        var cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        res({ dataUrl: cv.toDataURL('image/jpeg', 0.72), w: w, h: h });
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('decode')); };
      img.src = url;
    });
  }

  function add(userId, file, meta) {
    return compress(file).then(function (r) {
      var rec = {
        id: 'p' + Date.now() + Math.random().toString(36).slice(2, 6),
        userId: userId || 'local',
        date: (meta && meta.date) || new Date().toISOString().slice(0, 10),
        pose: (meta && meta.pose) || '正面',
        note: (meta && meta.note) || '',
        dataUrl: r.dataUrl, w: r.w, h: r.h,
        createdAt: Date.now()
      };
      return tx('readwrite', function (st) { st.add(rec); }).then(function () { return rec; });
    }).catch(function (e) {
      // IndexedDB 不可用（部分 file:// 隐私模式）→ 内存兜底，本次会话可见
      if (String(e && e.message) === 'no-idb') {
        return compress(file).then(function (r) {
          var rec = { id: 'm' + Date.now(), userId: userId || 'local', date: (meta && meta.date) || new Date().toISOString().slice(0, 10), pose: (meta && meta.pose) || '正面', note: (meta && meta.note) || '', dataUrl: r.dataUrl, w: r.w, h: r.h, createdAt: Date.now() };
          mem.push(rec); return rec;
        });
      }
      throw e;
    });
  }

  function list(userId) {
    return tx('readonly', function (st) { return st.getAll(); }).then(function (all) {
      var out = (all || []).concat(mem).filter(function (p) { return p.userId === (userId || 'local'); });
      out.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
      return out;
    }).catch(function () {
      return mem.filter(function (p) { return p.userId === (userId || 'local'); });
    });
  }

  function remove(id) {
    mem = mem.filter(function (p) { return p.id !== id; });
    return tx('readwrite', function (st) { st.delete(id); }).catch(function () { });
  }

  function latestPair(userId) {
    return list(userId).then(function (arr) { return { first: arr[arr.length - 1] || null, last: arr[0] || null, count: arr.length }; });
  }

  return { add: add, list: list, remove: remove, latestPair: latestPair, compress: compress };
})();
