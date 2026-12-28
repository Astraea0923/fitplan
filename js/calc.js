/* 健身计划 · 计算引擎
 * 基础代谢 / 总消耗 / 目标热量 / 六档匹配 / 餐单缩放 / 日期工具
 */
window.FITCalc = (function () {
  'use strict';
  var D = window.FIT_DATA;

  function round(x, n) { n = n || 0; var m = Math.pow(10, n); return Math.round(x * m) / m; }
  function num(v) { var n = Number(v); return (v === '' || v == null || !isFinite(n)) ? 0 : n; }
  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }

  function bmr(p) {
    if (!p || !p.weightKg || !p.heightCm || !p.age) return 0;
    var base = 10 * p.weightKg + 6.25 * p.heightCm - 5 * p.age;
    return Math.round(base + (p.sex === 'female' ? -161 : 5));
  }

  function tdee(p) {
    if (!p || !p.weightKg || !p.heightCm || !p.age) return 0;
    var a = p.activityFactor || 1.45;
    var base = 10 * p.weightKg + 6.25 * p.heightCm - 5 * p.age + (p.sex === 'female' ? -161 : 5);
    return Math.round(base * a);
  }

  function goalMeta(goal) {
    for (var i = 0; i < D.BODY.goals.length; i++) if (D.BODY.goals[i].v === goal) return D.BODY.goals[i];
    return D.BODY.goals[2];
  }

  function targetKcal(p) {
    var g = goalMeta(p.goal);
    return Math.round(tdee(p) * g.kcalFactor / 10) * 10;
  }

  function nearestTier(kcal) {
    var best = D.TIERS[0], bd = Infinity;
    D.TIERS.forEach(function (t) {
      var d = Math.abs(t.kcal - kcal);
      if (d < bd) { bd = d; best = t; }
    });
    return { tier: best, diff: best.kcal - kcal };
  }

  function proteinTarget(p) {
    var w = p.weightKg || 70;
    if (p.goal === 'muscle') return Math.round(w * 2.0);
    if (p.goal === 'fatloss') return Math.round(Math.max(w * 1.6, 110));
    return Math.round(w * 1.8);
  }

  // 完整营养目标：优先手填，其次自动
  function targets(p) {
    var k = p.kcal || targetKcal(p);
    var nt = nearestTier(k).tier;
    return {
      bmr: bmr(p),
      tdee: tdee(p),
      suggestKcal: targetKcal(p),
      kcal: p.kcal || nt.kcal,
      tier: nt,
      p: p.protein || proteinTarget(p),
      c: p.carbs || nt.c,
      f: p.fat || nt.f
    };
  }

  // 库里没有、但 AI 给了每 100g 数值的食材，运行时注册进来（存在档案里，随档案走）
  var EXTRA = {};      // name -> [kcal,P,C,F]
  var EXTRA_META = {}; // name -> { pid, cat }  pid 用来只在本档案的清单里出现

  function addFood(name, macros, pid, cat) {
    if (!name || !macros) return false;
    var k = +macros.kcal, p = +macros.p, c = +macros.c, f = +macros.f;
    if (!isFinite(k) || k <= 0 || k > 900) return false;
    EXTRA[name] = [k, Math.max(0, p || 0), Math.max(0, c || 0), Math.max(0, f || 0)];
    EXTRA_META[name] = { pid: pid || '', cat: cat || guessCat(EXTRA[name]) };
    return true;
  }

  // 自定义食材没有分类：按营养素猜一个，好让它能出现在同类替换里
  function guessCat(f) {
    if (!f) return '其他';
    if (f[3] >= 25 && f[1] < 15) return '脂肪';
    if (f[1] >= 8) return '蛋白';
    if (f[2] >= 15 && f[1] < 6) return '主食';
    if (f[0] >= 300) return '脂肪';
    return '蔬菜';
  }

  function knownFood(name) { return !!(D.FOODS[name] || EXTRA[name]); }

  // 档案被删时，把它注册进来的食材一起撤掉，避免影响别的档案 / 留残影
  function dropFoodsOf(pid) {
    if (!pid) return 0;
    var n = 0;
    Object.keys(EXTRA_META).forEach(function (name) {
      var m = EXTRA_META[name];
      if (m && m.pid === pid) { delete EXTRA[name]; delete EXTRA_META[name]; n++; }
    });
    return n;
  }

  function foodMacros(name, grams) {
    var f = D.FOODS[name] || EXTRA[name];
    if (!f) return { kcal: 0, p: 0, c: 0, f: 0 };
    var k = grams / 100;
    return { kcal: f[0] * k, p: f[1] * k, c: f[2] * k, f: f[3] * k };
  }

  function dayKeyForDate(d) {
    var idx = (d.getDay() + 6) % 7; // 周一 = 0
    return D.DAY_KEYS[idx];
  }

  // 餐单按档位缩放（基准 2700）
  function menuFactor(kcal) { return clamp((kcal || 2700) / 2700, 0.55, 1.2); }

  // overrides: { '餐序号:食物序号': {name, grams} } —— 用户替换过的食物不再按档位缩放
  // custom: AI 生成的当日菜谱 [{name, items:[{name,grams}], steps:[...]}]，克数已定，不再缩放
  function mealPlan(dayKey, kcal, overrides, custom) {
    var f = menuFactor(kcal);
    var ov = overrides || {};
    var customArr = custom && custom.meals ? custom.meals : custom;
    var isCustom = !!(customArr && customArr.length);
    var plan = isCustom ? customArr : (D.MEALS[dayKey] || D.MEALS.mon);
    // AI 菜谱是按「生成那天的目标热量」排的：体重变了就按比例缩放，别让克数一直停在旧目标上
    var cf = isCustom ? (custom && custom.kcal ? clamp(kcal / custom.kcal, 0.7, 1.4) : 1) : f;
    return plan.map(function (meal, mi) {
      var title = meal.name || meal.title || '';
      var items = meal.items.map(function (it, ii) {
        var origName = it[0] || it.name;
        var origG = it[1] == null ? it.grams : it[1];
        var o = ov[mi + ':' + ii];
        var name = o ? o.name : origName;
        var g = o ? Math.max(5, Math.round(o.grams)) : Math.max(5, Math.round(origG * cf / 5) * 5);
        var m = foodMacros(name, g);
        return { name: name, grams: g, kcal: m.kcal, p: m.p, c: m.c, f: m.f, swapped: !!o, slot: mi + ':' + ii, orig: origName };
      });
      var hasSwap = items.some(function (it) { return it.swapped; });
      var swaps = items.filter(function (it) { return it.swapped; }).map(function (it) {
        return { orig: it.orig, name: it.name };
      });
      return {
        name: dishLabel(title, items),
        items: items,
        swaps: swaps.length ? swaps : null,
        steps: hasSwap ? rebuildSteps(items) : (meal.steps || null),
        stepsFrom: hasSwap ? 'swap' : (meal.steps ? 'menu' : null),
        custom: isCustom,
        kcal: items.reduce(function (a, b) { return a + b.kcal; }, 0),
        p: items.reduce(function (a, b) { return a + b.p; }, 0),
        c: items.reduce(function (a, b) { return a + b.c; }, 0),
        f: items.reduce(function (a, b) { return a + b.f; }, 0)
      };
    });
  }

  // 忌口：把档案里选的标签翻成要排除的食物名
  function excludedFoods(p) {
    var tags = (p && p.diet && p.diet.exclude) || [];
    var out = {};
    D.DIET_TAGS.forEach(function (t) {
      if (tags.indexOf(t.key) < 0) return;
      t.foods.forEach(function (n) { out[n] = true; });
    });
    return out;
  }

  function catOf(name) {
    if (D.FOOD_CAT[name]) return D.FOOD_CAT[name];
    var m = EXTRA_META[name];
    return m ? m.cat : '';
  }

  // 当前档案能选的食材清单：内置库 + 这个档案自己加过的
  function foodNames(pid) {
    var out = Object.keys(D.FOODS);
    Object.keys(EXTRA).forEach(function (n) {
      var m = EXTRA_META[n];
      if (!m || !pid || !m.pid || m.pid === pid) out.push(n);
    });
    return out;
  }

  // 菜名跟着替换走：整道菜里带烹饪动词时，不能只换食材名（会把「胡萝卜炒牛肉片」变成「胡萝卜豆浆」）
  function isLiquid(name) { return /豆浆|牛奶|酸奶|果汁|咖啡|奶茶/.test(String(name || '')); }
  // 补剂：只适合和同类互换，不参与普通食物的替换候选
  var SUPPLEMENT = /蛋白粉|乳清|代餐|蛋白棒|能量棒|肌酸|氨基酸|增肌粉/;

  // 菜名跟着替换走：凡是换过食材的那道菜，整道菜名直接换成新食材名
  // （不再保留「香煎」这类动词——做法已经按新食材重写，菜名写烹饪方式只会自相矛盾）
  /* 菜名跟着换菜走。
   * 规则（v2.9）：只做「能对得上」的替换——
   *   1) 整段就是旧菜名           → 整段换成新菜名
   *   2) 段首是旧菜名（三文鱼沙拉）→ 换成新菜名 + 后半段
   *   3) 段尾是旧菜名且前面是烹饪动词（香煎三文鱼）→ 整段换成新菜名（动词一起丢掉）
   * 对不上就不动，绝不乱改第一段（旧版 segs[0]=it.name 会把菜名覆盖成单个食材名）。
   */
  var COOK_VERBS = ['香煎', '清蒸', '水煮', '红烧', '凉拌', '煎', '炒', '焖', '烤', '蒸', '煮', '拌', '炸', '炙烤'];

  function dishLabel(text, items) {
    var s = String(text || '');
    var swaps = (items || []).filter(function (it) {
      return it && it.swapped && it.orig && it.name && it.orig !== it.name;
    });
    if (!swaps.length) return s;
    var segs = s.split(/\s*[+＋、,，\/]\s*/);
    swaps.forEach(function (it) {
      for (var i = 0; i < segs.length; i++) {
        var seg = String(segs[i] || '').trim();
        if (!seg) continue;
        if (seg === it.orig) { segs[i] = it.name; return; }
        // 段首是旧菜名（「燕麦粥」「三文鱼沙拉」）：整段换成新食材名，别拼出「米饭粥」这种词
        if (seg.indexOf(it.orig) === 0) { segs[i] = it.name; return; }
        // 段里含旧菜名但不是菜名本身（「蛋白燕麦粥」含「燕麦」）：整段换成新食材；
        // 但如果这一段本身就是另一个食材（「糙米饭」含「米饭」），绝对不能动。
        if (seg.indexOf(it.orig) > 0 && !knownFood(seg)) { segs[i] = it.name; return; }
        if (seg.length > it.orig.length && seg.slice(-it.orig.length) === it.orig) {
          var head = seg.slice(0, seg.length - it.orig.length).trim();
          // 「香煎三文鱼」「胡萝卜炒牛肉片」这一段整体是这道菜，直接换成新食材，别留半截旧菜名
          var isDishHead = COOK_VERBS.some(function (v) { return head.indexOf(v) >= 0; });
          if (isDishHead) { segs[i] = it.name; return; }
        }
      }
      // 对不上就保持原样（宁可少改，也不要写出「土豆」这种假菜名）
    });
    // 换完可能两段重名（鸡胸肉 → 米饭，菜名里本来就有米饭）：去掉重复段
    var out = [];
    segs.forEach(function (x) {
      var t = String(x || '').trim();
      if (t && out.indexOf(t) < 0) out.push(t);
    });
    var label = out.join(' + ');

    // 一致性兜底：只要换过的食材名没出现在菜名里，就说明这个名字已经不成立了
    // （例：家常豆腐里换掉豆腐 → 名字里没有「金枪鱼」；牛奶燕麦杯换掉牛奶和燕麦 → 名字里没有「豆浆」「南瓜」）
    // 这时直接改用「食材组合」当菜名，宁可朴素，也不要让名字和盘子对不上。
    var bad = swaps.some(function (it) {
      // 新名字没写上、旧名字也不在菜名里 → 这个名字跟这盘菜没关系了
      return label.indexOf(it.name) < 0 && label.indexOf(it.orig) < 0;
    });
    if (bad) {
      var names = [];
      (items || []).forEach(function (it) {
        if (!it || !it.name) return;
        if (names.indexOf(it.name) < 0) names.push(it.name);
      });
      if (!names.length) return label;
      label = names.length > 3 ? names.slice(0, 3).join(' + ') + ' 等' : names.join(' + ');
    }
    return label;
  }

  // 换了食材，原来的做法就写错了（三文鱼的步骤不能给豆浆），按新食材重写
  function rebuildSteps(items) {
    var out = [];
    (items || []).forEach(function (it) {
      var g = it.grams;
      var cat = catOf(it.name);
      if (/豆浆|牛奶|酸奶|果汁/.test(it.name)) { out.push(it.name + ' ' + g + 'g，直接喝；冷藏的提前拿出来回温。'); return; }
      if (cat === '水果') { out.push(it.name + ' ' + g + 'g，洗净切好，直接吃。'); return; }
      if (cat === '脂肪') { out.push(it.name + ' ' + g + 'g，最后再淋上或撒上，别下锅加热。'); return; }
      if (cat === '调料') return;
      if (cat === '主食') { out.push(it.name + ' ' + g + 'g，蒸或煮 12–15 分钟至软，提前分装更省时。'); return; }
      if (cat === '蛋白') { out.push(it.name + ' ' + g + 'g，切块或切片，水煮/蒸 8–12 分钟，或空气炸 12 分钟，出锅撒盐和黑胡椒。'); return; }
      out.push(it.name + ' ' + g + 'g，洗净切好，沸水焯 60–90 秒，或少油快炒 2 分钟，盐少许。');
    });
    out.push('全部装盘，先吃蛋白和蔬菜，主食放最后。');
    return out;
  }


  // 同类替换：保持热量接近，按目标食物能量折算克数
  function swapCandidates(name, grams, exclude, pid) {
    var f0 = D.FOODS[name] || EXTRA[name];
    if (!f0) return [];
    var cat = catOf(name);
    var ex = exclude || {};
    var base = foodMacros(name, grams).kcal;
    var out = [];
    foodNames(pid).forEach(function (n) {
      if (n === name || catOf(n) !== cat) return;
      if (ex[n]) return;
      // 固体菜不能换成饮料（把「胡萝卜炒牛肉片」里的牛肉换成豆浆这种事不能再发生）
      if (!isLiquid(name) && isLiquid(n)) return;
      // 补剂不算家常替换（鸡胸肉 ↔ 乳清蛋白粉这种没人这么吃）
      if (SUPPLEMENT.test(n) && !SUPPLEMENT.test(name)) return;
      var f = D.FOODS[n] || EXTRA[n];
      if (!f || !f[0]) return;
      // 分量别太离谱：同类替换一般不该超过原来的 2.5 倍，也不该低于 0.35 倍
      var raw = grams * f0[0] / f[0];
      var g = Math.max(5, Math.round(clamp(raw, grams * 0.35, grams * 2.5) / 5) * 5);
      var m = foodMacros(n, g);
      out.push({ name: n, grams: g, kcal: m.kcal, p: m.p, c: m.c, f: m.f, diff: Math.abs(m.kcal - base), odd: Math.abs(g - grams) > grams * 0.8 });
    });
    out.sort(function (a, b) { return a.diff - b.diff; });
    return out;
  }

  function totals(list) {
    return list.reduce(function (a, m) {
      return { kcal: a.kcal + m.kcal, p: a.p + m.p, c: a.c + m.c, f: a.f + m.f };
    }, { kcal: 0, p: 0, c: 0, f: 0 });
  }

  function dayTotals(dayKey, kcal) { return totals(mealPlan(dayKey, kcal)); }

  // 自填记录合计：entries = [{name, grams, kcal100, p100, c100, f100}]
  function diaryTotals(entries) {
    return (entries || []).reduce(function (a, e) {
      var k = Math.max(0, e.grams || 0) / 100;
      return {
        kcal: a.kcal + (e.kcal100 || 0) * k,
        p: a.p + (e.p100 || 0) * k,
        c: a.c + (e.c100 || 0) * k,
        f: a.f + (e.f100 || 0) * k
      };
    }, { kcal: 0, p: 0, c: 0, f: 0 });
  }

  // 体重趋势：最近一条 + 7 日均值 + 与 30 天前比较
  // 允许传数组，也允许传单个数字（老数据/异常数据）——绝不抛错
  function weightStats(weights) {
    var list;
    if (Object.prototype.toString.call(weights) === '[object Array]') {
      list = weights;
    } else if (typeof weights === 'number' && isFinite(weights) && weights > 0) {
      list = [{ date: iso(new Date()), kg: weights }];
    } else {
      list = [];
    }
    var ws = list.filter(function (w) { return w && typeof w.kg === 'number' && isFinite(w.kg); })
      .slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    if (!ws.length) return null;
    var last = ws[ws.length - 1];
    var recent = ws.slice(-7);
    var avg7 = recent.reduce(function (a, b) { return a + b.kg; }, 0) / recent.length;
    var prev = ws.filter(function (w) { return daysBetween(w.date, last.date) >= 25; });
    var prevW = prev.length ? prev[prev.length - 1] : ws[0];
    return {
      last: last, count: ws.length, avg7: avg7,
      delta7: avg7 - (recent[0] ? recent[0].kg : avg7),
      delta: last.kg - prevW.kg,
      spanDays: daysBetween(prevW.date, last.date)
    };
  }

  // ---------- 日历导出用的小工具（纯函数，方便单测） ----------
  // ICS 文本转义：反斜杠、分号、逗号、换行
  function icsEsc(s) {
    return String(s == null ? '' : s)
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r?\n/g, '\\n');
  }
  // YYYY-MM-DD → YYYYMMDD
  function icsDay(dateStr) { return String(dateStr || '').replace(/-/g, ''); }
  // YYYY-MM-DD + 本地小时 → YYYYMMDDTHHMMSS（浮动本地时间，不带 Z）
  function icsStamp(dateStr, hour, minute) {
    var hh = String(hour == null ? 19 : hour).padStart(2, '0');
    var mm = String(minute == null ? 0 : minute).padStart(2, '0');
    return icsDay(dateStr) + 'T' + hh + mm + '00';
  }

  // 体重连成序列，按天补齐
  function weightSeries(weights, days) {
    var ws = (weights || []).slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    if (!ws.length) return [];
    var lastDate = parseDate(ws[ws.length - 1].date);
    var start = new Date(lastDate.getTime() - (days - 1) * 86400000);
    var map = {};
    ws.forEach(function (w) { map[w.date] = w.kg; });
    var out = [];
    for (var i = 0; i < days; i++) {
      var d = new Date(start.getTime() + i * 86400000);
      var key = iso(d);
      if (map[key] !== undefined) out.push({ date: key, kg: map[key] });
    }
    return out;
  }

  function parseDate(s) { var a = String(s).split('-'); return new Date(+a[0], +a[1] - 1, +a[2]); }
  function iso(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function daysBetween(a, b) {
    return Math.round((parseDate(b) - parseDate(a)) / 86400000);
  }
  function todayISO() { return iso(new Date()); }

  // 训练完成率 / 连续周数
  function weekProgress(sessions, profileId) {
    var today = new Date();
    var monday = new Date(today.getTime() - ((today.getDay() + 6) % 7) * 86400000);
    var start = iso(monday);
    var list = (sessions || []).filter(function (s) { return s.profileId === profileId && s.date >= start; });
    return { count: list.length, start: start };
  }

  // 某一天吃进去的热量（菜单打勾 + 自填）
  function intakeOn(p, isoDate, nut) {
    var plan = mealPlan(dayKeyForDate(parseDate(isoDate)), nut.kcal, (p.menuOverrides || {})[dayKeyForDate(parseDate(isoDate))]);
    var eaten = ((p.diary || {})[isoDate]) || [];
    var t = { kcal: 0, p: 0, c: 0, f: 0 };
    plan.forEach(function (m, i) {
      if (eaten.indexOf(i) < 0) return;
      t.kcal += m.kcal; t.p += m.p; t.c += m.c; t.f += m.f;
    });
    var d = diaryTotals(((p.diaryFood || {})[isoDate]) || []);
    return { kcal: t.kcal + d.kcal, p: t.p + d.p, c: t.c + d.c, f: t.f + d.f };
  }

  function avg(arr) { return arr.length ? arr.reduce(function (a, b) { return a + b; }, 0) / arr.length : 0; }

  // 体重周变化率（%/周）：最近 7 天 vs 前 7 天
  function weightRate(p) {
    var ws = ((p && p.weights) || []).slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    if (ws.length < 2) return null;
    var last = ws[ws.length - 1];
    var recent = ws.filter(function (w) { var d = daysBetween(w.date, last.date); return d >= 0 && d < 7; });
    var prev = ws.filter(function (w) { var d = daysBetween(w.date, last.date); return d >= 7 && d < 14; });
    if (!prev.length) {
      // 数据不足 14 天：用首尾估算，但标记 low confidence
      var a = ws[0], b = last, span = daysBetween(a.date, b.date);
      if (span < 1) return null;
      return { perWeek: (b.kg - a.kg) / span * 7, pct: (b.kg - a.kg) / a.kg * 100 / span * 7, span: span, low: true };
    }
    var delta = avg(recent.map(function (w) { return w.kg; })) - avg(prev.map(function (w) { return w.kg; }));
    return { perWeek: delta, pct: delta / avg(prev.map(function (w) { return w.kg; })) * 100, span: 7, low: false };
  }

  // 用腰围 / 颈围（+臀围）按美国海军公式估算体脂率
  // 男性：495 / (1.0324 − 0.19077·log10(腰 − 颈) + 0.15456·log10(身高)) − 450
  // 女性：495 / (1.29579 − 0.35004·log10(腰 + 臀 − 颈) + 0.22100·log10(身高)) − 450
  function bodyFatNavy(p, o) {
    var opt = o || {};
    var h = num(p && p.heightCm);
    var w = num(opt.waist), n = num(opt.neck), hp = num(opt.hip);
    var female = (p && p.sex) === 'female';
    if (!h || h < 120 || h > 220) return { ok: false, reason: '先在「我的」里填身高' };
    if (!w || w < 40 || w > 200) return { ok: false, reason: '腰围填一个 40–200 之间的数' };
    if (!n || n < 20 || n > 80) return { ok: false, reason: '颈围填一个 20–80 之间的数' };
    if (female && (!hp || hp < 50 || hp > 200)) return { ok: false, reason: '女性要一起填臀围（50–200）' };
    // 颈围相对腰围太大时公式会给出明显偏低的结果（例如腰 100 / 颈 60 算成 11%），先拦下来
    if (n > w * 0.55) return { ok: false, reason: '颈围快赶上腰围了，量错了吧？颈围在喉结下方最细处量' };
    var d = female ? (w + hp - n) : (w - n);
    if (d <= 4) return { ok: false, reason: '腰围比颈围大太少，数值不对' };
    var den = female
      ? (1.29579 - 0.35004 * Math.log(d) / Math.LN10 + 0.22100 * Math.log(h) / Math.LN10)
      : (1.0324 - 0.19077 * Math.log(d) / Math.LN10 + 0.15456 * Math.log(h) / Math.LN10);
    var pct = 495 / den - 450;
    if (!isFinite(pct)) return { ok: false, reason: '这个数值算不出结果，检查围度' };
    if (pct < 4) return { ok: false, reason: '算出来低于 4%，围度大概率量错了' };
    if (pct > 55) return { ok: false, reason: '算出来高于 55%，围度大概率量错了' };
    return { ok: true, pct: round(pct, 1), d: round(d, 1), female: female };
  }

  // 自动判读：体重趋势 / 训练停滞 / 热量达标 / 掉队
  // ---------- 进阶建议（v3.4）：自动加重 / 减载 / 热身组 / 训练量趋势 ----------
  var PLATE = 2.5; // 杠铃/器械/哑铃的最小可调步长

  function weekStartStr(dateStr) {
    var d = parseDate(dateStr) || new Date();
    var w = d.getDay() === 0 ? 7 : d.getDay(); // 周一=1
    var s = new Date(d.getTime() - (w - 1) * 86400000);
    return iso(s);
  }

  // 某个动作的历史：只算勾了完成的组，按日期升序
  function exSessions(p, name) {
    var out = [];
    (p.sessions || []).forEach(function (s) {
      var hit = null;
      (s.entries || []).forEach(function (e) {
        if (e.name !== name) return;
        // 兼容两种写法：旧数据存 kg/reps，新数据也写 w/r
        var sets = (e.sets || []).map(function (x) {
          return { w: +(x.w || x.kg || 0), r: +(x.r || x.reps || 0), done: !!x.done };
        }).filter(function (x) { return x.done && x.w > 0 && x.r > 0; });
        if (sets.length) hit = { date: s.date, sets: sets };
      });
      if (hit) out.push(hit);
    });
    out.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    return out;
  }

  // 自动加重：看最近几次是否"全部做满上限"
  function progression(p, ex) {
    var name = ex && ex.name;
    var lo = +(ex && ex.lo) || 8, hi = +(ex && ex.hi) || 12;
    var unit = (ex && ex.unit) || '次';
    if (!name) return null;
    var hist = exSessions(p, name);
    var isTime = unit === '秒';
    if (!hist.length) {
      return { action: 'new', weight: null, why: isTime ? '第一次练，选一个能坚持 ' + lo + '–' + hi + ' 秒的强度' : '第一次练，选一个能做完 ' + hi + ' 次、还剩 2 次的重量' };
    }
    var last = hist[hist.length - 1];
    var lastW = 0;
    last.sets.forEach(function (x) { lastW = Math.max(lastW, x.w); });
    var workSets = last.sets.filter(function (x) { return x.w >= lastW * 0.9; });
    var allFull = workSets.every(function (x) { return x.r >= hi; });
    var anyLow = workSets.some(function (x) { return x.r < lo; });
    var prev = hist.slice(-4, -1);
    var beforeFull = prev.length > 0 && prev.every(function (s) {
      var mx = 0; s.sets.forEach(function (x) { mx = Math.max(mx, x.w); });
      return s.sets.filter(function (x) { return x.w >= mx * 0.9; }).every(function (x) { return x.r >= hi; });
    });

    if (isTime) {
      if (allFull) return { action: 'up', weight: lastW, reps: '+' + 5 + '–10 秒', why: '上次 ' + lastW + ' 秒做满 ' + workSets.length + ' 组，这次每组多 5–10 秒' };
      if (anyLow) return { action: 'down', weight: lastW, reps: '退 10 秒', why: '上次有组没做到 ' + lo + ' 秒，先降 10 秒把动作做标准' };
      return { action: 'hold', weight: lastW, reps: lo + '–' + hi + ' 秒', why: '保持 ' + lastW + ' 秒，把每组都做到 ' + hi + ' 秒再进阶' };
    }

    if (allFull && beforeFull) {
      var nw = round((lastW + PLATE) / PLATE) * PLATE;
      return { action: 'up', weight: nw, reps: lo + '–' + hi, why: '已经连续两次全部做满 ' + hi + ' 次，加 ' + PLATE + 'kg，回到 ' + lo + ' 次的区间从头爬' };
    }
    if (allFull) {
      return { action: 'hold', weight: lastW, reps: lo + '–' + hi, why: '上次全部做满 ' + hi + ' 次，这次重量不变、争取每组多 1 次；下次还满就加 ' + PLATE + 'kg' };
    }
    if (anyLow) {
      var dw = Math.max(PLATE, round(lastW * 0.95 / PLATE) * PLATE);
      return { action: 'down', weight: dw, reps: lo + '–' + hi, why: '上次有组没做到 ' + lo + ' 次，退回 ' + dw + 'kg 把次数补齐，别硬顶' };
    }
    return { action: 'hold', weight: lastW, reps: lo + '–' + hi, why: '保持 ' + lastW + 'kg，先把每组都做到 ' + hi + ' 次' };
  }

  // 热身组：按当天第一个动作的工作重量推 3 组递增
  function warmupSets(weight, unit) {
    var w = +weight;
    if (!w || w <= 0 || (unit && unit !== 'kg')) return [];
    var out = [];
    [[0.4, 8], [0.6, 5], [0.8, 3]].forEach(function (x) {
      var g = Math.max(2.5, Math.round(w * x[0] / PLATE) * PLATE);
      if (g < w) out.push({ w: g, r: x[1] });
    });
    return out;
  }

  // 近 n 周训练量（组数）与周环比
  function volumeTrend(p, n) {
    var weeks = [];
    var map = {};
    (p.sessions || []).forEach(function (s) {
      if (!s.date) return;
      var k = weekStartStr(s.date);
      map[k] = map[k] || { start: k, sets: 0, ton: 0 };
      (s.entries || []).forEach(function (e) {
        (e.sets || []).forEach(function (x) {
          if (!x.done) return;
          map[k].sets++;
          map[k].ton += (x.w || 0) * (x.r || 0);
        });
      });
    });
    Object.keys(map).forEach(function (k) { weeks.push(map[k]); });
    weeks.sort(function (a, b) { return a.start < b.start ? -1 : 1; });
    var last = weeks.slice(-(n || 4));
    var change = null;
    if (last.length >= 2) {
      var a = last[last.length - 2].sets, b = last[last.length - 1].sets;
      if (a > 0) change = round((b - a) / a * 100, 0);
    }
    return { weeks: last, change: change };
  }

  // 减载：连续练够、量在涨、且 6 周没减过 → 建议减一周
  function deloadState(p) {
    var last = (p.deload && p.deload.doneAt) || '';
    var weeks = volumeTrend(p, 8).weeks;
    if (!weeks.length) return { need: false, reason: '' };
    var recent = weeks.slice(-3);
    var setsAll = recent.reduce(function (a, w) { return a + w.sets; }, 0);
    var sinceDeload = last ? daysBetween(last, todayISO()) : 999;
    var rising = recent.length >= 3 && recent[2].sets > recent[0].sets * 1.15;
    var stalled = false;
    var r = weightRate(p);
    if (r && (p.goal === 'muscle' ? r.pct < 0.1 : p.goal === 'fatloss' ? r.pct > -0.1 : false)) stalled = true;
    if (setsAll >= 24 && sinceDeload >= 42) {
      return {
        need: true,
        reason: (rising ? '最近三周训练量在往上加' : '已经连续练了一个多月') + (stalled ? '，体重也停了' : '') + '，该减一周了',
        sets: setsAll, sinceDeload: sinceDeload
      };
    }
    return { need: false, reason: '', sets: setsAll, sinceDeload: sinceDeload };
  }

  // 训练日按天调碳水（训练日 +50g、休息日 −50g）
  function dayAdjusted(p, nut, dayKey) {
    var out = { kcal: nut.kcal, p: nut.p, c: nut.c, f: nut.f, carbShift: 0 };
    if (!p || !p.prefs || !p.prefs.carbCycle) return out;
    var pl = null;
    (p.plans || []).forEach(function (x) { if (x.id === p.planId) pl = x; });
    var day = null;
    if (pl) (pl.days || []).forEach(function (d) { if (d.key === dayKey) day = d; });
    var train = !!(day && day.exercises && day.exercises.length);
    var shift = train ? 50 : -50;
    out.c = Math.max(60, nut.c + shift);
    out.kcal = Math.round(nut.kcal + shift * 4);
    out.carbShift = shift;
    return out;
  }

  // 执行率：计划几练 vs 最近 7 天练了几次
  function adherence(p) {
    var pl = null;
    (p.plans || []).forEach(function (x) { if (x.id === p.planId) pl = x; });
    var planned = 0;
    if (pl) (pl.days || []).forEach(function (d) { if (d.exercises && d.exercises.length) planned++; });
    var since = iso(new Date(Date.now() - 6 * 86400000));
    var done = (p.sessions || []).filter(function (s) { return s.date >= since; }).length;
    return { planned: planned, done: done, rate: planned ? Math.min(1, done / planned) : 0 };
  }

  function insights(p, nut) {
    var out = [];
    var today = new Date();
    var goal = p.goal || 'recomp';

    // 1) 体重趋势
    var r = weightRate(p);
    if (r) {
      var pct = r.pct;
      if (goal === 'fatloss') {
        if (pct < -1.2) out.push({ kind: 'weight', level: 'warn', title: '掉得有点快', text: '最近每周约 ' + round(pct, 2) + '%，超过 1.2% 容易掉肌肉。建议每天加 150–200 kcal，蛋白吃够 ' + nut.p + ' g。' });
        else if (pct > -0.2) out.push({ kind: 'weight', level: 'warn', title: '体重没怎么动', text: '最近每周只变化 ' + round(pct, 2) + '%。如果已经持续 2 周，先把每天热量减 100–150 kcal，或者每周加 2 次 20 分钟快走。' });
        else out.push({ kind: 'weight', level: 'good', title: '减脂速度刚好', text: '最近每周约 ' + round(pct, 2) + '%，在这个范围内掉的多数是脂肪，保持住。' });
      } else if (goal === 'muscle') {
        if (pct > 0.9) out.push({ kind: 'weight', level: 'warn', title: '涨得偏快', text: '最近每周约 +' + round(pct, 2) + '%，涨太快大部分是脂肪。把每天热量压 150 kcal，或把碳水削一点。' });
        else if (pct < 0.1) out.push({ kind: 'weight', level: 'warn', title: '体重没涨', text: '增肌期每周应该涨 0.2–0.4%。现在基本不动，先把每天加 200 kcal 主食，再看两周。' });
        else out.push({ kind: 'weight', level: 'good', title: '增肌节奏对', text: '最近每周约 +' + round(pct, 2) + '%，属于干净增肌的范围。' });
      } else {
        out.push({ kind: 'weight', level: 'good', title: '体重基本稳定', text: '最近每周约 ' + round(pct, 2) + '%，塑形期看围度和照片比看体重更准。' });
      }
    } else {
      out.push({ kind: 'weight', level: 'info', title: '还没有体重数据', text: '先记一次体重，之后每周固定同一天早上空腹称，趋势才有意义。' });
    }

    // 2) 训练停滞：某动作最近 3 次没有进步
    var best = {};
    (p.sessions || []).slice(-40).forEach(function (s) {
      (s.entries || []).forEach(function (e) {
        var e1 = 0;
        (e.sets || []).forEach(function (x) {
          if (x.done && x.w > 0 && x.r > 0) e1 = Math.max(e1, x.w * (1 + x.r / 30));
        });
        if (!e1) return;
        (best[e.name] = best[e.name] || []).push({ date: s.date, e1: e1 });
      });
    });
    var stalled = null;
    Object.keys(best).forEach(function (n) {
      var arr = best[n];
      if (arr.length < 3) return;
      var last3 = arr.slice(-3);
      var first = Math.max.apply(null, last3.map(function (x) { return x.e1; }));
      var before = Math.max.apply(null, arr.slice(0, -3).map(function (x) { return x.e1; }));
      if (before && first <= before * 1.001 && daysBetween(last3[0].date, last3[2].date) >= 10) stalled = n;
    });
    if (stalled) out.push({ kind: 'train', level: 'warn', title: '「' + stalled + '」卡住了', text: '最近 3 次没有超过之前的重量。下次试着同一重量多做 1 次，或加 2.5% 重量；两周还不动就换个动作练同一个部位。' });
    else if ((p.sessions || []).length < 3) out.push({ kind: 'train', level: 'info', title: '训练样本还不够', text: '练满 3 次之后，这里会开始判断你有没有停滞、该不该加重量。' });

    // 3) 热量达标（近 7 天有记录的日子）
    var vals = [];
    for (var i = 0; i < 7; i++) {
      var d = iso(new Date(today.getTime() - i * 86400000));
      var k = intakeOn(p, d, nut).kcal;
      if (k > 0) vals.push(k);
    }
    if (vals.length >= 3) {
      var m = avg(vals);
      var ratio = m / (nut.kcal || 1);
      if (ratio < 0.85) out.push({ kind: 'intake', level: 'warn', title: '吃得比目标少不少', text: '记录的 ' + vals.length + ' 天平均 ' + Math.round(m) + ' kcal，只有目标的 ' + Math.round(ratio * 100) + '%。吃太少会掉肌肉、代谢变慢，先把主食补回来。' });
      else if (ratio > 1.15) out.push({ kind: 'intake', level: 'warn', title: '热量超得有点多', text: '记录的 ' + vals.length + ' 天平均 ' + Math.round(m) + ' kcal，超过目标 ' + Math.round((ratio - 1) * 100) + '%。不用不吃，先把加餐和饮料砍掉。' });
      else out.push({ kind: 'intake', level: 'good', title: '热量控制得不错', text: '记录的 ' + vals.length + ' 天平均 ' + Math.round(m) + ' kcal，和目标 ' + nut.kcal + ' 很接近。' });
    } else {
      out.push({ kind: 'intake', level: 'info', title: '饮食记录太少', text: '最近 7 天只有 ' + vals.length + ' 天有记录。哪怕只记“吃了什么”，趋势判断也会准很多。' });
    }

    // 4) 掉队提醒
    var lastS = (p.sessions || []).slice(-1)[0];
    if (lastS) {
      var gap = daysBetween(lastS.date, todayISO());
      if (gap >= 5) out.push({ kind: 'gap', level: 'warn', title: '已经 ' + gap + ' 天没练了', text: '别急着补之前落下的，今天就做一个 20 分钟的全身轻课，把节奏接回来。' });
    }

    // 5) 睡眠 / 步数 / 体脂（v3.2 起）
    var dl = p.daily || {};
    var sleep7 = dailyVals(dl, 'sleep', 7);
    if (sleep7.length >= 3) {
      var sAvg = avg(sleep7);
      var short3 = 0;
      for (var si = 0; si < 3; si++) {
        var sd = iso(new Date(today.getTime() - si * 86400000));
        var sv = dl[sd] && dl[sd].sleep;
        if (sv && sv < 6) short3++;
      }
      if (sAvg < 6.5 || short3 >= 2) {
        out.push({ kind: 'sleep', level: 'warn', title: '睡眠拖后腿了', text: '近 ' + sleep7.length + ' 天平均睡 ' + round(sAvg, 1) + ' 小时' + (short3 ? '，最近 3 天有 ' + short3 + ' 天不到 6 小时' : '') + '。睡不够会拉高饥饿感、压低训练力量，先把入睡时间提前 30 分钟。' });
      } else if (sAvg >= 7.5) {
        out.push({ kind: 'sleep', level: 'good', title: '睡眠够用', text: '近 ' + sleep7.length + ' 天平均 ' + round(sAvg, 1) + ' 小时，恢复和增肌都在这个区间。' });
      }
    }
    var step7 = dailyVals(dl, 'steps', 7);
    if (step7.length >= 3) {
      var stAvg = avg(step7);
      if (goal === 'fatloss' && stAvg < 5000) {
        out.push({ kind: 'steps', level: 'warn', title: '日常活动量偏低', text: '近 ' + step7.length + ' 天平均 ' + Math.round(stAvg) + ' 步。减脂期每天多走 2000 步，比再少吃 100 kcal 更不影响训练状态。' });
      } else if (stAvg >= 9000) {
        out.push({ kind: 'steps', level: 'good', title: '日常活动量不错', text: '近 ' + step7.length + ' 天平均 ' + Math.round(stAvg) + ' 步，这部分消耗很稳。' });
      }
    }
    var fatS = dailyVals(dl, 'fat', 120);
    if (fatS.length >= 2) {
      var fDelta = fatS[fatS.length - 1] - fatS[0];
      if (fDelta > 1.2) out.push({ kind: 'fat', level: 'warn', title: '体脂在涨', text: '从 ' + round(fatS[0], 1) + '% 到 ' + round(fatS[fatS.length - 1], 1) + '%。如果体重没怎么涨，先看看是不是训练量掉了。' });
      else if (fDelta < -1.2) out.push({ kind: 'fat', level: 'good', title: '体脂在降', text: '从 ' + round(fatS[0], 1) + '% 到 ' + round(fatS[fatS.length - 1], 1) + '%，比体重更能说明变化。' });
    }

    // 6) 训练量周环比 + 执行率 + 减载（v3.4）
    var vt = volumeTrend(p, 4);
    if (vt.change !== null && Math.abs(vt.change) >= 40 && (p.sessions || []).length >= 4) {
      if (vt.change > 0) out.push({ kind: 'volume', level: 'warn', title: '训练量涨得太猛', text: '这周组数比上周多了 ' + vt.change + '%。一周涨这么多容易积累疲劳，下周先维持住，别再加动作。' });
      else out.push({ kind: 'volume', level: 'warn', title: '训练量掉得有点多', text: '这周组数比上周少了 ' + Math.abs(vt.change) + '%。如果是因为忙，下周先把每周次数补回来，再谈加重量。' });
    }
    var ad = adherence(p);
    if (ad.planned > 0 && ad.done < ad.planned && (p.sessions || []).length >= 2) {
      out.push({ kind: 'plan', level: ad.rate < 0.5 ? 'warn' : 'info', title: '这周计划 ' + ad.planned + ' 练，练了 ' + ad.done + ' 练', text: ad.rate < 0.5 ? '先别改计划、也先别减热量——问题在没练够。挑一个最小的目标：今天只做前三个动作，20 分钟也算一次。' : '节奏还可以，剩下的 ' + (ad.planned - ad.done) + ' 练这周还能补上一次。' });
    }
    var dls = deloadState(p);
    if (dls.need) out.push({ kind: 'deload', level: 'info', title: '该减载一周了', text: dls.reason + '。下一周把每个动作的组数减到 6 成、重量减 10%，练完会更想练；不减反而容易卡住。' });

    var order = { bad: 0, warn: 1, good: 2, info: 3 };
    out.sort(function (a, b) { return (order[a.level] || 9) - (order[b.level] || 9); });
    return out;
  }

  // 从 p.daily 里取某项最近 n 天的值
  function dailyVals(daily, key, n) {
    var out = [];
    var today = new Date();
    for (var i = 0; i < n; i++) {
      var d = iso(new Date(today.getTime() - i * 86400000));
      var v = daily[d] && daily[d][key];
      if (typeof v === 'number' && v > 0) out.unshift(v);
    }
    // 不足时用更早的记录补（最多再往前 60 天）
    if (!out.length) {
      Object.keys(daily).sort().forEach(function (k) {
        var x = daily[k] && daily[k][key];
        if (typeof x === 'number' && x > 0) out.push(x);
      });
      out = out.slice(-n);
    }
    return out;
  }

  var MUSCLE_GROUPS = ['胸', '背', '肩', '手臂', '腿', '臀', '核心', '全身', '有氧'];

  // 计划某天的概览统计（v3.5）：热量估算 / 肌群分布 / 器械 / 完成次数
  // 动作库里是细粒度肌群（三头/上胸/股四…），统计时归到粗分类
  function coarseMuscle(m) {
    var s = String(m || '');
    if (/有氧|心肺/.test(s)) return '有氧';
    if (/全身/.test(s)) return '全身';
    if (/核心|腹|腰腹/.test(s)) return '核心';
    if (/臀/.test(s)) return '臀';
    if (/腿|股|腘绳|小腿|大腿/.test(s)) return '腿';
    if (/胸/.test(s)) return '胸';
    if (/背|斜方|背阔|竖脊/.test(s)) return '背';
    if (/肩|三角/.test(s)) return '肩';
    if (/手臂|二头|三头|肱|前臂|握力/.test(s)) return '手臂';
    return '';
  }

  function dayStats(p, day) {
    var libInfo = (window.FIT_LIB && window.FIT_LIB.info) || {};
    var ex = (day && day.exercises) || [];
    var sets = 0, primary = {}, secondary = {}, equip = {}, minutes = 0, kcal = 0;
    ex.forEach(function (e) {
      var n = Math.max(1, +e.sets || 3);
      sets += n;
      var info = libInfo[e.name] || {};
      var ms = (info.m || (info.cat ? [info.cat] : [])).map(coarseMuscle).filter(Boolean);
      var uniq = [];
      ms.forEach(function (x) { if (uniq.indexOf(x) < 0) uniq.push(x); });
      ms = uniq;
      if (ms[0]) primary[ms[0]] = (primary[ms[0]] || 0) + n;
      ms.slice(1).forEach(function (m) { secondary[m] = (secondary[m] || 0) + n; });
      if (info.e) equip[info.e] = true;
    });
    var kg = (p && p.weightKg) || 70;
    minutes = Math.round(ex.length * 8 + (day && day.cardio ? day.cardio : 0) + 10);
    // 力量约 6 MET，有氧按有氧分钟算 7 MET：kcal ≈ MET × 3.5 × kg / 200 × 分钟
    var met = day && day.cardio >= 15 ? 7 : 6;
    kcal = Math.round(met * 3.5 * kg / 200 * minutes);
    var done = ((p && p.sessions) || []).filter(function (s) { return s.dayKey === (day && day.key); }).length;
    var rank = function (o) {
      return Object.keys(o).sort(function (a, b) { return o[b] - o[a]; });
    };
    var pw = rank(primary).slice(0, 3);
    var sw = rank(secondary).filter(function (m) { return pw.indexOf(m) < 0; }).slice(0, 3);
    return {
      exCount: ex.length, sets: sets, minutes: minutes, kcal: kcal, done: done,
      primary: pw, secondary: sw,
      equip: Object.keys(equip), muscleWeights: primary
    };
  }

  // 按主肌群给一套练前热身（每组 2 组，动作名尽量用动作库里的）
  var WARMUP_MAP = {
    '胸': [{ name: '弹力带绕肩', part: '肩', equip: '弹力带' }, { name: '跪姿俯卧撑', part: '胸', equip: '徒手' }],
    '背': [{ name: '弹力带绕肩', part: '肩', equip: '弹力带' }, { name: '引体向上', part: '背', equip: '器械' }],
    '肩': [{ name: '弹力带绕肩', part: '肩', equip: '弹力带' }, { name: '侧平举', part: '肩', equip: '哑铃' }],
    '手臂': [{ name: '弹力带绕肩', part: '肩', equip: '弹力带' }, { name: '哑铃弯举', part: '手臂', equip: '哑铃' }],
    '腿': [{ name: '自重深蹲', part: '腿', equip: '徒手' }, { name: '行走箭步蹲', part: '腿', equip: '徒手' }],
    '臀': [{ name: '蚌式开合', part: '臀', equip: '徒手' }, { name: '自重深蹲', part: '腿', equip: '徒手' }],
    '核心': [{ name: '鸟狗式', part: '核心', equip: '徒手' }, { name: '卷腹', part: '核心', equip: '徒手' }]
  };
  function warmupsFor(stats) {
    var out = [];
    (stats.primary || []).forEach(function (m) {
      (WARMUP_MAP[m] || []).forEach(function (w) {
        if (!out.some(function (x) { return x.name === w.name; })) out.push({ name: w.name, part: w.part, equip: w.equip, sets: 2 });
      });
    });
    if (!out.length) out.push({ name: '弹力带绕肩', part: '肩', equip: '弹力带', sets: 2 });
    return out.slice(0, 4);
  }
  return {
    round: round, clamp: clamp, bmr: bmr, tdee: tdee, targetKcal: targetKcal,
    nearestTier: nearestTier, proteinTarget: proteinTarget, targets: targets,
    goalMeta: goalMeta, foodMacros: foodMacros, addFood: addFood, knownFood: knownFood, dropFoodsOf: dropFoodsOf, dayKeyForDate: dayKeyForDate,
    menuFactor: menuFactor, mealPlan: mealPlan, totals: totals, dayTotals: dayTotals,
    diaryTotals: diaryTotals, intakeOn: intakeOn, weightRate: weightRate, insights: insights,
    progression: progression, warmupSets: warmupSets, volumeTrend: volumeTrend, deloadState: deloadState, weekStartStr: weekStartStr,
    dayStats: dayStats, warmupsFor: warmupsFor, MUSCLE_GROUPS: MUSCLE_GROUPS, coarseMuscle: coarseMuscle,
    dayAdjusted: dayAdjusted, adherence: adherence, exSessions: exSessions,
    bodyFatNavy: bodyFatNavy,
    excludedFoods: excludedFoods, swapCandidates: swapCandidates, catOf: catOf, foodNames: foodNames, dishLabel: dishLabel, rebuildSteps: rebuildSteps,
    weightStats: weightStats, weightSeries: weightSeries, todayISO: todayISO,
    icsEsc: icsEsc, icsDay: icsDay, icsStamp: icsStamp,
    parseDate: parseDate, iso: iso, daysBetween: daysBetween, weekProgress: weekProgress
  };

})();
