/* AI 教练：BYOK（用户自己填 Key）/ 演示模式 / 关闭。
   设计原则：
   1) Key 只存这台设备（localStorage 'fitplan.ai.v1'），不进备份、不上传别处；
   2) 只做「解释与建议」，不改数据：计算结果始终由本地规则引擎给；
   3) 网络失败一律安静降级到内置建议，不阻塞任何页面。 */
(function () {
  var KEY = 'fitplan.ai.v1';
  var DEFAULT_BASE = 'https://api.deepseek.com';
  var DEFAULT_MODEL = 'deepseek-chat';

  function readAll() {
    try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function writeAll(o) {
    try { localStorage.setItem(KEY, JSON.stringify(o)); return true; } catch (e) { return false; }
  }

  function state() {
    var a = readAll();
    return {
      mode: a.mode || 'off',
      baseUrl: a.baseUrl || DEFAULT_BASE,
      model: a.model || DEFAULT_MODEL,
      key: a.key || '',
      hasKey: !!a.key
    };
  }

  function save(opt) {
    var a = readAll();
    a.mode = opt.mode || 'off';
    if (opt.baseUrl) a.baseUrl = String(opt.baseUrl).trim().replace(/\/+$/, '');
    if (opt.model) a.model = String(opt.model).trim();
    if (opt.key != null) a.key = String(opt.key).trim();
    writeAll(a);
    return state();
  }

  function endpoint(base) {
    var b = String(base || DEFAULT_BASE).replace(/\/+$/, '');
    if (/\/chat\/completions$/.test(b)) return b;
    if (/\/v1$/.test(b)) return b + '/chat/completions';
    return b + '/v1/chat/completions';
  }

  var lastModel = '';
  var lastFinish = '';

  function call(messages, opts) {
    opts = opts || {};
    var s = state();
    if (s.mode === 'off') return Promise.reject(new Error('AI 未开启'));
    if (s.mode === 'demo') {
      return new Promise(function (res) {
        setTimeout(function () {
          res('（演示模式，不联网）这是一段示例回复：先看趋势，再改一个变量，坚持两周再评估。');
        }, 300);
      });
    }
    if (!s.key) return Promise.reject(new Error('还没填 API Key'));
    var model = s.model || DEFAULT_MODEL;
    // 推理类模型（v4-pro / reasoner / thinking）会先花掉一批 token 思考：
    // 实测排一套计划「思考 4000~6200 + 输出 1700」token，普通 1600 上限必被截断
    // （finish_reason=length → 一个字都剩不下），所以给 8 倍余量、超时给 5 倍。
    var reasoner = /reasoner|v4-pro|-r1|thinking|reasoning/i.test(model);
    var credit = reasoner ? 8 : 1;
    var body = {
      model: model,
      messages: messages,
      temperature: opts.temperature == null ? 0.4 : opts.temperature,
      max_tokens: Math.round((opts.maxTokens || 700) * credit)
    };
    if (opts.json) body.response_format = { type: 'json_object' };
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var waitMs = Math.round((opts.timeout || 30000) * (reasoner ? 5 : 1));
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, waitMs) : null;
    var url = endpoint(s.baseUrl);
    var payload = JSON.stringify(body);
    // 安卓壳里优先走原生请求：不受 WebView 的 CORS / 混合内容 / 代理设置影响，
    // 这是「有的手机能生成、有的不能」最常见的原因。
    var req;
    if (window.FitPlan && typeof window.FitPlan.aiPost === 'function') {
      req = new Promise(function (res, rej) {
        var done = false;
        window.__aiPostResult = function (ok, text) {
          if (done) return;
          done = true;
          if (ok) res({ ok: true, text: String(text || '') });
          else rej(new Error(String(text || '原生请求失败')));
        };
        try {
          window.FitPlan.aiPost(url, JSON.stringify({ 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + s.key }), payload);
        } catch (e) { rej(new Error('原生请求启动失败：' + (e && e.message))); }
      }).then(function (r) {
        if (!r.ok) throw new Error(r.text);
        return r.text;
      }).then(function (txt) {
        try { return JSON.parse(txt); } catch (e) { throw new Error('返回的不是 JSON：' + String(txt).slice(0, 120)); }
      });
    } else {
      req = fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + s.key },
        body: payload,
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (r) {
        if (!r.ok) {
          return r.text().then(function (t) {
            var code = r.status;
            if (code === 401) throw new Error('Key 不对或已失效（401）。去「我的 → AI 教练」重新填一次 Key');
            if (code === 402) throw new Error('账户额度不足（402），去 platform.deepseek.com 充值');
            if (code === 429) throw new Error('请求太频繁被限流（429），等几十秒再试');
            throw new Error('接口返回 ' + code + '：' + String(t || '').slice(0, 120));
          });
        }
        return r.json();
      });
    }
    return req.then(function (j) {
      if (timer) clearTimeout(timer);
      lastModel = (j && j.model) || lastModel;
      lastFinish = '';
      var ch = j && j.choices && j.choices[0];
      var txt = ch && ch.message && ch.message.content;
      if (!txt) {
        var why = (ch && ch.finish_reason) || '空';
        var used = j && j.usage ? ('，用了 ' + j.usage.completion_tokens + ' token') : '';
        throw new Error('接口没有返回内容（finish_reason=' + why + used + '）');
      }
      lastFinish = (ch && ch.finish_reason) || '';
      return txt;
    }).then(function (txt) {
      return opts.withMeta ? { text: txt, model: (lastModel || model), finish: lastFinish } : txt;
    }).catch(function (e) {
      if (timer) clearTimeout(timer);
      if (e && e.name === 'AbortError') throw new Error('请求超时');
      throw e;
    });
  }

  function test() {
    var s = state();
    if (s.mode === 'off') return Promise.resolve({ ok: false, error: '还没选接入方式' });
    if (s.mode === 'demo') return Promise.resolve({ ok: true, text: '演示模式正常（不联网）' });
    return call([{ role: 'user', content: '只回复两个字：收到' }], { maxTokens: 20, timeout: 15000, withMeta: true })
      .then(function (r) { return { ok: true, text: '回复「' + String(r.text).slice(0, 20) + '」· 实际模型 ' + r.model, model: r.model }; })
      .catch(function (e) { return { ok: false, error: e.message || '连接失败' }; });
  }

  // 汇总一份给 AI 看的数据（只发聚合数字，不发账号/照片/姓名）
  function payload(p, nut) {
    var C = window.FITCalc, S = window.FITStore;
    var ws = C.weightStats(p.weights || []);
    var rate = C.weightRate ? C.weightRate(p) : null;
    var last7 = (p.sessions || []).filter(function (s) {
      return C.daysBetween(s.date, C.todayISO()) <= 6 && s.finishedAt;
    });
    var vol = 0;
    last7.forEach(function (s) {
      (s.entries || []).forEach(function (e) {
        (e.sets || []).forEach(function (x) { if (x.done && x.kg && x.reps) vol += x.kg * x.reps; });
      });
    });
    var intake = [];
    for (var i = 0; i < 14; i++) {
      var d = new Date(); d.setDate(d.getDate() - i);
      var isoD = C.iso(d);
      var it = C.intakeOn(p, isoD, nut);
      if (it && it.n > 0) intake.push({ date: isoD, kcal: Math.round(it.kcal), logged: it.n });
    }
    var dl = p.daily || {};
    var ds = { sleep: [], steps: [], fat: [] };
    Object.keys(dl).sort().forEach(function (k) {
      ['sleep', 'steps', 'fat'].forEach(function (key) {
        var v = dl[k] && dl[k][key];
        if (typeof v === 'number' && v > 0) ds[key].push(v);
      });
    });
    var daily = {
      sleep7: ds.sleep.length ? Math.round(ds.sleep.slice(-7).reduce(function (a, b) { return a + b; }, 0) / Math.min(7, ds.sleep.length) * 10) / 10 : null,
      steps7: ds.steps.length ? Math.round(ds.steps.slice(-7).reduce(function (a, b) { return a + b; }, 0) / Math.min(7, ds.steps.length)) : null,
      fatLatest: ds.fat.length ? ds.fat[ds.fat.length - 1] : null,
      fatDelta: ds.fat.length >= 2 ? Math.round((ds.fat[ds.fat.length - 1] - ds.fat[0]) * 10) / 10 : null
    };
    return {
      goal: p.goal, sex: p.sex, age: p.age, heightCm: p.heightCm, weightKg: p.weightKg,
      goalWeight: p.goalWeight, activityFactor: p.activityFactor,
      daily: daily,
      weight: {
        latest: p.weightKg,
        avg7: ws ? Math.round((ws.avg7 || 0) * 10) / 10 : null,
        delta30: ws ? Math.round((ws.delta || 0) * 10) / 10 : null,
        ratePerWeekPct: rate && rate.pct != null ? Math.round(rate.pct * 100) / 100 : null
      },
      target: { kcal: nut.kcal, protein: nut.p, carbs: nut.c, fat: nut.f },
      training: { sessions7: last7.length, volume7: Math.round(vol) },
      intakeLast14: intake.slice(0, 7),
      lastMemo: (function () {
        var m = S.getPref(p.id, 'aiMemo', null);
        if (!m || !m.date) return null;
        return { date: m.date, daysAgo: C.daysBetween(m.date, C.todayISO()), verdict: m.verdict || '', next: m.next || null };
      })(),
      autoInsights: (C.insights ? C.insights(p, nut) : []).map(function (x) { return x.title; })
    };
  }

  function review(p, nut) {
    var s = state();
    if (s.mode === 'off') return Promise.resolve(null);
    return call([
      { role: 'system', content: window.FIT_PROMPTS.system },
      { role: 'user', content: window.FIT_PROMPTS.review(payload(p, nut)) }
    ], { json: true, temperature: 0.3 }).then(function (txt) {
      var obj = extractJson(txt);
      if (!obj || !obj.verdict) return { verdict: String(txt).slice(0, 200), points: [], missing: '', next: { kind: 'none' } };
      if (!Array.isArray(obj.points)) obj.points = [];
      obj.points = obj.points.slice(0, 3).map(function (x) { return String(x).slice(0, 80); });
      obj.verdict = String(obj.verdict).slice(0, 80);
      obj.missing = obj.missing ? String(obj.missing).slice(0, 60) : '';
      obj.next = cleanNext(obj.next);
      return obj;
    });
  }

  // 只允许两种安全的“下一步”，其余一律当没有
  function cleanNext(n) {
    if (!n || typeof n !== 'object') return { kind: 'none' };
    if (n.kind === 'kcal') {
      var d = Math.round(+n.delta || 0);
      if ([-200, -150, -100, -50, 50, 100, 150, 200].indexOf(d) < 0) return { kind: 'none' };
      return { kind: 'kcal', delta: d, why: String(n.why || '').slice(0, 60) };
    }
    if (n.kind === 'sets') {
      var st = Math.round(+n.sets || 0);
      if (st < 2 || st > 6) return { kind: 'none' };
      return { kind: 'sets', exercise: String(n.exercise || '').slice(0, 30), sets: st, why: String(n.why || '').slice(0, 60) };
    }
    return { kind: 'none' };
  }

  // 训练中：问某个动作（带上次/最好/计划）
  function askExercise(q, ex, p, nut) {
    var e = {
      name: ex.name,
      sets: ex.sets,
      lo: ex.lo,
      hi: ex.hi,
      lastKg: ex.lastKg || 0,
      bestKg: ex.bestKg || 0,
      bestReps: ex.bestReps || 0
    };
    return call([
      { role: 'system', content: window.FIT_PROMPTS.system },
      { role: 'user', content: window.FIT_PROMPTS.exercise(q || '这个动作该怎么练？', e, payload(p, nut)) }
    ], { maxTokens: 400, temperature: 0.3 });
  }

  // 吃这顿行不行
  function askMeal(items, today, target, p, nut) {
    var d = {
      items: (items || []).map(function (x) {
        return { name: x.name, grams: x.grams, kcal: x.kcal, p: x.p, c: x.c, f: x.f };
      }),
      today: { kcal: Math.round((today && today.kcal) || 0), p: Math.round((today && today.p) || 0), c: Math.round((today && today.c) || 0), f: Math.round((today && today.f) || 0) },
      target: target || { kcal: nut.kcal, p: nut.p, c: nut.c, f: nut.f },
      context: payload(p, nut)
    };
    return call([
      { role: 'system', content: window.FIT_PROMPTS.system },
      { role: 'user', content: window.FIT_PROMPTS.meal(d) }
    ], { maxTokens: 350, temperature: 0.3 });
  }

  // 训练后小结
  function summarizeSession(s, p, nut) {
    var done = 0, total = 0, vol = 0, prs = [];
    (s.entries || []).forEach(function (e) {
      (e.sets || []).forEach(function (x) {
        total++;
        if (x.done) { done++; if (x.w > 0 && x.r > 0) vol += x.w * x.r; }
      });
    });
    var d = {
      session: {
        title: s.title,
        minutes: Math.max(1, Math.round(((s.finishedAt || Date.now()) - s.startedAt) / 60000)),
        done: done,
        total: total,
        volumeKg: Math.round(vol),
        note: s.note || '',
        exercises: (s.entries || []).map(function (e) {
          var ws = (e.sets || []).filter(function (x) { return x.done && x.w > 0; }).map(function (x) { return x.w; });
          return { name: e.name, topKg: ws.length ? Math.max.apply(null, ws) : 0 };
        })
      },
      context: payload(p, nut)
    };
    return call([
      { role: 'system', content: window.FIT_PROMPTS.system },
      { role: 'user', content: window.FIT_PROMPTS.session(d) }
    ], { maxTokens: 350, temperature: 0.3 });
  }


  function ask(q, p, nut) {
    return call([
      { role: 'system', content: window.FIT_PROMPTS.system },
      { role: 'user', content: window.FIT_PROMPTS.ask(q, payload(p, nut)) }
    ], { maxTokens: 500 });
  }

  /* ---------------- 用一句话生成整套训练计划 ---------------- */

  function fitData() { return window.FIT_DATA || {}; }

  function libList() {
    var D = fitData();
    var list = D.EXERCISES || [];
    return list.map(function (x) { return Array.isArray(x) ? x[0] : (x && x.name) || ''; }).filter(Boolean);
  }

  // 动作名归一：去空格、全角括号转半角，便于和动作库对上
  function normName(s) {
    return String(s || '').replace(/\s+/g, '').replace(/（/g, '(').replace(/）/g, ')').toLowerCase();
  }

  function matchExercise(name) {
    var lib = libList();
    var n = normName(name);
    if (!n) return null;
    var exact = lib.filter(function (x) { return normName(x) === n; })[0];
    if (exact) return exact;
    var part = lib.filter(function (x) {
      var k = normName(x);
      return k.indexOf(n) >= 0 || n.indexOf(k) >= 0;
    });
    // 只在唯一命中时接受，避免把“深蹲”误配到“保加利亚分腿蹲”
    if (part.length === 1) return part[0];
    return null;
  }

  function isTimed(name) {
    return /支撑|静蹲|平板|悬垂|走|爬|跳绳|波比/.test(String(name || ''));
  }

  function clampNum(v, lo, hi, dft) {
    var n = Math.round(+v);
    if (!isFinite(n)) n = dft;
    return Math.max(lo, Math.min(hi, n));
  }

  function cleanDay(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var key = String(raw.key || '').toLowerCase();
    var keys = fitData().DAY_KEYS || ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    if (keys.indexOf(key) < 0) return null;
    var seen = {};
    var exs = (Array.isArray(raw.exercises) ? raw.exercises : []).map(function (e) {
      if (!e || typeof e !== 'object') return null;
      var real = matchExercise(e.name);
      if (!real || seen[real]) return null;
      seen[real] = 1;
      var lo = clampNum(e.lo, 3, 60, 8);
      var hi = clampNum(e.hi, 3, 60, 12);
      if (hi < lo) { var t = lo; lo = hi; hi = t; }
      var timed = isTimed(real);
      var minLo = timed ? 10 : 5;
      if (lo < minLo) lo = minLo;
      if (hi - lo < 2) hi = lo + 2;
      return {
        name: real,
        sets: clampNum(e.sets, 2, 5, 3),
        lo: lo, hi: hi,
        rest: clampNum(e.rest, 30, 240, 90),
        unit: timed ? '秒' : '次',
        tip: String(e.tip || '').slice(0, 24),
        alt: matchExercise(e.alt) || ''
      };
    }).filter(Boolean);
    if (exs.length < 3) return null;
    return {
      key: key,
      title: String(raw.title || '训练日').slice(0, 12),
      tag: ['力量', '有氧', '核心', '技术', '全身'].indexOf(raw.tag) >= 0 ? raw.tag : '力量',
      cardio: clampNum(raw.cardio, 0, 30, 0),
      exercises: exs.slice(0, 9)
    };
  }

  // 从模型文本里抠出 JSON：去掉 ``` 围栏 / 前后废话 / 尾随逗号，按括号配对找第一个完整对象
  function extractJson(txt) {
    var s = String(txt == null ? '' : txt).trim();
    if (!s) return null;
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    try { return JSON.parse(s); } catch (e) {}
    var start = s.indexOf('{');
    if (start < 0) return null;
    var depth = 0, inStr = false, esc = false, end = -1;
    for (var i = start; i < s.length; i++) {
      var c = s.charAt(i);
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
      } else {
        if (c === '"') inStr = true;
        else if (c === '{') depth++;
        else if (c === '}') { depth--; if (depth === 0) { end = i; break; } }
      }
    }
    var cand = end > start ? s.slice(start, end + 1) : '';
    if (cand) {
      try { return JSON.parse(cand); } catch (e2) {}
      try { return JSON.parse(cand.replace(/,\s*([}\]])/g, '$1')); } catch (e3) {}
    }
    return null;
  }

  function cleanPlan(raw) {
    var obj = raw;
    if (typeof obj === 'string') {
      obj = extractJson(raw);
      if (!obj) return { ok: false, msg: 'AI 返回的 JSON 解析失败' };
    }
    if (!obj || typeof obj !== 'object') return { ok: false, msg: 'AI 没有返回计划内容' };
    var rawDays = Array.isArray(obj.days) ? obj.days : (obj.plan && Array.isArray(obj.plan.days) ? obj.plan.days : []);
    var days = rawDays.map(cleanDay).filter(Boolean);
    // 同一天只留第一份
    var byKey = {};
    days.forEach(function (d) { if (!byKey[d.key]) byKey[d.key] = d; });
    days = Object.keys(byKey).map(function (k) { return byKey[k]; });
    var order = fitData().DAY_KEYS || [];
    days.sort(function (a, b) { return order.indexOf(a.key) - order.indexOf(b.key); });
    if (days.length < 2) {
      return { ok: false, msg: 'AI 给的计划可用动作太少（它可能编了库里没有的动作），再生成一次' };
    }
    return {
      ok: true,
      plan: {
        name: String(obj.name || 'AI 计划').slice(0, 14),
        days: days,
        why: String(obj.why || '').slice(0, 80)
      },
      dropped: Math.max(0, rawDays.length - days.length)
    };
  }

  // req: {text, days, minutes, equipment}
  function genPlan(req, p, nut) {
    var s = state();
    if (s.mode === 'off') return Promise.resolve({ ok: false, msg: '先在「我的 → AI 教练」里选接入方式' });
    var ctx = {
      profile: {
        sex: p.sex, age: p.age, heightCm: p.heightCm, weightKg: p.weightKg,
        goal: p.goal, goalWeight: p.goalWeight, activityFactor: p.activityFactor
      },
      library: libList(),
      recent: (p.sessions || []).slice(0, 4).map(function (x) {
        return { date: x.date, title: x.title, exercises: (x.entries || []).length };
      })
    };
    var sys = window.FIT_PROMPTS.system + '你现在还要输出一份严格的 JSON 计划，除 JSON 外不要输出任何文字。';
    var userMsg = window.FIT_PROMPTS.plan(req, ctx);
    // 实测：6 天 × 90 分钟的计划输出 3300+ 字（约 3200 token），给 1600 会在 JSON 中途被截断
    var maxT = Math.min(6000, Math.max(2200, 1600 + (Number(req.days) || 3) * 500));
    function attempt(extra, mt) {
      return call([
        { role: 'system', content: sys + (extra || '') },
        { role: 'user', content: userMsg }
      ], { json: true, temperature: 0.4, maxTokens: mt, timeout: 45000, withMeta: true }).then(function (r) {
        var txt = r && r.text != null ? r.text : r;
        var cl = cleanPlan(txt);
        return { cl: cl, fin: r && r.finish, text: txt };
      });
    }
    return attempt('', maxT).then(function (a) {
      if (a.cl.ok) return a.cl;
      var hint = '\n重要：上一次输出' + (a.fin === 'length' ? '被截断了' : '不是合法 JSON') +
        '。这次请输出紧凑 JSON：每天最多 5 个动作，省略 alt 字段，tip 不超过 8 字，确保所有括号闭合。';
      return attempt(hint, 6000).then(function (b) {
        if (b.cl.ok) return b.cl;
        return { ok: true, plan: fallbackPlan(p), fallback: true, fallbackReason: b.cl.msg || a.cl.msg || 'AI 没给出可用计划' };
      });
    }).catch(function (e) {
      return { ok: true, plan: fallbackPlan(p), fallback: true, fallbackReason: (e && e.message) || '网络问题' };
    });
  }

  // 兜底：AI 排不出计划时，直接用内置模板（按目标挑 A/B/C），一样能立刻开练
  function fallbackPlan(p) {
    var D = fitData();
    var T = D.TEMPLATES || {};
    var tid = (p && p.templateId) || (p && p.goal === 'fatloss' ? 'A' : (p && p.goal === 'recomp' ? 'C' : 'B'));
    var tpl = T[tid] || T.A || T.B || T.C || null;
    var days = ((tpl && tpl.days) || []).map(function (d) {
      return {
        key: d.key, title: d.title, tag: d.tag, cardio: d.cardio || 0,
        exercises: (d.exercises || []).map(function (e) {
          return { name: e.name, sets: e.sets, lo: e.lo, hi: e.hi, rest: e.rest, unit: e.unit || '次', tip: e.tip || '', alt: e.alt || '' };
        })
      };
    });
    return { name: '本地方案 · ' + ((tpl && tpl.name) || tid), why: 'AI 暂时没连上，先用内置模板顶上，随时可以在「计划」里改', days: days };
  }

  // ===== 当日菜谱：AI 只负责配方，数值和合规校验全在本地 =====
  var BANNED = /(油炸|复炸|糖醋|红烧|油焖|干锅|奶油|勾芡)/;
  var BANNED_SAFE = /(不|别|不要|无需|避免|少)(用)?(油炸|复炸|糖醋|红烧|油焖|干锅|奶油|勾芡)/g;

  function foodNames() {
    var D = fitData();
    return Object.keys(D.FOODS || {});
  }

  function cleanMenu(raw, p, nut, tol) {
    var D = fitData();
    var obj = raw;
    if (typeof obj === 'string') {
      obj = extractJson(obj);
      if (!obj) return { ok: false, msg: 'AI 返回的 JSON 解析失败' };
    }
    if (!obj || typeof obj !== 'object') return { ok: false, msg: 'AI 没有返回菜谱内容' };
    var rawMeals = Array.isArray(obj.meals) ? obj.meals : [];
    var foods = {};
    foodNames().forEach(function (n) { foods[n] = true; });
    var dropped = [], added = {};
    var meals = [];
    rawMeals.forEach(function (rm) {
      if (!rm || typeof rm !== 'object') return;
      var steps = (Array.isArray(rm.steps) ? rm.steps : []).map(function (s) { return String(s).replace(/^\s*\d+[.、)]\s*/, '').trim(); }).filter(Boolean);
      var clean = steps.join(' ').replace(BANNED_SAFE, '');
      if (BANNED.test(clean)) { dropped.push((rm.title || '某餐') + '（有油炸/红烧类做法）'); return; }
      var items = (Array.isArray(rm.items) ? rm.items : []).map(function (it) {
        if (!it) return null;
        var nm = String(it.name || '').trim().slice(0, 12);
        if (!nm) return null;
        var g = Math.round(clampNum(it.grams, 20, 800, 100) / 5) * 5;
        if (!window.FITCalc.knownFood(nm)) {
          // 库外食材：只有给了每 100g 营养数值、而且数值合理才收（收进来存进档案，下次还能用）
          var k = it.k100 || it.per100;
          if (!k || typeof k !== 'object') { dropped.push(nm + '（不在食物库，也没给营养数值）'); return null; }
          var kk = +k.kcal, kp = +k.p, kc = +k.c, kf = +k.f;
          if (!(kk > 0) || kk > 900) { dropped.push(nm + '（热量数值不合理）'); return null; }
          var calcK = 4 * (kp || 0) + 4 * (kc || 0) + 9 * (kf || 0);
          if (Math.abs(calcK - kk) > Math.max(60, kk * 0.35)) { dropped.push(nm + '（营养数值对不上，没敢用）'); return null; }
          if (!window.FITCalc.addFood(nm, { kcal: kk, p: kp, c: kc, f: kf })) { dropped.push(nm + '（数值无效）'); return null; }
          added[nm] = { kcal: kk, p: Math.max(0, kp || 0), c: Math.max(0, kc || 0), f: Math.max(0, kf || 0) };
        }
        var mm = window.FITCalc.foodMacros(nm, g);
        return { name: nm, grams: g, kcal: Math.round(mm.kcal), p: Math.round(mm.p), c: Math.round(mm.c), f: Math.round(mm.f) };
      }).filter(Boolean);
      if (items.length < 2) { dropped.push((rm.title || '某餐') + '（食材太少或不在食物库）'); return; }
      meals.push({
        name: String(rm.title || '一餐').slice(0, 8),
        title: String(rm.title || '一餐').slice(0, 8),
        note: String(rm.note || '').slice(0, 24),
        items: items,
        steps: steps.slice(0, 8)
      });
    });
    if (meals.length < 3) {
      return { ok: false, msg: '可用的餐数太少（' + meals.length + ' 餐）' + (dropped.length ? '，' + dropped.join('、') + '被丢弃' : '') + '，再生成一次' };
    }
    var tk = 0, tp = 0, tc = 0, tf = 0;
    meals.forEach(function (m) { m.items.forEach(function (i) { tk += i.kcal; tp += i.p; tc += i.c; tf += i.f; }); });
    var target = nut || { kcal: 2700, p: 160, c: 335, f: 80 };
    var lo = tol || 0.12;
    if (tp < target.p * 0.85) {
      return { ok: false, msg: '蛋白只有 ' + Math.round(tp) + 'g，低于目标的 85%（' + Math.round(target.p * 0.85) + 'g），再生成一次' };
    }
    if (Math.abs(tk - target.kcal) > target.kcal * lo) {
      return { ok: false, msg: '热量 ' + Math.round(tk) + ' kcal 偏离目标 ' + Math.round(target.kcal) + ' 超过 ' + Math.round(lo * 100) + '%，再生成一次' };
    }
    return {
      ok: true, dropped: dropped, added: added,
      menu: {
        name: String(obj.name || '今日菜谱').slice(0, 14),
        why: String(obj.why || '').slice(0, 60),
        meals: meals,
        totals: { kcal: Math.round(tk), p: Math.round(tp), c: Math.round(tc), f: Math.round(tf) },
        target: { kcal: Math.round(target.kcal), p: Math.round(target.p), c: Math.round(target.c), f: Math.round(target.f) }
      }
    };
  }

  // 一周里的某天宁可自动补齐，也不整天空着：用米饭补热量、鸡胸补蛋白，再压回区间
  function topUpMenu(menu, target) {
    var C = window.FITCalc;
    var meals = (menu.meals || []).map(function (m) {
      return { name: m.name, title: m.title, note: m.note, items: (m.items || []).map(function (i) { return { name: i.name, grams: i.grams, kcal: i.kcal, p: i.p, c: i.c, f: i.f }; }), steps: m.steps };
    });
    var sum = function () {
      var t = { kcal: 0, p: 0, c: 0, f: 0 };
      meals.forEach(function (m) { m.items.forEach(function (i) { t.kcal += i.kcal; t.p += i.p; t.c += i.c; t.f += i.f; }); });
      return t;
    };
    var setItem = function (it) {
      var m = C.foodMacros(it.name, it.grams);
      it.kcal = Math.round(m.kcal); it.p = Math.round(m.p); it.c = Math.round(m.c); it.f = Math.round(m.f);
    };
    var ref = meals[1] || meals[0];
    var findStaple = function () {
      for (var i = 0; i < ref.items.length; i++) if (ref.items[i].name === '米饭') return i;
      return -1;
    };
    for (var pass = 0; pass < 3; pass++) {
      var t = sum();
      var dk = target.kcal - t.kcal;
      if (Math.abs(dk) <= target.kcal * 0.04) {
        var dp0 = target.p - t.p;
        if (dp0 <= 6) break;
      }
      var per100 = C.foodMacros('米饭', 100).kcal || 116;
      if (dk > target.kcal * 0.04) {
        var g = Math.round(dk / (per100 / 100) / 5) * 5;
        var idx = findStaple();
        if (idx < 0) { ref.items.push({ name: '米饭', grams: 50, kcal: 0, p: 0, c: 0, f: 0 }); idx = ref.items.length - 1; }
        ref.items[idx].grams = Math.round((ref.items[idx].grams + g) / 5) * 5;
        setItem(ref.items[idx]);
      } else if (dk < -target.kcal * 0.04) {
        var i2 = findStaple();
        if (i2 >= 0) {
          var cut = Math.round((-dk) / (per100 / 100) / 5) * 5;
          ref.items[i2].grams = Math.max(20, ref.items[i2].grams - cut);
          setItem(ref.items[i2]);
        }
      }
      t = sum();
      var dp = target.p - t.p;
      if (dp > 6) {
        var gp = Math.round(dp / 23 * 100 / 5) * 5;
        if (gp > 0) {
          ref.items.push({ name: '鸡胸肉', grams: gp, kcal: 0, p: 0, c: 0, f: 0 });
          setItem(ref.items[ref.items.length - 1]);
        }
      }
      t = sum();
      if (Math.abs(target.kcal - t.kcal) <= target.kcal * 0.08 && target.p - t.p <= 6) break;
    }
    var fin = sum();
    menu.meals = meals;
    menu.totals = { kcal: Math.round(fin.kcal), p: Math.round(fin.p), c: Math.round(fin.c), f: Math.round(fin.f) };
    return menu;
  }

  // 兜底：AI 没连上 / 连续排不出来时，用本地规则排一份（照样是四餐、照样贴目标）
  function fallbackMenu(p, nut, dayKey, why) {
    var C = window.FITCalc;
    var D = fitData();
    var key = dayKey || 'mon';
    var target = { kcal: Math.round(nut.kcal), p: Math.round(nut.p), c: Math.round(nut.c), f: Math.round(nut.f) };
    var plan = C.mealPlan(key, nut.kcal, {}, null);
    var meals = plan.map(function (m) {
      var items = m.items.map(function (i) { return { name: i.name, grams: i.grams, kcal: i.kcal, p: i.p, c: i.c, f: i.f }; });
      return {
        name: m.name, title: m.name, note: '', items: items,
        steps: (m.steps && m.steps.length) ? m.steps : C.rebuildSteps(items)
      };
    });
    var t = { kcal: 0, p: 0, c: 0, f: 0 };
    meals.forEach(function (m) { m.items.forEach(function (i) { t.kcal += i.kcal; t.p += i.p; t.c += i.c; t.f += i.f; }); });
    var menu = {
      name: '本地方案 · ' + ((D.DAY_NAMES && D.DAY_NAMES[key]) || key),
      why: why || 'AI 暂时没连上，先用本地方案顶上',
      meals: meals,
      totals: { kcal: Math.round(t.kcal), p: Math.round(t.p), c: Math.round(t.c), f: Math.round(t.f) },
      target: target,
      fallback: true
    };
    return menu;
  }

  var repairMenu = topUpMenu;

  function genMenu(req, p, nut) {
    var s = state();
    if (s.mode === 'off') return Promise.resolve({ ok: false, msg: '先在「我的 → AI 教练」里选接入方式' });
    if (s.mode === 'demo') return Promise.resolve({ ok: false, msg: '演示模式不联网，排不出真菜谱；换「我自己填 API Key」再试' });
    var D = fitData();
    var ex = [];
    var tags = (p && p.diet && p.diet.exclude) || [];
    (D.DIET_TAGS || []).forEach(function (t) {
      if (tags.indexOf(t.key) < 0) return;
      t.foods.forEach(function (n) { ex.push(n); });
    });
    var ctx = {
      target: { kcal: nut.kcal, p: nut.p, c: nut.c, f: nut.f },
      foods: foodNames().filter(function (n) { return ex.indexOf(n) < 0; }),
      exclude: ex,
      avoid: (req && req.avoid) || [],
      have: String((req && req.have) || '').trim(),
      dayPlan: (req && req.dayPlan) || '',
      profile: { sex: p.sex, age: p.age, heightCm: p.heightCm, weightKg: p.weightKg, goal: p.goal }
    };
    var dayKey = (req && req.dayKey) || 'mon';
    var attempt = function (n) {
      return call([
        { role: 'system', content: window.FIT_PROMPTS.system + '你现在还要输出一份严格的 JSON 菜谱，除 JSON 外不要输出任何文字。' },
        { role: 'user', content: window.FIT_PROMPTS.menu(req, ctx) }
      ], { json: true, temperature: 0.5, maxTokens: 3200 }).then(function (txt) {
        var r = cleanMenu(txt, p, nut, 0.35);
        if (!r.ok) return r;
        var menu = repairMenu(r.menu, nut);
        var t = menu.totals;
        if (t.kcal >= nut.kcal * 0.9 && t.kcal <= nut.kcal * 1.1 && t.p >= nut.p * 0.88) return { ok: true, menu: menu, dropped: r.dropped, added: r.added };
        return { ok: false, msg: '这份没排够（热量 ' + t.kcal + ' / 蛋白 ' + t.p + 'g）' };
      }).catch(function (e) {
        return { ok: false, msg: (e && e.message) || '网络问题' };
      });
    };
    return attempt(0).then(function (r1) {
      if (r1 && r1.ok) return r1;
      return attempt(1).then(function (r2) {
        if (r2 && r2.ok) return r2;
        // 两次都没成：不再让用户看到「生成失败」，直接用本地方案顶上
        return {
          ok: true,
          menu: fallbackMenu(p, nut, dayKey, 'AI 这次没排达标（' + ((r2 && r2.msg) || (r1 && r1.msg) || '网络') + '），先用本地方案'),
          dropped: [], added: {}, fallbackReason: (r2 && r2.msg) || (r1 && r1.msg) || '网络问题'
        };
      });
    });
  }

  // 排一周：一天一天排（每天带上「已经用过的菜」让它换样），任何一天失败都如实报出来
  // 每天换主角：蛋白、主食、蔬菜各轮换一套，避免七天一个样
  var THEME = {
    protein: ['鸡胸肉', '三文鱼', '去皮鸡腿肉', '龙利鱼', '牛里脊', '虾仁', '鸡蛋', '牛腱子'],
    main: ['米饭', '红薯', '杂粮饭', '玉米', '糙米饭', '山药', '土豆'],
    veg: ['西兰花', '菠菜', '彩椒', '芦笋', '秋葵', '卷心菜', '香菇'],
    // 早餐 7 天各一种主角组合（不重样）
    breakfast: [
      ['生燕麦', '全脂牛奶', '鸡蛋'],
      ['全麦面包', '鸡蛋', '无糖豆浆'],
      ['玉米', '鸡蛋', '全脂牛奶'],
      ['红薯', '鸡蛋', '无糖豆浆'],
      ['馒头', '鸡蛋', '全脂牛奶'],
      ['杂粮饭', '鸡蛋', '无糖豆浆'],
      ['山药', '鸡蛋', '全脂牛奶']
    ],
    // 加餐 7 天各一种组合（不重样）
    snack: [
      ['无糖希腊酸奶', '蓝莓', '杏仁'],
      ['全脂牛奶', '香蕉', '花生(生)'],
      ['鸡蛋', '苹果'],
      ['乳清蛋白粉', '香蕉', '全脂牛奶'],
      ['无糖希腊酸奶', '草莓', '核桃'],
      ['全脂牛奶', '猕猴桃', '核桃'],
      ['鸡蛋', '橙子']
    ]
  };

  function dayPlanFor(p, k, idx) {
    var ex = {};
    var D = window.FIT_DATA || {};
    var tags = (p && p.diet && p.diet.exclude) || [];
    (D.DIET_TAGS || []).forEach(function (t) {
      if (tags.indexOf(t.key) < 0) return;
      t.foods.forEach(function (n) { ex[n] = true; });
    });
    var pick = function (arr, off) {
      for (var i = 0; i < arr.length; i++) {
        var n = arr[(idx + off + i) % arr.length];
        if (!ex[n]) return n;
      }
      return arr[idx % arr.length];
    };
    var prot = pick(THEME.protein, 0);
    var prot2 = pick(THEME.protein, 3);
    var main = pick(THEME.main, 0);
    var main2 = pick(THEME.main, 3);
    var veg = pick(THEME.veg, 0);
    var veg2 = pick(THEME.veg, 3);
    var bf = THEME.breakfast[idx % 7].filter(function (n) { return !ex[n]; });
    var sn = THEME.snack[idx % 7].filter(function (n) { return !ex[n]; });
    return '早餐：' + bf.join(' + ') + '；加餐：' + sn.join(' + ') +
      '；午餐：主食 ' + main + '，蛋白 ' + prot + '，蔬菜 ' + veg +
      '；晚餐：主食 ' + main2 + '，蛋白 ' + prot2 + '，蔬菜 ' + veg2 +
      '。这四餐的主角必须照这个用（克数按目标热量自己配），同一天里不要重复用同一种肉。';
  }

  function genWeek(req, p, nut, onProgress) {
    var s = state();
    if (s.mode === 'off') return Promise.resolve({ ok: false, msg: '先在「我的 → AI 教练」里选接入方式' });
    if (s.mode === 'demo') return Promise.resolve({ ok: false, msg: '演示模式不联网，排不出真菜谱；换「我自己填 API Key」再试' });
    var keys = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    var menus = {}, added = {}, used = [], failed = [];
    var chain = Promise.resolve();
    var tryDay = function (k, idx) {
      return genMenu({ text: (req && req.text) || '', have: (req && req.have) || '', avoid: used.slice(), dayPlan: dayPlanFor(p, k, idx), dayKey: k }, p, nut).then(function (r) {
        // genMenu 现在永远给出一份可用菜单；AI 没排成的那天它已经换成「本地方案」
        if (r && r.ok) {
          r.menu = topUpMenu(r.menu, nut);
          if (r.menu.fallback) failed.push(D_DAY(k) + ' 用了本地方案');
          return r;
        }
        return { ok: true, menu: fallbackMenu(p, nut, k, 'AI 这次没连上，先用本地方案'), dumped: true };
      });
    };
    keys.forEach(function (k, idx) {
      chain = chain.then(function () {
        if (onProgress) onProgress(idx, keys.length);
        return tryDay(k, idx).then(function (r) {
          if (!r || !r.ok || !r.menu) { failed.push(D_DAY(k) + ' 没排出来'); return; }
          menus[k] = r.menu;
          Object.keys(r.added || {}).forEach(function (n) { added[n] = r.added[n]; });
          used.push(r.menu.name + '：' + r.menu.meals.map(function (m) {
            return m.title + '(' + m.items.map(function (i) { return i.name; }).join('+') + ')';
          }).join('；'));
        });
      });
    });
    return chain.then(function () {
      var got = Object.keys(menus).length;
      return { ok: true, menus: menus, added: added, failed: failed, usedFallback: failed.length };
    });
  }

  function D_DAY(k) {
    var D = fitData();
    return (D.DAY_NAMES && D.DAY_NAMES[k]) || k;
  }

  // 「一句话记一餐」：AI 只管把话换算成每 100g 数值，剩下的计算仍走本地规则
  function cleanFood(raw) {
    if (!raw || typeof raw !== 'object') return { ok: false, msg: 'AI 没返回食物数据' };
    var name = String(raw.name || '').trim().slice(0, 16);
    if (!name) name = '这餐';
    var grams = Math.round(clampNum(raw.grams, 20, 2000, 300));
    var kcal100 = Math.round(clampNum(raw.kcal100, 0, 900, 0));
    var p100 = Math.round(clampNum(raw.p100, 0, 100, 0) * 10) / 10;
    var c100 = Math.round(clampNum(raw.c100, 0, 100, 0) * 10) / 10;
    var f100 = Math.round(clampNum(raw.f100, 0, 100, 0) * 10) / 10;
    var fromMacros = 4 * p100 + 4 * c100 + 9 * f100;
    // 三大营养素和热量明显对不上时，以营养素为准重算热量（避免“0 热量 30g 蛋白”这类结果）
    if (kcal100 <= 0 || Math.abs(kcal100 - fromMacros) > Math.max(60, fromMacros * 0.5)) {
      kcal100 = Math.round(fromMacros);
    }
    if (kcal100 <= 0) return { ok: false, msg: 'AI 没算出有效热量，再描述具体一点（份量/几碗）' };
    return { ok: true, food: { name: name, grams: grams, kcal100: kcal100, p100: p100, c100: c100, f100: f100 } };
  }

  function parseFood(text, p, nut) {
    var s = state();
    if (s.mode === 'off') return Promise.resolve({ ok: false, msg: 'AI 还没开启' });
    if (s.mode === 'demo') return Promise.resolve({ ok: false, msg: '演示模式不联网，算不了；换「我自己填 API Key」或手填下面的数值' });
    return call([
      { role: 'system', content: window.FIT_PROMPTS.system + '这一轮你只做营养成分换算，只输出 JSON。' },
      { role: 'user', content: window.FIT_PROMPTS.parseFood(text) }
    ], { json: true, temperature: 0.2, maxTokens: 400, timeout: 30000 }).then(function (txt) {
      var obj = extractJson(txt);
      if (!obj) return { ok: false, msg: 'AI 返回的 JSON 解析失败' };
      var r = cleanFood(obj);
      if (!r.ok) r.raw = String(txt).slice(0, 200);
      return r;
    }).catch(function (e) {
      return { ok: false, msg: (e && e.message) || '网络问题' };
    });
  }

  window.FITAI = {
    DEFAULT_BASE: DEFAULT_BASE,
    DEFAULT_MODEL: DEFAULT_MODEL,
    state: state,
    save: save,
    call: call,
    test: test,
    payload: payload,
    review: review,
    cleanNext: cleanNext,
    ask: ask,
    askExercise: askExercise,
    askMeal: askMeal,
    summarizeSession: summarizeSession,
    genPlan: genPlan,
    genMenu: genMenu,
    topUpMenu: topUpMenu,
    repairMenu: topUpMenu,
    fallbackMenu: fallbackMenu,
    fallbackPlan: fallbackPlan,
    genWeek: genWeek,
    cleanMenu: cleanMenu,
    parseFood: parseFood,
    cleanFood: cleanFood,
    cleanPlan: cleanPlan,
    matchExercise: matchExercise,
    endpoint: endpoint
  };
})();
