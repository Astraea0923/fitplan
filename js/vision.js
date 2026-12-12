/* 拍照记一餐：把照片压小 → 交给视觉模型估营养 → 本地硬校验后返回条目
   原则与 AI 教练一致：
   1) Key 只存本机（'fitplan.vision.v1'），不进备份；没填就看 AI 教练那把 Key；
   2) 只负责"识别成数字"，最终克数/热量由用户确认，且本地会做 4P+4C+9F 复核；
   3) 任何失败都返回 { ok:false, msg }，不抛到页面上。 */
(function () {
  var KEY = 'fitplan.vision.v1';

  function readAll() {
    try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function writeAll(o) {
    try { localStorage.setItem(KEY, JSON.stringify(o)); return true; } catch (e) { return false; }
  }

  // DeepSeek 官方从 2026-08 起支持图片输入：用 deepseek-flash 即能识图（一张图最多算 384 tokens）。
  // 没单独填就默认它；地址/Key 沿用 AI 教练的。
  var DEFAULT_MODEL = 'deepseek-flash';

  // 视觉模型没填就沿用 AI 教练的地址/Key，用户只补一个模型名即可
  function state() {
    var a = readAll();
    var ai = window.FITAI ? window.FITAI.state() : { baseUrl: '', key: '' };
    var own = String(a.model || '').trim();
    var model = own || DEFAULT_MODEL;
    return {
      baseUrl: String(a.baseUrl || ai.baseUrl || '').trim(),
      model: model,
      own: own,
      key: String(a.key || ai.key || '').trim(),
      ownKey: !!a.key,
      ready: !!model && !!(a.key || ai.key)
    };
  }

  function save(opt) {
    var a = readAll();
    if (opt.baseUrl != null) a.baseUrl = String(opt.baseUrl).trim().replace(/\/+$/, '');
    if (opt.model != null) a.model = String(opt.model).trim();
    if (opt.key != null) a.key = String(opt.key).trim();
    writeAll(a);
    return state();
  }

  // 照片压到长边 900px、JPEG 0.82：一张 3MB 的手机照片 → 120KB 左右，
  // 视觉模型看得清，费用也不会因为原图太大而翻倍
  function shrink(dataUrl, maxSide) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        try {
          var m = maxSide || 900;
          var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
          var k = Math.min(1, m / Math.max(w, h));
          var cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
          var cv = document.createElement('canvas');
          cv.width = cw; cv.height = ch;
          var g = cv.getContext('2d');
          g.fillStyle = '#fff'; g.fillRect(0, 0, cw, ch);
          g.drawImage(img, 0, 0, cw, ch);
          resolve({ dataUrl: cv.toDataURL('image/jpeg', 0.82), w: cw, h: ch });
        } catch (e) { reject(e); }
      };
      img.onerror = function () { reject(new Error('图片读不出来（格式不支持？）')); };
      img.src = dataUrl;
    });
  }

  function clampNum(v, lo, hi, dft) {
    var n = Number(v);
    if (!isFinite(n)) return dft;
    return Math.max(lo, Math.min(hi, n));
  }

  // 单个食物条目：和「一句话记一餐」用同一套归一化规则
  function cleanItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var name = String(raw.name || '').trim().slice(0, 16);
    if (!name) return null;
    var grams = Math.round(clampNum(raw.grams, 5, 2000, 100));
    var kcal100 = Math.round(clampNum(raw.kcal100, 0, 900, 0));
    var p100 = Math.round(clampNum(raw.p100, 0, 100, 0) * 10) / 10;
    var c100 = Math.round(clampNum(raw.c100, 0, 100, 0) * 10) / 10;
    var f100 = Math.round(clampNum(raw.f100, 0, 100, 0) * 10) / 10;
    var fromMacros = 4 * p100 + 4 * c100 + 9 * f100;
    if (kcal100 <= 0 || Math.abs(kcal100 - fromMacros) > Math.max(60, fromMacros * 0.5)) kcal100 = Math.round(fromMacros);
    if (kcal100 <= 0) return null;
    return { name: name, grams: grams, kcal100: kcal100, p100: p100, c100: c100, f100: f100, custom: true };
  }

  function cleanItems(obj) {
    var arr = (obj && (obj.items || obj.foods)) || [];
    if (!Array.isArray(arr)) arr = [];
    var out = [];
    arr.slice(0, 10).forEach(function (x) {
      var it = cleanItem(x);
      if (it) out.push(it);
    });
    if (!out.length) return { ok: false, msg: '没认出菜，重拍一张或者换个角度（整盘都要拍到）' };
    var kcal = 0, p = 0;
    out.forEach(function (it) { kcal += it.kcal100 / 100 * it.grams; p += it.p100 / 100 * it.grams; });
    return {
      ok: true,
      items: out,
      kcal: Math.round(kcal),
      p: Math.round(p),
      note: String((obj && obj.note) || '').slice(0, 60),
      low: kcal < 80
    };
  }

  function analyze(dataUrl, hint) {
    var s = state();
    if (!s.model) return Promise.resolve({ ok: false, msg: '先在「我的 → AI 教练 → 拍照识别」填视觉模型名（DeepSeek 填 deepseek-flash）' });
    if (!s.key) return Promise.resolve({ ok: false, msg: '没有可用的 Key：填一个，或先把 AI 教练的 Key 填上' });
    if (!window.FITAI || !window.FITAI.call) return Promise.resolve({ ok: false, msg: 'AI 模块没加载' });

    return shrink(dataUrl, 900).then(function (small) {
      var prompt = '这是一张食物照片。请估算里面每样食物的重量（克）和每 100g 的营养，只输出 JSON：'
        + '{"items":[{"name":"米饭","grams":200,"kcal100":116,"p100":2.6,"c100":25.9,"f100":0.3}],"note":"一句提示"}。'
        + '规则：1) 名字用常见中文名，最多 10 项；2) grams 是这餐实际吃的量（不是一锅）；'
        + '3) kcal100/p100/c100/f100 都以每 100g 计；4) 认不出的别编，宁少不多；'
        + '5) 有餐具/手做参照就按参照估体积。' + (hint ? ('用户补充：' + String(hint).slice(0, 80)) : '');
      var messages = [
        { role: 'system', content: '你是营养估算助手，只做食物识别和数值估计，只输出 JSON，不要解释。' },
        { role: 'user', content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: small.dataUrl } }
        ] }
      ];
      return window.FITAI.call(messages, { json: true, temperature: 0.1, maxTokens: 700, timeout: 45000 })
        .then(function (txt) {
          var m = String(txt || '').match(/\{[\s\S]*\}/);
          if (!m) return { ok: false, msg: 'AI 返回的不是 JSON，再拍一张试试' };
          var obj = null;
          try { obj = JSON.parse(m[0]); } catch (e) { return { ok: false, msg: 'AI 返回的 JSON 解析失败' }; }
          var r = cleanItems(obj);
          if (r.ok) { r.model = s.model; r.size = small.w + 'x' + small.h; }
          return r;
        });
    }).catch(function (e) {
      return { ok: false, msg: '识别失败：' + ((e && e.message) || '未知错误') };
    });
  }

  window.FITVision = {
    state: state,
    save: save,
    shrink: shrink,
    cleanItem: cleanItem,
    cleanItems: cleanItems,
    analyze: analyze
  };
})();
