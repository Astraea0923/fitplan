/* 健身计划 · 本地存储层（localStorage，每台设备独立）
 * v2.3：新账号不再自动塞两个档案，改为「可选预设」；支持多套自定义计划、忌口、餐单替换
 */
window.FITStore = (function () {
  'use strict';
  var KEY_PREFIX = 'fitplan.db.v2.';
  var userId = null;
  var D = window.FIT_DATA;
  var C = window.FITCalc;
  var memory = null;
  var storageOK = true;

  function key() { return KEY_PREFIX + (userId || 'guest'); }
  // 账号切换后调用：清空内存缓存，之后读写都落在该账号的 key
  function init(id) { userId = id || null; memory = null; return key(); }
  function currentKey() { return key(); }

  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function planFromTemplate(tid) {
    var t = D.TEMPLATES[tid] || D.TEMPLATES.A;
    return { id: uid('pl'), templateId: t.id, name: t.name, days: clone(t.days), createdAt: C.todayISO() };
  }

  function emptyDb() {
    return {
      v: 2, profiles: [], activeId: null, activeSession: null,
      settings: { onboarded: false, unit: 'kg' }, createdAt: C.todayISO()
    };
  }

  function makeProfile(opts) {
    var w = opts.weightKg || 70;
    var pl = planFromTemplate(opts.templateId || (opts.goal === 'muscle' ? 'B' : opts.goal === 'fatloss' ? 'A' : 'C'));
    var p = {
      id: uid('p'),
      name: opts.name || '新档案',
      sex: opts.sex || 'male',
      age: opts.age || 25,
      heightCm: opts.heightCm || 175,
      weightKg: w,
      goalWeight: opts.goalWeight || Math.round(w * 0.92 * 10) / 10,
      activityFactor: opts.activityFactor || 1.45,
      goal: opts.goal || 'recomp',
      plans: [pl],
      planId: pl.id,
      weights: opts.weights || [],
      measurements: [],
      sessions: [],
      diary: {},
      diaryFood: {},
      menuOverrides: {},
      diet: { exclude: [] },
      nutrition: { mode: 'auto', baseWeight: w, updatedAt: C.todayISO() },
      createdAt: C.todayISO()
    };
    if (!p.weights.length) {
      p.weights.push({ id: uid('w'), date: C.todayISO(), kg: w, note: '初始体重' });
    }
    return p;
  }

  // 兼容 2.2 及更早：单个 p.plan → p.plans[0]
  function migrate(p) {
    if (p && p.plan && (!p.plans || !p.plans.length)) {
      var pl = { id: uid('pl'), templateId: p.plan.templateId || 'A', name: p.plan.name || '训练计划', days: p.plan.days || [], createdAt: C.todayISO() };
      p.plans = [pl];
      p.planId = pl.id;
    }
    if (p && !p.plans) p.plans = [];
    if (p && !p.planId && p.plans.length) p.planId = p.plans[0].id;
    if (p && !p.diet) p.diet = { exclude: [] };
    if (p && !p.menuOverrides) p.menuOverrides = {};
    if (p && !p.diaryFood) p.diaryFood = {};
    if (p && !p.customFoods) p.customFoods = {};
    if (p && !p.daily) p.daily = {};
    if (p && !p.prefs) p.prefs = {};
    if (p && !Array.isArray(p.sessions)) p.sessions = [];
    if (p && !Array.isArray(p.weights)) p.weights = [];
    if (p && !Array.isArray(p.measurements)) p.measurements = [];
    return p;
  }

  // 把档案里存的自定义食材注册回计算层（AI 补充的食材，换设备随备份走）
  function registerFoods(p) {
    if (!p || !p.customFoods) return;
    Object.keys(p.customFoods).forEach(function (n) { C.addFood(n, p.customFoods[n], p.id); });
  }

  function setCustomFood(pid, name, macros) {
    var p = getProfile(pid);
    if (!p || !name) return false;
    if (!p.customFoods) p.customFoods = {};
    p.customFoods[name] = { kcal: macros.kcal, p: macros.p, c: macros.c, f: macros.f };
    C.addFood(name, p.customFoods[name], pid);
    save();
    return true;
  }

  function read() {
    if (memory) return memory;
    try {
      var raw = window.localStorage.getItem(key());
      if (!raw) { memory = emptyDb(); return memory; }
      var db = JSON.parse(raw);
      if (!db || !Array.isArray(db.profiles)) { memory = emptyDb(); return memory; }
      db.profiles.forEach(migrate);
      if (!db.profiles.length) db.activeId = null;
      db.profiles.forEach(registerFoods);
      memory = db;
      return db;
    } catch (e) {
      storageOK = false;
      memory = memory || emptyDb();
      return memory;
    }
  }

  function write(db) {
    memory = db;
    try { window.localStorage.setItem(key(), JSON.stringify(db)); storageOK = true; }
    catch (e) {
      storageOK = false;
      // 写不进去要让界面知道：否则用户以为记上了，刷新后才发现丢了
      try { window.dispatchEvent(new CustomEvent('fitplan:storagefail', { detail: { reason: String((e && e.name) || e) } })); } catch (e2) {}
    }
  }

  function db() { return read(); }
  function save() { write(memory || emptyDb()); return memory; }
  function hasStorage() { return storageOK; }

  function profiles() { return read().profiles; }
  function hasProfiles() { return read().profiles.length > 0; }

  function active() {
    var d = read();
    if (!d.profiles.length) return null;
    var p = d.profiles.filter(function (x) { return x.id === d.activeId; })[0];
    if (!p) { p = d.profiles[0]; d.activeId = p.id; write(d); }
    return p;
  }

  function setActive(id) { var d = read(); d.activeId = id; write(d); }

  function getProfile(id) {
    return read().profiles.filter(function (p) { return p.id === id; })[0];
  }

  // 增加 / 更新档案
  function addProfile(opts) {
    var d = read();
    var p = makeProfile(opts || {});
    d.profiles.push(p);
    d.activeId = p.id;
    d.settings.onboarded = true;
    write(d);
    return p;
  }

  // 用预设模板建档（哥哥 / 弟弟），用户自己决定要不要
  function addPreset(presetKey) {
    var pre = (D.PROFILE_PRESETS || []).filter(function (x) { return x.key === presetKey; })[0];
    if (!pre) return null;
    var d = read();
    var exists = d.profiles.some(function (x) { return x.name === pre.name; });
    if (exists) return null;
    return addProfile({
      name: pre.name, sex: pre.sex, age: pre.age, heightCm: pre.heightCm, weightKg: pre.weightKg,
      activityFactor: pre.activityFactor, goal: pre.goal, goalWeight: pre.goalWeight, templateId: pre.templateId
    });
  }

  function updateProfile(id, patch) {
    var d = read();
    var p = getProfile(id);
    if (!p) return null;
    Object.keys(patch).forEach(function (k) { p[k] = patch[k]; });
    if (patch.weightKg) {
      var last = p.weights[p.weights.length - 1];
      if (!last || last.kg !== patch.weightKg) addWeight(id, { kg: patch.weightKg, date: C.todayISO() }, true);
    }
    write(d);
    return p;
  }

  function removeProfile(id) {
    var d = read();
    d.profiles = d.profiles.filter(function (p) { return p.id !== id; });
    if (!d.profiles.length) d.activeId = null;
    else if (!getProfile(d.activeId)) d.activeId = d.profiles[0].id;
    if (d.activeSession && d.activeSession.profileId === id) d.activeSession = null;
    write(d);
    // 把这个档案注册进来的自定义食材一起清掉，别影响别的档案
    if (typeof C.dropFoodsOf === 'function') C.dropFoodsOf(id);
    return d;
  }

  // ---------- 训练计划（一个档案可以有多套） ----------
  function activePlan(p) {
    p = p || active();
    if (!p) return null;
    migrate(p);
    var pl = (p.plans || []).filter(function (x) { return x.id === p.planId; })[0];
    if (!pl) { pl = p.plans[0] || null; if (pl) p.planId = pl.id; }
    return pl;
  }

  function listPlans(pid) {
    var p = getProfile(pid);
    if (!p) return [];
    migrate(p);
    return p.plans;
  }

  function setPlan(pid, planId) {
    var d = read(); var p = getProfile(pid);
    if (!p) return;
    migrate(p);
    if (p.plans.some(function (x) { return x.id === planId; })) { p.planId = planId; write(d); }
  }

  function addPlan(pid, opts) {
    var d = read(); var p = getProfile(pid);
    if (!p) return null;
    migrate(p);
    var pl = opts.templateId ? planFromTemplate(opts.templateId) : { id: uid('pl'), templateId: 'custom', name: opts.name || '我的计划', days: opts.days || [], createdAt: C.todayISO() };
    if (opts.name) pl.name = opts.name;
    p.plans.push(pl);
    p.planId = pl.id;
    write(d);
    return pl;
  }

  function clonePlan(pid, planId, name) {
    var d = read(); var p = getProfile(pid);
    if (!p) return null;
    migrate(p);
    var src = p.plans.filter(function (x) { return x.id === planId; })[0] || p.plans[0];
    if (!src) return null;
    var pl = { id: uid('pl'), templateId: src.templateId, name: name || (src.name + ' 副本'), days: clone(src.days), createdAt: C.todayISO() };
    p.plans.push(pl);
    p.planId = pl.id;
    write(d);
    return pl;
  }

  function removePlan(pid, planId) {
    var d = read(); var p = getProfile(pid);
    if (!p) return;
    migrate(p);
    if (p.plans.length <= 1) return;
    p.plans = p.plans.filter(function (x) { return x.id !== planId; });
    if (p.planId === planId) p.planId = p.plans[0].id;
    write(d);
  }

  function renamePlan(pid, planId, name) {
    var d = read(); var p = getProfile(pid);
    if (!p) return;
    migrate(p);
    p.plans.forEach(function (x) { if (x.id === planId && name) x.name = name; });
    write(d);
  }

  function exportPlan(pid) {
    var p = getProfile(pid);
    if (!p) return '';
    var pl = activePlan(p);
    return JSON.stringify({ app: 'fitplan', type: 'plan', v: 1, name: pl.name, days: pl.days }, null, 2);
  }

  function importPlan(pid, text) {
    var raw = typeof text === 'string' ? JSON.parse(text) : text;
    var obj = raw && raw.days ? raw : (raw && raw.plan ? raw.plan : null);
    if (!obj || !Array.isArray(obj.days) || !obj.days.length) throw new Error('这不是训练计划文件（没有 days）');
    var days = obj.days.map(function (d) {
      if (!d.key || D.DAY_KEYS.indexOf(d.key) < 0) throw new Error('计划里有不认识的日子：' + (d.key || '空'));
      return {
        key: d.key, title: d.title || '训练日', tag: d.tag || '力量', cardio: +d.cardio || 0,
        exercises: (d.exercises || []).map(function (e) {
          return {
            name: e.name || '动作', sets: +e.sets || 3, lo: +e.lo || 8, hi: +e.hi || +e.lo || 12,
            rest: +e.rest || 75, unit: e.unit || '次', tip: e.tip || '', alt: e.alt || ''
          };
        })
      };
    });
    var baseName = obj.name || '导入的计划';
    var p0 = getProfile(pid);
    var taken = {};
    ((p0 && p0.plans) || []).forEach(function (x) { taken[x.name] = true; });
    var finalName = baseName;
    for (var n = 2; taken[finalName]; n++) finalName = baseName + '（' + n + '）';
    return addPlan(pid, { name: finalName, days: days });
  }

  function getDay(pid, dayKey) {
    var p = getProfile(pid);
    if (!p) return null;
    var pl = activePlan(p);
    if (!pl) return null;
    return (pl.days || []).filter(function (d) { return d.key === dayKey; })[0] || null;
  }

  function applyTemplate(pid, tid) {
    var d = read(); var p = getProfile(pid);
    if (!p) return;
    migrate(p);
    var pl = planFromTemplate(tid);
    p.plans.push(pl);
    p.planId = pl.id;
    write(d);
  }

  function saveDay(pid, day) {
    var d = read(); var p = getProfile(pid);
    if (!p) return;
    var pl = activePlan(p);
    if (!pl) return;
    pl.days = pl.days || [];
    var i = pl.days.map(function (x) { return x.key; }).indexOf(day.key);
    if (i >= 0) pl.days[i] = day; else pl.days.push(day);
    pl.days.sort(function (a, b) { return D.DAY_KEYS.indexOf(a.key) - D.DAY_KEYS.indexOf(b.key); });
    write(d);
    // 如果这天正好有一次没结束的训练，把计划改动同步进去（已完成的组保留）
    var synced = syncSessionWithDay(pid, day);
    return !!synced;
  }

  // 把某天的计划改动同步到「正在进行的那次训练」（v3.4.1）
  function syncSessionWithDay(pid, day) {
    var d = read();
    var s = d.activeSession;
    if (!s || s.profileId !== pid || s.dayKey !== day.key) return null;
    var old = {};
    (s.entries || []).forEach(function (e) { old[e.name] = e; });
    var entries = (day.exercises || []).map(function (e) {
      var prev = old[e.name];
      var target = Math.max(2, e.sets || 3);
      var sets;
      if (prev && prev.sets && prev.sets.length) {
        sets = prev.sets.slice();
        while (sets.length > target) sets.pop();
        while (sets.length < target) sets.push({ w: 0, r: e.hi || 10, done: false });
      } else {
        sets = [];
        for (var i = 0; i < target; i++) sets.push({ w: 0, r: e.hi || 10, done: false });
      }
      return { name: e.name, unit: e.unit || '次', sets: sets, lo: e.lo || 8, hi: e.hi || 12 };
    });
    // 本次「临时改动作」加进来、且已经练过的，保留，不被同步冲掉
    (s.entries || []).forEach(function (e) {
      var inPlan = (day.exercises || []).some(function (x) { return x.name === e.name; });
      var used = (e.sets || []).some(function (x) { return x.done; });
      if (!inPlan && used) entries.push(e);
    });
    s.entries = entries;
    if (day.title) s.title = day.title;
    s.syncedAt = Date.now();
    write(d);
    return s;
  }

  function removeDay(pid, dayKey) {
    var d = read(); var p = getProfile(pid);
    var pl = activePlan(p);
    if (!pl) return;
    pl.days = (pl.days || []).filter(function (x) { return x.key !== dayKey; });
    write(d);
  }

  function newDay(dayKey, title) {
    return { key: dayKey, title: title || '新训练日', tag: '力量', cardio: 0, exercises: [] };
  }

  function newExercise(name) {
    return { name: name || '新动作', sets: 3, lo: 10, hi: 12, rest: 75, unit: '次', tip: '', alt: '' };
  }

  // ---------- 体脂 / 睡眠 / 步数 ----------
  function setDaily(pid, date, patch) {
    var d = read(); var p = getProfile(pid);
    if (!p || !date) return;
    p.daily = p.daily || {};
    var cur = p.daily[date] || {};
    var keys = ['fat', 'sleep', 'steps'];
    // 合理范围，防手滑（体脂 0% 或睡眠 30 小时这种数据会污染趋势和判读）
    var range = { fat: [3, 60], sleep: [0.5, 24], steps: [1, 100000] };
    keys.forEach(function (k) {
      if (patch && patch[k] !== undefined && patch[k] !== null && patch[k] !== '') {
        var n = +patch[k];
        if (!isNaN(n) && n >= range[k][0] && n <= range[k][1]) cur[k] = n;
      }
      if (patch && patch[k] === null) delete cur[k];
    });
    if (patch && patch.mood) cur.mood = String(patch.mood).slice(0, 12);
    else if (patch && patch.mood === '') delete cur.mood;
    // 全空就删掉这一天的记录
    if (!Object.keys(cur).length) delete p.daily[date];
    else p.daily[date] = cur;
    write(d);
  }

  function getDaily(pid, date) {
    var p = getProfile(pid);
    if (!p || !p.daily) return {};
    return p.daily[date || C.todayISO()] || {};
  }

  function dailySeries(pid, key, days) {
    var p = getProfile(pid);
    if (!p || !p.daily) return [];
    var out = [];
    Object.keys(p.daily).sort().forEach(function (d) {
      var v = p.daily[d] && p.daily[d][key];
      if (v === undefined || v === null) return;
      out.push({ date: d, v: v });
    });
    if (days && out.length) {
      var last = C.parseDate(out[out.length - 1].date);
      var start = new Date(last.getTime() - (days - 1) * 86400000);
      out = out.filter(function (x) { return C.parseDate(x.date) >= start; });
    }
    return out;
  }

  // ---------- 偏好（报组语音、周报等） ----------
  function setPref(pid, key, val) {
    var d = read(); var p = getProfile(pid);
    if (!p) return;
    p.prefs = p.prefs || {};
    if (val === undefined) delete p.prefs[key]; else p.prefs[key] = val;
    write(d);
  }

  function getPref(pid, key, def) {
    var p = getProfile(pid);
    if (!p || !p.prefs || p.prefs[key] === undefined) return def;
    return p.prefs[key];
  }

  // ---------- 忌口 / 餐单替换 ----------
  function setDiet(pid, exclude) {
    var d = read(); var p = getProfile(pid);
    if (!p) return;
    p.diet = { exclude: exclude || [] };
    write(d);
  }

  function setMenuOverride(pid, dayKey, slot, name, grams) {
    var d = read(); var p = getProfile(pid);
    if (!p) return;
    p.menuOverrides = p.menuOverrides || {};
    var byDay = p.menuOverrides[dayKey] || (p.menuOverrides[dayKey] = {});
    if (!name) delete byDay[slot];
    else byDay[slot] = { name: name, grams: Math.round(grams) };
    write(d);
  }

  function clearMenuOverrides(pid, dayKey) {
    var d = read(); var p = getProfile(pid);
    if (!p || !p.menuOverrides) return;
    if (dayKey) delete p.menuOverrides[dayKey];
    else p.menuOverrides = {};
    write(d);
  }

  // ---------- AI 菜谱（当日菜单） ----------
  function setMenuAI(pid, dayKey, menu, baseKcal) {
    var d = read(); var p = getProfile(pid);
    if (!p || !dayKey || !menu || !menu.meals || !menu.meals.length) return null;
    p.menuAI = p.menuAI || {};
    p.menuAI[dayKey] = {
      meals: menu.meals,
      note: menu.note || '',
      kcal: Math.round(baseKcal || (menu.totals && menu.totals.kcal) || 0),
      createdAt: Date.now(),
      source: 'ai'
    };
    // 换了整套菜单，旧的单点替换就不再适用
    if (p.menuOverrides) delete p.menuOverrides[dayKey];
    write(d);
    return p.menuAI[dayKey];
  }

  function clearMenuAI(pid, dayKey) {
    var d = read(); var p = getProfile(pid);
    if (!p) return;
    if (p.menuAI) {
      if (dayKey) delete p.menuAI[dayKey];
      else p.menuAI = {};
    }
    // 槽位号是「按 AI 菜谱的顺序」记的，菜谱一撤，这些替换必须一起清掉，否则会套到别的食材上
    if (p.menuOverrides) {
      if (dayKey) delete p.menuOverrides[dayKey];
      else p.menuOverrides = {};
    }
    write(d);
  }

  function getMenuAI(pid, dayKey) {
    var p = getProfile(pid);
    return (p && p.menuAI && p.menuAI[dayKey]) || null;
  }

  // ---------- 体重 / 围度 ----------
  function addWeight(pid, opts, silent) {
    var d = read(); var p = getProfile(pid);
    if (!p) return null;
    var entry = { id: uid('w'), date: opts.date || C.todayISO(), kg: Math.round(opts.kg * 10) / 10, note: opts.note || '' };
    var same = p.weights.filter(function (w) { return w.date === entry.date; })[0];
    if (same) { same.kg = entry.kg; same.note = entry.note || same.note; }
    else p.weights.push(entry);
    p.weights.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    p.weightKg = entry.kg;
    if (!silent) {
      var ch = maybeTierChange(p);
      write(d);
      return { entry: entry, tierChange: ch };
    }
    write(d);
    return { entry: entry };
  }

  // 改一条体重记录（填错时用）
  function updateWeight(pid, id, opts) {
    var d = read(); var p = getProfile(pid);
    if (!p) return false;
    var it = (p.weights || []).filter(function (w) { return w.id === id; })[0];
    if (!it) return false;
    var date = opts.date || it.date;
    var kg = Math.round((+opts.kg || it.kg) * 10) / 10;
    var dup = (p.weights || []).filter(function (w) { return w.date === date && w.id !== id; })[0];
    if (dup) { dup.kg = kg; p.weights = p.weights.filter(function (w) { return w.id !== id; }); }
    else { it.date = date; it.kg = kg; }
    p.weights.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    p.weightKg = p.weights[p.weights.length - 1].kg;
    write(d);
    return true;
  }

  function removeWeight(pid, id) {    var d = read(); var p = getProfile(pid);
    if (!p) return;
    p.weights = p.weights.filter(function (w) { return w.id !== id; });
    if (p.weights.length) p.weightKg = p.weights[p.weights.length - 1].kg;
    write(d);
  }

  // 撤销用：删除体重并返回快照
  function removeWeightSnapshot(pid, id) {
    var d = read(); var p = getProfile(pid);
    if (!p) return null;
    var snap = p.weights.slice();
    var bg = p.weightKg;
    p.weights = p.weights.filter(function (w) { return w.id !== id; });
    if (p.weights.length) p.weightKg = p.weights[p.weights.length - 1].kg;
    write(d);
    return { snap: snap, weightKg: bg };
  }

  function restoreWeights(pid, list, weightKg) {
    var d = read(); var p = getProfile(pid);
    if (!p) return null;
    p.weights = list || [];
    if (weightKg) p.weightKg = weightKg;
    else if (p.weights.length) p.weightKg = p.weights[p.weights.length - 1].kg;
    write(d);
    return p.weights;
  }

  function addMeasurement(pid, m) {
    var d = read(); var p = getProfile(pid);
    if (!p) return;
    p.measurements.push({
      id: uid('m'), date: m.date || C.todayISO(),
      waist: +m.waist || 0, neck: +m.neck || 0, chest: +m.chest || 0, hip: +m.hip || 0, arm: +m.arm || 0
    });
    p.measurements.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    write(d);
  }

  // 改一条围度记录（填错时用）
  function updateMeasurement(pid, id, m) {
    var d = read(); var p = getProfile(pid);
    if (!p) return false;
    var it = (p.measurements || []).filter(function (x) { return x.id === id; })[0];
    if (!it) return false;
    it.date = m.date || it.date;
    ['waist', 'neck', 'chest', 'hip', 'arm'].forEach(function (k) {
      if (m[k] !== undefined) it[k] = +m[k] || 0;
    });
    p.measurements.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    write(d);
    return true;
  }

  function removeMeasurement(pid, id) {
    var d = read(); var p = getProfile(pid);
    if (!p) return null;
    var idx = -1;
    (p.measurements || []).forEach(function (x, i) { if (x.id === id) idx = i; });
    if (idx < 0) return null;
    var snap = p.measurements[idx];
    p.measurements.splice(idx, 1);
    write(d);
    return snap;
  }

  function restoreMeasurement(pid, m) {
    var d = read(); var p = getProfile(pid);
    if (!p || !m) return;
    p.measurements.push(m);
    p.measurements.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    write(d);
  }

  // 体重变化触发档位/热量变化检测
  function maybeTierChange(p) {
    var t = C.targets(p);
    var cur = p.nutrition || {};
    if (cur.mode === 'manual') return null;
    var base = cur.baseWeight || p.weightKg;
    var diff = Math.abs(p.weightKg - base);
    if (diff >= 2.5) {
      var nt = C.nearestTier(C.targetKcal(p)).tier;
      var fromKcal = cur.kcal || C.targetKcal(Object.assign({}, p, { weightKg: base }));
      return { from: Math.round(fromKcal / 10) * 10, to: nt.kcal, baseWeight: base, weight: p.weightKg, tier: nt };
    }
    return null;
  }

  // 应用新的自动目标（确认换档）
  function applyNutrition(pid) {
    var d = read(); var p = getProfile(pid);
    if (!p) return null;
    var t = C.targets(p);
    var nt = C.nearestTier(t.suggestKcal).tier;
    p.nutrition = {
      mode: 'auto',
      kcal: t.suggestKcal,
      protein: t.p,
      carbs: nt.c,
      fat: nt.f,
      baseWeight: p.weightKg,
      updatedAt: C.todayISO()
    };
    write(d);
    return p.nutrition;
  }

  function setNutritionManual(pid, val) {
    var d = read(); var p = getProfile(pid);
    if (!p) return;
    p.nutrition = {
      mode: 'manual', kcal: +val.kcal || 0, protein: +val.protein || 0,
      carbs: +val.carbs || 0, fat: +val.fat || 0,
      baseWeight: p.weightKg, updatedAt: C.todayISO()
    };
    write(d);
  }

  function nutritionFor(p) {
    var n = (p && p.nutrition) || {};
    if (n.mode === 'manual' && n.kcal) return n;
    if (n.kcal) return n;
    return p ? C.targets(p) : { kcal: 2000, p: 120, c: 220, f: 60 };
  }

  // ---------- 训练记录 ----------
  function startSession(pid, dayKey) {
    var d = read(); var p = getProfile(pid);
    if (!p) return null;
    var day = getDay(pid, dayKey) || (activePlan(p) ? activePlan(p).days[0] : null);
    var deload = deloadActive(p);
    var s = {
      id: uid('s'),
      profileId: pid,
      date: C.todayISO(),
      dayKey: dayKey,
      title: day ? day.title : '训练',
      startedAt: Date.now(),
      deload: deload,
      entries: (day ? day.exercises : []).map(function (e) {
        var sets = [];
        // 减载周：组数减到 6 成（至少 2 组），次数取区间下限
        var n = deload ? Math.max(2, Math.round((e.sets || 3) * 0.6)) : (e.sets || 3);
        for (var i = 0; i < n; i++) sets.push({ w: 0, r: deload ? (e.lo || 8) : (e.hi || 10), done: false });
        return { name: e.name, unit: e.unit || '次', sets: sets, lo: e.lo || 8, hi: e.hi || 12 };
      })
    };
    d.activeSession = s;
    write(d);
    return s;
  }

  function getActiveSession() { return read().activeSession; }

  // ---------- 减载周 ----------
  function startDeload(pid) {
    var d = read(); var p = getProfile(pid);
    if (!p) return null;
    p.deload = { week: C.weekStartStr(C.todayISO()), doneAt: C.todayISO() };
    write(d);
    return p.deload;
  }

  function deloadActive(p, dayStr) {
    if (!p || !p.deload || !p.deload.week) return false;
    return p.deload.week === C.weekStartStr(dayStr || C.todayISO());
  }

  function endDeload(pid) {
    var d = read(); var p = getProfile(pid);
    if (!p) return null;
    if (p.deload) { p.deload.doneAt = C.todayISO(); p.deload.week = ''; }
    write(d);
    return p.deload;
  }

  // ---------- 训练中改动作 ----------
  function addSessionEntry(name, sets, unit) {
    var d = read(); var s = d.activeSession;
    if (!s || !name) return null;
    var e = { name: name, unit: unit || '次', sets: [], lo: 8, hi: 12 };
    var n = sets || 3;
    for (var i = 0; i < n; i++) e.sets.push({ w: 0, r: 10, done: false });
    s.entries.push(e);
    write(d);
    return s;
  }

  function removeSessionEntry(ei) {
    var d = read(); var s = d.activeSession;
    if (!s || ei === undefined || ei < 0 || ei >= s.entries.length) return null;
    s.entries.splice(ei, 1);
    write(d);
    return s;
  }

  // ---------- 训练历史编辑 ----------
  function findSession(p, sid) {
    return (p.sessions || []).filter(function (x) { return x.id === sid; })[0] || null;
  }

  function updateSessionSet(pid, sid, ei, si, patch) {
    var d = read(); var p = getProfile(pid);
    if (!p) return null;
    var s = findSession(p, sid);
    if (!s) return null;
    var e = s.entries[ei];
    if (!e || !e.sets[si]) return null;
    ['w', 'r', 'done'].forEach(function (k) {
      if (patch && patch[k] !== undefined) e.sets[si][k] = k === 'done' ? !!patch[k] : Math.max(0, +patch[k] || 0);
    });
    // 兼容 UI 另一套字段名（kg/reps），两边始终一致
    if (patch && patch.kg !== undefined) { e.sets[si].kg = Math.max(0, +patch.kg || 0); e.sets[si].w = e.sets[si].kg; }
    if (patch && patch.reps !== undefined) { e.sets[si].reps = Math.max(0, +patch.reps || 0); e.sets[si].r = e.sets[si].reps; }
    write(d);
    return s;
  }

  function removeSessionSet(pid, sid, ei, si) {
    var d = read(); var p = getProfile(pid);
    if (!p) return null;
    var s = findSession(p, sid);
    if (!s) return null;
    var e = s.entries[ei];
    if (!e || !e.sets[si]) return null;
    e.sets.splice(si, 1);
    write(d);
    return s;
  }

  // 撤销用：返回被删的那条 + 完整快照
  function removeSessionSnapshot(pid, sid) {
    var d = read(); var p = getProfile(pid);
    if (!p) return null;
    var snap = (p.sessions || []).slice();
    var removed = findSession(p, sid);
    p.sessions = (p.sessions || []).filter(function (x) { return x.id !== sid; });
    write(d);
    return removed ? { removed: removed, snap: snap } : null;
  }

  function restoreSessions(pid, list) {
    var d = read(); var p = getProfile(pid);
    if (!p) return null;
    p.sessions = list || [];
    write(d);
    return p.sessions;
  }

  function updateSession(fn) {
    var d = read();
    if (!d.activeSession) return null;
    fn(d.activeSession);
    write(d);
    return d.activeSession;
  }

  function finishSession(note) {
    var d = read();
    var s = d.activeSession;
    if (!s) return null;
    s.durationSec = Math.round((Date.now() - s.startedAt) / 1000);
    s.note = note || '';
    s.finishedAt = Date.now();
    var p = getProfile(s.profileId);
    if (p) {
      p.sessions.push({ id: s.id, date: s.date, title: s.title, dayKey: s.dayKey, durationSec: s.durationSec, entries: s.entries, note: s.note });
      // 只保留最近 200 条
      if (p.sessions.length > 200) p.sessions = p.sessions.slice(-200);
    }
    d.activeSession = null;
    write(d);
    return s;
  }

  function discardSession() { var d = read(); d.activeSession = null; write(d); }

  function removeSession(pid, sid) {
    var d = read(); var p = getProfile(pid);
    if (!p) return;
    p.sessions = p.sessions.filter(function (s) { return s.id !== sid; });
    write(d);
  }

  // ---------- 备份 ----------
  function exportJSON() {
    var d = read();
    var u = (window.FITAuth && window.FITAuth.current && window.FITAuth.current()) || null;
    var payload = {
      app: 'fitplan', exportedAt: new Date().toISOString(), v: 2,
      account: u ? { username: u.username, displayName: u.displayName } : null,
      data: d
    };
    return JSON.stringify(payload, null, 2);
  }

  function importJSON(text) {
    var obj = JSON.parse(text);
    var d = obj && obj.data ? obj.data : obj;
    if (!d || !Array.isArray(d.profiles)) {
      throw new Error('文件格式不对：没有找到档案数据');
    }
    d.profiles.forEach(migrate);
    if (!d.activeId || !d.profiles.some(function (p) { return p.id === d.activeId; })) {
      d.activeId = d.profiles.length ? d.profiles[0].id : null;
    }
    d.v = 2;
    if (!d.settings) d.settings = { onboarded: true, unit: 'kg' };
    write(d);
    return d;
  }

  function resetAll() { memory = emptyDb(); write(memory); return memory; }

  function stats() {
    var d = read();
    var totalW = 0, totalS = 0;
    d.profiles.forEach(function (p) { totalW += p.weights.length; totalS += p.sessions.length; });
    return { profiles: d.profiles.length, weights: totalW, sessions: totalS };
  }

  return {
    uid: uid, db: db, save: save, hasStorage: hasStorage,
    init: init, currentKey: currentKey, profiles: profiles, hasProfiles: hasProfiles,
    active: active, setActive: setActive, getProfile: getProfile,
    addProfile: addProfile, addPreset: addPreset, updateProfile: updateProfile, removeProfile: removeProfile,
    activePlan: activePlan, listPlans: listPlans, setPlan: setPlan, addPlan: addPlan, clonePlan: clonePlan,
    removePlan: removePlan, renamePlan: renamePlan, exportPlan: exportPlan, importPlan: importPlan,
    getDay: getDay, applyTemplate: applyTemplate, saveDay: saveDay, removeDay: removeDay, syncSessionWithDay: syncSessionWithDay,
    newDay: newDay, newExercise: newExercise,
    setDiet: setDiet, setMenuOverride: setMenuOverride, clearMenuOverrides: clearMenuOverrides,
    setMenuAI: setMenuAI, clearMenuAI: clearMenuAI, getMenuAI: getMenuAI,
    setCustomFood: setCustomFood, registerFoods: registerFoods,
    setDaily: setDaily, getDaily: getDaily, dailySeries: dailySeries,
    setPref: setPref, getPref: getPref,
    addWeight: addWeight, updateWeight: updateWeight, removeWeight: removeWeight, removeWeightSnapshot: removeWeightSnapshot, restoreWeights: restoreWeights, addMeasurement: addMeasurement,
    updateMeasurement: updateMeasurement, removeMeasurement: removeMeasurement, restoreMeasurement: restoreMeasurement,
    maybeTierChange: maybeTierChange, applyNutrition: applyNutrition, setNutritionManual: setNutritionManual, nutritionFor: nutritionFor,
    startSession: startSession, getActiveSession: getActiveSession, updateSession: updateSession,
    addSessionEntry: addSessionEntry, removeSessionEntry: removeSessionEntry,
    updateSessionSet: updateSessionSet, removeSessionSet: removeSessionSet,
    removeSessionSnapshot: removeSessionSnapshot, restoreSessions: restoreSessions,
    startDeload: startDeload, endDeload: endDeload, deloadActive: deloadActive,
    finishSession: finishSession, discardSession: discardSession, removeSession: removeSession,
    exportJSON: exportJSON, importJSON: importJSON, resetAll: resetAll, stats: stats
  };
})();
