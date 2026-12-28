/* 版本与更新：安卓壳里可以「下载新页面」免重装；网页/桌面版靠重新上传 + 刷新。 */
window.FITUpdate = (function () {
  var BUSY = false;
  // 线上站点（手机壳默认从这里取新版；换平台/换账号时改这一行）
  var DEFAULT_URL = 'https://astraea0923.github.io/fitplan/';

  function version() { return window.FIT_VERSION || '0.0.0'; }
  function native() { return !!(window.FitPlan && window.FitPlan.pullUpdate); }

  function installed() {
    try {
      if (native() && window.FitPlan.webVersion) {
        var v = window.FitPlan.webVersion();
        if (v && v !== 'bundled') return v;
      }
    } catch (e) { }
    return version();
  }

  function parts(v) {
    return String(v || '').split(/[^0-9]+/).filter(function (s) { return s.length; }).map(Number);
  }
  function cmp(a, b) {
    var pa = parts(a), pb = parts(b), n = Math.max(pa.length, pb.length);
    for (var i = 0; i < n; i++) {
      var x = pa[i] || 0, y = pb[i] || 0;
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  }

  function getUrl() {
    try {
      var saved = (A.userPrefs() || {}).updateUrl || '';
      if (saved) return saved;
      // 网页版（PWA）默认就用自己所在的网址，更新包和页面放一起即可
      var o = location.origin || '';
      if (/^https?:/.test(o) && o.indexOf('127.0.0.1') < 0) return o + '/';
      // 安卓壳（127.0.0.1）和 file://：默认指向线上站点，零配置也能收到新版
      return DEFAULT_URL;
    } catch (e) { return DEFAULT_URL; }
  }
  function setUrl(u) {
    try { A.setUserPrefs({ updateUrl: String(u || '').trim() }); return true; } catch (e) { return false; }
  }

  function check(url, cb) {
    url = String(url || getUrl() || '').trim();
    if (!url) { cb({ ok: false, msg: '还没填更新地址' }); return; }
    if (BUSY) { cb({ ok: false, msg: '正在检查，稍等' }); return; }
    BUSY = true;
    var done = function (res) { BUSY = false; try { cb(res); } catch (e) { } };

    if (native()) {
      var timer = null;
      window.__updateResult = function (res) {
        if (timer) { clearTimeout(timer); timer = null; }
        done(res || { ok: false, msg: '没有返回结果' });
      };
      timer = setTimeout(function () {
        timer = null;
        done({ ok: false, msg: '等太久没响应，检查下网址和网络' });
      }, 40000);
      try {
        window.FitPlan.pullUpdate(url, installed());
      } catch (e) {
        if (timer) { clearTimeout(timer); timer = null; }
        done({ ok: false, msg: '调用原生更新失败：' + e });
      }
      return;
    }

    var base = url.replace(/\/+$/, '') + '/';
    fetch(base + 'update.json', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (m) {
        var latest = String((m && m.version) || '').trim();
        if (!latest) throw new Error('update.json 里没有 version');
        if (cmp(latest, installed()) > 0) done({ ok: true, newer: true, web: true, version: latest, notes: m.notes || '' });
        else done({ ok: true, newer: false, web: true, version: latest, current: installed() });
      })
      .catch(function (e) { done({ ok: false, msg: '读取说明失败：' + (e.message || e) }); });
  }

  return { version: version, installed: installed, cmp: cmp, native: native, getUrl: getUrl, setUrl: setUrl, check: check };
})();
