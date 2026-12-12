/* 分享口令（v2：二进制紧凑编码，比第一版短一大截）
   格式：FITK:<base64url>   例：FITK:AgDkQExCBgA...
   兼容旧口径令：FITP1:<base64>（第一版 JSON 编码，仍可导入）
   只含计划本身：名称 / 每天 / 动作 / 组数次数休息，不含账号和记录。 */
(function () {
  var PREFIX = 'FITK:';
  var OLD_PREFIX = 'FITP1:';
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  var B64_OLD = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  var TAGS = ['力量', '有氧'];
  var UNITS = ['次', '秒', '分', '米'];
  var RESTS = [30, 45, 60, 75, 90, 120, 150, 180, 240];

  function dict() {
    var out = [];
    var push = function (n) { if (n && out.indexOf(n) < 0) out.push(n); };
    var d = window.FIT_DATA;
    (d && d.EXERCISES || []).forEach(function (x) { push(x && x.name); });
    var lib = window.FIT_LIB;
    (lib && lib.extra || []).forEach(function (x) { push(x && x.name); });
    (lib && lib.info ? Object.keys(lib.info) : []).forEach(push);
    return out;
  }

  var _dict = null;
  function dictIndex() {
    if (_dict) return _dict;
    var list = dict();
    var map = {};
    list.forEach(function (n, i) { map[n] = i; });
    _dict = { list: list, map: map };
    return _dict;
  }

  function b64enc(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i += 3) {
      var b0 = bytes[i], b1 = bytes[i + 1], b2 = bytes[i + 2];
      out += B64[b0 >> 2];
      out += B64[((b0 & 3) << 4) | ((b1 || 0) >> 4)];
      out += (b1 === undefined) ? '' : B64[((b1 & 15) << 2) | ((b2 || 0) >> 6)];
      out += (b2 === undefined) ? '' : B64[b2 & 63];
    }
    return out;
  }

  function b64dec(str) {
    var s = String(str).replace(/[^A-Za-z0-9\-_=+/]/g, '').replace(/=/g, '');
    var out = [];
    for (var i = 0; i < s.length; i += 4) {
      var c0 = B64.indexOf(s[i]), c1 = B64.indexOf(s[i + 1]);
      var c2 = B64.indexOf(s[i + 2]), c3 = B64.indexOf(s[i + 3]);
      if (c0 < 0 || c1 < 0) break;
      out.push((c0 << 2) | (c1 >> 4));
      if (c2 >= 0) out.push(((c1 & 15) << 4) | (c2 >> 2));
      if (c3 >= 0) out.push(((c2 & 3) << 6) | c3);
    }
    return new Uint8Array(out);
  }

  function enc(text) { return new TextEncoder().encode(String(text)); }
  function dec(bytes) { return new TextDecoder('utf-8').decode(bytes); }

  // ---- 编码 ----
  function encode(plan) {
    var di = dictIndex();
    var buf = [];
    var put = function (n) { buf.push(n & 255); };
    var putStr = function (s) {
      var b = enc(String(s || '').slice(0, 120));
      put(b.length);
      for (var i = 0; i < b.length; i++) put(b[i]);
    };
    var putName = function (n) {
      var idx = di.map[n];
      if (idx != null && idx < 240) put(idx);
      else { put(255); putStr(n); }
    };

    put(2);                                  // 版本
    putStr(plan.name || '导入的计划');
    var days = (plan.days || []).slice().sort(function (a, b) { return KEYS.indexOf(a.key) - KEYS.indexOf(b.key); });
    put(days.length);
    days.forEach(function (d) {
      var ki = KEYS.indexOf(d.key); put(ki < 0 ? 0 : ki);
      put(Math.max(0, TAGS.indexOf(d.tag)));
      put(Math.max(0, Math.min(30, +d.cardio || 0)));
      var exs = d.exercises || [];
      put(Math.min(30, exs.length));
      var title = String(d.title || '');
      put(title === KEYS[ki < 0 ? 0 : ki] ? 0 : 1);   // 0 = 用默认名
      if (title !== KEYS[ki < 0 ? 0 : ki]) putStr(title);
      exs.forEach(function (e) {
        putName(e.name);
        put(Math.max(1, Math.min(20, +e.sets || 3)));
        put(Math.max(1, Math.min(60, +e.lo || 8)));
        put(Math.max(1, Math.min(80, +e.hi || 12)));
        var ri = RESTS.indexOf(+e.rest || 0);
        if (ri >= 0) put(ri);
        else { put(255); put(Math.max(0, Math.min(255, +e.rest || 0))); }
        var ui = UNITS.indexOf(e.unit); put(ui < 0 ? 0 : ui);
      });
    });
    return PREFIX + b64enc(new Uint8Array(buf));
  }

  // ---- 解码 ----
  function decodeKey(code) {
    var bytes = b64dec(code);
    if (!bytes.length) throw new Error('口令是空的');
    var p = 0;
    var get = function () { if (p >= bytes.length) throw new Error('口令不完整，可能没复制全'); return bytes[p++]; };
    var getStr = function () {
      var n = get();
      if (p + n > bytes.length) throw new Error('口令不完整，可能没复制全');
      var s = dec(bytes.subarray(p, p + n));
      p += n;
      return s;
    };
    var ver = get();
    if (ver !== 2) throw new Error('口令版本不认识（可能是更新版软件生成的）');
    var di = dictIndex();
    var plan = { name: getStr(), days: [] };
    var nd = get();
    if (!nd) throw new Error('这套计划里没有训练日');
    for (var i = 0; i < nd; i++) {
      if (i >= 7) break;
      var key = KEYS[get()] || 'mon';
      var tag = TAGS[get()] || '力量';
      var cardio = get();
      var nEx = get();
      var hasTitle = get();
      var title = hasTitle ? getStr() : '';
      var day = { key: key, title: title || key, tag: tag, cardio: cardio, exercises: [] };
      for (var j = 0; j < nEx; j++) {
        var idx = get();
        var name = idx === 255 ? getStr() : (di.list[idx] || '');
        if (!name) continue;
        var sets = get(), lo = get(), hi = get();
        var ri = get();
        var rest = ri === 255 ? get() : RESETS_AT(ri);
        var unit = UNITS[get()] || '次';
        day.exercises.push({ name: name, sets: sets, lo: lo, hi: hi, rest: rest, unit: unit, tip: '', alt: '' });
      }
      plan.days.push(day);
    }
    var total = plan.days.reduce(function (n, d) { return n + d.exercises.length; }, 0);
    if (!total) throw new Error('这套计划里没有动作');
    return plan;
  }

  function RESETS_AT(i) { return RESTS[i] != null ? RESTS[i] : 75; }

  // ---- 旧口径令（第一版）----
  function decodeOld(text) {
    var raw = String(text || '').replace(/\s+/g, '');
    var i = raw.toUpperCase().indexOf(OLD_PREFIX);
    if (i < 0) throw new Error('口令格式不对');
    raw = raw.slice(i + OLD_PREFIX.length);
    var out = [];
    for (var k = 0; k < raw.length; k += 4) {
      var c0 = B64_OLD.indexOf(raw[k]), c1 = B64_OLD.indexOf(raw[k + 1]);
      var c2 = raw[k + 2] === '=' ? -1 : B64_OLD.indexOf(raw[k + 2]);
      var c3 = raw[k + 3] === '=' ? -1 : B64_OLD.indexOf(raw[k + 3]);
      if (c0 < 0 || c1 < 0) break;
      out.push((c0 << 2) | (c1 >> 4));
      if (c2 >= 0) out.push(((c1 & 15) << 4) | (c2 >> 2));
      if (c3 >= 0) out.push(((c2 & 3) << 6) | c3);
    }
    var c;
    try { c = JSON.parse(dec(new Uint8Array(out))); } catch (e) { throw new Error('口令损坏了，可能复制时少了字符'); }
    if (!c || c.v !== 1 || !Array.isArray(c.d)) throw new Error('旧口令内容不认识');
    return {
      name: String(c.n || '导入的计划').slice(0, 40),
      days: c.d.map(function (d) {
        return {
          key: d.k, title: d.t || d.k, tag: d.g || '力量', cardio: +d.c || 0,
          exercises: (d.x || []).map(function (x) {
            return { name: x[0], sets: +x[1] || 3, lo: +x[2] || 8, hi: +x[3] || 12, rest: +x[4] || 75, unit: x[5] || '次', tip: '', alt: '' };
          })
        };
      })
    };
  }

  // 统一入口：自动识别新旧两种口令
  function decode(text) {
    var raw = String(text || '').replace(/\s+/g, '');
    var up = raw.toUpperCase();
    if (up.indexOf(OLD_PREFIX) >= 0) return decodeOld(raw);
    var i = up.indexOf(PREFIX);
    if (i < 0) throw new Error('口令格式不对，应该以 FITK: 开头（是不是没复制全？）');
    var body = raw.slice(i + PREFIX.length);
    if (body.length < 8) throw new Error('口令太短了，可能没复制完整');
    return decodeKey(body);
  }

  window.FITShare = { encode: encode, decode: decode, PREFIX: PREFIX };
})();
