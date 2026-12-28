/* 健身计划 · 应用主逻辑 */
(function () {
  'use strict';

  var D = window.FIT_DATA, C = window.FITCalc, S = window.FITStore, CH = window.FITChart;
  var A = window.FITAuth, N = window.FITNotify, REC = window.FITRecipes, NUT = window.FITNutrition, PH = window.FITPhotos;
  var view = document.getElementById('view');
  var ui = { range: 90, tab: 'today', authMode: 'login', chat: [], libCat: '全部', libQ: '', libPickName: '', undo: null, diaryAll: false, diaryDate: '' };
  var elapsedTimer = null;
  // 换账号/退出时把「只属于上一个人」的界面状态清掉（AI 对话、搜索词、展开态、撤销回调）
  function resetUiState() {
    ui.chat = []; ui.libCat = '全部'; ui.libQ = ''; ui.libPickName = '';
    ui.diaryAll = false; ui.diaryDate = ''; ui.undo = null; ui.advice = null;
  }

  /* ---------------- 基础工具 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function n1(v) { return Math.round(v * 10) / 10; }
  function ic(name, size) { return '<svg width="' + (size || 18) + '" height="' + (size || 18) + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>'; }
  function pct(a, b) { if (!b) return 0; return Math.max(0, Math.min(100, Math.round(a / b * 100))); }
  function currentTheme() { try { return localStorage.getItem('fitplan.theme') || 'dark'; } catch (e) { return 'dark'; } }
  function applyTheme(v) {
    var t = v === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem('fitplan.theme', t); } catch (e) {}
  }
  function toast(msg, act) {
    var old = document.querySelector('.toast'); if (old) old.remove();
    var t = document.createElement('div'); t.className = 'toast';
    t.innerHTML = '<span>' + esc(msg) + '</span>' + (act && act.label ? '<button class="toast-act" data-act="undo">' + esc(act.label) + '</button>' : '');
    document.body.appendChild(t);
    if (act && act.fn) {
      ui.undo = act.fn;
      t.querySelector('[data-act="undo"]').onclick = function () {
        var f = ui.undo; ui.undo = null;
        if (typeof f === 'function') f();
        t.remove();
      };
    }
    setTimeout(function () { if (!t.parentNode) return; t.style.transition = 'opacity .3s'; t.style.opacity = '0'; setTimeout(function () { t.remove(); }, 320); }, act && act.fn ? 5200 : 1900);
  }
  // 已经有没结束的训练时，不静默覆盖
  function beginSession(dayKey) {
    var p = activeP();
    var s = S.getActiveSession && S.getActiveSession();
    if (!s) { S.startSession(p.id, dayKey); go('session'); return; }
    var done = 0;
    (s.entries || []).forEach(function (e) { (e.sets || []).forEach(function (x) { if (x.done) done++; }); });
    var mins = Math.max(1, Math.round((Date.now() - (s.startedAt || Date.now())) / 60000));
    modal({
      title: '还有一次训练没结束',
      sub: '「' + esc(s.title || '训练') + '」开始于 ' + mins + ' 分钟前，已完成 ' + done + ' 组。',
      body: '<p class="tiny dim" style="line-height:1.8">直接开始新的会丢掉这些组。想换一天练，可以先把这次结束或放弃。</p>',
      actions: [
        { label: '继续上次', cls: 'primary', fn: function () { go('session'); } },
        { label: '丢掉，开始新的', fn: function () { S.discardSession(); S.startSession(p.id, dayKey); go('session'); toast('已开始新的训练'); } }
      ]
    });
  }

  function closeModal() { var m = document.querySelector('.modal-mask'); if (m) m.remove(); }
  function modal(opts) {
    closeModal();
    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal"><div class="grabber"></div>' +
      (opts.title ? '<h3>' + esc(opts.title) + '</h3>' : '') +
      (opts.sub ? '<p class="m-sub">' + opts.sub + '</p>' : '') +
      (opts.body || '') +
      (opts.actions ? '<div class="m-actions"></div>' : '') + '</div>';
    document.body.appendChild(mask);
    if (opts.actions) {
      var bar = mask.querySelector('.m-actions');
      opts.actions.forEach(function (a) {
        var b = document.createElement('button');
        b.className = 'btn ' + (a.cls || 'ghost');
        b.textContent = a.label;
        b.onclick = function () {
          var keep = false;
          if (a.fn) keep = a.fn(mask) === false;
          if (!keep && a.close !== false) closeModal();
        };
        bar.appendChild(b);
      });
    }
    mask.addEventListener('click', function (e) { if (e.target === mask) closeModal(); });
    return mask;
  }
  function confirmModal(title, text, okLabel, fn, danger) {
    modal({
      title: title, sub: text,
      actions: [
        { label: '取消', cls: 'ghost' },
        { label: okLabel || '确定', cls: danger ? 'danger' : 'primary', fn: fn }
      ]
    });
  }

  /* ---------------- 数据 ---------------- */
  function activeP() { return S.active(); }
  function nutriOf(p) {
    var n = (p && p.nutrition) || {};
    if (n.kcal) return { kcal: n.kcal, p: n.protein || 0, c: n.carbs || 0, f: n.fat || 0, manual: n.mode === 'manual' };
    var t = C.targets(p);
    return { kcal: t.kcal, p: t.p, c: t.c, f: t.f, manual: false };
  }
  function todayDay() {
    var p = activeP();
    var k = C.dayKeyForDate(new Date());
    return { key: k, day: p ? S.getDay(p.id, k) : null };
  }
  function estMinutes(day) {
    if (!day) return 0;
    if (day.cardio && day.exercises.length <= 1) return day.cardio;
    return Math.round(day.exercises.length * 8 + (day.cardio || 0) + 10);
  }
  function sessionDoneOn(pid, isoDate) {
    var p = S.getProfile(pid);
    if (!p) return null;
    return (p.sessions || []).filter(function (s) { return s.date === isoDate; })[0];
  }
  function needP() {
    var p = activeP();
    if (!p) { toast('先建一个档案'); go('start'); return null; }
    return p;
  }

  /* 动作库：内置 + library.js 扩充 */
  function libAll() {
    var out = [];
    var seen = {};
    (D.EXERCISES || []).forEach(function (x) {
      if (seen[x.name]) return;
      seen[x.name] = 1;
      out.push({ name: x.name, cat: x.cat });
    });
    ((window.FIT_LIB && window.FIT_LIB.extra) || []).forEach(function (x) {
      if (seen[x.name]) return;
      seen[x.name] = 1;
      out.push({ name: x.name, cat: x.cat });
    });
    return out;
  }
  function libInfo(name) {
    var L = window.FIT_LIB && window.FIT_LIB.info;
    return (L && L[name]) || null;
  }

  /* ---------------- 壳 ---------------- */
  function renderChip() {
    var p = activeP();
    if (!p) return;
    document.getElementById('chipAvatar').textContent = (p.name || '我').slice(0, 1);
    document.getElementById('chipName').textContent = p.name;
  }
  function updateTabs() {
    Array.prototype.forEach.call(document.querySelectorAll('.tabbar button'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-tab') === ui.tab);
    });
    var onSession = ui.tab === 'session';
    var onDayEdit = ui.tab === 'plan' && hash().indexOf('plan/day') === 0;
    // 今日页已有「记一餐」大按钮，隐藏悬浮 + 免得压住按钮
    var noFab = onSession || onDayEdit || ui.tab === 'today';
    document.getElementById('fab').style.display = noFab ? 'none' : 'grid';
    document.getElementById('tabbar').style.display = onSession ? 'none' : 'flex';
  }

  function hash() { return (location.hash || '').replace(/^#\/?/, ''); }
  function go(path) { location.hash = '#/' + path; }

  /* ---------------- 登录 / 注册 ---------------- */
  function showChrome(on) {
    var tb = document.getElementById('topbar');
    var tab = document.getElementById('tabbar');
    var fab = document.getElementById('fab');
    if (tb) tb.style.display = on ? '' : 'none';
    if (tab) tab.style.display = on ? 'flex' : 'none';
    if (fab) fab.style.display = on ? 'grid' : 'none';
  }

  function renderAuth() {
    var mode = ui.authMode || (A.hasUsers() ? 'login' : 'register');
    var has = A.hasUsers();
    var html = '<div class="page auth-page">' +
      '<div class="auth-hero"><div class="auth-logo">' +
      '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#070a0e" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h3l2-5 4 10 2-5h7"/></svg>' +
      '</div><h1>健身计划</h1><p class="sub">训练 · 饮食 · 体重，一个人一个账号</p></div>' +
      '<div class="card auth-card">' +
      '<div class="seg">' +
      '<button class="' + (mode === 'login' ? 'on' : '') + '" data-act="auth-mode" data-v="login">登录</button>' +
      '<button class="' + (mode === 'register' ? 'on' : '') + '" data-act="auth-mode" data-v="register">注册</button>' +
      '</div>' +
      '<div class="field"><label>用户名</label><input class="input" id="auName" autocomplete="username" placeholder="' + (mode === 'login' ? '输入你的用户名' : '2–20 个字，例如：哥哥') + '" value="' + (has && mode === 'login' ? '' : '') + '"></div>' +
      (mode === 'register' ? '<div class="field"><label>显示名（可选）</label><input class="input" id="auDisplay" placeholder="用来称呼你，例如：阿杰"></div>' : '') +
      '<div class="field"><label>密码</label><input class="input" id="auPass" type="password" autocomplete="' + (mode === 'register' ? 'new-password' : 'current-password') + '" placeholder="至少 6 位"></div>' +
      (mode === 'register' ? '<div class="field"><label>确认密码</label><input class="input" id="auPass2" type="password" placeholder="再输一次"></div>' : '') +
      '<div class="auth-err" id="auErr"></div>' +
      '<button class="btn primary block" id="auSubmit" data-act="auth-submit" style="margin-top:6px">' + (mode === 'register' ? '注册并开始' : '登录') + '</button>' +
      (has && mode === 'login' ? '<div class="tiny dim" style="margin-top:12px;line-height:2">已有账号：' + A.list().map(function (u) {
        return '<span class="link" data-act="auth-fill" data-v="' + esc(u.username) + '">' + esc(u.displayName || u.username) + '</span>';
      }).join('、') + '（点名字自动填好）</div>' : '') +
      '</div>' +
      '<div class="auth-note">' + ic('info', 15) + '<span>账号和记录只存在这台设备。找不到账号？多半是换了打开方式（桌面图标 / 双击网页 / 手机网址，各存各的数据）——回到原来的方式打开即可，或 <span class="link" data-act="auth-restore">从备份恢复</span>。</span></div>' +
      (has ? '<div class="tiny dim" style="text-align:center;margin-top:10px"><span class="link" data-act="auth-export-all">导出全部账号备份</span></div>' : '') +
      '</div>';
    view.innerHTML = html;
    showChrome(false);
    var pass = document.getElementById('auPass');
    if (pass) pass.focus();
    var form = document.getElementById('auName');
    if (form) form.addEventListener('keydown', function (e) { if (e.key === 'Enter') submitAuth(); });
    var p2 = document.getElementById('auPass2') || document.getElementById('auPass');
    if (p2) p2.addEventListener('keydown', function (e) { if (e.key === 'Enter') submitAuth(); });
  }

  function authError(msg) {
    var el = document.getElementById('auErr');
    if (el) { el.textContent = msg; el.style.opacity = '1'; }
  }

  function submitAuth() {
    var mode = ui.authMode || (A.hasUsers() ? 'login' : 'register');
    var name = (document.getElementById('auName').value || '').trim();
    var pass = document.getElementById('auPass').value || '';
    var btn = document.getElementById('auSubmit');
    if (btn && btn.disabled) return;
    var p2 = document.getElementById('auPass2');
    if (mode === 'register' && p2 && p2.value !== pass) { authError('两次密码不一样'); return; }
    if (btn) { btn.disabled = true; btn.textContent = '请稍候…'; }
    var pr = mode === 'register'
      ? A.register(name, pass, (document.getElementById('auDisplay') || {}).value || '')
      : A.login(name, pass);
    pr.then(function (r) {
      var u = r && r.user ? r.user : r;
      S.init(u.id);
      syncReminders();
      go('today');
      toast(mode === 'register' ? (r && r.migrated ? '已注册，旧数据已归入此账号' : '欢迎，账号已建好') : '欢迎回来，' + (u.displayName || u.username));
    }).catch(function (err) {
      var msg = (err && err.message) || '出错了，再试一次';
      if (msg.indexOf('没有这个用户名') === 0 && !A.hasUsers()) {
        msg = '这台设备（或这个打开方式）里没有账号。如果之前注册过，多半是换了打开方式：桌面图标、双击网页、手机网址各自存数据，请回到原来注册时用的那个打开；或点下方的「从备份恢复」。';
      }
      authError(msg);
      if (btn) { btn.disabled = false; btn.textContent = mode === 'register' ? '注册并开始' : '登录'; }
    });
  }

  function syncReminders() {
    if (!N || !S.db) return;
    try {
      var prefs = (A.userPrefs().reminders) || {};
      var p = S.active();
      var plan = p ? S.activePlan(p) : null;
      var days = ((plan && plan.days) || []).filter(function (d) { return d.exercises && d.exercises.length; }).map(function (d) {
        return D.DAY_KEYS.indexOf(d.key);
      }).filter(function (i) { return i >= 0; }).map(function (i) { return (i + 1) % 7; });
      N.syncPrefs(prefs, days);
    } catch (e) { /* 提醒失败不影响主流程 */ }
  }

  function route() {
    var seg = hash().split('/').filter(Boolean);
    var name = seg[0] || 'today';
    var user = A.current();
    stopElapsed();
    if (name !== 'session') stopRest();
    closeModal();
    if (!user) {
      showChrome(false);
      if (name !== 'auth') { location.hash = '#/auth'; return; }
      ui.tab = 'auth';
      renderAuth();
      return;
    }
    if (name === 'auth') { location.hash = '#/today'; return; }
    // 还没有任何档案：先去「开始」页，不再自动塞两个预设
    if (!S.hasProfiles() && name !== 'start') { location.hash = '#/start'; return; }
    showChrome(true);
    ui.tab = name;
    if (name === 'nutrition' || name === 'body') ui.tab = 'record';
    if (name === 'start') { ui.tab = 'me'; renderStart(); }
    else if (name === 'session') renderSession();
    else if (name === 'plan' && seg[1] === 'preview') renderDayPreview(seg[2] || 'mon');
    else if (name === 'plan' && seg[1] === 'day') renderDay(seg[2] || 'mon');
    else if (name === 'plan') renderPlan();
    else if (name === 'record') renderRecord();
    else if (name === 'nutrition') renderNutrition();
    else if (name === 'body') renderBody();
    else if (name === 'library') renderLibrary();
    else if (name === 'me') renderMe();
    else renderToday();
    renderChip();
    updateTabs();
    view.scrollTop = 0;
  }

  /* ---------------- 开始 / 建档 ---------------- */
  function renderStart() {
    var has = S.hasProfiles();
    var html = '<div class="page">';
    if (!has) {
      html += '<div class="h1">欢迎，先建一个档案</div><p class="sub">档案就是“谁在练”。软件不会替你先塞人，用预设或者自己填都行。</p>';
    } else {
      html += '<div class="row" style="margin-bottom:10px"><button class="btn icon" data-act="back-today" style="transform:scaleX(1)">' + ic('chev', 16) + '</button>' +
        '<div class="grow"><div class="h1" style="font-size:19px">新建档案</div><p class="sub">给另一个人用，或者给自己开一套新目标</p></div></div>';
    }

    html += '<div class="section"><div class="section-head"><h2>用现成预设</h2><span class="tiny dim">可选，不用也不影响</span></div>';
    D.PROFILE_PRESETS.forEach(function (pre) {
      var exists = S.db().profiles.some(function (p) { return p.name === pre.name; });
      html += '<div class="card preset" data-act="add-preset" data-k="' + pre.key + '">' +
        '<div class="row between"><div class="row"><span class="avatar" style="width:36px;height:36px;font-size:14px">' + esc(pre.name.slice(0, 1)) + '</span>' +
        '<div><div class="t" style="font-weight:700">' + esc(pre.name) + '</div><div class="tiny dim">' + esc(pre.note) + '</div></div></div>' +
        (exists ? '<span class="pill grey">已在档案里</span>' : '<span class="pill lime">一键加入</span>') + '</div>' +
        '<div class="tiny dim" style="margin-top:8px">' + C.goalMeta(pre.goal).label + ' · ' + pre.heightCm + 'cm / ' + pre.weightKg + 'kg · ' + D.TEMPLATES[pre.templateId].name + '</div></div>';
    });
    html += '</div>';

    html += '<div class="section"><div class="section-head"><h2>自己填</h2><span class="tiny dim">只填必填的，后面都能改</span></div><div class="card">' +
      '<div class="grid-2"><div class="field"><label>称呼</label><input class="input" id="npName" placeholder="例如：小李"></div>' +
      '<div class="field"><label>性别</label><select class="input" id="npSex"><option value="male">男</option><option value="female">女</option></select></div></div>' +
      '<div class="grid-3"><div class="field"><label>年龄</label><input class="input" id="npAge" type="number" inputmode="numeric" value="25"></div>' +
      '<div class="field"><label>身高 cm</label><input class="input" id="npHeight" type="number" inputmode="numeric" value="175"></div>' +
      '<div class="field"><label>体重 kg</label><input class="input" id="npWeight" type="number" inputmode="decimal" value="70"></div></div>' +
      '<div class="grid-2"><div class="field"><label>目标</label><select class="input" id="npGoal">' +
      D.BODY.goals.map(function (g) { return '<option value="' + g.v + '">' + g.label + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>日常活动量</label><select class="input" id="npAct">' +
      D.BODY.activity.map(function (a) { return '<option value="' + a.v + '"' + (a.v === 1.45 ? ' selected' : '') + '>' + a.label + '</option>'; }).join('') + '</select></div></div>' +
      '<button class="btn primary block" data-act="create-profile">建好，开始用</button>' +
      '<div class="tiny dim" style="margin-top:10px">建好后会按目标自动配一套训练计划和热量档，随时能改。</div>' +
      '</div></div>';

    if (has) {
      html += '<div class="section"><button class="btn block" data-act="back-today">回到今天</button></div>';
    }
    html += '<div style="height:24px"></div></div>';
    view.innerHTML = html;
  }

  /* ---------------- 今日 ---------------- */
  function renderToday() {
    var p = activeP(), nut = nutriOf(p);
    var t = todayDay(), day = t.day, key = t.key;
    var active = S.getActiveSession();
    var myActive = active && active.profileId === p.id ? active : null;
    var ov = (p.menuOverrides || {})[key] || {};
    var aiMenu = (p.menuAI || {})[key] || null;
    var plan = C.mealPlan(key, nut.kcal, ov, aiMenu);
    var eaten = ((p.diary || {})[C.todayISO()]) || [];
    var eatenKcal = 0, eatenP = 0, eatenC = 0, eatenF = 0, menuKcal = 0;
    plan.forEach(function (m, i) {
      if (eaten.indexOf(i) < 0) return;
      menuKcal += m.kcal;
      eatenKcal += m.kcal; eatenP += m.p; eatenC += m.c; eatenF += m.f;
    });
    var dfToday = ((p.diaryFood || {})[C.todayISO()]) || [];
    var dfT = C.diaryTotals(dfToday);
    eatenKcal += dfT.kcal; eatenP += dfT.p; eatenC += dfT.c; eatenF += dfT.f;
    var ws = C.weightStats(p.weights);
    var doneToday = sessionDoneOn(p.id, C.todayISO());
    var tierChg = S.maybeTierChange(p);
    var ins = C.insights(p, nut);
    var now = new Date();
    var hh = now.getHours();
    var greet = hh < 6 ? '凌晨了，注意休息' : hh < 11 ? '早上好' : hh < 14 ? '中午好' : hh < 18 ? '下午好' : '晚上好';

    var html = '<div class="page">';
    html += '<div class="row between" style="margin-bottom:12px"><div><div class="h2" style="font-size:20px;font-weight:800">' + greet + '，' + esc(p.name) + '</div><p class="sub">' + (now.getMonth() + 1) + ' 月 ' + now.getDate() + ' 日 · ' + D.DAY_NAMES[key] + '</p></div>' +
      '<div class="pill lime">' + (p.goal === 'muscle' ? '增肌期' : p.goal === 'fatloss' ? '减脂期' : '塑形期') + '</div></div>';

    if (tierChg) {
      html += '<div class="banner"><span class="b-ico">' + ic('fire', 20) + '</span><div class="grow"><div class="b-t">体重变化了 ' + n1(Math.abs(tierChg.weight - tierChg.baseWeight)) + ' kg，该换档了</div>' +
        '<div class="b-s">建议热量从 ' + tierChg.from + ' 调到 ' + tierChg.to + ' kcal，饮食自动跟着变。</div></div>' +
        '<button class="btn sm" data-act="apply-nutrition">换档</button></div>';
    }

    // 今天练什么（第一眼就给出结论和按钮）
    html += '<div class="hero today-hero"><div class="eyebrow">' + (myActive ? '训练进行中' : doneToday ? '今天已完成' : '今天练什么') + '</div>';
    if (myActive) {
      html += '<h1>训练进行中</h1><div class="meta"><span>' + esc(myActive.title) + '</span><span>已完成 ' + countDone(myActive) + '/' + countSets(myActive) + ' 组</span></div>' +
        '<div class="actions"><button class="btn primary grow" data-act="resume">' + ic('play', 16) + ' 继续训练</button><button class="btn ghost" data-act="discard">放弃</button></div>';
    } else if (doneToday) {
      html += '<h1>今天练完了</h1><div class="meta"><span>完成 ' + countDone(doneToday) + ' 组</span><span>约 ' + Math.max(1, Math.round((doneToday.durationSec || 0) / 60)) + ' 分钟</span><span class="pill lime">已完成</span></div>' +
        '<div class="actions"><button class="btn primary grow" data-act="start" data-key="' + key + '">' + ic('play', 16) + ' 再练一次</button>' +
        '<button class="btn ghost" data-act="go" data-to="record">看记录</button></div>';
    } else if (day) {
      html += '<h1>' + esc(day.title) + '</h1><div class="meta"><span>' + day.exercises.length + ' 个动作</span><span>约 ' + estMinutes(day) + ' 分钟</span><span class="pill ' + (day.tag === '有氧' ? 'blue' : 'lime') + '">' + esc(day.tag || '力量') + '</span></div>' +
        '<div class="actions"><button class="btn primary grow" data-act="start" data-key="' + key + '">' + ic('play', 16) + ' 开始训练</button>' +
        '<button class="btn ghost" data-act="open-day" data-key="' + key + '">改计划</button></div>';
    } else {
      html += '<h1>今天是休息日</h1><div class="meta"><span>走路 7000 步</span><span>睡够 7–9 小时</span><span>好好吃饭</span></div>' +
        '<div class="actions"><button class="btn ghost grow" data-act="open-day" data-key="' + key + '">把这天加进计划</button><button class="btn ghost" data-act="start-rest">随便练一次</button></div>';
    }
    html += '</div>';

    // 本周训练（训练优先：紧跟今日训练，一眼看到这周练了几次）
    var monday = new Date(now.getTime() - ((now.getDay() + 6) % 7) * 86400000);
    html += '<div class="section"><div class="section-head"><h2>本周训练</h2><span class="link" data-act="go" data-to="record">历史</span></div><div class="day-grid">';
    D.DAY_KEYS.forEach(function (k, i) {
      var d = new Date(monday.getTime() + i * 86400000);
      var doneWeek = sessionDoneOn(p.id, C.iso(d));
      var dd = S.getDay(p.id, k);
      html += '<div class="day-cell' + (doneWeek ? ' done' : '') + (C.iso(d) === C.todayISO() ? ' today' : '') + (!dd ? ' rest' : '') + '" data-act="go" data-to="' + (C.iso(d) === C.todayISO() ? 'today' : 'plan/day/' + k) + '">' +
        D.DAY_NAMES[k].slice(1) + '<b>' + (doneWeek ? '✓' : dd ? '练' : '休') + '</b></div>';
    });
    html += '</div>';
    var lastS = (p.sessions || [])[0];
    if (lastS) {
      html += '<div class="tiny dim" style="margin-top:10px">上次训练：' + esc(String(lastS.date || '').replace(/^\d\d\d\d-/, '').replace('-', ' 月 ')) + ' 日 · ' + esc(lastS.title || '') + ' · ' + countDone(lastS) + ' 组</div>';
    }
    html += '</div>';

    // 自动判读（规则引擎给结论，不需要联网）
    if (ins.length) {
      var top = ins[0];
      html += '<div class="advice ' + top.level + '"><div class="a-head"><span class="a-dot"></span><b>' + esc(top.title) + '</b>' +
        (ins.length > 1 ? '<span class="link" data-act="insight-all">全部 ' + ins.length + ' 条</span>' : '') + '</div>' +
        '<div class="a-text">' + esc(top.text) + '</div></div>';
    }

    // 今日营养（单一入口：记一餐；自填条目直接并进这张卡）
    var nutDay = C.dayAdjusted(p, nut, key);
    html += '<div class="section"><div class="section-head"><h2>今日营养</h2><span class="tiny"><span class="link" data-act="manual-nutrition">营养目标</span> · <span class="link" data-act="go" data-to="nutrition">饮食方案</span></span></div>' +
      '<div class="card"><div class="ring-wrap"><div class="ring">' + ringSvg(pct(eatenKcal, nutDay.kcal)) +
      '<div class="ring-center"><b>' + Math.round(eatenKcal) + '</b><span>/ ' + nutDay.kcal + ' kcal</span></div></div>' +
      '<div class="macro-bars">' +
      macroBar('蛋白', eatenP, nutDay.p, '') +
      macroBar('碳水', eatenC, nutDay.c, 'blue') +
      macroBar('脂肪', eatenF, nutDay.f, 'orange') +
      '</div></div>' +
      (nutDay.carbShift ? '<div class="tiny dim" style="margin-top:2px">' + (nutDay.carbShift > 0 ? '训练日：碳水 +50g（约 +200 kcal）' : '休息日：碳水 −50g（约 −200 kcal）') + '</div>' : '') +
      '<div class="today-nut-actions">' +
      '<button class="btn primary grow" data-act="food-add">' + ic('plus', 16) + ' 记一餐</button></div>' +
      (dfToday.length ? '<div class="df-list">' + (ui.diaryAll ? dfToday : dfToday.slice(-3)).map(function (e) { return foodLine(e); }).join('') +
        '<div class="tiny dim" style="padding-top:6px">自己填了 ' + dfToday.length + ' 条 · ' + Math.round(dfT.kcal) + ' kcal</div>' +
        (dfToday.length > 3 ? '<button class="btn ghost block sm" style="margin-top:8px" data-act="diary-all">' + (ui.diaryAll ? '收起' : '展开全部 ' + dfToday.length + ' 条') + '</button>' : '') + '</div></div>' : '') +
      '<div class="tiny dim" style="margin-top:10px">' + (nut.manual ? '手动设定的目标' : '按体重自动计算') +
      ' · 菜单勾选 ' + Math.round(menuKcal) + ' kcal（' + eaten.length + ' 餐）+ 自填 ' + Math.round(dfT.kcal) + ' kcal（' + dfToday.length + ' 条）' +
      (eaten.length && dfToday.length ? ' · 同一餐别两边都记，会重复算' : '') + '</div></div></div>';

    // 今日菜单（每项可点替换；可让 AI 排一整天菜谱）
    html += '<div class="section"><div class="section-head"><h2>今日菜单' + (aiMenu ? '<em class="pill lime" style="margin-left:6px">AI 菜谱</em>' : '') + '</h2>' +
      (aiMenu ? '<span class="link" data-act="ai-menu-reset">恢复默认</span>' : '<span class="link" data-act="ai-menu">AI 排菜谱</span>') +
      '<span class="link" data-act="go" data-to="nutrition" style="margin-left:10px">一周食谱 ›</span></div><div class="card tight">';
    plan.forEach(function (m, i) {
      var on = eaten.indexOf(i) >= 0;
      var rec = (REC && !aiMenu) ? REC.forMeal(key, i) : null;
      html += '<div class="meal"><div class="meal-head">' +
        '<span class="meal-check' + (on ? ' on' : '') + '" data-act="meal-toggle" data-i="' + i + '">' + ic('check', 13) + '</span>' +
        '<span class="meal-name grow" data-act="meal-sheet" data-key="' + key + '" data-i="' + i + '">' + esc(m.name) + (rec ? '<em class="meal-dish">' + esc(C.dishLabel(rec.dish, m.items)) + '</em>' : '') + (m.note ? '<em class="meal-dish">' + esc(m.note) + '</em>' : '') + '</span>' +
        '<span class="small mono muted">' + Math.round(m.kcal) + ' kcal</span></div>' +
        '<div class="meal-items">' + m.items.map(function (it) {
          return '<button class="menu-item' + (it.swapped ? ' swapped' : '') + '" data-act="swap-item" data-key="' + key + '" data-slot="' + (it.slot == null ? i + ':' + m.items.indexOf(it) : it.slot) + '">' +
            esc(it.name) + ' <b>' + it.grams + 'g</b></button>';
        }).join('') + '</div></div>';
    });
    html += '</div></div>';

    // 体重
    html += '<div class="section"><div class="card"><div class="row between" style="align-items:flex-start">' +
      '<div><div class="small muted">当前体重</div><div style="font-size:30px;font-weight:800;letter-spacing:-.5px">' + n1(p.weightKg) + '<span style="font-size:14px;font-weight:600;color:var(--muted)"> kg</span></div>' +
      '<div class="tiny muted">' + (ws ? '7 日均值 ' + n1(ws.avg7) + ' kg · 较首条 ' + (ws.delta > 0 ? '+' : '') + n1(ws.delta) + ' kg' : '还没有记录') + '</div></div>' +
      '<button class="btn sm" data-act="add-weight">' + ic('scale', 14) + ' 记体重</button></div></div></div>';

    html += '<div style="height:32px"></div></div>';
    view.innerHTML = html;
  }


  // 打勾“这餐吃了”：今天菜单与一周菜谱共用
  function toggleMeal(dayKey, i) {
    var p = activeP();
    var d = p.diary || (p.diary = {});
    var arr = d[C.todayISO()] || (d[C.todayISO()] = []);
    var idx = arr.indexOf(i);
    if (idx >= 0) arr.splice(idx, 1); else arr.push(i);
    S.save();
    if (hash() === 'nutrition') renderNutrition(); else renderToday();
  }

  function macroBar(label, val, target, cls) {
    return '<div class="macro"><div class="macro-top"><span>' + label + '</span><span><b>' + Math.round(val) + '</b> / ' + Math.round(target) + 'g</span></div>' +
      '<div class="track ' + cls + '"><i style="width:' + pct(val, target) + '%"></i></div></div>';
  }
  function ringSvg(p) {
    var r = 38, c = 2 * Math.PI * r;
    return '<svg width="92" height="92" viewBox="0 0 92 92">' +
      '<circle cx="46" cy="46" r="' + r + '" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="8"/>' +
      '<circle cx="46" cy="46" r="' + r + '" fill="none" stroke="#d4ff3f" stroke-width="8" stroke-linecap="round" stroke-dasharray="' + c + '" stroke-dashoffset="' + (c * (1 - p / 100)) + '"/></svg>';
  }
  function countSets(s) { return s.entries.reduce(function (a, e) { return a + e.sets.length; }, 0); }
  function countDone(s) { return s.entries.reduce(function (a, e) { return a + e.sets.filter(function (x) { return x.done; }).length; }, 0); }

  /* ---------------- 自填饮食 ---------------- */
  function foodLine(e, dayStr) {
    var m = C.diaryTotals([e]);
    var d = dayStr || C.todayISO();
    return '<div class="food-row" data-act="food-edit" data-id="' + e.id + '" data-day="' + d + '"><div class="grow"><b>' + esc(e.name) + '</b> <span class="tiny dim">' + e.grams + ' g' + (e.custom ? ' · 自定义' : '') + '</span></div>' +
      '<span class="small mono muted">' + Math.round(m.kcal) + ' kcal</span>' +
      '<button class="btn icon" data-act="food-del" data-id="' + e.id + '" data-day="' + d + '">' + ic('trash', 13) + '</button></div>';
  }

  // 改一条自填饮食（名字/克数/每 100g 营养）
  function foodEditModal(e, dayStr) {
    var p = activeP();
    var fDay = dayStr || C.todayISO();
    modal({
      title: '修改这一条',
      sub: '克数改了热量会重算；整条不想要就删',
      body: '<div class="field"><label>名字</label><input class="input" id="feName" value="' + esc(e.name) + '"></div>' +
        '<div class="grid-2"><div class="field"><label>吃了多少 g</label><input class="input" type="number" id="feG" value="' + e.grams + '"></div>' +
        '<div class="field"><label>每 100g 热量</label><input class="input" type="number" id="feK" value="' + n1(e.kcal100 || 0) + '"></div></div>' +
        '<div class="grid-3"><div class="field"><label>蛋白 g</label><input class="input" type="number" id="feP" value="' + n1(e.p100 || 0) + '"></div>' +
        '<div class="field"><label>碳水 g</label><input class="input" type="number" id="feC" value="' + n1(e.c100 || 0) + '"></div>' +
        '<div class="field"><label>脂肪 g</label><input class="input" type="number" id="feF" value="' + n1(e.f100 || 0) + '"></div></div>' +
        '<p class="tiny dim">每 100g 的数值不知道就不用改，只改克数也行。</p>',
      actions: [
        { label: '删除', cls: 'ghost', fn: function () {
          var snap = JSON.parse(JSON.stringify(e));
          delDiaryEntry(e.id, fDay);
          route();
          toast('已删除', { label: '撤销', fn: function () {
            var arr = (p.diaryFood || {})[fDay] || (p.diaryFood[fDay] = []);
            arr.push(snap); S.save(); route(); toast('已恢复');
          } });
        } },
        { label: '取消', cls: 'ghost' },
        { label: '保存', cls: 'primary', fn: function (m) {
          var arr = (p.diaryFood || {})[fDay] || [];
          var it = arr.filter(function (x) { return x.id === e.id; })[0];
          if (!it) { toast('没找到这条'); return false; }
          var g = parseFloat(m.querySelector('#feG').value);
          if (!g || g <= 0) { toast('克数不对'); return false; }
          it.name = m.querySelector('#feName').value.trim() || it.name;
          it.grams = Math.round(g);
          it.kcal100 = +m.querySelector('#feK').value || 0;
          it.p100 = +m.querySelector('#feP').value || 0;
          it.c100 = +m.querySelector('#feC').value || 0;
          it.f100 = +m.querySelector('#feF').value || 0;
          S.save();
          route();
          toast('已改好');
        } }
      ]
    });
  }
  function addDiaryEntry(entry, dayStr) {
    var p = activeP();
    var day = dayStr || C.todayISO();
    if (day > C.todayISO()) day = C.todayISO();
    var all = p.diaryFood || (p.diaryFood = {});
    var arr = all[day] || (all[day] = []);
    entry.id = S.uid('f');
    arr.push(entry);
    S.save();
    return entry;
  }
  // 弹层里选的那一天（补记用）
  function foodDayOf(scope) {
    var el = scope && scope.querySelector ? scope.querySelector('#dfDay') : document.getElementById('dfDay');
    var v = el ? el.value : '';
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : C.todayISO();
  }
  function delDiaryEntry(id, dayStr) {
    var p = activeP();
    var today = dayStr || C.todayISO();
    if (!p.diaryFood || !p.diaryFood[today]) return;
    p.diaryFood[today] = p.diaryFood[today].filter(function (e) { return e.id !== id; });
    S.save();
  }
  function foodModal(dateStr) {
    var p = activeP();
    var day = dateStr || C.todayISO();
    var isPast = day !== C.todayISO();
    var names = C.foodNames ? C.foodNames(p.id) : Object.keys(D.FOODS);
    var body = '<div class="field"><label>记到哪一天</label><input class="input" type="date" id="dfDay" value="' + day + '" max="' + C.todayISO() + '">' +
      '<div class="tiny dim" id="dfDayMsg" style="margin-top:6px">' + (isPast ? '补记：记在 ' + day + '，不会算进今天。' : '默认记在今天；忘了记可以改成前几天的日期补上。') + '</div></div>' +
      '<div class="field" style="margin-top:10px"><label>拍照识别（v3.11）</label>' +
      '<div class="row" style="gap:8px;align-items:center">' +
      '<button class="btn primary" data-act="food-photo">拍照 / 选图</button>' +
      '<span class="tiny dim" id="photoMsg">整盘拍到、有参照物更准；识别完还能改克数</span>' +
      '</div>' +
      '<input type="file" id="photoIn" accept="image/*" capture="environment" style="display:none">' +
      '<div id="photoPanel" class="photo-panel" style="display:none"></div></div>' +
      '<div class="field" style="margin-top:10px"><label>一句话记（AI 帮你算热量）</label>' +
      '<div class="row" style="gap:8px"><input class="input grow" id="aiFoodQ" placeholder="比如：一碗牛肉面加个蛋，一杯珍珠奶茶"><button class="btn" data-act="ai-food">AI 算</button></div>' +
      '<div class="tiny dim" id="aiFoodMsg" style="margin-top:8px;line-height:1.7">说出吃了什么、大概多少，AI 按常见做法估营养，算完填到下面表单，你还能改。</div></div>' +
      '<div class="hr"></div>' +
      '<div class="field"><label>搜食物库（每 100g 数值）</label><input class="input" id="fq" placeholder="鸡胸 / 米饭 / 香蕉 / 奶茶外卖写自定义…"></div>' +
      '<div class="food-grid">' + names.map(function (n) {
        var kk = D.FOODS[n] ? D.FOODS[n][0] : Math.round(C.foodMacros(n, 100).kcal);
        return '<button class="food-cell" data-act="food-pick" data-v="' + esc(n) + '"><b>' + esc(n) + '</b><span class="tiny dim">' + kk + ' kcal/100g</span></button>';
      }).join('') + '</div>' +
      '<div class="h2" style="font-size:14px;margin:16px 0 8px">或自定义食物（每 100g 的数值，营养标签上都有）</div>' +
      '<div class="grid2"><input class="input" id="cfName" placeholder="名称，如 珍珠奶茶"><input class="input" id="cfKcal" type="number" min="0" placeholder="热量 kcal"></div>' +
      '<div class="grid3"><input class="input" id="cfP" type="number" min="0" placeholder="蛋白 g"><input class="input" id="cfC" type="number" min="0" placeholder="碳水 g"><input class="input" id="cfF" type="number" min="0" placeholder="脂肪 g"></div>' +
      '<div class="grid2"><input class="input" id="cfG" type="number" min="1" placeholder="吃了多少 g"><button class="btn primary" data-act="food-add-custom">加入记录</button></div>' +
      '<div class="hr"></div><button class="btn ghost block" data-act="ai-meal">这顿行不行？问 AI</button>';
    modal({ title: '记一餐', sub: '说一句话让 AI 算，或点食物选克数', body: body });
    var inp = document.getElementById('fq');
    if (inp) inp.addEventListener('input', function () {
      var q = inp.value.trim();
      var cells = document.querySelectorAll('.food-cell');
      for (var i = 0; i < cells.length; i++) {
        var v = cells[i].getAttribute('data-v');
        cells[i].style.display = (!q || v.indexOf(q) >= 0) ? '' : 'none';
      }
    });
    var pin = document.getElementById('photoIn');
    if (pin) pin.addEventListener('change', onPhotoPicked);
  }

  /* ---------- 拍照记一餐（v3.11） ---------- */
  var pvState = { items: [], day: '', busy: false };

  function photoMsg(t) {
    var el = document.getElementById('photoMsg');
    if (el) el.textContent = t;
  }

  function onPhotoPicked(e) {
    var f = e && e.target && e.target.files && e.target.files[0];
    if (!f) return;
    var dayEl = document.getElementById('dfDay');
    pvState.day = dayEl ? dayEl.value : C.todayISO();
    var rd = new FileReader();
    photoMsg('识别中…（图片已压缩后上传，只发这张照片）');
    rd.onload = function () {
      var panel = document.getElementById('photoPanel');
      if (panel) {
        panel.style.display = '';
        panel.innerHTML = '<div class="tiny dim">正在识别…</div>';
      }
      window.FITVision.analyze(rd.result).then(function (r) {
        if (!r.ok) {
          photoMsg(r.msg || '识别失败');
          if (panel) panel.innerHTML = '<div class="tiny" style="color:var(--warn)">' + esc(r.msg || '识别失败') + '</div>';
          return;
        }
        pvState.items = r.items;
        photoMsg('认出了 ' + r.items.length + ' 样，改克数后点「加入记录」');
        renderPhotoPanel(r);
      });
    };
    rd.onerror = function () { photoMsg('图片读不出来'); };
    rd.readAsDataURL(f);
    e.target.value = '';
  }

  function pvTotal() {
    var kcal = 0, p = 0, c = 0, f = 0;
    pvState.items.forEach(function (it) {
      var g = Number(it.grams) || 0;
      kcal += it.kcal100 / 100 * g; p += it.p100 / 100 * g; c += it.c100 / 100 * g; f += it.f100 / 100 * g;
    });
    return { kcal: Math.round(kcal), p: Math.round(p), c: Math.round(c), f: Math.round(f) };
  }

  function renderPhotoPanel(r) {
    var panel = document.getElementById('photoPanel');
    if (!panel) return;
    var t = pvTotal();
    panel.style.display = '';
    panel.innerHTML =
      '<div class="pv-head"><b>识别结果</b><span class="tiny dim">模型 ' + esc(r.model || '') + ' · 每 100g 数值</span></div>' +
      pvState.items.map(function (it, i) {
        return '<div class="pv-row"><div class="pv-name">' + esc(it.name) +
          '<span class="tiny dim pv-sub">' + it.kcal100 + ' kcal · 蛋白 ' + it.p100 + 'g</span></div>' +
          '<input class="input pv-g" data-i="' + i + '" type="number" min="0" step="5" value="' + it.grams + '">' +
          '<button class="btn icon pv-del" data-act="photo-del" data-i="' + i + '" title="去掉">' + ic('trash', 15) + '</button></div>';
      }).join('') +
      '<div class="pv-sum" id="pvSum">合计 <b>' + t.kcal + '</b> kcal · 蛋白 ' + t.p + 'g · 碳水 ' + t.c + 'g · 脂肪 ' + t.f + 'g</div>' +
      (r.low ? '<div class="tiny" style="color:var(--warn)">算出来的热量偏低，可能没拍全；补一句说明或手动加一项。</div>' : '') +
      '<div class="row" style="gap:8px;margin-top:10px">' +
      '<button class="btn primary grow" data-act="photo-add">加入记录</button>' +
      '<button class="btn ghost" data-act="photo-cancel">重拍</button></div>' +
      '<div class="tiny dim" style="margin-top:8px">只加到「' + pvState.day + '」这天；识别仅供参考，数字你可以改。</div>';
    var gs = panel.querySelectorAll('.pv-g');
    for (var i = 0; i < gs.length; i++) {
      gs[i].addEventListener('input', function (ev) {
        var idx = Number(ev.target.getAttribute('data-i'));
        pvState.items[idx].grams = Math.max(0, Number(ev.target.value) || 0);
        var tt = pvTotal();
        var sum = document.getElementById('pvSum');
        if (sum) sum.innerHTML = '合计 <b>' + tt.kcal + '</b> kcal · 蛋白 ' + tt.p + 'g · 碳水 ' + tt.c + 'g · 脂肪 ' + tt.f + 'g';
      });
    }
  }
  function e1rm(kg, reps) { return kg > 0 && reps > 0 ? kg * (1 + reps / 30) : 0; }
  function lastSessionOf(p, name) {
    var ss = (p.sessions || []).slice().sort(function (a, b) { return a.startedAt < b.startedAt ? 1 : -1; });
    for (var i = 0; i < ss.length; i++) {
      var e = (ss[i].entries || []).filter(function (x) { return x.name === name; })[0];
      if (e) {
        var ws = e.sets.filter(function (x) { return x.done && x.w > 0; }).map(function (x) { return x.w; });
        if (ws.length) return { kg: Math.max.apply(null, ws), date: ss[i].date };
      }
    }
    return null;
  }
  function bestOf(p, name) {
    var r = (p.records || {})[name];
    return r && r.e1rm > 0 ? r : null;
  }
  function topWeightNow(s, ei) {
    var ws = s.entries[ei].sets.filter(function (x) { return x.done && x.w > 0; }).map(function (x) { return x.w; });
    return ws.length ? Math.max.apply(null, ws) : 0;
  }

  /* ---------------- 计划 ---------------- */
  function renderPlan() {
    var p = needP(); if (!p) return;
    var pl = S.activePlan(p);
    var plans = S.listPlans(p.id);
    var byKey = {};
    (pl.days || []).forEach(function (d) { byKey[d.key] = d; });
    var html = '<div class="page"><div class="row between"><div><div class="h1">训练计划</div><p class="sub">' + esc(pl.name) + ' · 每周 ' + pl.days.length + ' 练</p></div>' +
      '<div class="row" style="gap:6px"><button class="btn sm ghost" data-act="ai-plan">AI 生成</button>' +
      '<button class="btn sm" data-act="new-plan">' + ic('plus', 14) + ' 新建</button></div></div>';

    // 减载提示 / 减载中
    var dls = C.deloadState(p);
    var onDeload = S.deloadActive(p);
    if (onDeload) {
      html += '<div class="banner"><span class="b-ico">' + ic('pulse', 20) + '</span><div class="grow"><div class="b-t">本周减载中</div>' +
        '<div class="b-s">组数已减到 6 成、次数取区间下限，练完这周会自动恢复正常。</div></div>' +
        '<button class="btn sm ghost" data-act="end-deload">提前结束</button></div>';
    } else if (dls.need) {
      html += '<div class="banner"><span class="b-ico">' + ic('pulse', 20) + '</span><div class="grow"><div class="b-t">建议减载一周</div>' +
        '<div class="b-s">' + esc(dls.reason) + '。组数减到 6 成、重量减 10%，恢复反而长得更快。</div></div>' +
        '<button class="btn sm" data-act="start-deload">开始减载</button></div>';
    }

    html += '<div class="section"><div class="plan-bar">' +
      '<div class="chip-row">' + plans.map(function (x) {
        return '<button class="chip' + (x.id === pl.id ? ' on' : '') + '" data-act="use-plan" data-pid="' + x.id + '">' + esc(x.name) + '</button>';
      }).join('') + '</div>' +
      '<div class="plan-acts">' +
      '<button class="btn sm ghost" data-act="plan-code">口令分享</button>' +
      '<button class="btn sm ghost" data-act="plan-import-code">口令导入</button>' +
      '<button class="btn sm ghost" data-act="clone-plan">复制这套</button>' +
      '<button class="btn sm ghost" data-act="rename-plan">改名</button>' +
      '<button class="btn sm ghost" data-act="export-plan">导出文件</button>' +
      '<button class="btn sm ghost" data-act="import-plan">导入文件</button>' +
      (plans.length > 1 ? '<button class="btn sm ghost" data-act="del-plan">删除这套</button>' : '') +
      '</div></div>' +
      '<p class="tiny dim" style="margin:8px 0 0">计划可以随便建、随便改：新建一套空白自己排，复制一套再微调，或者把别人导出的 JSON / 分享口令导进来。点某一天改动作。</p></div>';

    html += '<div class="section">';
    D.DAY_KEYS.forEach(function (k) {
      var d = byKey[k];
      if (!d) {
        html += '<div class="week-card rest" data-act="open-day" data-key="' + k + '"><span class="num">' + D.DAY_NAMES[k] + '</span>' +
          '<div class="grow"><div class="ttl" style="color:var(--muted)">休息 / 走路</div><div class="desc">点一下加训练</div></div>' + ic('chev', 16) + '</div>';
      } else {
        html += '<div class="week-card" data-act="open-day" data-key="' + k + '"><span class="num">' + D.DAY_NAMES[k] + '</span>' +
          '<div class="grow"><div class="ttl">' + esc(d.title) + (d.optional ? ' <span class="pill grey">可选</span>' : '') + '</div>' +
          '<div class="desc">' + d.exercises.length + ' 个动作 · 约 ' + estMinutes(d) + ' 分钟' + (d.cardio ? ' · 有氧 ' + d.cardio + ' 分' : '') + '</div></div>' +
          '<button class="ov-link" data-act="preview-day" data-key="' + k + '">' + ic('eye', 14) + ' 概览</button></div>';
      }
    });
    html += '</div>';

    html += '<div class="section"><div class="card tight"><div class="row between"><span class="small muted">怎么练得更久</span><span class="tiny dim">04 / 06</span></div>' +
      '<div class="hr"></div><div class="tiny dim" style="line-height:1.9">渐进超负荷：同一动作连续 2 次超过次数上限，下次加 2.5–5%（下肢 5–10%）。4 周后减量一周。换计划时旧记录不会丢。</div></div></div>';
    html += '<div style="height:24px"></div></div>';
    view.innerHTML = html;
  }

  function newPlanModal() {
    var p = activeP();
    modal({
      title: '新建计划',
      body: '<div class="field"><label>计划名称</label><input class="input" id="npTitle" placeholder="例如：三练版 / 夏天减脂"></div>' +
        '<div class="field"><label>起点</label><select class="input" id="npBase">' +
        '<option value="empty">空白（自己排）</option><option value="copy">复制当前计划</option>' +
        ['A', 'B', 'C'].map(function (id) { return '<option value="t:' + id + '">用模板：' + D.TEMPLATES[id].name + '</option>'; }).join('') +
        '</select></div><p class="tiny dim" style="margin:0">空白和复制都不会影响现有计划；训练记录跟档案走，不跟计划走。</p>',
      actions: [
        { label: '取消', cls: 'ghost' },
        {
          label: '建好', cls: 'primary', fn: function (m) {
            var name = m.querySelector('#npTitle').value.trim();
            var base = m.querySelector('#npBase').value;
            if (!name) { toast('先给计划取个名字'); return false; }
            var target = null;
            if (base === 'copy') target = S.clonePlan(p.id, S.activePlan(p).id, name);
            else if (base.indexOf('t:') === 0) target = S.addPlan(p.id, { name: name, templateId: base.slice(2) });
            else target = S.addPlan(p.id, { name: name, days: [] });
            if (!target) { toast('建失败了，再试一次'); return false; }
            S.setPlan(p.id, target.id);
            setTimeout(renderPlan, 10);
            toast('新计划「' + name + '」已启用');
          }
        }
      ]
    });
  }

  /* ---------------- AI 生成整套计划 ---------------- */
  var AI_SAMPLES = [
    '我在家练，只有哑铃和弹力带，想练出腹肌轮廓，每周 3 天，每次 40 分钟',
    '健身房全套器械，增肌为主，想重点练背和肩，每周 4 天，每次 60 分钟',
    '刚开始练，膝盖不太好，体重大，想先减脂，每周 3 天，动作别太难',
    '练一年了，卧推卡在 60kg，想突破，每周 4 天推拉腿'
  ];

  function aiPlanPrevHtml(r, mode) {
    var pl = r.plan;
    var html = '<div class="card tight" style="margin-top:4px"><div class="row between"><b>' + esc(pl.name) + '</b>' +
      '<span class="tiny dim">' + pl.days.length + ' 练 / 周</span></div>' +
      (pl.why ? '<p class="tiny dim" style="margin:6px 0 0">' + esc(pl.why) + '</p>' : '') + '<div class="hr"></div>';
    pl.days.forEach(function (d) {
      var total = d.exercises.reduce(function (a, e) { return a + e.sets; }, 0);
      html += '<div class="ai-day"><div class="row between"><b class="small">' + esc(D.DAY_NAMES[d.key]) + ' · ' + esc(d.title) + '</b>' +
        '<span class="tiny dim">' + d.exercises.length + ' 动作 · ' + total + ' 组' + (d.cardio ? ' · 有氧 ' + d.cardio + ' 分' : '') + '</span></div>' +
        '<div class="ai-exs">' + d.exercises.map(function (e) {
          return '<span class="pill grey">' + esc(e.name) + ' ' + e.sets + '×' + e.lo + (e.hi !== e.lo ? '–' + e.hi : '') + e.unit + '</span>';
        }).join('') + '</div></div>';
    });
    html += '</div>';
    if (r.dropped) html += '<p class="tiny dim" style="margin:6px 0 0">AI 给的 ' + r.dropped + ' 天/动作没通过校验（多半是动作库外的名字），已丢掉。</p>';
    html += '<button class="btn primary" style="margin-top:10px" id="aiPlanUse">用这套方案</button>' +
      '<p class="tiny dim" style="margin:8px 0 0">采用后会新增一套计划并切换过去，旧计划不会删。</p>';
    return html;
  }

  function aiPlanModal() {
    var p = activeP();
    if (!p) return;
    var ai = window.FITAI ? window.FITAI.state() : { mode: 'off' };
    var modeNote = ai.mode === 'off' ? '现在是「关闭」状态：先去「我的 → AI 教练」选接入方式（自己填 Key 或演示模式）。'
      : ai.mode === 'demo' ? '演示模式只会返回示例文字，生成不出真计划；想真排计划请在「我的 → AI 教练」里填自己的 Key。'
        : '会用你自己的 Key（' + esc(ai.model || '') + '）调用，一次约花几分钱。';
    var m = modal({
      title: 'AI 生成计划',
      sub: '说出你的目标和限制，AI 排一套方案；动作会从动作库（' + libAll().length + ' 个）里挑，编造的动作会被丢掉',
      body: '<div class="field"><label>目标和要求</label>' +
        '<textarea class="input" id="aiReq" rows="4" placeholder="例如：在家练，只有哑铃和弹力带，想练腹肌轮廓，每周 3 天，每次 40 分钟，膝盖不太好"></textarea></div>' +
        '<div class="chip-row" style="margin:-4px 0 10px">' + AI_SAMPLES.map(function (s, i) {
          return '<button class="chip" data-act="ai-sample" data-i="' + i + '">' + esc(s.slice(0, 10)) + '…</button>';
        }).join('') + '</div>' +
        '<div class="grid2"><div class="field"><label>每周几天</label><select class="input" id="aiDays">' +
        [2, 3, 4, 5, 6].map(function (n) { return '<option value="' + n + '"' + (n === 3 ? ' selected' : '') + '>' + n + ' 天</option>'; }).join('') +
        '</select></div><div class="field"><label>每次多久</label><select class="input" id="aiMin">' +
        [30, 45, 60, 75, 90].map(function (n) { return '<option value="' + n + '"' + (n === 60 ? ' selected' : '') + '>≈ ' + n + ' 分钟</option>'; }).join('') +
        '</select></div></div>' +
        '<div class="field"><label>可用器械</label><input class="input" id="aiEquip" value="' + esc('健身房全套（杠铃/哑铃/器械）+ 徒手') + '"></div>' +
        '<p class="tiny dim" style="margin:0" id="aiPlanMsg">' + modeNote + '</p><div id="aiPlanPrev"></div>',
      actions: [
        { label: '关闭', cls: 'ghost' },
        {
          label: '生成', cls: 'primary', close: false, fn: function (mask) {
            var text = (mask.querySelector('#aiReq').value || '').trim();
            if (text.length < 6) { toast('多说两句：目标、天数、器械、有没有伤病'); return false; }
            var req = {
              text: text,
              days: +mask.querySelector('#aiDays').value,
              minutes: +mask.querySelector('#aiMin').value,
              equipment: mask.querySelector('#aiEquip').value.trim() || '徒手'
            };
            var msg = mask.querySelector('#aiPlanMsg');
            var btn = mask.querySelector('.m-actions .btn.primary');
            if (btn) { btn.disabled = true; btn.textContent = '生成中…'; }
            var t0 = Date.now(), spin = null;
            var tick = function () {
              var sec = Math.round((Date.now() - t0) / 1000);
              msg.innerHTML = 'AI 正在排计划…已等待 ' + sec + ' 秒' +
                (sec >= 15 ? '<br><span class="tiny dim">正在思考（推理模型通常 30–60 秒，别关窗口）</span>' : '');
            };
            tick();
            spin = setInterval(tick, 1000);
            var nut = nutriOf(p);
            window.FITAI.genPlan(req, p, nut).then(function (r) {
              clearInterval(spin);
              if (btn) { btn.disabled = false; btn.textContent = '再生成一次'; }
              if (!r || !r.ok) {
                msg.innerHTML = '这次没排成：' + esc((r && r.msg) || '网络好像不通') + '，再点一次试试';
                return;
              }
              msg.textContent = r.fallback ? ('AI 这次没连上（' + (r.fallbackReason || '网络') + '），先给你一套内置方案，随时可改：') : '生成好了，检查一下再采用：';
              var box = mask.querySelector('#aiPlanPrev');
              box.innerHTML = aiPlanPrevHtml(r, ai.mode);
              var use = box.querySelector('#aiPlanUse');
              if (use) use.onclick = function () {
                var created = S.addPlan(p.id, { name: r.plan.name, days: r.plan.days });
                if (!created) { toast('保存失败，再试一次'); return; }
                S.setPlan(p.id, created.id);
                closeModal();
                toast('已新增计划「' + r.plan.name + '」并启用');
                go('#/plan');
                setTimeout(renderPlan, 10);
              };
            }).catch(function (e) {
              clearInterval(spin);
              if (btn) { btn.disabled = false; btn.textContent = '生成'; }
              msg.textContent = '这次没排成（' + ((e && e.message) || '网络好像不通') + '），再点一次试试';
            });
            return false;
          }
        }
      ]
    });
    var ta = m.querySelector('#aiReq');
    m.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-act="ai-sample"]') : null;
      if (!b) return;
      var i = +b.getAttribute('data-i');
      if (ta && AI_SAMPLES[i]) { ta.value = AI_SAMPLES[i]; ta.focus(); }
    });
  }

  /* ---------------- AI 排一天的菜谱 ---------------- */
  function aiMenuPreviewHtml(r) {
    var m = r.menu;
    var t = m.totals, g = m.target;
    var pctK = Math.round(t.kcal / g.kcal * 100), pctP = Math.round(t.p / g.p * 100);
    var html = '<div class="card tight" style="margin-top:10px"><div class="row between"><div class="t" style="font-weight:700">' + esc(m.name) + (m.fallback ? ' <span class="pill grey">本地方案</span>' : '') + '</div>' +
      '<span class="pill lime">' + t.kcal + ' kcal · 蛋白 ' + t.p + 'g</span></div>' +
      '<div class="tiny dim" style="margin-top:4px">' + esc(m.why || '') + '</div>' +
      '<div class="tiny ' + (Math.abs(pctK - 100) <= 10 && pctP >= 90 ? 'lime' : 'dim') + '" style="margin-top:6px">热量 ' + pctK + '% · 蛋白 ' + pctP + '%（目标 ' + g.kcal + ' kcal / ' + g.p + 'g 蛋白）</div>' +
      (r.dropped && r.dropped.length ? '<div class="tiny dim" style="margin-top:6px">已丢弃：' + esc(r.dropped.join('、')) + '</div>' : '') +
      '</div>';
    html += m.meals.map(function (meal) {
      return '<div class="ai-day"><div class="row between"><div class="t" style="font-weight:700">' + esc(meal.title) + '</div>' +
        '<span class="tiny dim">' + meal.items.reduce(function (a, b) { return a + b.kcal; }, 0) + ' kcal</span></div>' +
        (meal.note ? '<div class="tiny dim">' + esc(meal.note) + '</div>' : '') +
        '<div class="ai-exs">' + meal.items.map(function (it) {
          return '<span class="pill">' + esc(it.name) + ' ' + it.grams + 'g</span>';
        }).join('') + '</div>' +
        '<ol class="rec-steps" style="margin-top:8px">' + meal.steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol></div>';
    }).join('');
    html += '<button class="btn primary block" style="margin-top:12px" id="aiMenuUse">用这份菜谱（替换今天的菜单）</button>';
    return html;
  }

  function aiWeekPreviewHtml(r) {
    var html = '<div class="card tight" style="margin-top:10px"><div class="row between"><div class="t" style="font-weight:700">这一周的菜谱</div>' +
      '<span class="pill lime">' + Object.keys(r.menus).length + ' / 7 天</span></div>';
    if (r.failed && r.failed.length) html += '<div class="tiny dim" style="margin-top:4px">没排成：' + esc(r.failed.join('；')) + '</div>';
    html += '<div class="tiny dim" style="margin-top:4px">采用后「一周食谱」和「采购清单」都会按这一周算。</div></div>';
    D.DAY_KEYS.forEach(function (k) {
      var m = r.menus[k];
      if (!m) return;
      html += '<div class="ai-day"><div class="row between"><div class="t" style="font-weight:700">' + D.DAY_NAMES[k] + ' · ' + esc(m.name) + '</div>' +
        '<span class="tiny dim">' + m.totals.kcal + ' kcal · P' + m.totals.p + '</span></div>' +
        '<div class="tiny dim">' + m.meals.map(function (x) { return esc(x.title); }).join(' / ') + '</div>' +
        '<div class="ai-exs">' + m.meals.map(function (x) {
          return '<span class="pill">' + esc(x.title) + '：' + esc(x.items.map(function (i) { return i.name; }).slice(0, 3).join('+')) + '</span>';
        }).join('') + '</div></div>';
    });
    html += '<button class="btn primary block" style="margin-top:12px" id="aiWeekUse">用这一周的菜谱</button>';
    return html;
  }

  function aiMenuModal(keyOverride) {
    var p = activeP();
    if (!p) return;
    var key = keyOverride || todayDay().key;
    var ai = window.FITAI ? window.FITAI.state() : { mode: 'off' };
    var nut = nutriOf(p);
    var note = ai.mode === 'off' ? '现在是「关闭」状态：先去「我的 → AI 教练」选接入方式。'
      : ai.mode === 'demo' ? '演示模式不联网，排不出真菜谱；想真排请在「我的 → AI 教练」里填自己的 Key。'
        : '会用你自己的 Key（' + esc(ai.model || '') + '），一次约几分钱。';
    var m = modal({
      title: 'AI 排菜谱 · ' + D.DAY_NAMES[key],
      sub: '目标 ' + Math.round(nut.kcal) + ' kcal / 蛋白 ' + Math.round(nut.p) + 'g；只会用食物库里的食材，做法限定水煮/蒸/烤/少油炒，油炸红烧这类会被丢掉',
      body: '<div class="field"><label>冰箱里 / 家里有什么（可不填，会优先用）</label>' +
        '<input class="input" id="aiMenuHave" placeholder="例如：鸡胸、鸡蛋、土豆、西兰花、米饭"></div>' +
        '<div class="field"><label>有什么要求（可不填）</label>' +
        '<textarea class="input" id="aiMenuQ" rows="3" placeholder="例如：想吃鱼和鸡肉，中午要能带饭，不吃香菜，晚上八点后不进食"></textarea></div>' +
        '<p class="tiny dim" id="aiMenuMsg" style="margin:0">' + note + '</p><div id="aiMenuPrev"></div>',
      actions: [
        { label: '关闭', cls: 'ghost' },
        {
          label: '排一周', cls: 'ghost', close: false, fn: function (mask) {
            var q = (mask.querySelector('#aiMenuQ').value || '').trim();
            var have = (mask.querySelector('#aiMenuHave') || {}).value || '';
            have = String(have).trim();
            var msg = mask.querySelector('#aiMenuMsg');
            var box = mask.querySelector('#aiMenuPrev');
            var btns = mask.querySelectorAll('.m-actions .btn');
            for (var bi = 0; bi < btns.length; bi++) { btns[bi].disabled = true; }
            var cur = btns[1];
            if (cur) cur.textContent = '排第 1/7 天…';
            var t0 = Date.now();
            window.FITAI.genWeek({ text: q, have: have }, p, nut, function (i, n) {
              var sec = Math.round((Date.now() - t0) / 1000);
              msg.innerHTML = 'AI 正在排一周：第 ' + (i + 1) + ' / ' + n + ' 天 · 已用 ' + sec + ' 秒<br><span class="tiny dim">一天一天排，大约要 30–60 秒</span>';
            }).then(function (r) {
              for (var bj = 0; bj < btns.length; bj++) { btns[bj].disabled = false; }
              if (cur) cur.textContent = '再排一周';
              if (!r || !r.ok) {
                msg.innerHTML = '排一周失败：' + esc((r && r.msg) || '未知错误');
                if (r && r.menus) { box.innerHTML = aiWeekPreviewHtml(r); bindWeekUse(box, p, r); }
                return;
              }
              msg.textContent = '一周都排好了，看一眼再采用：';
              box.innerHTML = aiWeekPreviewHtml(r);
              bindWeekUse(box, p, r);
            }).catch(function (e) {
              for (var bk = 0; bk < btns.length; bk++) { btns[bk].disabled = false; }
              if (cur) cur.textContent = '排一周';
              msg.textContent = '排一周失败：' + ((e && e.message) || '网络问题');
            });
            return false;
          }
        },
        {
          label: '生成今天', cls: 'primary', close: false, fn: function (mask) {
            var q = (mask.querySelector('#aiMenuQ').value || '').trim();
            var have = (mask.querySelector('#aiMenuHave') || {}).value || '';
            have = String(have).trim();
            var msg = mask.querySelector('#aiMenuMsg');
            var btn = mask.querySelector('.m-actions .btn.primary');
            if (btn) { btn.disabled = true; btn.textContent = '生成中…'; }
            var t0 = Date.now(), spin = null;
            var tick = function () {
              var sec = Math.round((Date.now() - t0) / 1000);
              msg.innerHTML = 'AI 正在排菜谱…已等待 ' + sec + ' 秒' + (sec >= 15 ? '<br><span class="tiny dim">推理模型通常 30–60 秒，别关窗口</span>' : '');
            };
            tick();
            spin = setInterval(tick, 1000);
            window.FITAI.genMenu({ text: q, dayKey: key, have: have }, p, nut).then(function (r) {
              clearInterval(spin);
              if (btn) { btn.disabled = false; btn.textContent = '再生成一次'; }
              if (!r || !r.ok) {
                msg.innerHTML = '这次没排成：' + esc((r && r.msg) || '网络好像不通') + '，再点一次试试';
                return;
              }
              var local = !!(r.menu && r.menu.fallback);
              msg.textContent = local
                ? 'AI 这次没排达标（' + (r.fallbackReason || '网络') + '），先用本地方案顶上，一样能吃：'
                : '排好了，看一眼再采用：';
              var box = mask.querySelector('#aiMenuPrev');
              box.innerHTML = aiMenuPreviewHtml(r);
              var use = box.querySelector('#aiMenuUse');
              if (use) use.onclick = function () {
                saveAddedFoods(p, r.added);
                S.setMenuAI(p.id, key, r.menu, nut.kcal);
                closeModal();
                toast('已换成 AI 菜谱');
                renderToday();
              };
            }).catch(function (e) {
              clearInterval(spin);
              if (btn) { btn.disabled = false; btn.textContent = '生成今天'; }
              msg.textContent = '这次没排成（' + ((e && e.message) || '网络好像不通') + '），再点一次试试';
            });
            return false;
          }
        }
      ]
    });
    return m;
  }

  // AI 用到库里没有的食材时，把它的营养数值存进档案，下次还能用
  function saveAddedFoods(p, added) {
    if (!added) return 0;
    var n = 0;
    Object.keys(added).forEach(function (k) {
      if (S.setCustomFood(p.id, k, added[k])) n++;
    });
    return n;
  }

  function bindWeekUse(box, p, r) {
    var use = box.querySelector('#aiWeekUse');
    if (!use) return;
    use.onclick = function () {
      saveAddedFoods(p, r.added);
      var n = 0;
      Object.keys(r.menus || {}).forEach(function (k) {
        S.setMenuAI(p.id, k, r.menus[k], nut.kcal);
        n++;
      });
      closeModal();
      toast('已换成这一周的 AI 菜谱（' + n + ' 天）');
      renderToday();
    };
  }

  /* ---------------- 菜单替换 / 建议详情 ---------------- */
  function menuSwap(key, slot) {
    var p = activeP();
    var nut = nutriOf(p);
    var ov = (p.menuOverrides || {})[key] || {};
    var aiM = (p.menuAI || {})[key] || null;
    var plan = C.mealPlan(key, nut.kcal, ov, aiM);
    var mi = +String(slot).split(':')[0];
    var meal = plan[mi];
    if (!meal) return;
    var cur = meal.items.filter(function (it) { return it.slot === slot; })[0] || meal.items[0];
    var cg = cur.grams;
    var cands = C.swapCandidates(cur.name, cg, C.excludedFoods(p), p.id).slice(0, 12);
    var body = '<div class="row between" style="margin-bottom:10px"><div><div class="t" style="font-weight:700">' + esc(cur.name) + '</div>' +
      '<div class="tiny dim">' + esc(meal.name) + ' · 现在 ' + cg + ' g · ' + Math.round(C.foodMacros(cur.name, cg).kcal) + ' kcal</div></div>' +
      '<span class="pill">' + (C.catOf(cur.name) || '其他') + '</span></div>';
    if (!cands.length) {
      body += '<p class="small muted" style="margin:0">同类食物都被忌口或没有了。可以下一餐换个类别，或者去「我的 → 不吃什么」调整；自己加的食材会出现在这里。</p>';
    } else {
      body += '<div class="swap-list">' + cands.map(function (c) {
        return '<button class="swap-row" data-act="swap-pick" data-key="' + key + '" data-slot="' + slot + '" data-name="' + esc(c.name) + '" data-grams="' + c.grams + '">' +
          '<span class="grow">' + esc(c.name) + '</span><span class="small mono muted">' + c.grams + ' g · ' + Math.round(c.kcal) + ' kcal' + (c.odd ? ' · 分量差得多' : '') + '</span></button>';
      }).join('') + '</div>';
      body += '<div class="grid-2" style="margin-top:12px"><div class="field" style="margin:0"><label>或者自己定克数</label><input class="input" id="swG" type="number" inputmode="numeric" value="' + cg + '"></div>' +
        '<div class="field" style="margin:0"><label>&nbsp;</label><button class="btn block" data-act="swap-grams" data-key="' + key + '" data-slot="' + slot + '" data-name="' + esc(cur.name) + '">按这个克数</button></div></div>';
    }
    body += '<div class="row" style="gap:8px;margin-top:12px"><button class="btn ghost grow" data-act="swap-reset" data-key="' + key + '" data-slot="' + slot + '">恢复这份默认</button>' +
      '<button class="btn ghost" data-act="close-modal">关闭</button></div>' +
      '<div class="tiny dim" style="margin-top:10px">替换只改「今天这一餐」，热量会跟着重算。做菜步骤在点餐名打开的菜谱里。</div>';
    modal({ title: '换掉这个食物', sub: '按同类、等热量换算克数', body: body, actions: [{ label: '关闭', cls: 'ghost' }] });
    ui.swapSlot = slot;
    ui.swapKey = key;
  }

  function insightModal() {
    var p = activeP();
    var nut = nutriOf(p);
    var list = C.insights(p, nut);
    modal({
      title: '自动判读', sub: '本地规则引擎算的，不联网',
      body: list.length ? list.map(function (x) {
        return '<div class="advice ' + x.level + ' in-modal"><div class="a-head"><span class="a-dot"></span><b>' + esc(x.title) + '</b></div><div class="a-text">' + esc(x.text) + '</div></div>';
      }).join('') : '<p class="small muted" style="margin:0">记录还不够，攒 3–7 天体重和饮食就能看出趋势了。</p>',
      actions: [{ label: '知道了', cls: 'ghost' }]
    });
  }

  /* ---------------- AI 教练的四个入口 ---------------- */

  function aiReady() {
    var st = (typeof FITAI !== 'undefined') ? FITAI.state() : { mode: 'off' };
    return st.mode !== 'off';
  }

  /* AI 卡片：模型下拉选项（保留用户自定义值，不丢） */
  function aiModelOptions(cur) {
    var now = cur || 'deepseek-chat';
    var list = [['deepseek-chat', 'deepseek-chat · 快、便宜（推荐）'], ['deepseek-v4-pro', 'deepseek-v4-pro · 更强，会先思考']];
    var hit = false;
    var out = list.map(function (x) {
      if (x[0] === now) hit = true;
      return '<option value="' + x[0] + '"' + (x[0] === now ? ' selected' : '') + '>' + x[1] + '</option>';
    }).join('');
    if (!hit) out += '<option value="' + esc(now) + '" selected>' + esc(now) + '（自定义）</option>';
    return out;
  }

  /* AI 卡片：改任何一项都自动保存，不用点「保存设置」 */
  function wireAiCard() {
    var mode = document.getElementById('aiMode');
    if (mode) mode.addEventListener('change', function () {
      FITAI.save({
        mode: mode.value,
        baseUrl: (document.getElementById('aiBase') || {}).value || FITAI.DEFAULT_BASE,
        model: (document.getElementById('aiModel') || {}).value || '',
        key: (document.getElementById('aiKey') || {}).value || ''
      });
      ui.aiOpen = true;
      var keyEl = document.getElementById('aiKey');
      renderMe();
      toast(mode.value === 'off' ? 'AI 已关闭' : mode.value === 'demo' ? '已切到演示模式（不联网）' : '已保存，填好 Key 后点「测试连接」');
      if (mode.value === 'byok' && !(FITAI.state().key)) {
        var k = document.getElementById('aiKey');
        if (k) k.focus();
      }
    });
    ['aiKey', 'aiModel', 'aiBase'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('change', function () {
        FITAI.save({
          mode: 'byok',
          baseUrl: (document.getElementById('aiBase') || {}).value || FITAI.DEFAULT_BASE,
          model: (document.getElementById('aiModel') || {}).value || '',
          key: (document.getElementById('aiKey') || {}).value || ''
        });
        var m = document.getElementById('aiMsg');
        if (m) m.textContent = '已自动保存。点「测试连接」确认能连上。';
      });
    });
  }

  function aiOffHint() {
    toast('先在「我的 → AI 教练」里开启');
  }

  // 自由问答（结果保留在内存里，切换页面不丢，重启清空）
  function aiAsk(q) {
    var p = activeP();
    if (!p) return;
    if (!q) { toast('先写一句想问的'); return; }
    if (!aiReady()) { aiOffHint(); go('me'); return; }
    var nut = nutriOf(p);
    ui.chat = ui.chat || [];
    ui.chat.push({ me: true, text: q });
    ui.chat.push({ me: false, text: '正在想…' });
    renderMe();
    var idx = ui.chat.length - 1;
    FITAI.ask(q, p, nut).then(function (t) {
      ui.chat[idx] = { me: false, text: String(t || '').trim() };
      renderMe();
      var box = document.getElementById('aiChat');
      if (box) box.scrollTop = box.scrollHeight;
    }).catch(function (e) {
      ui.chat[idx] = { me: false, text: '没连上：' + (e.message || '未知错误') };
      renderMe();
    });
  }

  // 训练中问某个动作
  function aiExerciseModal(ei) {
    var s = S.getActiveSession();
    if (!s) return;
    var p = S.getProfile(s.profileId);
    var e = s.entries[ei];
    var last = lastSessionOf(p, e.name), pr = bestOf(p, e.name);
    modal({
      title: '问 AI：' + e.name, sub: '会带上上次重量和历史最好，只发数字',
      body: '<div class="field"><label>想问什么</label><input class="input" id="aiExQ" placeholder="这个重量合适吗" value="这个重量合适吗"></div>' +
        '<div class="chip-row" style="margin-top:10px">' +
        ['这个重量合适吗', '练不动了怎么办', '动作要点', '该换什么动作'].map(function (q) {
          return '<button class="chip" data-act="ai-ex-fill" data-e="' + ei + '" data-q="' + esc(q) + '">' + esc(q) + '</button>';
        }).join('') + '</div>' +
        '<div class="hr"></div><div id="aiExA" class="small muted">点「问一下」开始。' +
        (last ? '上次 ' + n1(last.kg) + ' kg' : '还没有上次记录') + (pr ? ' · 最好 ' + n1(pr.kg) + ' kg × ' + pr.reps : '') + '</div>',
      actions: [
        { label: '关闭', cls: 'ghost' },
        { label: '问一下', cls: 'primary', fn: function () {
          var btn = document.querySelector('.m-actions .btn.primary');
          aiExerciseAsk(ei, (document.getElementById('aiExQ') || {}).value || '', btn);
          return false;
        } }
      ]
    });
  }

  function aiExerciseAsk(ei, q, btn) {
    var s = S.getActiveSession();
    if (!s) return;
    var p = S.getProfile(s.profileId);
    var e = s.entries[ei];
    var plan = S.getDay(p.id, s.dayKey);
    var px = plan && plan.exercises[ei];
    var last = lastSessionOf(p, e.name), pr = bestOf(p, e.name);
    var box = document.getElementById('aiExA');
    if (!aiReady()) { if (box) box.textContent = 'AI 还没开启：我的 → AI 教练。'; return; }
    if (box) {
      box.innerHTML = '<span class="tiny dim">你问：' + esc(q || '这个重量合适吗') + '</span><br><span class="tiny dim">正在问…</span>';
    }
    if (btn) { btn.disabled = true; btn.textContent = '问…'; }
    FITAI.askExercise(q || '这个重量合适吗', {
      name: e.name,
      sets: px ? px.sets : e.sets.length,
      lo: px ? px.lo : e.lo,
      hi: px ? px.hi : e.hi,
      lastKg: last ? last.kg : 0,
      bestKg: pr ? pr.kg : 0,
      bestReps: pr ? pr.reps : 0
    }, p, nutriOf(p)).then(function (t) {
      if (btn) { btn.disabled = false; btn.textContent = '再问一次'; }
      if (box) box.innerHTML = '<div class="small" style="line-height:1.9;white-space:pre-wrap">' + esc(String(t || '').trim()) + '</div>';
    }).catch(function (err) {
      if (btn) { btn.disabled = false; btn.textContent = '问一下'; }
      if (box) box.textContent = '没连上：' + ((err && err.message) || '未知错误');
    });
  }

  // 复盘建议：只能改热量或某个动作的组数，改完能改回来
  function applyAdvice(p, next, btn) {
    if (next.kind === 'kcal') {
      var cur = S.nutritionFor(p);
      var nk = C.clamp(Math.round((cur.kcal || 0) + next.delta), 1200, 4500);
      var k = cur.kcal ? nk / cur.kcal : 1;
      confirmModal('改成 ' + nk + ' kcal？', '蛋白 ' + Math.round((cur.p || 0) * k) + 'g / 碳水 ' + Math.round((cur.c || 0) * k) + 'g / 脂肪 ' + Math.round((cur.f || 0) * k) + 'g。随时可以在「营养目标」里改回来。', '就按这个来', function () {
        S.setNutritionManual(p.id, {
          kcal: nk,
          protein: Math.round((cur.p || 0) * k),
          carbs: Math.round((cur.c || 0) * k),
          fat: Math.round((cur.f || 0) * k)
        });
        closeModal(); toast('热量目标已调整'); go('today');
      }, true);
      return;
    }
    if (next.kind === 'sets') {
      var plan = S.activePlan(p);
      var hit = null;
      (plan.days || []).forEach(function (d) {
        (d.exercises || []).forEach(function (x) { if (!hit && x.name === next.exercise) hit = { day: d, ex: x }; });
      });
      if (!hit) { toast('计划里没有叫「' + (next.exercise || '') + '」的动作'); return; }
      confirmModal('把「' + hit.ex.name + '」改成 ' + next.sets + ' 组？', '在「' + D.DAY_NAMES[hit.day.key] + ' ' + hit.day.title + '」这一天生效，其他天不变。', '改', function () {
        hit.ex.sets = next.sets;
        S.save();
        closeModal(); toast('已改成 ' + next.sets + ' 组');
      }, true);
    }
  }

  function renderDay(key) {
    var p = activeP();
    var d = S.getDay(p.id, key) || S.newDay(key);
    var isNew = !S.getDay(p.id, key);
    var exs = d.exercises || [];
    var html = '<div class="page"><div class="row" style="margin-bottom:14px"><button class="btn icon" data-act="back" style="transform:scaleX(-1)">' + ic('chev', 16) + '</button>' +
      '<div class="grow"><div class="h1" style="font-size:19px">' + D.DAY_NAMES[key] + ' · 编辑</div><p class="sub">改动作、组数、次数，即时生效</p></div></div>';

    if (isNew) html += '<div class="banner"><span class="b-ico">' + ic('info', 20) + '</span><div class="grow"><div class="b-s">这一天原本是休息日，加动作后就会变成训练日。</div></div></div>';

    html += '<div class="card"><div class="field" style="margin-bottom:10px"><label>训练日名称</label>' +
      '<input class="input" id="dayTitle" value="' + esc(d.title || '') + '" placeholder="例如：胸肩三头"></div>' +
      '<div class="grid-3"><div class="field" style="margin:0"><label>类型</label><select class="input" id="dayTag">' +
      ['力量', '弱项', '有氧', '恢复'].map(function (x) { return '<option' + (d.tag === x ? ' selected' : '') + '>' + x + '</option>'; }).join('') +
      '</select></div><div class="field" style="margin:0"><label>有氧分钟</label><input class="input" id="dayCardio" type="number" inputmode="numeric" value="' + (d.cardio || 0) + '"></div>' +
      '<div class="field" style="margin:0"><label>排序</label><input class="input" value="' + D.DAY_NAMES[key] + '" disabled></div></div></div>';

    html += '<div class="section"><div class="section-head"><h2>动作（' + exs.length + '）</h2><span class="link" data-act="add-ex" data-key="' + key + '">+ 添加</span></div>';
    if (!exs.length) html += '<div class="empty">还没有动作，点右上角“添加”</div>';
    exs.forEach(function (e, i) {
      html += '<div class="item"><span class="idx lime">' + (i + 1) + '</span><div class="grow"><div class="t">' + esc(e.name) + '</div>' +
        '<div class="s">' + e.sets + ' 组 × ' + (e.lo === e.hi ? e.hi : e.lo + '–' + e.hi) + ' ' + (e.unit || '次') + ' · 休息 ' + e.rest + 's</div></div>' +
        '<button class="btn icon" data-act="edit-ex" data-key="' + key + '" data-i="' + i + '">' + ic('edit', 15) + '</button>' +
        '<button class="btn icon" data-act="del-ex" data-key="' + key + '" data-i="' + i + '">' + ic('trash', 15) + '</button></div>';
    });
    html += '</div>';

    html += '<div class="section"><button class="btn primary block" data-act="save-day" data-key="' + key + '">保存这一天</button>' +
      (isNew ? '' : '<button class="btn danger block" style="margin-top:10px" data-act="del-day" data-key="' + key + '">设为休息日</button>') + '</div>';
    html += '<div style="height:24px"></div></div>';
    view.innerHTML = html;
    ui.editKey = key;
    ui.editDay = d;
  }

  function exModal(key, index) {
    var p = activeP();
    var d = S.getDay(p.id, key) || ui.editDay;
    var isNew = index == null || index < 0;
    var e = isNew ? { name: '', sets: 3, lo: 10, hi: 12, rest: 75, unit: '次', tip: '', alt: '' } : d.exercises[index];
    var opts = libAll().map(function (x) {
      return '<option value="' + esc(x.name) + '"' + (x.name === e.name ? ' selected' : '') + '>' + esc(x.name) + ' · ' + x.cat + '</option>';
    }).join('');
    modal({
      title: isNew ? '添加动作' : '编辑动作',
      body:
        '<div class="field"><label>动作名称（可直接输入）</label><input class="input" id="exName" list="exList" value="' + esc(e.name) + '" placeholder="例如：杠铃卧推">' +
        '<datalist id="exList">' + opts + '</datalist></div>' +
        '<div class="grid-3"><div class="field"><label>组数</label><input class="input" id="exSets" type="number" inputmode="numeric" value="' + e.sets + '"></div>' +
        '<div class="field"><label>次数下限</label><input class="input" id="exLo" type="number" inputmode="numeric" value="' + e.lo + '"></div>' +
        '<div class="field"><label>次数上限</label><input class="input" id="exHi" type="number" inputmode="numeric" value="' + e.hi + '"></div></div>' +
        '<div class="grid-2"><div class="field"><label>组间休息（秒）</label><input class="input" id="exRest" type="number" inputmode="numeric" value="' + e.rest + '"></div>' +
        '<div class="field"><label>单位</label><select class="input" id="exUnit">' +
        ['次', '秒', '分', '米'].map(function (x) { return '<option' + (e.unit === x ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select></div></div>' +
        '<div class="field"><label>动作要点（可选）</label><input class="input" id="exTip" value="' + esc(e.tip || '') + '"></div>',
      actions: [
        { label: '取消', cls: 'ghost' },
        {
          label: '保存', cls: 'primary', fn: function (m) {
            var name = m.querySelector('#exName').value.trim();
            if (!name) { toast('动作名称不能为空'); return false; }
            var item = {
              name: name,
              sets: +m.querySelector('#exSets').value || 3,
              lo: +m.querySelector('#exLo').value || 10,
              hi: +m.querySelector('#exHi').value || 12,
              rest: +m.querySelector('#exRest').value || 60,
              unit: m.querySelector('#exUnit').value,
              tip: m.querySelector('#exTip').value.trim(),
              alt: e.alt || ''
            };
            if (item.lo > item.hi) { var t2 = item.lo; item.lo = item.hi; item.hi = t2; }
            var day = S.getDay(activeP().id, key) || ui.editDay;
            day.exercises = day.exercises || [];
            if (isNew) day.exercises.push(item); else day.exercises[index] = item;
            var sync1 = S.saveDay(activeP().id, day);
            setTimeout(function () { renderDay(key); }, 10);
            toast((isNew ? '已添加' : '已保存') + (sync1 ? ' · 今天这次训练也同步了' : ''));
          }
        }
      ]
    });
  }

  /* ---------------- 计划某天概览（v3.5） ---------------- */
  // 正面 + 背面人体肌群图（数据来自 react-body-highlighter，MIT）
  var BM_GROUPS = {    '胸': ['chest'],
    '背': ['trapezius', 'upper-back', 'lower-back'],
    '肩': ['front-deltoids', 'back-deltoids'],
    '手臂': ['biceps', 'triceps', 'forearm'],
    '核心': ['abs', 'obliques'],
    '腿': ['quadriceps', 'hamstring', 'calves', 'left-soleus', 'right-soleus', 'abductors', 'adductor'],
    '臀': ['gluteal']
  };
  // 动作库里的细粒度肌群名 → 解剖图的具体肌肉块
  var MUSCLE_SLUG = {
    '胸': ['chest'], '上胸': ['chest'], '下胸': ['chest'], '胸内侧': ['chest'],
    '三头': ['triceps'], '三头长头': ['triceps'],
    '二头': ['biceps'],
    '肩': ['front-deltoids'], '肩前': ['front-deltoids'], '肩前束': ['front-deltoids'], '肩中束': ['front-deltoids'],
    '后肩': ['back-deltoids'],
    '背': ['upper-back', 'trapezius'], '背阔': ['upper-back'], '斜方': ['trapezius'],
    '斜方中下': ['trapezius', 'upper-back'], '下背': ['lower-back'], '腰': ['lower-back'],
    '前臂': ['forearm'], '握力': ['forearm'],
    '股四': ['quadriceps'], '腘绳': ['hamstring'],
    '臀': ['gluteal'], '臀中肌': ['abductors', 'gluteal'],
    '小腿': ['calves', 'left-soleus', 'right-soleus'],
    '上腹': ['abs'], '下腹': ['abs'], '侧腹': ['obliques'], '核心': ['abs', 'obliques'],
    '腿': ['quadriceps', 'hamstring'], '全身': ['chest', 'upper-back', 'quadriceps', 'abs'],
    '爆发力': ['quadriceps', 'gluteal']
  };
  // 按「每个动作练几组」累加到具体肌肉块；没有资料的动作退回到部位粗分类
  function fineSlugWeights(day) {
    var out = {};
    function add(slugs, sets) {
      (slugs || []).forEach(function (sl) { out[sl] = (out[sl] || 0) + sets; });
    }
    ((day && day.exercises) || []).forEach(function (e) {
      var info = libInfo(e.name);
      var sets = +e.sets || 3;
      var ms = (info && info.m) || [];
      var hit = false;
      ms.forEach(function (m) {
        var slugs = MUSCLE_SLUG[m];
        if (slugs) { add(slugs, sets); hit = true; }
      });
      if (!hit) {
        var g = catOfEx(e.name);
        if (BM_GROUPS[g]) add(BM_GROUPS[g], sets);
      }
    });
    return out;
  }
  function muscleBodySvg(weights) {
    // 支持两种入参：粗粒度（胸/背/肩/手臂…）或细粒度（二头/三头/股四…），统一折成 slug
    var w = {};
    Object.keys(weights || {}).forEach(function (k) {
      if (BM_GROUPS[k]) BM_GROUPS[k].forEach(function (sl) { w[sl] = (w[sl] || 0) + weights[k]; });
      else w[k] = (w[k] || 0) + weights[k];
    });
    var max = 1;
    Object.keys(w).forEach(function (k) { if (w[k] > max) max = w[k]; });
    var body = window.FIT_BODY || { anterior: [], posterior: [] };

    // 身形轮廓（坐标与肌群数据同一套：100 × 200）
    var shape = '<g fill="#1b2836" stroke="#2f4557" stroke-width=".8" stroke-linejoin="round">' +
      '<ellipse cx="50" cy="13" rx="9.4" ry="12"/>' +
      '<rect x="45.2" y="22.5" width="9.6" height="9.5" rx="3"/>' +
      '<path d="M33,34 Q29.6,38.5 32.6,46 L34,60 Q32.8,72 35,84 L36.2,96 Q34,104.5 38,110 L62,110 Q66,104.5 63.8,96 L65,84 Q67.2,72 66,60 L67.4,46 Q70.4,38.5 67,34 Q60,29.6 50,29.6 Q40,29.6 33,34 Z"/>' +
      '</g>' +
      '<g fill="none" stroke="#1b2836" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M31.5,40 L23,62 L17.5,84 L13.5,97" stroke-width="8.6"/>' +
      '<path d="M68.5,40 L77,62 L82.5,84 L86.5,97" stroke-width="8.6"/>' +
      '<path d="M45,108 L42,145 L41,190" stroke-width="12.6"/>' +
      '<path d="M55,108 L58,145 L59,190" stroke-width="12.6"/>' +
      '</g>' +
      '<g fill="none" stroke="#2f4557" stroke-width=".7" stroke-linecap="round">' +
      '<path d="M31.5,40 L23,62 L17.5,84 L13.5,97"/>' +
      '<path d="M68.5,40 L77,62 L82.5,84 L86.5,97"/>' +
      '<path d="M45,108 L42,145 L41,190"/>' +
      '<path d="M55,108 L58,145 L59,190"/>' +
      '<path d="M41,190 L36,193 M59,190 L64,193"/>' +
      '</g>';

    function poly(points, fill, extra) {
      var d = '';
      (points || []).forEach(function (pt) {
        var nums = String(pt).trim().split(/[\s,]+/).map(Number);
        var seg = '';
        for (var i = 0; i + 1 < nums.length; i += 2) {
          seg += (seg ? ' L' : 'M') + nums[i] + ',' + nums[i + 1];
        }
        if (seg) d += seg + ' Z';
      });
      return '<path d="' + d + '" fill="' + fill + '" ' + (extra || '') + '/>';
    }

    function model(list, dx) {
      var out = '<g transform="translate(' + dx + ',0)">';
      // 底：所有肌肉同色，拼出完整人体轮廓
      list.forEach(function (g) {
        out += poly(g.p, '#243444', 'stroke="#2b4054" stroke-width=".45"');
      });
      // 补头 / 手 / 脚（肌群数据里没有这几块）
      out += '<g fill="#243444" stroke="#2b4054" stroke-width=".45">' +
        '<ellipse cx="50" cy="12.4" rx="9.1" ry="11.8"/>' +
        '<rect x="0.8" y="95.5" width="7.2" height="12.6" rx="3.4" transform="rotate(7 4.4 101.8)"/>' +
        '<rect x="92" y="95.5" width="7.2" height="12.6" rx="3.4" transform="rotate(-7 95.6 101.8)"/>' +
        '<path d="M33.5,191.5 h11 a3.4,3.4 0 0 1 3.4,3.4 v2.6 a3.4,3.4 0 0 1 -3.4,3.4 h-11 a3.4,3.4 0 0 1 -3.4,-3.4 v-2.6 a3.4,3.4 0 0 1 3.4,-3.4 z"/>' +
        '<path d="M55.5,191.5 h11 a3.4,3.4 0 0 1 3.4,3.4 v2.6 a3.4,3.4 0 0 1 -3.4,3.4 h-11 a3.4,3.4 0 0 1 -3.4,-3.4 v-2.6 a3.4,3.4 0 0 1 3.4,-3.4 z"/>' +
        '</g>';
      // 叠：本计划练到的肌群，按组数深浅高亮（细到二头 / 三头 / 股四这种）
      list.forEach(function (g) {
        if (g.m === 'head' || g.m === 'knees') return;
        var v = w[g.m] || 0;
        if (!v) return;
        var alpha = (0.35 + 0.55 * Math.min(1, v / max)).toFixed(2);
        out += poly(g.p, 'url(#mg1)', 'opacity="' + alpha + '" stroke="#7ea81a" stroke-width=".35"');
      });
      return out + '</g>';
    }

    var out = '<svg viewBox="0 3 212 200" width="100%" height="150" aria-hidden="true">' +
      '<defs><linearGradient id="mg1" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="#e6ff86"/><stop offset="1" stop-color="#9ed01c"/></linearGradient></defs>' +
      model(body.anterior, 0) + model(body.posterior, 112) +
      '<text x="50" y="203" text-anchor="middle" font-size="7.4" fill="#7f8f9d">正面</text>' +
      '<text x="162" y="203" text-anchor="middle" font-size="7.4" fill="#7f8f9d">背面</text>' +
      '</svg>';
    return out;
  }

  function renderDayPreview(key) {
    var p = needP(); if (!p) return;
    var day = S.getDay(p.id, key) || S.newDay(key);
    var ex = day.exercises || [];
    var st = C.dayStats(p, day);
    var warm = C.warmupsFor(st);
    var lib = (window.FIT_LIB && window.FIT_LIB.info) || {};
    var html = '<div class="page"><div class="row" style="margin-bottom:12px"><button class="btn icon" data-act="back" style="transform:scaleX(-1)">' + ic('chev', 16) + '</button>' +
      '<div class="grow"><div class="h1" style="font-size:19px">这天练什么</div><p class="sub">' + D.DAY_NAMES[key] + ' · 预算与肌群分布</p></div>' +
      '<button class="btn sm" data-act="open-day" data-key="' + key + '">改计划</button></div>';

    html += '<div class="card ov-card"><div class="row between" style="align-items:flex-start;gap:10px"><div class="grow">' +
      '<div class="ov-title">' + esc(day.title || (D.DAY_NAMES[key] + '训练')) + '</div>' +
      '<div class="tiny dim" style="margin-top:6px">' + st.exCount + ' 个动作 · 约 ' + st.minutes + ' 分钟 · ' + st.sets + ' 组</div>' +
      '<div class="ov-row"><span>' + ic('fire', 13) + ' 约 ' + st.kcal + ' kcal</span>' +
      '<span>' + ic('play', 13) + ' ' + st.exCount + ' 动作</span>' +
      '<span>' + ic('check', 13) + ' 已完成 ' + st.done + ' 次</span></div>' +
      (st.equip.length ? '<div class="tiny dim" style="margin-top:6px">器械：' + esc(st.equip.join(' / ')) + '</div>' : '') +
      '</div><div class="ov-body">' + muscleBodySvg(fineSlugWeights(day)) + '</div></div>' +
      '<div class="ov-ms"><div><div class="ov-ms-h">主要肌群</div><div class="small" style="margin-top:4px">' + (esc(st.primary.join('、')) || '—') + '</div></div>' +
      '<div><div class="ov-ms-h">次要肌群</div><div class="small dim" style="margin-top:4px">' + (esc(st.secondary.join('、')) || '—') + '</div></div></div></div>';

    html += '<div class="section"><div class="section-head"><h2>练前热身</h2><span class="tiny dim">每个 2 组 · 约 5 分钟</span></div><div class="lib-grid warm-grid">' +
      warm.map(function (w) {
        return '<div class="lib-cell"><div class="lib-name">' + esc(w.name) + '</div><div class="lib-meta">' + w.sets + ' 组 · ' + esc(w.part) + ' · ' + esc(w.equip) + '</div></div>';
      }).join('') + '</div></div>';

    var groups = {}, order = [];
    ex.forEach(function (e) {
      var info = lib[e.name] || {};
      var part = C.coarseMuscle((info.m && info.m[0]) || '') || info.cat || '其他';
      if (!groups[part]) { groups[part] = []; order.push(part); }
      groups[part].push({ e: e, info: info });
    });
    html += '<div class="section"><div class="section-head"><h2>训练动作</h2><span class="tiny dim">' + ex.length + ' 个 · ' + st.sets + ' 组</span></div>';
    order.forEach(function (part) {
      html += '<div class="ov-group">' + esc(part) + '</div><div class="lib-grid">' + groups[part].map(function (x) {
        return '<div class="lib-cell" data-act="lib-open" data-n="' + esc(x.e.name) + '"><div class="lib-name">' + esc(x.e.name) + '</div>' +
          '<div class="lib-meta">' + (x.e.sets || 3) + ' 组 · ' + esc(x.e.lo || 8) + '–' + esc(x.e.hi || 12) + esc(x.e.unit || '次') + ' · ' + esc(x.info.e || '徒手') + '</div></div>';
      }).join('') + '</div>';
    });
    if (!ex.length) html += '<div class="empty">这天空着，点右上「改计划」加动作</div>';
    html += '</div>';
    html += '<div class="section"><button class="btn primary block" data-act="start" data-key="' + key + '">' + ic('play', 16) + ' 开始这次训练</button></div>';
    view.innerHTML = html;
    updateTabs();
  }

  /* ---------------- 训练执行 ---------------- */
  function renderSession() {
    var s = S.getActiveSession();
    if (!s) { go('today'); return; }
    var p = S.getProfile(s.profileId);
    var day = S.getDay(p.id, s.dayKey);
    var planNames = ((day && day.exercises) || []).map(function (e) { return e.name; }).join('|');
    var sessNames = (s.entries || []).map(function (e) { return e.name; }).join('|');
    var drifted = planNames !== sessNames;
    var html = '<div class="page"><div class="session-head"><button class="btn icon" data-act="back-today">' + ic('x', 16) + '</button>' +
      '<div class="grow"><div class="h1" style="font-size:19px">' + esc(s.title) + '</div><p class="sub">' + (p ? esc(p.name) : '') + ' · ' + s.date +
      (s.deload ? ' · <span class="pill lime">减载周</span>' : '') + '</p></div>' +
      '<button class="btn sm" data-act="sess-edit">改动作</button>' +
      '<span class="timer" id="elapsed">00:00</span></div>';
    if (drifted) {
      html += '<div class="advice" style="margin:12px 0 0"><div class="row between"><div class="grow"><div class="small"><b>计划改过了，这次训练还是旧动作</b></div>' +
        '<div class="tiny dim" style="margin-top:4px">点右边按计划更新（已经勾完的组会保留）</div></div>' +
        '<button class="btn sm" data-act="sess-sync">同步计划</button></div></div>';
    }

    html += '<div class="card tight" style="margin-top:12px"><div class="row between"><span class="small muted">已完成</span><span class="small" id="sessionProg">' + countDone(s) + ' / ' + countSets(s) + ' 组</span></div>' +
      '<div class="track" style="margin-top:8px"><i id="sessionBar" style="width:' + pct(countDone(s), countSets(s)) + '%"></i></div></div>';

    s.entries.forEach(function (e, ei) {
      var planEx = day && day.exercises[ei];
      var last = lastSessionOf(p, e.name), pr = bestOf(p, e.name);
      var lo = e.lo || (planEx && planEx.lo) || 8, hi = e.hi || (planEx && planEx.hi) || 12;
      var prog = C.progression(p, { name: e.name, lo: lo, hi: hi, unit: e.unit });
      var wRef = (prog && prog.weight) || (last && last.kg) || 0;
      var warm = C.warmupSets(wRef, 'kg');
      html += '<div class="card ex-card"><div class="row between"><div class="grow"><div class="ex-name">' + (ei + 1) + '. ' + esc(e.name) + '</div>' +
        (planEx && planEx.tip ? '<div class="tiny dim" style="margin-top:4px;line-height:1.6">' + esc(planEx.tip) + '</div>' : '') + '</div>' +
        '<button class="btn icon tip-btn" data-act="ai-ex" data-e="' + ei + '" title="问 AI 教练">' + ic('pulse', 16) + '</button>' +
        '<button class="btn icon tip-btn" data-act="ex-tips" data-e="' + ei + '" title="动作要点">' + ic('info', 16) + '</button></div>' +
        '<div class="ex-hist"><span>上次 <b>' + (last ? n1(last.kg) + ' kg' : '—') + '</b></span>' +
        '<span>最好 <b>' + (pr ? n1(pr.kg) + ' kg × ' + pr.reps : '—') + '</b></span>' +
        '<span>估算 1RM <b>' + (pr ? n1(pr.e1rm) : '—') + ' kg</b></span></div>';
      if (prog && prog.weight) {
        var cls = prog.action === 'up' ? 'advice good' : prog.action === 'down' ? 'advice warn' : 'advice';
        html += '<div class="' + cls + '" style="margin-top:10px"><div class="row between" style="align-items:flex-start"><div class="grow">' +
          '<div class="small"><b>今天建议 ' + n1(prog.weight) + ' kg × ' + esc(prog.reps || '') + '</b></div>' +
          '<div class="tiny dim" style="margin-top:4px">' + esc(prog.why) + '</div></div>' +
          '<button class="btn sm" data-act="apply-prog" data-e="' + ei + '" data-w="' + prog.weight + '">套用</button></div></div>';
      } else if (prog && prog.why) {
        html += '<div class="advice" style="margin-top:10px"><div class="tiny dim">' + esc(prog.why) + '</div></div>';
      }
      if (warm.length) {
        html += '<div class="warmup">热身：' + warm.map(function (x) { return n1(x.w) + 'kg×' + x.r; }).join(' · ') + '</div>';
      }
      html += '<div class="set-head"><span>组</span><span>重量 kg</span><span>' + (e.unit === '次' ? '次数' : e.unit) + '</span><span>完成</span></div>';
      e.sets.forEach(function (st, si) {
        html += '<div class="set-row"><span class="sn">' + (si + 1) + '</span>' +
          '<input class="input" type="number" inputmode="decimal" step="0.5" data-act="set-w" data-e="' + ei + '" data-s="' + si + '" value="' + (st.w || '') + '" placeholder="' + (last && last.kg ? n1(last.kg) : '0') + '">' +
          '<input class="input" type="number" inputmode="numeric" data-act="set-r" data-e="' + ei + '" data-s="' + si + '" value="' + st.r + '">' +
          '<button class="set-done' + (st.done ? ' on' : '') + '" data-act="set-done" data-e="' + ei + '" data-s="' + si + '">' + ic('check', 15) + '</button></div>';
      });
      html += '</div>';
    });

    html += '<div class="section"><button class="btn primary block" data-act="finish">完成训练</button>' +
      '<button class="btn ghost block" style="margin-top:10px" data-act="discard">放弃这次</button></div>';
    html += '<div style="height:24px"></div></div>';
    view.innerHTML = html;
    startElapsed(s.startedAt);
  }

  function startElapsed(startedAt) {
    stopElapsed();
    var el = document.getElementById('elapsed');
    function tick() {
      if (!document.getElementById('elapsed')) { stopElapsed(); return; }
      var sec = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
      var m = Math.floor(sec / 60), s2 = sec % 60;
      if (el) el.textContent = (m < 10 ? '0' : '') + m + ':' + (s2 < 10 ? '0' : '') + s2;
    }
    tick();
    elapsedTimer = setInterval(tick, 1000);
  }
  function stopElapsed() { if (elapsedTimer) { clearInterval(elapsedTimer); elapsedTimer = null; } }

  // 休息计时：存绝对结束时间，切后台 / 锁屏回来也不会“停”
  var restState = null, restTimer = null;

  function restRemain() {
    if (!restState) return 0;
    return Math.max(0, Math.round((restState.endAt - Date.now()) / 1000));
  }
  function startRest(sec) {
    if (!sec) return;
    stopRest();
    restState = { endAt: Date.now() + sec * 1000, total: sec, fired: false };
    try { sessionStorage.setItem('fitplan.rest', JSON.stringify(restState)); } catch (e) {}
    var el = document.getElementById('rest');
    if (!el) {
      el = document.createElement('div');
      el.id = 'rest'; el.className = 'rest-timer';
      el.innerHTML = '<span class="small muted">休息</span><b id="restNum">' + sec + 's</b><button class="btn icon" data-act="stop-rest">' + ic('x', 14) + '</button>';
      document.body.appendChild(el);
    }
    N.schedule('rest', restState.endAt, '休息结束', '该做下一组了');
    restTimer = setInterval(tickRest, 500);
    tickRest();
  }

  function tickRest() {
    if (!restState) return;
    var left = restRemain();
    if (left <= 0 && !restState.fired) {
      restState.fired = true;
      var el = document.getElementById('rest');
      if (el) el.remove();
      clearInterval(restTimer); restTimer = null;
      try { sessionStorage.removeItem('fitplan.rest'); } catch (e) {}
      N.cancel('rest');
      beep();
      toast('休息结束，下一组');
      return;
    }
    if (left > 0) {
      var n = document.getElementById('restNum');
      if (n) n.textContent = left + 's';
    }
  }

  // 页面重新可见 / 回到前台：按绝对时间补算，后台期间到点也要提示
  function resumeRest() {
    if (!restState) return;
    if (restRemain() <= 0) { tickRest(); return; }
    if (!restTimer) { restTimer = setInterval(tickRest, 500); }
    tickRest();
  }

  function stopRest() {
    if (restTimer) { clearInterval(restTimer); restTimer = null; }
    restState = null;
    try { sessionStorage.removeItem('fitplan.rest'); } catch (e) {}
    N.cancel('rest');
    var el = document.getElementById('rest'); if (el) el.remove();
  }
  function beep() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      var ctx = new AC(), o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = 880; g.gain.value = 0.05;
      o.connect(g); g.connect(ctx.destination); o.start();
      setTimeout(function () { o.stop(); ctx.close(); }, 180);
    } catch (e) { /* 静音即可 */ }
  }

  /* ---------------- 记录 ---------------- */
  /* ---------------- 饮食：一周食谱 / 采购 / 替换 / 外食 / 饮水 ---------------- */
  // 现在实际生效的一周菜单（含 AI 菜谱与单点替换），供「一周食谱 / 采购清单 / 排一周预览」共用
  function weekPlans(p, nut) {
    return D.DAY_KEYS.map(function (k) {
      var ov = (p.menuOverrides || {})[k] || {};
      var aiM = (p.menuAI || {})[k] || null;
      return { key: k, plan: C.mealPlan(k, nut.kcal, ov, aiM) };
    });
  }

  function renderNutrition() {
    var p = activeP(), nut = nutriOf(p);
    var tab = ui.nutTab || 'week';
    var tabs = [['week', '一周食谱'], ['diary', '记一餐'], ['shop', '采购清单'], ['swap', '替换表'], ['out', '外食'], ['water', '喝水']];
    var html = '<div class="page"><div class="row between" style="margin-bottom:6px"><div><div class="h1" style="font-size:24px">饮食</div>' +
      '<p class="sub">' + nut.kcal + ' kcal · 蛋白 ' + nut.p + 'g · 按体重自动算</p></div>' +
      '<span class="pill lime">' + Math.round(nut.kcal) + ' 档</span></div>';
    html += '<div class="chips" style="margin:14px 0 4px">' + tabs.map(function (t) {
      return '<button class="chip' + (tab === t[0] ? ' on' : '') + '" data-act="nut-tab" data-v="' + t[0] + '">' + t[1] + '</button>';
    }).join('') + '</div>';

    if (tab === 'week') {
      var todayKey = todayDay().key;
      weekPlans(activeP(), nut).forEach(function (wk) {
        var k = wk.key, plan = wk.plan, tt = C.totals(plan);
        var isAI = !!((activeP().menuAI || {})[k]);
        html += '<div class="card" style="margin-top:12px"><div class="row between"><div class="h2" style="font-size:15px">' + D.DAY_NAMES[k] + (k === todayKey ? ' · 今天' : '') +
          (isAI ? ' <span class="pill lime">AI</span>' : '') + '</div>' +
          '<span class="tiny dim">' + Math.round(tt.kcal) + ' kcal · P' + Math.round(tt.p) + '</span></div>';
        plan.forEach(function (m, i) {
          var rec = REC.forMeal(k, i);
          html += '<div class="rec-line" data-act="meal-sheet" data-key="' + k + '" data-i="' + i + '">' +
            '<div class="grow"><div class="rec-dish">' + esc(rec ? C.dishLabel(rec.dish, m.items) : m.name) + '</div>' +
            '<div class="tiny dim">' + esc(m.name) + ' · ' + m.items.map(function (it) { return it.name + it.grams + 'g'; }).join(' / ') + '</div></div>' +
            '<span class="small mono muted">' + Math.round(m.kcal) + '</span>' + ic('chev', 15) + '</div>';
        });
        html += '</div>';
      });
    } else if (tab === 'shop') {
      var byDay = weekPlans(activeP(), nut);
      var groups = NUT.shoppingListFrom(byDay);
      var hasAI = D.DAY_KEYS.some(function (k) { return !!((activeP().menuAI || {})[k]); });
      html += '<p class="tiny dim" style="margin:12px 0 0">按你现在用的 7 天菜单汇总（' + (hasAI ? '含 AI 菜谱' : '默认菜单') + '），一个人一周的量；两个人吃就翻倍。</p>';
      groups.forEach(function (g) {
        html += '<div class="card" style="margin-top:12px"><div class="h2" style="font-size:15px;margin-bottom:8px">' + g.cat + '</div>';
        g.items.forEach(function (it) {
          html += '<div class="shop-item"><span class="grow">' + esc(it.name) + '</span><span class="mono">' + (it.grams >= 1000 ? n1(it.grams / 1000) + ' kg' : it.grams + ' g') + '</span></div>';
        });
        html += '</div>';
      });
    } else if (tab === 'swap') {
      NUT.SWAPS.forEach(function (s) {
        html += '<div class="card" style="margin-top:12px"><div class="h2" style="font-size:15px">' + s.cat + '</div><p class="tiny dim" style="margin:6px 0 10px">' + s.note + '</p>';
        s.pairs.forEach(function (pr) {
          html += '<div class="swap-row"><b>' + esc(pr[0]) + '</b><span class="muted">换</span><span>' + esc(pr[1]) + '</span></div>';
        });
        html += '</div>';
      });
      html += '<p class="tiny dim" style="margin:14px 2px">原则：先保证蛋白，再调碳水，脂肪最后用油和坚果凑。</p>';
    } else if (tab === 'out') {
      html += '<div class="card" style="margin-top:12px"><p class="tiny dim">外食不用算到克，按“主食减一点、蛋白加一份、酱料少一半”就能压住。</p></div>';
      var eats = window.FIT_EATOUT || [];
      if (eats.length) {
        var brands = [];
        eats.forEach(function (e) { if (brands.indexOf(e.b) < 0) brands.push(e.b); });
        html += '<div class="section-head" style="margin-top:18px"><h2>连锁 / 外卖速查</h2><span class="tiny dim">' + eats.length + ' 项 · 一份估算</span></div>' +
          '<div class="field"><input class="input" id="eatQ" placeholder="搜：麦当劳、拉面、奶茶、麻辣烫…"></div>' +
          '<div class="chips">' + brands.map(function (b) {
            return '<button class="chip" data-act="eat-brand" data-k="' + esc(b) + '">' + esc(b) + '</button>';
          }).join('') + '</div>' +
          '<div class="card tight" style="margin-top:10px" id="eatList">' + eats.map(function (e) {
            return '<div class="item eat-row" data-b="' + esc(e.b) + '" data-s="' + esc((e.b + ' ' + e.n).toLowerCase()) + '">' +
              '<div class="grow"><div class="t">' + esc(e.n) + '</div>' +
              '<div class="s">' + esc(e.b) + ' · ' + e.k + ' kcal · 蛋白 ' + e.p + 'g · 约 ' + e.g + 'g</div>' +
              '<div class="tiny dim" style="margin-top:2px">' + esc(e.t) + '</div></div>' +
              '<button class="btn sm" data-act="eatout-add" data-i="' + eats.indexOf(e) + '">记一餐</button></div>';
          }).join('') + '</div>';
      }
      NUT.OUT.forEach(function (o) {
        html += '<div class="card" style="margin-top:12px"><div class="row between"><div class="h2" style="font-size:15px">' + esc(o.name) + '</div>' +
          '<span class="pill">' + o.kcal[0] + '–' + o.kcal[1] + ' kcal</span></div>' +
          '<div class="tiny dim" style="margin-top:4px">蛋白约 ' + o.p[0] + '–' + o.p[1] + ' g</div>' +
          '<div class="small" style="margin-top:8px;line-height:1.7">' + esc(o.tip) + '</div></div>';
      });
    } else if (tab === 'diary') {
      var dDay = ui.diaryDate || C.todayISO();
      var isToday = dDay === C.todayISO();
      var dfD = (p.diaryFood || {})[dDay] || [];
      var dt = C.diaryTotals(dfD);
      var kp = pct(dt.kcal, nut.kcal);
      html += '<div class="card" style="margin-top:12px"><div class="row between"><span class="small muted">记到哪一天</span>' +
        '<span class="tiny dim">可以补前几天</span></div>' +
        '<div class="row" style="gap:8px;margin-top:8px"><input class="input grow" type="date" id="dDaySel" value="' + dDay + '" max="' + C.todayISO() + '">' +
        '<button class="btn sm" data-act="food-add" data-day="' + dDay + '">补记这天</button></div>' +
        (isToday ? '<p class="tiny dim" style="margin:8px 0 0">今天是 ' + dDay + '</p>'
          : '<p class="tiny dim" style="margin:8px 0 0">正在看 ' + dDay + '（不是今天）· <span class="link" data-act="diary-today">回到今天</span></p>') +
        '</div>';
      html += '<div class="card" style="margin-top:12px"><div class="h2" style="font-size:15px">' + (isToday ? '今天' : dDay) + ' 自填合计</div>' +
        '<div class="macro" style="margin-top:10px"><div class="macro-top"><span>热量</span><span><b>' + Math.round(dt.kcal) + '</b> / ' + Math.round(nut.kcal) + ' kcal</span></div>' +
        '<div class="track"><i style="width:' + kp + '%"></i></div></div>' +
        macroBar('蛋白', dt.p, nut.p, '') +
        macroBar('碳水', dt.c, nut.c, 'blue') +
        macroBar('脂肪', dt.f, nut.f, 'orange') +
        '<p class="tiny dim" style="margin-top:10px">只算手填的；今日页的进度 = 菜单打勾 + 自填，两笔一起算。</p></div>';
      if (dfD.length) {
        html += '<div class="card tight" style="margin-top:12px">' + dfD.map(function (e) { return foodLine(e, dDay); }).join('') + '</div>';
      } else {
        html += '<div class="card" style="margin-top:12px"><p class="small muted" style="margin:0">这一天还没记。点下面「补记这天」填名字和克数，会自动算热量。</p></div>';
      }
      html += '<button class="btn primary block" style="margin-top:14px" data-act="food-add" data-day="' + dDay + '">' + ic('plus', 15) + ' 补记这天</button>';
      var days = Object.keys(p.diaryFood || {}).filter(function (k) { return (p.diaryFood[k] || []).length; }).sort().reverse().slice(0, 10);
      if (days.length) {
        html += '<div class="section-head" style="margin-top:20px"><h2>最近记过的日子</h2><span class="tiny dim">近 10 天</span></div>';
        html += '<div class="card tight">' + days.map(function (k) {
          var t = C.diaryTotals(p.diaryFood[k]);
          return '<div class="item" data-act="diary-go" data-day="' + k + '"><div class="grow"><div class="t">' + k + (k === C.todayISO() ? ' · 今天' : '') + '</div>' +
            '<div class="s">' + (p.diaryFood[k] || []).length + ' 条 · ' + Math.round(t.kcal) + ' kcal · 蛋白 ' + Math.round(t.p) + 'g</div></div>' + ic('chev', 15) + '</div>';
        }).join('') + '</div>';
      }
    } else {
      var train = !!todayDay().day;
      var ml = NUT.waterTarget(p.weightKg, train);
      var cups = Math.round(ml / 250);
      var drank = (p.water && p.water[C.todayISO()]) || 0;
      html += '<div class="card" style="margin-top:12px"><div class="h2" style="font-size:16px">今天目标 ' + ml + ' ml</div>' +
        '<p class="tiny dim" style="margin:6px 0 14px">体重 × 35ml' + (train ? ' + 训练日 500ml' : '') + '，约 ' + cups + ' 杯（250ml/杯）。</p>' +
        '<div class="water-grid">';
      for (var i = 0; i < cups; i++) html += '<button class="water-cup' + (i < drank ? ' on' : '') + '" data-act="water-add" data-v="' + (i + 1) + '">' + ic('check', 14) + '</button>';
      html += '</div><p class="tiny dim" style="margin-top:12px">已喝 ' + (drank * 250) + ' ml · 点格子记录，再点取消</p></div>';
      html += '<div class="card" style="margin-top:12px"><div class="h2" style="font-size:15px">怎么喝</div>' +
        '<p class="small" style="margin-top:8px;line-height:1.8">· 起床先 250ml，训练前 30 分钟 300ml。<br>· 训练中每 15–20 分钟喝 100–200ml。<br>· 尿色淡黄接近透明就够，深黄说明少了。<br>· 别一次灌 1L，分次喝吸收更好。</p></div>';
    }
    html += '<div style="height:32px"></div></div>';
    view.innerHTML = html;
    return html;
  }

  function mealSheet(dayKey, i) {
    var p = activeP(), nut = nutriOf(p);
    var ov = (p.menuOverrides || {})[dayKey] || {};
    var aiMenu = (p.menuAI || {})[dayKey] || null;
    var plan = C.mealPlan(dayKey, nut.kcal, ov, aiMenu)[i];
    var rec = aiMenu ? null : REC.forMeal(dayKey, i);
    if (!plan) return;
    var body = '<div class="rec-head"><div class="tiny dim">' + D.DAY_NAMES[dayKey] + ' · ' + esc(plan.name) + ' · ' + Math.round(plan.kcal) + ' kcal · 蛋白 ' + Math.round(plan.p) + 'g</div>' +
      (rec ? '<h4 style="margin:6px 0 2px">' + esc(C.dishLabel(rec.dish, plan.items)) + '</h4><div class="tiny dim">做 ' + esc(rec.cook) + '</div>' : '') + '</div>';
    body += '<div class="rec-sec"><div class="rec-t">配料（按你现在的设置）</div><div class="rec-ing">' +
      plan.items.map(function (it) { return '<span>' + esc(it.name) + ' <b>' + it.grams + 'g</b>' + (it.swapped ? ' <em class="tiny dim">已换</em>' : '') + '</span>'; }).join('') + '</div></div>';
    if (rec && rec.seasoning && rec.seasoning.length) {
      body += '<div class="rec-sec"><div class="rec-t">调味</div><div class="rec-ing">' +
        rec.seasoning.map(function (s) { return '<span>' + esc(s[0]) + ' <b>' + s[1] + 'g</b></span>'; }).join('') + '</div></div>';
    }
    var steps = (plan.steps && plan.steps.length) ? plan.steps : (rec ? rec.steps : null);
    if (steps) {
      body += '<div class="rec-sec"><div class="rec-t">做法' + (plan.stepsFrom === 'swap' ? '（按你换的食材重写）' : '') + '</div><ol class="rec-steps">' + steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol></div>';
    }
    if (rec && plan.stepsFrom !== 'swap') {
      body += '<div class="rec-sec"><div class="rec-t">火候 / 关键点</div><p class="small">' + esc(rec.heat) + '</p></div>';
      body += '<div class="rec-sec"><div class="rec-t">提前备餐</div><p class="small">' + esc(rec.prep) + '</p></div>';
      if (rec.swap && rec.swap.length) {
        body += '<div class="rec-sec"><div class="rec-t">替换</div><p class="small">' + rec.swap.map(function (s) { return esc(s[0]) + ' → ' + esc(s[1]); }).join('<br>') + '</p></div>';
      }
    }
    if (plan.note) body += '<div class="rec-sec"><div class="rec-t">这餐的作用</div><p class="small">' + esc(plan.note) + '</p></div>';
    var eaten = (((p.diary || {})[C.todayISO()]) || []).indexOf(i) >= 0;
    modal({
      title: '这餐怎么做',
      body: body,
      actions: [
        { label: eaten ? '取消“已吃”' : '标记这餐吃了', cls: eaten ? 'ghost' : 'primary', fn: function () { toggleMeal(dayKey, i); } },
        { label: '关闭', cls: 'ghost' }
      ]
    });
  }

  function exTips(ei) {
    var s = S.getActiveSession();
    if (!s) return;
    var p = S.getProfile(s.profileId), e = s.entries[ei];
    var day = S.getDay(p.id, s.dayKey), planEx = day && day.exercises[ei];
    var last = lastSessionOf(p, e.name), pr = bestOf(p, e.name);
    var body = (window.FIT_POSE ? FIT_POSE.panel(e.name, libInfo(e.name)) : '') +
      '<div class="rec-sec"><div class="rec-t">动作要点</div><p class="small" style="line-height:1.8">' + esc((planEx && planEx.tip) || '慢下放、快发力，全程控制，不借力。') + '</p></div>' +
      '<div class="rec-sec"><div class="rec-t">你的历史</div><p class="small" style="line-height:1.8">上次：' + (last ? n1(last.kg) + ' kg（' + last.date + '）' : '第一次练') + '<br>' +
      '最好：' + (pr ? n1(pr.kg) + ' kg × ' + pr.reps + ' 次' : '—') + '<br>估算 1RM：' + (pr ? n1(pr.e1rm) + ' kg' : '—') + '</p></div>' +
      '<div class="rec-sec"><div class="rec-t">今天怎么定重量</div><p class="small" style="line-height:1.8">上次能做满次数上限 → 加 2.5–5kg；只能做到下限 → 保持；做不满下限 → 减 5kg。<br>每个动作留 1–2 次余力，别每组都力竭。</p></div>';
    modal({ title: e.name, body: body, actions: [{ label: '知道了', cls: 'primary' }] });
  }

  /* ---------------- 身体数据：围度 / 照片 ---------------- */
  function renderBody() {
    var p = activeP();
    var ms = (p.measurements || []).slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    var last = ms[0];
    var html = '<div class="page"><div class="row between" style="margin-bottom:14px"><div><div class="h1" style="font-size:24px">身体数据</div>' +
      '<p class="sub">围度、体脂、照片，一起看变化</p></div><button class="btn sm" data-act="add-measure">' + ic('plus', 14) + ' 记围度</button></div>';
    if (!last) {
      html += '<div class="card empty"><p>还没有围度记录</p><p class="tiny dim">体重不变时，腰围更能说明问题。每 2 周量一次就够。</p></div>';
    } else {
      html += '<div class="card"><div class="row between"><span class="small muted">最近一次</span><span class="tiny dim">' + last.date + '</span></div>' +
        '<div class="stat-grid">' +
        [['腰围', last.waist], ['颈围', last.neck], ['胸围', last.chest], ['臀围', last.hip], ['臂围', last.arm]].map(function (x) {
          return '<div class="stat"><b>' + (x[1] ? n1(x[1]) : '—') + '</b><span>' + x[0] + ' cm</span></div>';
        }).join('') + '</div></div>';
      var chart = CH.line && ms.length >= 2 ? '<div class="card" style="margin-top:12px"><div class="h2" style="font-size:15px;margin-bottom:10px">腰围趋势</div><div id="waistChart"></div></div>' : '';
      html += chart;
    }
    html += '<div class="section"><div class="section-head"><h2>围度记录</h2><span class="tiny dim">共 ' + ms.length + ' 次</span></div>';
    ms.slice(0, 12).forEach(function (m) {
      html += '<div class="card" style="margin-top:10px" data-act="measure-edit" data-id="' + m.id + '"><div class="row between"><span class="small">' + m.date + '</span>' +
        '<span class="tiny dim">腰 ' + (m.waist || '—') + ' · 颈 ' + (m.neck || '—') + ' · 胸 ' + (m.chest || '—') + ' · 臂 ' + (m.arm || '—') + ' ' + ic('edit', 12) + '</span></div>' +
        (m.note ? '<div class="tiny dim" style="margin-top:4px">' + esc(m.note) + '</div>' : '') + '</div>';
    });
    html += '</div>';

    html += '<div class="section"><div class="section-head"><h2>照片对比</h2><span class="link" data-act="photo-add">+ 拍照</span></div>' +
      '<p class="tiny dim" style="margin:0 2px 10px">存在本机、不上传；同样光线、同样姿势，每 2 周一张。</p>' +
      '<div class="photo-grid" id="photoGrid"><div class="tiny dim">加载中…</div></div></div>';
    html += '<div style="height:32px"></div></div>';
    view.innerHTML = html;
    if (ms.length >= 2 && CH.line) {
      var el = document.getElementById('waistChart');
      if (el) CH.line(el, ms.slice().reverse().filter(function (m) { return m.waist; }).map(function (m) { return { date: m.date, kg: m.waist }; }), { height: 120 });
    }
    PH.list(p.id).then(function (arr) { renderPhotos(arr); }).catch(function () { renderPhotos([]); });
  }

  function renderPhotos(arr) {
    var g = document.getElementById('photoGrid');
    if (!g) return;
    if (!arr || !arr.length) {
      g.innerHTML = '<button class="photo-cell add" data-act="photo-add">' + ic('plus', 22) + '<span>拍第一张</span></button>';
      return;
    }
    var html = '';
    if (arr.length >= 2) {
      var a = arr[arr.length - 1], b = arr[0];
      html += '<div class="photo-compare"><div><img src="' + a.dataUrl + '" alt=""><span>' + a.date + '</span></div><div><img src="' + b.dataUrl + '" alt=""><span>' + b.date + '</span></div></div>';
    }
    html += arr.map(function (p) {
      return '<div class="photo-cell"><img src="' + p.dataUrl + '" alt=""><span>' + p.date + ' · ' + esc(p.pose || '') + '</span>' +
        '<button class="photo-del" data-act="photo-del" data-id="' + p.id + '">' + ic('trash', 13) + '</button></div>';
    }).join('');
    html += '<button class="photo-cell add" data-act="photo-add">' + ic('plus', 22) + '<span>再加一张</span></button>';
    g.innerHTML = html;
  }

  function photoAddModal() {
    modal({
      title: '加一张对比照',
      sub: '会压缩到 720px 存在本机，不会上传。',
      body: '<div class="field"><label>日期</label><input class="input" type="date" id="phDate" value="' + C.todayISO() + '"></div>' +
        '<div class="field"><label>姿势</label><div class="seg" id="phPose">' +
        ['正面', '侧面', '背面'].map(function (x, i) { return '<button data-v="' + x + '" class="' + (i === 0 ? 'on' : '') + '">' + x + '</button>'; }).join('') + '</div></div>' +
        '<div class="field"><label>照片</label><input class="input" type="file" accept="image/*" capture="environment" id="phFile"></div>' +
        '<p class="tiny dim">建议：早上、空腹、同一面墙、同一距离。</p>',
      actions: [
        { label: '取消', cls: 'ghost' },
        { label: '保存', cls: 'primary', fn: function (mask) {
          var f = mask.querySelector('#phFile').files[0];
          if (!f) { toast('先选一张照片'); return false; }
          var poseEl = mask.querySelector('#phPose .on');
          var pose = poseEl ? poseEl.getAttribute('data-v') : '正面';
          var date = mask.querySelector('#phDate').value || C.todayISO();
          PH.add(activeP().id, f, { date: date, pose: pose }).then(function () {
            closeModal(); toast('照片已保存到本机'); renderBody();
          }).catch(function (e) { toast('保存失败：' + (e.message || e)); });
        } }
      ]
    });
    var seg = document.getElementById('phPose');
    if (seg) seg.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      [].forEach.call(seg.children, function (x) { x.classList.remove('on'); });
      b.classList.add('on');
    });
  }

  /* ---------------- 动作库 ---------------- */
  function renderLibrary() {
    var p = needP();
    if (!p) return;
    var all = libAll();
    var cats = ['全部'];
    all.forEach(function (x) { if (cats.indexOf(x.cat) < 0) cats.push(x.cat); });
    if (cats.indexOf(ui.libCat) < 0) ui.libCat = '全部';
    var q = String(ui.libQ || '').trim().toLowerCase();
    var list = all.filter(function (x) {
      if (ui.libCat !== '全部' && x.cat !== ui.libCat) return false;
      if (!q) return true;
      var info = libInfo(x.name) || {};
      var hay = (x.name + ' ' + x.cat + ' ' + (info.e || '') + ' ' + (info.m || []).join(' ')).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    var cells = list.map(function (x) {
      var info = libInfo(x.name) || {};
      return '<button class="lib-cell" data-act="lib-open" data-k="' + esc(x.name) + '">' +
        '<b>' + esc(x.name) + '</b>' +
        '<span>' + esc(info.e || x.cat) + (info.lv ? ' · ' + esc(info.lv) : '') + '</span>' +
        '</button>';
    }).join('');
    view.innerHTML =
      '<div class="page-head"><div><div class="h1">动作库</div>' +
      '<div class="sub">' + all.length + ' 个动作 · 点开看要点、常见错误和替代动作</div></div>' +
      '<button class="btn sm" data-act="lib-how">' + ic('info', 14) + ' 怎么用</button></div>' +
      '<div class="field"><input class="input" id="libQ" placeholder="搜动作 / 部位 / 器械，例如：深蹲、背、哑铃" value="' + esc(ui.libQ || '') + '"></div>' +
      '<div class="chips">' + cats.map(function (c) {
        return '<button class="chip' + (c === ui.libCat ? ' on' : '') + '" data-act="lib-cat" data-k="' + esc(c) + '">' + esc(c) + '</button>';
      }).join('') + '</div>' +
      (cells ? '<div class="lib-grid">' + cells + '</div>'
        : '<div class="empty"><b>没找到</b><span>换个词试试，比如「深蹲」「背」「哑铃」</span></div>') +
      '<div class="empty" id="libEmpty" style="display:none"><b>没找到</b><span>换个词试试，比如「深蹲」「背」「哑铃」</span></div>';
  }

  function libDetailModal(name) {
    var p = activeP();
    var info = libInfo(name);
    var cat = '';
    libAll().forEach(function (x) { if (x.name === name) cat = x.cat; });
    if (!info) {
      modal({
        title: name, sub: cat || '动作库',
        body: '<div class="note">这个动作还没有整理要点，先用动作编辑里的提示练。</div>',
        actions: [
          { label: '关闭', cls: 'ghost' },
          { label: '加进计划', cls: 'primary', fn: function () { chooseDayForExercise(name); return false; } }
        ]
      });
      return;
    }
    var sec = function (ttl, rows) {
      if (!rows || !rows.length) return '';
      return '<div class="lib-sec"><div class="lib-sec-t">' + ttl + '</div><ul>' +
        rows.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></div>';
    };
    modal({
      title: name,
      sub: [info.e, info.lv, (info.m || []).join(' / ')].filter(Boolean).join(' · '),
      body: (window.FIT_POSE ? FIT_POSE.panel(name, info) : '') + sec('做对的关键', info.t) + sec('常见错误', info.k) +
        (info.a && info.a.length ? '<div class="lib-sec"><div class="lib-sec-t">换这个也行</div><div class="chips">' +
          info.a.map(function (x) { return '<button class="chip" data-act="lib-open" data-k="' + esc(x) + '">' + esc(x) + '</button>'; }).join('') +
          '</div></div>' : '') +
        (cat ? '<div class="tiny dim" style="margin-top:12px">部位：' + esc(cat) + '</div>' : ''),
      actions: [
        { label: '关闭', cls: 'ghost' },
        { label: '加进计划', cls: 'primary', fn: function () { chooseDayForExercise(name); return false; } }
      ]
    });
  }

  function chooseDayForExercise(name) {
    var p = activeP();
    var pl = S.activePlan(p);
    var days = (pl && pl.days) || [];
    if (!days.length) { toast('这个计划还没有训练日'); return; }
    ui.libPickName = name;
    modal({
      title: '加进哪天',
      sub: '当前计划：' + ((pl && pl.name) || '—') + ' · 加进去后可以在计划页改组数和次数',
      body: '<div class="col">' + days.map(function (d) {
        var k = d.key;
        return '<div class="row"><div><div class="row-t">' + esc(D.DAY_NAMES[k] || k) + ' · ' + esc(d.title || '休息 / 走路') + '</div>' +
          '<div class="tiny dim">' + ((d.exercises || []).length) + ' 个动作</div></div>' +
          '<button class="btn sm" data-act="lib-to-day" data-k="' + esc(k) + '">加</button></div>';
      }).join('') + '</div>',
      actions: [{ label: '关闭', cls: 'ghost' }]
    });
  }

  function addLibExerciseToDay(key) {
    var p = activeP();
    var name = ui.libPickName;
    if (!p || !name) return;
    var d = S.getDay(p.id, key);
    if (!d) { toast('这天不在当前计划里'); return; }
    d.exercises = d.exercises || [];
    d.exercises.push({ name: name, sets: 3, lo: 8, hi: 12, rest: 90, unit: '次', tip: '', alt: '' });
    S.saveDay(p.id, d);
    closeModal();
    toast('已加进「' + (d.title || D.DAY_NAMES[key]) + '」');
    go('plan/day/' + key);
  }

  function prBoard(p) {
    var map = {};
    (p.sessions || []).forEach(function (s) {
      (s.entries || []).forEach(function (e) {
        (e.sets || []).forEach(function (x) {
          if (!x.done || !(x.w > 0) || !(x.r > 0)) return;
          var v = e1rm(x.w, x.r);
          var cur = map[e.name];
          if (!cur || v > cur.e1rm) {
            map[e.name] = { name: e.name, kg: x.w, reps: x.r, date: s.date, e1rm: Math.round(v * 10) / 10 };
          }
        });
      });
    });
    // 旧数据兜底：记录里存的 PR
    Object.keys(p.records || {}).forEach(function (n) {
      var r = p.records[n];
      if (!r || !(r.e1rm > 0)) return;
      if (!map[n] || r.e1rm > map[n].e1rm) map[n] = { name: n, kg: r.kg, reps: r.reps, date: r.date, e1rm: r.e1rm };
    });
    return Object.keys(map).map(function (k) { return map[k]; })
      .sort(function (a, b) { return b.e1rm - a.e1rm; });
  }

  function e1rmHistory(p, name) {
    var byDate = {};
    (p.sessions || []).forEach(function (s) {
      var best = 0;
      (s.entries || []).forEach(function (e) {
        if (e.name !== name) return;
        (e.sets || []).forEach(function (x) {
          if (!x.done || !(x.w > 0) || !(x.r > 0)) return;
          var v = e1rm(x.w, x.r);
          if (v > best) best = v;
        });
      });
      if (best > 0) byDate[s.date] = Math.max(byDate[s.date] || 0, Math.round(best * 10) / 10);
    });
    return Object.keys(byDate).sort().map(function (d) { return { date: d, v: byDate[d] }; });
  }

  function prChartModal(name) {
    var p = activeP();
    var hist = e1rmHistory(p, name);
    modal({
      title: name + ' · 1RM 曲线',
      sub: hist.length ? hist.length + ' 次记录 · 最近 ' + hist[hist.length - 1].v + ' kg' : '还没有记录',
      body: hist.length >= 2 ? '<div id="prChart"></div>' : '<div class="empty"><b>至少两次记录</b><span>这个动作再练一次就会出曲线</span></div>',
      actions: [{ label: '关闭', cls: 'ghost' }]
    });
    if (hist.length >= 2) {
      setTimeout(function () {
        var el = document.getElementById('prChart');
        if (el) CH.line(el, hist.map(function (x) { return { date: x.date, kg: x.v }; }), { height: 200 });
      }, 30);
    }
  }

  function renderRecord() {
    var p = activeP();
    var ws = C.weightStats(p.weights);
    var series = C.weightSeries(p.weights, ui.range);
    var html = '<div class="page"><div class="h1">记录</div><p class="sub">体重、围度、训练量，一起看趋势</p>';

    html += '<div class="section"><div class="row between" style="margin-bottom:10px"><div class="chip-row">' +
      [[30, '30 天'], [90, '90 天'], [180, '半年']].map(function (r) {
        return '<button class="chip' + (ui.range === r[0] ? ' on' : '') + '" data-act="range" data-v="' + r[0] + '">' + r[1] + '</button>';
      }).join('') + '</div></div>' +
      '<div class="card"><div id="weightChart"></div></div></div>';

    html += '<div class="section"><div class="stat-grid">' +
      '<div class="stat"><b>' + (ws ? n1(ws.last.kg) : '—') + '</b><span>当前 kg</span></div>' +
      '<div class="stat"><b>' + (ws ? n1(ws.avg7) : '—') + '</b><span>7 日均值</span></div>' +
      '<div class="stat"><b class="' + (ws && ws.delta < 0 ? 'down' : ws && ws.delta > 0 ? 'up' : '') + '">' + (ws ? (ws.delta > 0 ? '+' : '') + n1(ws.delta) : '—') + '</b><span>累计变化</span></div>' +
      '</div><button class="btn block" style="margin-top:10px" data-act="add-weight">' + ic('plus', 15) + ' 记录体重</button></div>';

    // 体重明细
    var wsList = (p.weights || []).slice().reverse().slice(0, 8);
    html += '<div class="section"><div class="section-head"><h2>体重明细</h2><span class="tiny dim">共 ' + (p.weights || []).length + ' 条</span></div><div class="card tight">';
    if (!wsList.length) html += '<div class="empty">还没有体重记录</div>';
    wsList.forEach(function (w) {
      html += '<div class="item" data-act="weight-edit" data-id="' + w.id + '"><div class="grow"><div class="t">' + n1(w.kg) + ' kg</div><div class="s">' + w.date + (w.note ? ' · ' + esc(w.note) : '') + '</div></div>' +
        '<button class="btn icon" data-act="del-weight" data-id="' + w.id + '">' + ic('trash', 15) + '</button></div>';
    });
    html += '</div></div>';

    // 围度
    var ms = (p.measurements || []).slice().reverse();
    html += '<div class="section"><div class="section-head"><h2>围度 / 照片</h2><span class="link" data-act="go" data-to="body">全部 ›</span></div><div class="card tight">' +
      '<div class="row" style="gap:8px;margin-bottom:4px"><button class="btn sm grow" data-act="add-measure">' + ic('plus', 14) + ' 记围度</button>' +
      '<button class="btn sm grow" data-act="photo-add">' + ic('share', 14) + ' 加照片</button></div>';
    if (!ms.length) html += '<div class="empty">体重不变时，腰围更能说明问题</div>';
    ms.slice(0, 4).forEach(function (m) {
      html += '<div class="item"><div class="grow"><div class="t">腰 ' + (m.waist || '—') + ' · 颈 ' + (m.neck || '—') + ' · 胸 ' + (m.chest || '—') + ' · 臀 ' + (m.hip || '—') + ' · 臂 ' + (m.arm || '—') + ' cm</div><div class="s">' + m.date + '</div></div></div>';
    });
    html += '</div></div>';

    // 身体与生活：体脂 / 睡眠 / 步数
    var fatS = S.dailySeries(p.id, 'fat', 90);
    var sleepS = S.dailySeries(p.id, 'sleep', 7);
    var stepS = S.dailySeries(p.id, 'steps', 7);
    var lastFat = fatS.length ? fatS[fatS.length - 1] : null;
    var avgSleep = sleepS.length ? sleepS.reduce(function (a, b) { return a + b.v; }, 0) / sleepS.length : 0;
    var avgStep = stepS.length ? stepS.reduce(function (a, b) { return a + b.v; }, 0) / stepS.length : 0;
    html += '<div class="section"><div class="section-head"><h2>身体与生活</h2>' +
      '<span class="link" data-act="daily-add">记今天的 ›</span></div>' +
      '<div class="grid3">' +
      '<div class="stat"><b>' + (lastFat ? n1(lastFat.v) + '%' : '—') + '</b><span>体脂率</span></div>' +
      '<div class="stat"><b>' + (avgSleep ? n1(avgSleep) + 'h' : '—') + '</b><span>近 7 天睡眠</span></div>' +
      '<div class="stat"><b>' + (avgStep ? Math.round(avgStep / 100) * 100 : '—') + '</b><span>近 7 天步数</span></div>' +
      '</div>';
    if (fatS.length >= 2) {
      html += '<div class="card tight" style="margin-top:10px"><div class="row between" style="margin-bottom:4px"><span class="small">体脂率趋势</span>' +
        '<span class="tiny dim">' + fatS.length + ' 次 · 近 90 天</span></div><div id="fatChart"></div></div>';
    } else if (fatS.length === 1) {
      html += '<div class="card tight" style="margin-top:10px"><p class="tiny dim">再记一次体脂率就会出趋势线（体重不变时，体脂和腰围更能说明问题）。</p></div>';
    }
    html += '</div>';

    // 训练量（本周 + 近 6 周 + 部位分布）
    var vs = volumeStats(p);
    html += '<div class="section"><div class="section-head"><h2>训练量</h2><span class="tiny dim">按完成的组算</span></div>' +
      '<div class="stat-grid">' +
      '<div class="stat"><b>' + vs.week.sessions + '</b><span>本周训练</span></div>' +
      '<div class="stat"><b>' + vs.week.sets + '</b><span>本周组数</span></div>' +
      '<div class="stat"><b>' + n1(vs.week.ton / 1000) + '</b><span>本周吨位（吨）</span></div>' +
      '</div>' +
      '<div class="card" style="margin-top:10px"><div class="tiny dim" style="margin-bottom:8px">近 6 周训练量（吨）</div><div id="volBars"></div></div>' +
      (vs.cats.length ? '<div class="card tight" style="margin-top:10px"><div class="tiny dim" style="margin:4px 0 8px">本周练了哪些部位</div>' +
        '<div class="chips">' + vs.cats.map(function (c) {
          return '<span class="chip">' + esc(c.cat) + ' ' + c.sets + ' 组</span>';
        }).join('') + '</div></div>' : '') +
      '</div>';

    // 个人纪录
    var prs = prBoard(p);
    html += '<div class="section"><div class="section-head"><h2>个人纪录</h2>' +
      (prs.length ? '<span class="link" data-act="pr-all">全部 ' + prs.length + ' 个 ›</span>' : '') + '</div><div class="card tight">';
    if (!prs.length) {
      html += '<div class="empty">完成训练并填重量，这里会按 1RM 排序出你的最强动作</div>';
    } else {
      prs.slice(0, 6).forEach(function (r) {
        html += '<div class="item" data-act="pr-chart" data-k="' + esc(r.name) + '" style="cursor:pointer">' +
          '<div class="grow"><div class="t">' + esc(r.name) + '</div>' +
          '<div class="s">' + n1(r.kg) + ' kg × ' + r.reps + ' 次 · ' + r.date + '</div></div>' +
          '<span class="pill lime">1RM ' + n1(r.e1rm) + '</span>' + ic('chev', 14) + '</div>';
      });
    }
    html += '</div></div>';

    // 训练
    var ss = (p.sessions || []).slice().reverse();
    html += '<div class="section"><div class="section-head"><h2>训练历史</h2><span class="tiny dim">' + ss.length + ' 次</span></div>' +
      (ss.length ? '<div class="field" style="margin:0 0 10px"><input class="input" id="histQ" placeholder="搜动作 / 课名，例如：卧推" value="' + esc(ui.histQ || '') + '"></div>' : '') +
      '<div class="card tight" id="histList">';
    if (!ss.length) html += '<div class="empty">完成一次训练后会出现在这里</div>';
    ss.slice(0, 30).forEach(function (s) {
      var done = s.entries.reduce(function (a, e) { return a + e.sets.filter(function (x) { return x.done; }).length; }, 0);
      var names = s.entries.map(function (e) { return e.name; }).join(' ');
      html += '<div class="item hist-item" data-mid="' + s.id + '" data-txt="' + esc((s.title + ' ' + names).toLowerCase()) + '">' +
        '<span class="idx lime">' + ic('check', 13) + '</span><div class="grow" data-act="hist-edit" data-id="' + s.id + '">' +
        '<div class="t">' + esc(s.title) + '</div>' +
        '<div class="s">' + s.date + ' · ' + Math.round((s.durationSec || 0) / 60) + ' 分钟 · ' + done + ' 组' + (s.note ? ' · ' + esc(s.note) : '') + '</div>' +
        '<div class="tiny dim" style="margin-top:2px">' + esc(names.slice(0, 48)) + '</div></div>' +
        '<button class="btn icon" data-act="del-session" data-id="' + s.id + '">' + ic('trash', 15) + '</button></div>';
    });
    html += '</div></div><div style="height:30px"></div></div>';
    view.innerHTML = html;
    CH.line(document.getElementById('weightChart'), series, { goal: p.goalWeight, height: 185 });
    var vb = document.getElementById('volBars');
    if (vb) CH.bars(vb, vs.weeks.map(function (w) { return { label: w.label, v: Math.round(w.ton), text: n1(w.ton / 1000) }; }));
    var fc = document.getElementById('fatChart');
    if (fc && fatS.length >= 2) {
      CH.line(fc, fatS.map(function (x) { return { date: x.date, kg: x.v }; }), { height: 150 });
    }
    var hq = document.getElementById('histQ');
    if (hq) {
      hq.addEventListener('input', function () {
        ui.histQ = hq.value;
        var q = hq.value.trim().toLowerCase();
        [].slice.call(document.querySelectorAll('.hist-item')).forEach(function (el) {
          var hit = !q || (el.getAttribute('data-txt') || '').indexOf(q) >= 0;
          el.style.display = hit ? '' : 'none';
        });
      });
    }
  }

  function catOfEx(name) {
    var out = '其他';
    libAll().forEach(function (x) { if (x.name === name) out = x.cat; });
    return out;
  }

  function weekStart(dateStr) {
    var d = C.parseDate(dateStr);
    if (!d) return '';
    var dow = (d.getDay() + 6) % 7; // 周一 = 0
    d.setDate(d.getDate() - dow);
    return C.iso(d);
  }

  function sessionTonnage(s) {
    var ton = 0, sets = 0;
    (s.entries || []).forEach(function (e) {
      (e.sets || []).forEach(function (x) {
        if (!x.done) return;
        sets++;
        if (x.w > 0 && x.r > 0) ton += x.w * x.r;
      });
    });
    return { ton: ton, sets: sets };
  }

  function volumeStats(p) {
    var ss = p.sessions || [];
    var monday = weekStart(C.todayISO());
    var week = { sessions: 0, sets: 0, ton: 0 };
    var catMap = {};
    ss.forEach(function (s) {
      var t = sessionTonnage(s);
      if (weekStart(s.date) === monday) {
        week.sessions++;
        week.sets += t.sets;
        week.ton += t.ton;
        (s.entries || []).forEach(function (e) {
          var done = (e.sets || []).filter(function (x) { return x.done; }).length;
          if (!done) return;
          var c = catOfEx(e.name);
          catMap[c] = (catMap[c] || 0) + done;
        });
      }
    });
    var weeks = [];
    for (var i = 5; i >= 0; i--) {
      var d = C.parseDate(monday);
      d.setDate(d.getDate() - i * 7);
      var start = C.iso(d), end = C.iso(new Date(d.getTime() + 6 * 864e5));
      var ton = 0;
      ss.forEach(function (s) { if (weekStart(s.date) === start) ton += sessionTonnage(s).ton; });
      weeks.push({ label: (start.slice(5).replace('-', '/')), ton: ton, end: end });
    }
    var cats = Object.keys(catMap).map(function (k) { return { cat: k, sets: catMap[k] }; })
      .sort(function (a, b) { return b.sets - a.sets; });
    return { week: week, weeks: weeks, cats: cats };
  }

  /* ---------------- 我的 ---------------- */
  function renderMe() {
    var p = activeP();
    var nut = nutriOf(p);
    var t = C.targets(p);
    var u = A.current() || { displayName: '未登录', username: '' };
    var html = '<div class="page"><div class="h1">我的</div><p class="sub">账号、档案、目标、数据备份</p>';

    html += '<div class="section"><div class="card"><div class="row"><div class="profile-chip" style="pointer-events:none"><span class="avatar" style="width:38px;height:38px;font-size:15px">' + esc((u.displayName || u.username || '我').slice(0, 1)) + '</span>' +
      '<span style="font-size:15px;font-weight:700">' + esc(u.displayName || u.username) + '</span></div><div class="grow"></div>' +
      '<span class="pill">本机账号</span></div>' +
      '<div class="tiny dim" style="margin-top:8px">@' + esc(u.username) + ' · 数据只存在这台设备</div>' +
      '<div class="row" style="margin-top:12px;gap:8px"><button class="btn sm grow" data-act="switch-user">切换账号</button>' +
      '<button class="btn sm grow" data-act="change-pass">改密码</button>' +
      '<button class="btn sm grow" data-act="logout">退出</button></div></div></div>';

    html += '<div class="section"><div class="card"><div class="row"><div class="profile-chip" style="pointer-events:none"><span class="avatar" style="width:38px;height:38px;font-size:15px">' + esc(p.name.slice(0, 1)) + '</span>' +
      '<span style="font-size:15px;font-weight:700">' + esc(p.name) + '</span></div><div class="grow"></div>' +
      '<button class="btn sm" data-act="edit-profile">编辑</button></div>' +
      '<div class="hr"></div><div class="grid-3"><div class="stat"><b>' + p.age + '</b><span>岁</span></div><div class="stat"><b>' + p.heightCm + '</b><span>cm</span></div><div class="stat"><b>' + n1(p.weightKg) + '</b><span>kg</span></div></div>' +
      '<div class="tiny dim" style="margin-top:10px">目标：' + C.goalMeta(p.goal).label + ' · 目标体重 ' + (p.goalWeight || '—') + ' kg · 活动系数 ' + p.activityFactor + '</div></div></div>';

    html += '<div class="section"><div class="section-head"><h2>热量与营养</h2><span class="link" data-act="recalc">重新计算</span></div><div class="card tight">' +
      '<div class="row between"><span class="small muted">基础代谢 BMR</span><b class="mono">' + t.bmr + ' kcal</b></div>' +
      '<div class="row between" style="margin-top:8px"><span class="small muted">每日消耗 TDEE</span><b class="mono">' + t.tdee + ' kcal</b></div>' +
      '<div class="row between" style="margin-top:8px"><span class="small muted">目标热量</span><b class="mono" style="color:var(--lime)">' + nut.kcal + ' kcal</b></div>' +
      '<div class="hr"></div><div class="row between tiny"><span class="muted">蛋白</span><span class="mono">' + nut.p + ' g</span><span class="muted">碳水</span><span class="mono">' + nut.c + ' g</span><span class="muted">脂肪</span><span class="mono">' + nut.f + ' g</span></div>' +
      '<div class="tiny dim" style="margin-top:10px">' + (nut.manual ? '当前为手动设定' : '按体重自动推算，体重变化 ≥2.5kg 会提示换档') + '</div>' +
      '<button class="btn block" style="margin-top:12px" data-act="manual-nutrition">手动设定营养目标</button></div></div>';

    html += '<div class="section"><div class="section-head"><h2>六档参考</h2><span class="tiny dim">选中高亮</span></div><div class="card tight"><table class="tier-table">' +
      '<tr><th>档位</th><th>热量</th><th>蛋白</th><th>碳水</th><th>脂肪</th></tr>' +
      D.TIERS.map(function (x) {
        return '<tr' + (x.kcal === nut.kcal ? ' class="on"' : '') + '><td>' + x.kcal + '</td><td>' + x.kcal + '</td><td>' + x.p + '</td><td>' + x.c + '</td><td>' + x.f + '</td></tr>';
      }).join('') + '</table><div class="tiny dim" style="margin-top:8px">单位：kcal / 克。四组数字按 4/4/9 自洽，可直接照着吃。</div></div></div>';

    // 忌口：影响菜单替换与采购
    var dietEx = (p.diet && p.diet.exclude) || [];
    html += '<div class="section"><div class="section-head"><h2>不吃什么</h2><span class="tiny dim">选中的会从菜单替换里排除</span></div><div class="card tight">' +
      '<div class="chip-row">' + D.DIET_TAGS.map(function (t) {
        return '<button class="chip' + (dietEx.indexOf(t.key) >= 0 ? ' on' : '') + '" data-act="diet-tag" data-k="' + t.key + '">' + esc(t.label) + '</button>';
      }).join('') + '</div>' +
      '<div class="tiny dim" style="margin-top:10px;line-height:1.7">在今日菜单点任意食物就能换成同类别的其他食物，被忌口的不会出现在候选里。</div></div></div>';

    html += '<div class="section"><div class="section-head"><h2>档案</h2><span class="link" data-act="add-profile">+ 新建档案</span></div><div class="card tight">';
    if (!S.db().profiles.length) {
      html += '<p class="small muted" style="margin:0;padding:8px 0">还没有档案。点右上角新建，或者用「开始」页的预设。</p>';
    }
    S.db().profiles.forEach(function (pr) {
      html += '<div class="item"><span class="idx' + (pr.id === p.id ? ' lime' : '') + '">' + esc(pr.name.slice(0, 1)) + '</span><div class="grow"><div class="t">' + esc(pr.name) + '</div>' +
        '<div class="s">' + C.goalMeta(pr.goal).label + ' · ' + n1(pr.weightKg) + ' kg</div></div>' +
        (pr.id === p.id ? '<span class="pill lime">当前</span>' : '<button class="btn sm" data-act="switch-to" data-id="' + pr.id + '">切换</button>') +
        '<button class="btn icon" data-act="del-profile" data-id="' + pr.id + '">' + ic('trash', 14) + '</button></div>';
    });
    html += '</div></div>';

    // AI 教练（可选，本地填 Key）
    var ai = (typeof FITAI !== 'undefined') ? FITAI.state() : { mode: 'off', model: '', hasKey: false, baseUrl: '' };
    var V = (typeof FITVision !== 'undefined') ? FITVision.state() : { model: '', baseUrl: '', ownKey: false };
    if (ui.aiOpen === undefined) ui.aiOpen = ai.mode !== 'off';
    var aiOpen = !!ui.aiOpen;
    var aiBadge = ai.mode === 'off' ? '未开启' : ai.mode === 'demo' ? '演示模式' : (ai.hasKey ? '已连接' : '待填 Key');
    var aiSummary = ai.mode === 'off' ? '关闭中 · 只用本地规则' :
      ai.mode === 'demo' ? '演示模式 · 示例回复，不联网' :
        '自己填 Key · ' + (ai.model || 'deepseek-chat');
    var chatMsgs = (ui.chat || []);
    var chatShow = aiOpen ? chatMsgs : chatMsgs.slice(-2);
    var aiChatHtml = '<div class="chat" id="aiChat">' + chatShow.map(function (m) {
      return '<div class="msg ' + (m.me ? 'me' : 'ai') + '">' + esc(m.text) + '</div>';
    }).join('') + '</div>' +
      '<div class="row" style="gap:8px"><input class="input grow" id="aiQ" placeholder="问一句，比如：最近老是练不动怎么办"><button class="btn" data-act="ai-ask">发送</button></div>';
    html += '<div class="section"><div class="section-head"><h2>AI 教练</h2><span class="link" data-act="ai-toggle">' + (aiOpen ? '收起' : '展开') + '</span></div><div class="card tight">' +
      '<div class="row between' + (aiOpen ? ' ai-head-open' : '') + '"><span class="small">' + esc(aiSummary) + '</span><span class="pill ' + (ai.mode === 'off' ? '' : 'lime') + '">' + aiBadge + '</span></div>' +
      (aiOpen ?
        '<div class="field" style="margin-top:12px"><label>接入方式（选完自动保存）</label><select class="input" id="aiMode">' +
        [['off', '关闭（只用内置规则建议）'], ['byok', '我自己填 API Key'], ['demo', '演示模式（不联网，示例回复）']].map(function (x) {
          return '<option value="' + x[0] + '"' + (ai.mode === x[0] ? ' selected' : '') + '>' + x[1] + '</option>';
        }).join('') + '</select></div>' +
        (ai.mode === 'byok' ?
          '<div class="field"><label>模型</label><select class="input" id="aiModel">' + aiModelOptions(ai.model) + '</select>' +
          '<div class="tiny dim" style="margin-top:6px">deepseek-chat：快、便宜（当前指向 flash 版）；deepseek-v4-pro：更强，会先思考 30–60 秒。</div></div>' +
          '<div class="field"><label>API Key</label><input class="input" id="aiKey" type="password" value="' + esc(ai.key || '') + '" placeholder="sk-..."><div class="tiny dim" style="margin-top:6px">只存在这台设备；不会跟着备份发给别人。改完自动保存。</div></div>' +
          '<div class="field"><label>接口地址（一般不用改）</label><input class="input" id="aiBase" value="' + esc(ai.baseUrl || 'https://api.deepseek.com') + '" placeholder="https://api.deepseek.com"></div>' +
          '<div class="field" style="margin-top:14px;border-top:1px dashed var(--line);padding-top:12px"><label>拍照识别 · 视觉模型</label>' +
          '<input class="input" id="vModel" value="' + esc(V.own || '') + '" placeholder="DeepSeek 填 deepseek-flash">' +
          '<div class="tiny dim" style="margin-top:6px">留空＝用 <b>deepseek-flash</b>（DeepSeek 官方识图模型，一张图最多算 384 tokens）。换别家多模态模型时才需要改这里和下面的地址。</div>' +
          '<div class="grid2" style="margin-top:8px"><input class="input" id="vBase" value="' + esc((V.baseUrl && V.baseUrl !== ai.baseUrl) ? V.baseUrl : '') + '" placeholder="接口地址（可空＝同上）">' +
          '<input class="input" id="vKey" type="password" value="" placeholder="' + (V.ownKey ? '已保存（留空不改）' : 'Key（可空＝同上）') + '"></div>' +
          '<button class="btn sm ghost" data-act="vision-save" style="margin-top:8px">保存视觉设置</button>' +
          '<div class="tiny dim" id="vMsg" style="margin-top:8px">' + (V.ready ? '当前：' + esc(V.model) + (V.own ? '' : '（默认）') : '还没填 Key，拍照识别用不了') + '</div></div>' : '') +
        '<div class="row" style="gap:8px;margin-top:10px">' +
        (ai.mode === 'byok' ? '<button class="btn grow" data-act="ai-test">测试连接</button>' : '<button class="btn grow" data-act="ai-test">试一下</button>') +
        '<button class="btn sm ghost" data-act="ai-review">本周复盘</button></div>' +
        '<div class="tiny dim" id="aiMsg" style="margin-top:10px;line-height:1.8">AI 只负责解释和建议：数据计算仍由本地规则引擎完成，AI 给的动作/热量不会直接改你的计划，需要你自己点确认。' + (ai.mode === 'off' ? '想用 AI 建议，先选「我自己填 API Key」。' : ai.mode === 'demo' ? '现在是演示模式：回复是固定示例，不会真的调用你的 Key。' : '') + '</div>'
        : '<div class="tiny dim" style="margin-top:8px">' + (ai.mode === 'off' ? '想让 AI 帮你看数据、排计划？点右上角「展开」选接入方式。' : '点右上角「展开」可换模型或改 Key；问一句直接发就行。') + '</div>') +
      (ai.mode === 'off' ? '' :
        '<div class="hr"></div>' +
        (aiOpen ? '<div class="chip-row" style="margin-bottom:10px">' +
          ['这周为啥不掉秤', '今天还差多少蛋白', '组间休息多久合适', '想吃火锅怎么安排'].map(function (q) {
            return '<button class="chip" data-act="ai-quick" data-q="' + esc(q) + '">' + esc(q) + '</button>';
          }).join('') + '</div>' : '') +
        aiChatHtml) +
      (aiOpen ? '' : '<div class="row" style="gap:8px;margin-top:10px"><button class="btn grow ghost" data-act="ai-review">本周复盘</button></div>') +
      '</div></div>';

    html += '<div class="section"><div class="section-head"><h2>更多</h2></div><div class="card tight">' +
      '<div class="item" data-act="go" data-to="plan"><span class="idx lime">' + ic('cal', 14) + '</span><div class="grow"><div class="t">训练计划</div><div class="s">新建 / 复制 / 导入计划，改每天的动作</div></div>' + ic('chev', 14) + '</div>' +
      '<div class="item" data-act="go" data-to="library"><span class="idx lime">' + ic('play', 14) + '</span><div class="grow"><div class="t">动作库</div><div class="s">' + libAll().length + ' 个动作：要点、常见错误、替代动作</div></div>' + ic('chev', 14) + '</div>' +
      '<div class="item" data-act="go" data-to="nutrition"><span class="idx lime">' + ic('fire', 14) + '</span><div class="grow"><div class="t">一周食谱与做法</div><div class="s">28 餐怎么做、采购清单、替换表、外食</div></div>' + ic('chev', 14) + '</div>' +
      '<div class="item" data-act="go" data-to="body"><span class="idx lime">' + ic('chart', 14) + '</span><div class="grow"><div class="t">身体数据</div><div class="s">围度曲线、照片对比</div></div>' + ic('chev', 14) + '</div>' +
      '</div></div>';

    html += '<div class="section"><div class="section-head"><h2>进阶</h2></div><div class="card tight">' +
      '<div class="item" data-act="voice-toggle"><span class="idx lime">' + ic('pulse', 14) + '</span><div class="grow"><div class="t">语音报组</div>' +
      '<div class="s">勾完一组念出重量、次数和进度</div></div><span class="pill' + (S.getPref(p.id, 'voice', true) ? ' lime' : ' grey') + '">' +
      (S.getPref(p.id, 'voice', true) ? '已开' : '已关') + '</span></div>' +
      '<div class="item" data-act="ics-export"><span class="idx lime">' + ic('cal', 14) + '</span><div class="grow"><div class="t">导出训练日历</div>' +
      '<div class="s">.ics 文件，手机日历 / 系统日历都能导入，提前 30 分钟提醒</div></div>' + ic('chev', 14) + '</div>' +
      '<div class="item" data-act="weekly-share"><span class="idx lime">' + ic('share', 14) + '</span><div class="grow"><div class="t">生成周报图片</div>' +
      '<div class="s">本周次数 / 组数 / 吨位 / 体重 / 最强动作，可发群里</div></div>' + ic('chev', 14) + '</div>' +
      '<div class="item" data-act="carb-toggle"><span class="idx lime">' + ic('fire', 14) + '</span><div class="grow"><div class="t">训练日 / 休息日碳水分开</div>' +
      '<div class="s">训练日 +50g 碳水、休息日 −50g，热量跟着变</div></div><span class="pill' + (S.getPref(p.id, 'carbCycle', false) ? ' lime' : ' grey') + '">' +
      (S.getPref(p.id, 'carbCycle', false) ? '已开' : '已关') + '</span></div>' +
      '<div class="item" data-act="theme-toggle"><span class="idx lime">' + ic('eye', 14) + '</span><div class="grow"><div class="t">浅色模式</div>' +
      '<div class="s">白天户外看清一点，晚上建议还用深色</div></div><span class="pill' + (currentTheme() === 'light' ? ' lime' : ' grey') + '">' +
      (currentTheme() === 'light' ? '浅色' : '深色') + '</span></div>' +
      '</div></div>';

    html += '<div class="section"><div class="section-head"><h2>提醒</h2><span class="link" data-act="reminders">设置</span></div><div class="card tight">' +
      '<div class="item" data-act="reminders"><span class="idx lime">' + ic('timer', 15) + '</span><div class="grow"><div class="t">训练 / 喝水 / 每周复盘</div><div class="s">按你的作息改时间，随时可关</div><div class="tiny dim">网页版只在页面开着时提醒；装安卓 App 才会走系统通知。</div></div>' + ic('chev', 14) + '</div>' +
      '</div></div>';

    html += '<div class="section"><div class="section-head"><h2>数据</h2></div><div class="card tight">' +
      '<div class="item" data-act="export"><span class="idx lime">' + ic('share', 14) + '</span><div class="grow"><div class="t">导出备份（JSON）</div><div class="s">含账号和全部数据 · 换手机 / 换电脑 / 防丢失</div><div class="tiny dim">文件里有你账号的密码校验值（不是明文），别发给别人；要分享请让对方自己导出。</div></div>' + ic('chev', 14) + '</div>' +
      '<div class="item" data-act="export-csv"><span class="idx">' + ic('chart', 14) + '</span><div class="grow"><div class="t">导出体重 CSV</div><div class="s">给 Excel / 医生看</div></div>' + ic('chev', 14) + '</div>' +
      '<div class="item" data-act="import"><span class="idx">' + ic('share', 14) + '</span><div class="grow"><div class="t">导入备份</div><div class="s">会覆盖当前全部数据</div></div>' + ic('chev', 14) + '</div>' +
      '<div class="item" data-act="reset"><span class="idx">' + ic('trash', 14) + '</span><div class="grow"><div class="t" style="color:var(--red)">清空当前账号数据</div><div class="s">档案清空、计划回到空库，账号保留</div></div></div>' +
      '<div class="item" data-act="del-account"><span class="idx">' + ic('trash', 14) + '</span><div class="grow"><div class="t" style="color:var(--red)">删除这个账号</div><div class="s">账号和它的全部记录一起删除</div></div></div>' +
      '</div></div>';

    html += '<div class="section"><div class="section-head"><h2>软件更新</h2><span class="tiny dim">' +
      (FITUpdate.native() ? '安卓版可免安装更新' : '网页 / 桌面版随文件更新') + '</span></div><div class="card tight">' +
      '<div class="row between"><span class="small muted">当前版本</span><b class="mono">v' + FITUpdate.installed() + '</b></div>' +
      '<div class="field" style="margin-top:12px"><label>更新地址（放了 update.json 的网址）</label>' +
      '<input class="input" id="upUrl" placeholder="https://你的网址/" value="' + esc(FITUpdate.getUrl()) + '"></div>' +
      '<div class="row" style="gap:8px;margin-top:10px"><button class="btn grow" data-act="check-update">检查更新</button>' +
      '<button class="btn sm" data-act="save-update-url">保存地址</button></div>' +
      '<div class="tiny dim" id="upMsg" style="margin-top:10px;line-height:1.8">' +
      (FITUpdate.native()
        ? '填好网址点「检查更新」：手机会自己下载新页面并重启，不用重新装安装包。'
        : '电脑 / 网页版：新版文件放上去后，刷新页面就是新版本。') +
      '</div></div></div>';

    if (!S.hasStorage()) {
      html += '<div class="banner" style="margin-top:14px"><span class="b-ico">' + ic('info', 20) + '</span><div class="grow"><div class="b-t">当前环境无法保存到本地存储</div><div class="b-s">请用 Chrome / Edge 打开；或双击“启动服务.cmd”用本地网址访问。</div></div></div>';
    }

    html += '<div class="section"><div class="card tight"><div class="row between"><span class="small muted">版本</span><span class="tiny dim">v' + FITUpdate.installed() + ' · 本地离线</span></div>' +
      '<div class="hr"></div><div class="tiny dim" style="line-height:1.9">数据只存在这台设备。不是医疗建议，有伤病或慢性病先问医生。青少年减脂请家长一起看 06-安全指南。</div></div></div>';
    html += '<div style="height:26px"></div></div>';
    view.innerHTML = html;
    wireAiCard();
  }

  /* ---------------- 账号弹层 ---------------- */
  function switchUserModal() {
    var cur = A.current();
    modal({
      title: '切换账号', sub: '同一台设备可以有多个人，各自数据互不相通',
      body: '<div class="list">' + A.list().map(function (u) {
        return '<div class="item" data-act="to-user" data-id="' + u.id + '"><span class="idx' + (cur && u.id === cur.id ? ' lime' : '') + '">' + esc((u.displayName || u.username).slice(0, 1)) + '</span>' +
          '<div class="grow"><div class="t">' + esc(u.displayName || u.username) + '</div><div class="s">@' + esc(u.username) + (cur && u.id === cur.id ? ' · 当前登录' : '') + '</div></div>' +
          (cur && u.id === cur.id ? '<span class="pill lime">当前</span>' : ic('chev', 14)) + '</div>';
      }).join('') + '</div>' +
        '<div class="tiny dim" style="margin-top:12px;line-height:1.7">换人使用需要重新输入对方密码；忘记密码只能删账号（数据会丢），删之前先导出。</div>',
      actions: [{ label: '关闭', cls: 'ghost' }]
    });
  }

  function changePassModal() {
    modal({
      title: '修改密码', sub: '只影响本机这个账号',
      body: '<div class="field"><label>旧密码</label><input class="input" id="cpOld" type="password"></div>' +
        '<div class="field"><label>新密码</label><input class="input" id="cpNew" type="password" placeholder="至少 6 位"></div>' +
        '<div class="field"><label>再输一次</label><input class="input" id="cpNew2" type="password"></div>',
      actions: [{ label: '取消', cls: 'ghost' }, {
        label: '保存', cls: 'primary', fn: function (m) {
          var n1v = m.querySelector('#cpNew').value;
          if (n1v !== m.querySelector('#cpNew2').value) { toast('两次新密码不一样'); return false; }
          A.changePassword(m.querySelector('#cpOld').value, n1v).then(function () { toast('密码已更新'); })
            .catch(function (e) { toast(e.message || '修改失败'); });
        }
      }]
    });
  }

  function remindersModal() {
    var prefs = A.userPrefs().reminders || {};
    var water = prefs.water || { on: true, from: 9, to: 21 };
    var t = (prefs.trainingTime || '18:30');
    var rv = (prefs.reviewTime || '20:00');
    var body = '<div class="rem-row"><div class="grow"><div class="t">训练日提醒</div><div class="s">只在计划里的训练日提醒</div></div>' +
      '<input type="checkbox" id="rmTrain" class="cb"' + (prefs.training === false ? '' : ' checked') + '></div>' +
      '<div class="field"><label>训练提醒时间</label><input class="input" type="time" id="rmTrainTime" value="' + t + '"></div>' +
      '<div class="rem-row" style="border-top:1px solid var(--line)"><div class="grow"><div class="t">喝水提醒</div><div class="s">白天每 2 小时</div></div>' +
      '<input type="checkbox" id="rmWater" class="cb"' + (water.on === false ? '' : ' checked') + '></div>' +
      '<div class="grid-2"><div class="field"><label>从</label><input class="input" type="number" min="6" max="22" id="rmWF" value="' + (water.from || 9) + '"></div>' +
      '<div class="field"><label>到</label><input class="input" type="number" min="6" max="23" id="rmWT" value="' + (water.to || 21) + '"></div></div>' +
      '<div class="rem-row" style="border-top:1px solid var(--line)"><div class="grow"><div class="t">每周复盘</div><div class="s">周日提醒看趋势</div></div>' +
      '<input type="checkbox" id="rmReview" class="cb"' + (prefs.review === false ? '' : ' checked') + '></div>' +
      '<div class="field"><label>复盘时间</label><input class="input" type="time" id="rmReviewTime" value="' + rv + '"></div>' +
      '<div class="tiny dim" style="line-height:1.7">安卓 App 支持锁屏通知；iPhone / 浏览器需要点一下「允许通知」，且在后台时不会响，回到 App 会提示。</div>';
    modal({
      title: '提醒设置', sub: '按你的作息改，随时可关', body: body,
      actions: [{ label: '取消', cls: 'ghost' }, {
        label: '保存', cls: 'primary', fn: function (m) {
          var rem = {
            training: m.querySelector('#rmTrain').checked,
            trainingTime: m.querySelector('#rmTrainTime').value || '18:30',
            water: { on: m.querySelector('#rmWater').checked, from: +m.querySelector('#rmWF').value || 9, to: +m.querySelector('#rmWT').value || 21 },
            review: m.querySelector('#rmReview').checked,
            reviewTime: m.querySelector('#rmReviewTime').value || '20:00'
          };
          A.setUserPrefs({ reminders: rem });
          syncReminders();
          toast('提醒已保存');
        }
      }]
    });
    if (N && N.request) N.request();
  }

  /* ---------------- 体重弹层 ---------------- */
  // 改一条体重：日期 + 数值，可删（可撤销）
  function weightEditModal(rec) {
    var p = activeP();
    modal({
      title: '修改体重',
      sub: '改成正确的数字，保存即覆盖',
      body: '<div class="grid-2"><div class="field"><label>日期</label><input class="input" type="date" id="wDate" value="' + rec.date + '"></div>' +
        '<div class="field"><label>体重（kg）</label><input class="input" type="number" inputmode="decimal" step="0.1" id="wKg" value="' + n1(rec.kg) + '"></div></div>' +
        '<div class="field"><label>备注（可选）</label><input class="input" id="wNote" value="' + esc(rec.note || '') + '" placeholder="例如：昨天吃了火锅"></div>',
      actions: [
        { label: '删除', cls: 'ghost', fn: function () {
          var snap = S.removeWeightSnapshot(p.id, rec.id);
          route();
          if (snap) toast('已删除这条体重', { label: '撤销', fn: function () { S.restoreWeights(p.id, snap.snap, snap.weightKg); renderRecord(); toast('已恢复'); } });
        } },
        { label: '取消', cls: 'ghost' },
        { label: '保存', cls: 'primary', fn: function (m) {
          var kg = parseFloat(m.querySelector('#wKg').value);
          if (!kg || kg < 20 || kg > 400) { toast('体重看起来不对'); return false; }
          S.updateWeight(p.id, rec.id, { date: m.querySelector('#wDate').value, kg: kg });
          toast('已改好 ' + kg + ' kg');
          route();
        } }
      ]
    });
  }

  function weightModal() {
    var p = activeP();
    modal({
      title: '记录体重',
      sub: '建议固定时间：早起、空腹、上完厕所',
      body: '<div class="grid-2"><div class="field"><label>日期</label><input class="input" type="date" id="wDate" value="' + C.todayISO() + '"></div>' +
        '<div class="field"><label>体重（kg）</label><input class="input" type="number" inputmode="decimal" step="0.1" id="wKg" value="' + n1(p.weightKg) + '"></div></div>' +
        '<div class="field"><label>备注（可选）</label><input class="input" id="wNote" placeholder="例如：昨天吃了火锅"></div>',
      actions: [
        { label: '取消', cls: 'ghost' },
        {
          label: '保存', cls: 'primary', fn: function (m) {
            var kg = parseFloat(m.querySelector('#wKg').value);
            if (!kg || kg < 20 || kg > 400) { toast('体重看起来不对'); return false; }
            var r = S.addWeight(p.id, { date: m.querySelector('#wDate').value, kg: kg, note: m.querySelector('#wNote').value.trim() });
            if (r.tierChange) {
              setTimeout(function () {
                confirmModal('该换档了', '体重较上次调整变化 ' + n1(Math.abs(r.tierChange.weight - r.tierChange.baseWeight)) + ' kg。建议把目标热量从 ' + r.tierChange.from + ' 调到 ' + r.tierChange.to + ' kcal？', '自动换档', function () {
                  S.applyNutrition(p.id); toast('已按新体重调整'); route();
                });
              }, 260);
            } else toast('已记录 ' + kg + ' kg');
            route();
          }
        }
      ]
    });
  }

  function icsDownload() {
    var p = activeP();
    var pl = S.activePlan(p);
    if (!pl) { toast('还没有训练计划'); return; }
    var dow = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
    var today = new Date();
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//FitPlan//CN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:健身计划'];
    var n = 0;
    (pl.days || []).forEach(function (d) {
      if (!d.exercises || !d.exercises.length) return;
      var w = dow[d.key];
      if (w === undefined) return;
      var start = new Date(today.getTime());
      start.setDate(today.getDate() + ((w - today.getDay() + 7) % 7));
      var dayStr = C.iso(start);
      // 用 19:00–20:00 的本地时间，闹钟才会落在当天 18:30（全天事件会算到前一天 23:30）
      var ds = C.icsStamp(dayStr, 19, 0);
      var de = C.icsStamp(dayStr, 20, 0);
      n++;
      lines.push('BEGIN:VEVENT');
      lines.push('UID:fitplan-' + pl.id + '-' + d.key + '@local');
      lines.push('DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z');
      lines.push('DTSTART:' + ds);
      lines.push('DTEND:' + de);
      lines.push('SUMMARY:' + C.icsEsc('训练：' + (d.title || d.key)));
      lines.push('RRULE:FREQ=WEEKLY;COUNT=8');
      lines.push('DESCRIPTION:' + C.icsEsc((d.exercises || []).map(function (e) {
        return e.name + ' ' + e.sets + '×' + e.lo + '-' + e.hi;
      }).join('\n')));
      lines.push('BEGIN:VALARM', 'TRIGGER:-PT30M', 'ACTION:DISPLAY', 'DESCRIPTION:该练了', 'END:VALARM');
      lines.push('END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    if (!n) { toast('这套计划还没有训练日'); return; }
    download('健身计划-训练日历.ics', lines.join('\r\n'), 'text/calendar');
    toast('已导出日历文件（' + n + ' 个训练日）');
  }

  function weeklyShare() {
    var p = activeP();
    var vs = volumeStats(p);
    var ws = C.weightStats(p.weights) || C.weightStats(p.weightKg) || { last: { kg: 0 }, count: 0, avg7: 0, delta7: 0, delta: 0, spanDays: 0 };
    var prs = prBoard(p);
    var W = 720, H = 900;
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var g = cv.getContext('2d');
    g.fillStyle = '#070a0e'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#d4ff3f'; g.font = 'bold 40px system-ui, sans-serif';
    g.fillText('本周训练小结', 48, 84);
    g.fillStyle = '#8a97a6'; g.font = '20px system-ui, sans-serif';
    g.fillText(p.name + ' · 目标 ' + (C.goalMeta(p.goal) || {}).name + ' · ' + C.todayISO(), 48, 122);
    var rows = [
      ['本周训练', vs.sessions + ' 次'],
      ['完成组数', vs.sets + ' 组'],
      ['总吨位', n1(vs.ton / 1000) + ' 吨'],
      ['当前体重', n1(p.weightKg) + ' kg'],
      ['7 日平均', n1(ws.avg7) + ' kg'],
      ['累计变化', (ws.diff > 0 ? '+' : '') + n1(ws.diff) + ' kg']
    ];
    rows.forEach(function (r, i) {
      var y = 210 + i * 88;
      g.fillStyle = '#111821'; g.fillRect(40, y - 46, W - 80, 76);
      g.fillStyle = '#8a97a6'; g.font = '22px system-ui, sans-serif';
      g.fillText(r[0], 64, y);
      g.fillStyle = '#f2f6f2'; g.font = 'bold 30px system-ui, sans-serif';
      g.textAlign = 'right'; g.fillText(r[1], W - 64, y + 2); g.textAlign = 'left';
    });
    if (prs.length) {
      g.fillStyle = '#8a97a6'; g.font = '22px system-ui, sans-serif';
      g.fillText('最强动作', 48, 800);
      g.fillStyle = '#d4ff3f'; g.font = 'bold 26px system-ui, sans-serif';
      g.fillText(prs.slice(0, 3).map(function (r) { return r.name + ' ' + n1(r.e1rm); }).join('   '), 48, 846);
    }
    g.fillStyle = '#4a5563'; g.font = '18px system-ui, sans-serif';
    g.fillText('FIT PLAN · 本地版', 48, 878);
    try {
      var url = cv.toDataURL('image/png');
      var a = document.createElement('a');
      a.href = url; a.download = '健身周报-' + C.todayISO() + '.png';
      document.body.appendChild(a); a.click();
      setTimeout(function () { a.remove(); }, 1200);
      toast('周报图片已生成');
    } catch (e) { toast('生成失败，换个浏览器试试'); }
  }

  function dailyModal() {
    var p = activeP();
    var cur = S.getDaily(p.id, C.todayISO());
    var ms = (p.measurements || []).slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    var lastM = ms[0] || {};
    var mask = modal({
      title: '记今天的身体与生活',
      sub: '体脂隔几天记一次就行；睡眠、步数按当天填',
      body: '<div class="grid-2">' +
        '<div class="field"><label>体脂率 %</label><input class="input" type="number" step="0.1" id="dfFat" placeholder="18.5" value="' + (cur.fat || '') + '">' +
        '<button type="button" class="btn sm" style="margin-top:6px;width:100%" data-act="bf-est">没秤？用腰围算</button></div>' +
        '<div class="field"><label>睡眠 小时</label><input class="input" type="number" step="0.5" id="dfSleep" placeholder="7.5" value="' + (cur.sleep || '') + '"></div>' +
        '<div class="field"><label>步数</label><input class="input" type="number" step="100" id="dfSteps" placeholder="8000" value="' + (cur.steps || '') + '"></div>' +
        '<div class="field"><label>心情（可选）</label><input class="input" id="dfMood" placeholder="累 / 正常 / 有劲" value="' + esc(cur.mood || '') + '"></div></div>' +
        '<div id="bfPanel" style="display:none;margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">' +
        '<div class="grid-2">' +
        '<div class="field"><label>腰围 cm</label><input class="input" type="number" step="0.5" id="bfWaist" value="' + (lastM.waist || '') + '" placeholder="肚脐水平"></div>' +
        '<div class="field"><label>颈围 cm</label><input class="input" type="number" step="0.5" id="bfNeck" value="' + (S.getPref(p.id, 'bfNeck', '') || lastM.neck || '') + '" placeholder="喉结下最细处"></div>' +
        (p.sex === 'female' ? '<div class="field"><label>臀围 cm</label><input class="input" type="number" step="0.5" id="bfHip" value="' + (lastM.hip || '') + '"></div>' : '') +
        '</div>' +
        '<div class="row between" style="align-items:center"><span class="small muted">估算 <b id="bfPrev" style="color:var(--lime);font-size:18px">—</b></span>' +
        '<button type="button" class="btn sm" data-act="bf-use">填入上面的体脂率</button></div>' +
        '<p class="tiny dim" style="margin:8px 0 0">美国海军公式，误差约 ±3–4%。看趋势比看绝对值有用；腰围默认取上次「记围度」的值，可改。</p></div>' +
        '<p class="tiny dim">这些只存在这台设备，用来跟体重、训练量一起判断趋势。</p>',
      actions: [
        { label: '取消', cls: 'ghost' },
        {
          label: '保存', cls: 'primary', fn: function (m) {
            var v = function (id) { var e = m.querySelector('#' + id); return e ? e.value : ''; };
            var fat = v('dfFat');
            // 填了腰围/颈围但忘了点「填入」——直接按估算值保存，别让人白填
            if (!fat && v('bfWaist') && v('bfNeck')) {
              var est = C.bodyFatNavy(p, { waist: v('bfWaist'), neck: v('bfNeck'), hip: v('bfHip') });
              if (est.ok) { fat = String(est.pct); S.setPref(p.id, 'bfNeck', v('bfNeck')); }
            }
            if (!fat && !v('dfSleep') && !v('dfSteps') && !v('dfMood')) { toast('填一项再保存'); return false; }
            if (fat) {
              var fn = +fat;
              if (!(fn >= 3 && fn <= 60)) { toast('体脂率填 3–60 之间'); return false; }
            }
            S.setDaily(p.id, C.todayISO(), {
              fat: fat, sleep: v('dfSleep'), steps: v('dfSteps'), mood: v('dfMood')
            });
            toast('已记录');
            renderRecord();
          }
        }
      ]
    });
    var upd = function () {
      var g = function (id) { var e = mask.querySelector('#' + id); return e ? e.value : ''; };
      var r = C.bodyFatNavy(p, { waist: g('bfWaist'), neck: g('bfNeck'), hip: g('bfHip') });
      var out = mask.querySelector('#bfPrev');
      if (out) {
        out.textContent = r.ok ? (r.pct + '%') : '—';
        out.title = r.ok ? '' : r.reason;
      }
      return r;
    };
    [].slice.call(mask.querySelectorAll('#bfWaist,#bfNeck,#bfHip')).forEach(function (i) {
      i.addEventListener('input', upd);
    });
    ui.bfUpd = upd;
    upd();
  }

  // 切换「用腰围算」面板
  function toggleBfPanel() {
    var pnl = document.getElementById('bfPanel');
    if (!pnl) return;
    var show = pnl.style.display === 'none' || !pnl.style.display;
    pnl.style.display = show ? 'block' : 'none';
    if (show) {
      var w = document.getElementById('bfWaist');
      if (w) w.focus();
      if (ui.bfUpd) ui.bfUpd();
    }
  }

  // 把估算结果填进体脂率输入框
  function useBfResult() {
    var p = activeP();
    var g = function (id) { var e = document.getElementById(id); return e ? e.value : ''; };
    var r = C.bodyFatNavy(p, { waist: g('bfWaist'), neck: g('bfNeck'), hip: g('bfHip') });
    if (!r.ok) { toast(r.reason); return; }
    var fat = document.getElementById('dfFat');
    if (fat) { fat.value = r.pct; }
    S.setPref(p.id, 'bfNeck', g('bfNeck'));
    toast('估算 ' + r.pct + '%，已填进体脂率');
  }
  // 套用自动加重建议
  function applyProg(ei, w) {
    var s = S.getActiveSession();
    if (!s) return;
    var ww = +w || 0;
    S.updateSession(function (ses) {
      if (!ses.entries[ei]) return;
      ses.entries[ei].sets.forEach(function (st) { if (ww > 0) st.w = ww; });
    });
    renderSession();
    toast(ww > 0 ? '已套用 ' + n1(ww) + 'kg' : '已套用');
  }

  // 训练中改动作（不跳走、不影响计划）
  function sessEditModal() {
    var s = S.getActiveSession();
    if (!s) return;
    var rows = '';
    s.entries.forEach(function (e, i) {
      rows += '<div class="item"><span class="sn" style="width:22px">' + (i + 1) + '</span><div class="grow"><div class="t">' + esc(e.name) + '</div>' +
        '<div class="s">' + e.sets.length + ' 组 · ' + esc(e.unit || '次') + '</div></div>' +
        '<button class="btn icon" data-act="sess-del" data-e="' + i + '">' + ic('trash', 15) + '</button></div>';
    });
    if (!rows) rows = '<div class="empty">还没有动作</div>';
    var mask = modal({
      title: '改这次训练的动作',
      sub: '只影响这一次，不改你的计划',
      body: rows + '<div class="field" style="margin-top:14px"><label>加一个动作</label>' +
        '<input class="input" id="sessAdd" placeholder="搜动作名，例如：绳索夹胸">' +
        '<div id="sessSug" style="margin-top:8px"></div></div>',
      actions: [{ label: '关闭', cls: 'ghost' }]
    });
    var inp = mask.querySelector('#sessAdd'), sug = mask.querySelector('#sessSug');
    inp.addEventListener('input', function () {
      var q = inp.value.trim();
      if (!q) { sug.innerHTML = ''; return; }
      var hit = libAll().filter(function (x) { return x.name.indexOf(q) >= 0; }).slice(0, 6);
      sug.innerHTML = hit.length
        ? hit.map(function (x) { return '<button class="chip" data-act="sess-add" data-n="' + esc(x.name) + '">' + esc(x.name) + '</button>'; }).join(' ')
        : '<span class="tiny dim">没找到，换个词试试</span>';
    });
  }

  // 编辑历史记录
  function histEditModal(sid) {
    var p = activeP();
    var s = (p.sessions || []).filter(function (x) { return x.id === sid; })[0];
    if (!s) return;
    var body = '';
    s.entries.forEach(function (e, ei) {
      body += '<div style="margin-bottom:14px"><div class="small" style="margin-bottom:6px">' + esc(e.name) +
        ' <span class="tiny dim">' + esc(e.unit || '次') + '</span></div>';
      (e.sets || []).forEach(function (st, si) {
        body += '<div class="set-row"><span class="sn">' + (si + 1) + '</span>' +
          '<input class="input" type="number" inputmode="decimal" step="0.5" id="h-w-' + ei + '-' + si + '" value="' + (st.w || '') + '" placeholder="0">' +
          '<input class="input" type="number" inputmode="numeric" id="h-r-' + ei + '-' + si + '" value="' + (st.r || '') + '">' +
          '<button class="set-done' + (st.done ? ' on' : '') + '" data-act="hist-toggle" data-id="' + sid + '" data-e="' + ei + '" data-s="' + si + '">' + ic('check', 15) + '</button></div>';
      });
      body += '</div>';
    });
    if (!body) body = '<div class="empty">这次没有记录</div>';
    modal({
      title: '编辑这次训练', sub: s.date + ' · ' + esc(s.title), body: body,
      actions: [{ label: '取消', cls: 'ghost' }, {
        label: '保存', cls: 'primary', fn: function (m) {
          var n = 0;
          s.entries.forEach(function (e, ei) {
            (e.sets || []).forEach(function (st, si) {
              var wi = m.querySelector('#h-w-' + ei + '-' + si), ri = m.querySelector('#h-r-' + ei + '-' + si);
              if (!wi && !ri) return;
              S.updateSessionSet(p.id, sid, ei, si, { w: wi ? wi.value : st.w, r: ri ? ri.value : st.r });
              n++;
            });
          });
          toast('已保存 ' + n + ' 组'); renderRecord();
        }
      }]
    });
  }

  function speakSet(s, ei, si, cur) {
    try {
      if (!('speechSynthesis' in window)) return;
      var p = activeP();
      if (!S.getPref(p.id, 'voice', true)) return;
      var e = s.entries[ei];
      var total = (e.sets || []).length;
      var done = (e.sets || []).filter(function (x) { return x.done; }).length;
      var txt = e.name + ' ' + (cur.w > 0 ? n1(cur.w) + '公斤 ' : '') + (cur.r > 0 ? cur.r + '次 ' : '') + '完成，' + done + ' / ' + total;
      if (done >= total) txt = e.name + ' 全部完成';
      var u = new SpeechSynthesisUtterance(txt);
      u.lang = 'zh-CN';
      u.rate = 1.05;
      u.volume = 1;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    } catch (err) {}
  }

  function measureModal(existing) {
    var p = activeP();
    var m0 = existing || {};
    var isEdit = !!(existing && existing.id);
    var val = function (v) { return v ? String(n1(v)) : ''; };
    modal({
      title: isEdit ? '修改围度' : '记录围度',
      sub: isEdit ? '改成正确的数字，保存即覆盖' : '每周一次，空腹、放松状态量',
      body: '<div class="field"><label>日期</label><input class="input" type="date" id="mDate" value="' + (m0.date || C.todayISO()) + '"></div>' +
        '<div class="grid-2"><div class="field"><label>腰围 cm</label><input class="input" type="number" id="mWaist" step="0.5" value="' + val(m0.waist) + '"></div>' +
        '<div class="field"><label>颈围 cm</label><input class="input" type="number" id="mNeck" step="0.5" value="' + val(m0.neck) + '"></div>' +
        '<div class="field"><label>胸围 cm</label><input class="input" type="number" id="mChest" step="0.5" value="' + val(m0.chest) + '"></div>' +
        '<div class="field"><label>臀围 cm</label><input class="input" type="number" id="mHip" step="0.5" value="' + val(m0.hip) + '"></div>' +
        '<div class="field"><label>上臂 cm</label><input class="input" type="number" id="mArm" step="0.5" value="' + val(m0.arm) + '"></div></div>' +
        '<p class="tiny dim">填了腰围和颈围，就能在「记今天的 → 体脂率」旁边用腰围估算体脂。</p>' +
        (isEdit ? '<p class="tiny dim">改不了日期就删了重记，删除还能撤销。</p>' : ''),
      actions: isEdit ? [
        { label: '删除', cls: 'ghost', fn: function () {
          var snap = S.removeMeasurement(p.id, m0.id);
          toast('已删除', { label: '撤销', fn: function () { S.restoreMeasurement(p.id, snap); route(); } });
          route();
        } },
        { label: '取消', cls: 'ghost' },
        { label: '保存', cls: 'primary', fn: function (m) {
          var ok = S.updateMeasurement(p.id, m0.id, {
            date: m.querySelector('#mDate').value,
            waist: m.querySelector('#mWaist').value,
            neck: m.querySelector('#mNeck').value,
            chest: m.querySelector('#mChest').value,
            hip: m.querySelector('#mHip').value,
            arm: m.querySelector('#mArm').value
          });
          toast(ok ? '已改好' : '没找到这条记录');
          route();
        } }
      ] : [
        { label: '取消', cls: 'ghost' },
        {
          label: '保存', cls: 'primary', fn: function (m) {
            S.addMeasurement(p.id, {
              date: m.querySelector('#mDate').value,
              waist: m.querySelector('#mWaist').value,
              neck: m.querySelector('#mNeck').value,
              chest: m.querySelector('#mChest').value,
              hip: m.querySelector('#mHip').value,
              arm: m.querySelector('#mArm').value
            });
            toast('围度已记录'); route();
          }
        }
      ]
    });
  }

  function profileModal(isNew) {
    var p = isNew ? { name: '', sex: 'male', age: 25, heightCm: 175, weightKg: 70, goalWeight: 65, activityFactor: 1.45, goal: 'recomp' } : activeP();
    modal({
      title: isNew ? '新增档案' : '编辑档案',
      sub: isNew ? '给家人也建一个，首页右上角切换' : '改完会重新计算热量',
      body: '<div class="field"><label>名字</label><input class="input" id="pName" value="' + esc(p.name) + '" placeholder="例如：哥哥"></div>' +
        '<div class="grid-2"><div class="field"><label>性别</label><select class="input" id="pSex">' +
        '<option value="male"' + (p.sex === 'male' ? ' selected' : '') + '>男</option><option value="female"' + (p.sex === 'female' ? ' selected' : '') + '>女</option></select></div>' +
        '<div class="field"><label>年龄</label><input class="input" type="number" id="pAge" value="' + p.age + '"></div></div>' +
        '<div class="grid-2"><div class="field"><label>身高 cm</label><input class="input" type="number" id="pHeight" value="' + p.heightCm + '"></div>' +
        '<div class="field"><label>当前体重 kg</label><input class="input" type="number" step="0.1" id="pWeight" value="' + n1(p.weightKg) + '"></div></div>' +
        '<div class="grid-2"><div class="field"><label>目标体重 kg</label><input class="input" type="number" step="0.1" id="pGoalW" value="' + (p.goalWeight || '') + '"></div>' +
        '<div class="field"><label>目标</label><select class="input" id="pGoal">' +
        D.BODY.goals.map(function (g) { return '<option value="' + g.v + '"' + (p.goal === g.v ? ' selected' : '') + '>' + g.label + '</option>'; }).join('') + '</select></div></div>' +
        '<div class="field"><label>日常活动量</label><select class="input" id="pAct">' +
        D.BODY.activity.map(function (a) { return '<option value="' + a.v + '"' + (p.activityFactor === a.v ? ' selected' : '') + '>' + a.label + '</option>'; }).join('') + '</select></div>',
      actions: [
        { label: '取消', cls: 'ghost' },
        {
          label: '保存', cls: 'primary', fn: function (m) {
            var name = m.querySelector('#pName').value.trim();
            if (!name) { toast('名字不能为空'); return false; }
            var patch = {
              name: name, sex: m.querySelector('#pSex').value, age: +m.querySelector('#pAge').value || 25,
              heightCm: +m.querySelector('#pHeight').value || 175,
              weightKg: +m.querySelector('#pWeight').value || 70,
              goalWeight: +m.querySelector('#pGoalW').value || 0,
              activityFactor: +m.querySelector('#pAct').value || 1.45,
              goal: m.querySelector('#pGoal').value
            };
            if (isNew) {
              S.addProfile(patch);
              toast('档案已创建');
            } else {
              S.updateProfile(p.id, patch);
              S.applyNutrition(p.id);
              toast('已保存');
            }
            renderChip(); route();
          }
        }
      ]
    });
  }

  function templateConfirm(tid) {
    var t = D.TEMPLATES[tid];
    var p = activeP();
    if (!p) return;
    var pl = S.activePlan(p);
    if (pl && pl.templateId === tid) { toast('已经在用这个方案'); return; }
    confirmModal('新建「' + t.name + '」计划？', t.desc + ' 会新增一套计划并切换过去，原来的计划保留在计划库里，体重和训练记录不受影响。', '新建并切换', function () {
      S.applyTemplate(p.id, tid);
      toast('已切换到 ' + t.short); route();
    });
  }

  function nutritionModal() {
    var p = activeP();
    var nut = nutriOf(p);
    var sug = C.targetKcal(p);
    var tier = C.nearestTier(sug).tier;
    modal({
      title: '营养目标',
      sub: '自动：按 TDEE × 目标系数取最近档位',
      body: '<div class="card tight" style="box-shadow:none;margin-bottom:14px"><div class="row between"><span class="small muted">建议热量</span><b>' + sug + ' kcal</b></div>' +
        '<div class="row between" style="margin-top:6px"><span class="small muted">最近档位</span><b>' + tier.kcal + ' kcal · P' + tier.p + ' C' + tier.c + ' F' + tier.f + '</b></div></div>' +
        '<div class="grid-2"><div class="field"><label>热量 kcal</label><input class="input" type="number" id="nKcal" value="' + nut.kcal + '"></div>' +
        '<div class="field"><label>蛋白 g</label><input class="input" type="number" id="nP" value="' + nut.p + '"></div>' +
        '<div class="field"><label>碳水 g</label><input class="input" type="number" id="nC" value="' + nut.c + '"></div>' +
        '<div class="field"><label>脂肪 g</label><input class="input" type="number" id="nF" value="' + nut.f + '"></div></div>' +
        '<div class="tiny dim">手填后饮食餐单会按热量等比例缩放，蛋白档位不跟着变。</div>',
      actions: [
        { label: '恢复自动', cls: 'ghost', fn: function () { S.applyNutrition(p.id); toast('已恢复自动'); route(); } },
        {
          label: '保存', cls: 'primary', fn: function (m) {
            S.setNutritionManual(p.id, {
              kcal: m.querySelector('#nKcal').value, protein: m.querySelector('#nP').value,
              carbs: m.querySelector('#nC').value, fat: m.querySelector('#nF').value
            });
            toast('已保存'); route();
          }
        }
      ]
    });
  }

  /* ---------------- 杂项 ---------------- */
  function switchProfileModal() {
    var cur = activeP();
    var body = '<div class="list">' + S.db().profiles.map(function (p) {
      return '<div class="item" data-act="switch-to" data-id="' + p.id + '"><span class="idx' + (p.id === cur.id ? ' lime' : '') + '">' + esc(p.name.slice(0, 1)) + '</span>' +
        '<div class="grow"><div class="t">' + esc(p.name) + '</div><div class="s">' + C.goalMeta(p.goal).label + ' · ' + n1(p.weightKg) + ' kg · ' + esc((S.activePlan(p) || {}).name || '') + '</div></div>' +
        (p.id === cur.id ? '<span class="pill lime">当前</span>' : ic('chev', 14)) + '</div>';
    }).join('') + '</div>';
    modal({
      title: '切换档案',
      sub: '每个档案的训练、体重、饮食互相独立',
      body: body,
      actions: [{ label: '+ 新增档案', cls: 'ghost', fn: function () { setTimeout(function () { profileModal(true); }, 30); } }]
    });
  }

  function quickAddModal() {
    modal({
      title: '快速记录',
      sub: '今天要做什么？',
      body: '<div class="list">' +
        '<div class="item" data-act="add-weight"><span class="idx lime">' + ic('scale', 15) + '</span><div class="grow"><div class="t">记体重</div><div class="s">早起空腹最准</div></div></div>' +
        '<div class="item" data-act="start-today"><span class="idx lime">' + ic('play', 15) + '</span><div class="grow"><div class="t">开始今天的训练</div><div class="s">按计划直接开练</div></div></div>' +
        '<div class="item" data-act="add-measure"><span class="idx">' + ic('chart', 15) + '</span><div class="grow"><div class="t">量围度</div><div class="s">腰围比体重更诚实</div></div></div>' +
        '<div class="item" data-act="add-profile"><span class="idx">' + ic('user', 15) + '</span><div class="grow"><div class="t">新增档案</div><div class="s">给家人建一个</div></div></div>' +
        '</div>'
    });
  }

  function download(filename, content, mime) {
    var blob = new Blob([content], { type: mime || 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1200);
  }
  function pickFile(cb) {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () { cb(rd.result); };
      rd.onerror = function () { toast('读文件失败'); };
      rd.readAsText(f, 'utf-8');
    };
    inp.click();
  }
  function restoreBackup(text) {
    var a = A.importAll(text);
    var u = a.users.filter(function (x) { return x.id === a.sessionUserId; })[0] || a.users[0] || null;
    if (a.sessionUserId && u) { S.init(u.id); syncReminders(); go('today'); toast('备份已恢复，欢迎回来'); }
    else { ui.authMode = 'login'; location.hash = '#/auth'; route(); toast('账号已恢复，请登录'); }
  }

  /* ---------------- 事件 ---------------- */
  document.addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el) return;
    var act = el.getAttribute('data-act');
    if (el.closest('.tabbar')) return;
    var p = activeP();

    switch (act) {
      case 'auth-mode': ui.authMode = el.getAttribute('data-v'); renderAuth(); break;
      case 'auth-submit': submitAuth(); break;
      case 'auth-fill': {
        var nm = document.getElementById('auName');
        if (nm) { nm.value = el.getAttribute('data-v'); var ps = document.getElementById('auPass'); if (ps) ps.focus(); }
        break;
      }
      case 'auth-restore':
        pickFile(function (text) {
          try { restoreBackup(text); } catch (err) { toast('恢复失败：' + (err && err.message)); }
        });
        break;
      case 'auth-export-all':
        download('健身计划-全部备份-' + C.todayISO() + '.json', A.exportAll(), 'application/json');
        toast('已导出：账号 + 所有人的数据');
        break;
      case 'logout':
        confirmModal('退出登录？', '数据不会删除，下次登录还能看到。', '退出', function () {
          A.logout(); resetUiState(); S.init(null); go('auth'); location.hash = '#/auth'; route();
        });
        break;
      case 'switch-user': switchUserModal(); break;
      case 'to-user': {
        var targetId = el.getAttribute('data-id');
        var me = A.current();
        if (me && me.id === targetId) { closeModal(); break; }
        A.logout(); resetUiState(); S.init(null); closeModal();
        ui.authMode = 'login';
        location.hash = '#/auth'; route();
        toast('请输入对方密码登录');
        break;
      }
      case 'change-pass': changePassModal(); break;
      case 'del-account':
        confirmModal('删除这个账号？', '这个账号下的档案、体重、训练记录会全部删除，无法恢复。建议先导出备份。', '删除账号', function () {
          modal({
            title: '确认删除', sub: '输入密码确认',
            body: '<div class="field"><label>密码</label><input class="input" id="delPass" type="password"></div>',
            actions: [{ label: '取消', cls: 'ghost' }, {
              label: '永久删除', cls: 'danger', fn: function (m) {
                A.deleteAccount(m.querySelector('#delPass').value).then(function () {
                  (S.db().profiles || []).forEach(function (pp) { if (pp && pp.id && C.dropFoodsOf) C.dropFoodsOf(pp.id); });
                  S.init(null); toast('账号已删除'); location.hash = '#/auth'; route();
                }).catch(function (e) { toast(e.message || '删除失败'); return false; });
              }
            }]
          });
        }, true);
        break;
      case 'reminders': remindersModal(); break;
      case 'save-update-url': {
        var upi = document.getElementById('upUrl');
        FITUpdate.setUrl(upi ? upi.value : '');
        toast('更新地址已保存');
        break;
      }
      case 'check-update': {
        var inp = document.getElementById('upUrl');
        var addr = (inp && inp.value) || FITUpdate.getUrl();
        FITUpdate.setUrl(addr);
        var msgEl = document.getElementById('upMsg');
        if (msgEl) msgEl.textContent = '正在检查更新…';
        FITUpdate.check(addr, function (res) {
          var m = document.getElementById('upMsg');
          if (!res || !res.ok) {
            if (m) m.textContent = '检查失败：' + ((res && res.msg) || '未知原因');
            toast((res && res.msg) || '检查失败');
            return;
          }
          if (res.newer) {
            if (res.installed) {
              if (m) m.textContent = '已更新到 v' + res.version + '，正在重启页面…';
              toast('已更新到 v' + res.version);
              setTimeout(function () { location.reload(); }, 900);
            } else {
              if (m) m.textContent = '有新版 v' + res.version + '。' + (res.notes ? res.notes + '。' : '') + '刷新页面即可用上新版。';
              toast('有新版 v' + res.version);
            }
          } else {
            if (m) m.textContent = '已是最新版本 v' + (res.version || FITUpdate.installed()) + '。';
            toast('已是最新版本');
          }
        });
        break;
      }
      case 'switch-profile': switchProfileModal(); break;
      case 'switch-to':
        S.setActive(el.getAttribute('data-id'));
        closeModal(); route(); toast('已切换档案');
        break;
      case 'add-profile': go('start'); break;
      case 'edit-profile': profileModal(false); break;
      case 'del-profile': {
        var id = el.getAttribute('data-id');
        var pr = S.getProfile(id);
        if (S.db().profiles.length <= 1) { toast('至少保留一个档案'); break; }
        confirmModal('删除「' + pr.name + '」？', '这个档案的体重、训练记录会一起删除，无法恢复。', '删除', function () {
          S.removeProfile(id); renderChip(); go('me'); route(); toast('已删除');
        }, true);
        break;
      }
      case 'quick-add': quickAddModal(); break;
      case 'go': go(el.getAttribute('data-to')); break;
      case 'back': go('plan'); break;
      case 'back-today': go('today'); break;
      case 'open-day': go('plan/day/' + el.getAttribute('data-key')); break;
      case 'preview-day': go('plan/preview/' + el.getAttribute('data-key')); break;
      case 'range': ui.range = +el.getAttribute('data-v'); renderRecord(); break;
      case 'add-weight': closeModal(); weightModal(); break;
      case 'add-measure': closeModal(); measureModal(); break;
      case 'measure-edit': {
        var mid = el.getAttribute('data-id');
        var one = (p.measurements || []).filter(function (x) { return x.id === mid; })[0];
        if (one) measureModal(one);
        break;
      }
      case 'weight-edit': {
        var wid = el.getAttribute('data-id');
        var wrec = (p.weights || []).filter(function (x) { return x.id === wid; })[0];
        if (wrec) weightEditModal(wrec);
        break;
      }
      case 'del-weight':
        confirmModal('删除这条体重？', '删除后曲线会重新计算。', '删除', function () {
          var wsnap = S.removeWeightSnapshot(p.id, el.getAttribute('data-id'));
          route();
          if (wsnap) toast('已删除这条体重', { label: '撤销', fn: function () { S.restoreWeights(p.id, wsnap.snap, wsnap.weightKg); renderRecord(); toast('已恢复'); } });
        }, true);
        break;
      case 'del-session':
        confirmModal('删除这次训练？', '只会删记录，不会影响计划。', '删除', function () {
          var snap = S.removeSessionSnapshot(p.id, el.getAttribute('data-id'));
          route();
          if (snap) toast('已删除这次训练', { label: '撤销', fn: function () { S.restoreSessions(p.id, snap.snap); renderRecord(); toast('已恢复'); } });
        }, true);
        break;
      case 'meal-toggle': {
        var i = +el.getAttribute('data-i');
        toggleMeal(null, i);
        break;
      }
      case 'meal-sheet': mealSheet(el.getAttribute('data-key'), +el.getAttribute('data-i')); break;
      case 'lib-how':
        modal({
          title: '动作库怎么用',
          sub: '搜或筛出动作 → 点开看要点 → 「加进计划」放到某一天',
          body: '<div class="note">每行两句就够：' +
            '<br>1）不确定动作怎么做，先在这里看「做对的关键」和「常见错误」；' +
            '<br>2）练的时候机器/位置被占，就用「换这个也行」里的替代动作；' +
            '<br>3）想加进计划，点开动作 → 加进计划 → 选一天。</div>',
          actions: [{ label: '知道了', cls: 'primary' }]
        });
        break;
      case 'lib-cat': ui.libCat = el.getAttribute('data-k'); ui.libQ = (document.getElementById('libQ') || {}).value || ''; renderLibrary(); break;
      case 'lib-open': libDetailModal(el.getAttribute('data-k')); break;
      case 'lib-add-plan': go('library'); break;
      case 'lib-to-day': addLibExerciseToDay(el.getAttribute('data-k')); break;
      case 'ex-tips': exTips(+el.getAttribute('data-e')); break;
      case 'nut-tab': ui.nutTab = el.getAttribute('data-v'); renderNutrition(); break;
      case 'daily-add': dailyModal(); break;
      case 'bf-est': toggleBfPanel(); break;
      case 'bf-use': useBfResult(); break;
      case 'ics-export': icsDownload(); break;
      case 'weekly-share': weeklyShare(); break;
      case 'voice-toggle': {
        var pv = activeP();
        var now = S.getPref(pv.id, 'voice', true);
        S.setPref(pv.id, 'voice', !now);
        toast(!now ? '语音报组已开' : '语音报组已关');
        renderMe();
        break;
      }
      case 'theme-toggle': {
        var nt = currentTheme() === 'light' ? 'dark' : 'light';
        applyTheme(nt);
        toast(nt === 'light' ? '已切到浅色模式' : '已切回深色模式');
        renderMe();
        break;
      }
      case 'carb-toggle': {
        var pc = activeP();
        var onC = S.getPref(pc.id, 'carbCycle', false);
        S.setPref(pc.id, 'carbCycle', !onC);
        toast(!onC ? '训练日/休息日碳水已分开' : '已关掉碳水循环');
        renderMe();
        break;
      }
      case 'start-deload': {
        var pd = activeP();
        S.startDeload(pd.id);
        renderPlan();
        toast('这周按减载练，组数已减到 6 成');
        break;
      }
      case 'end-deload': {
        var pe = activeP();
        S.endDeload(pe.id);
        renderPlan();
        toast('已结束减载');
        break;
      }
      case 'apply-prog': applyProg(+el.getAttribute('data-e'), el.getAttribute('data-w')); break;
      case 'sess-edit': sessEditModal(); break;
      case 'sess-sync': {
        var ps2 = activeP();
        var d2 = S.getDay(ps2.id, S.getActiveSession().dayKey);
        if (!d2) { toast('计划里没有这一天'); break; }
        S.syncSessionWithDay(ps2.id, d2);
        renderSession();
        toast('已按计划同步，练过的组保留');
        break;
      }
      case 'sess-del': {
        var sdE = +el.getAttribute('data-e');
        S.removeSessionEntry(sdE);
        closeModal();
        renderSession();
        toast('已删掉这个动作');
        break;
      }
      case 'sess-add': {
        var nm = el.getAttribute('data-n');
        S.addSessionEntry(nm, 3, '次');
        closeModal();
        renderSession();
        toast('已加进这次训练');
        break;
      }
      case 'hist-edit': histEditModal(el.getAttribute('data-id')); break;
      case 'hist-toggle': {
        var hSid = el.getAttribute('data-id'), hEi = +el.getAttribute('data-e'), hSi = +el.getAttribute('data-s');
        var hp = activeP();
        var hs = (hp.sessions || []).filter(function (x) { return x.id === hSid; })[0];
        var hst = hs && hs.entries[hEi] && hs.entries[hEi].sets[hSi];
        if (hst) S.updateSessionSet(hp.id, hSid, hEi, hSi, { done: !hst.done });
        el.classList.toggle('on');
        break;
      }
      case 'pr-chart': prChartModal(el.getAttribute('data-k')); break;
      case 'pr-all': {
        var p0 = activeP();
        var all0 = prBoard(p0);
        modal({
          title: '全部纪录',
          sub: all0.length + ' 个动作 · 按估算 1RM 排序',
          body: '<div class="col">' + all0.map(function (r) {
            return '<div class="row"><div class="grow"><div class="row-t">' + esc(r.name) + '</div>' +
              '<div class="tiny dim">' + n1(r.kg) + ' kg × ' + r.reps + ' · ' + r.date + '</div></div>' +
              '<span class="pill lime">' + n1(r.e1rm) + ' kg</span></div>';
          }).join('') + '</div>',
          actions: [{ label: '关闭', cls: 'ghost' }]
        });
        break;
      }
      case 'eat-brand': {
        var br = el.getAttribute('data-k');
        var i2 = document.getElementById('eatQ');
        if (i2) i2.value = br;
        var rows2 = document.querySelectorAll('#eatList .eat-row');
        for (var r2 = 0; r2 < rows2.length; r2++) {
          rows2[r2].style.display = (rows2[r2].getAttribute('data-b') === br) ? '' : 'none';
        }
        break;
      }
      case 'eatout-add': {
        var eo = (window.FIT_EATOUT || [])[+el.getAttribute('data-i')];
        if (!eo) break;
        var gg = eo.g || 100;
        addDiaryEntry({
          name: eo.b + ' · ' + eo.n, grams: gg, custom: true,
          kcal100: Math.round(eo.k * 100 / gg * 10) / 10,
          p100: Math.round(eo.p * 100 / gg * 10) / 10,
          c100: Math.round(eo.c * 100 / gg * 10) / 10,
          f100: Math.round(eo.f * 100 / gg * 10) / 10
        });
        toast('已记进今天：' + eo.k + ' kcal / 蛋白 ' + eo.p + 'g');
        break;
      }
      case 'food-add': {
        var dsel = document.getElementById('dDaySel');
        var fad = (dsel && dsel.value) ? dsel.value : el.getAttribute('data-day');   // 营养页以日期选择器为准
        closeModal();
        foodModal(fad || '');
        break;
      }
      case 'diary-all': ui.diaryAll = !ui.diaryAll; renderToday(); break;
      case 'diary-go': ui.diaryDate = el.getAttribute('data-day') || ''; renderNutrition(); break;
      case 'diary-today': ui.diaryDate = ''; renderNutrition(); break;
      case 'diary-add-day': foodModal(ui.diaryDate || C.todayISO()); break;
      case 'food-pick': {
        var fn = el.getAttribute('data-v');
        var fd = D.FOODS[fn];
        var pickDay = foodDayOf(document);
        modal({
          title: esc(fn), sub: '每 100g：' + fd[0] + ' kcal · 蛋白 ' + fd[1] + 'g · 碳水 ' + fd[2] + 'g · 脂肪 ' + fd[3] + 'g',
          body: '<div class="field"><label>吃了多少（g）</label><input class="input" id="pickG" type="number" min="1" placeholder="如 150"></div><div class="tiny dim" id="pickPrev" style="margin-top:6px"></div>' +
            '<div class="tiny dim" style="margin-top:8px">记到：' + pickDay + (pickDay === C.todayISO() ? '（今天）' : '（补记）') + '</div>',
          actions: [{
            label: '加入记录', cls: 'primary', fn: function (m) {
              var g = parseFloat(m.querySelector('#pickG').value);
              if (!(g > 0)) { toast('先填克数'); return false; }
              addDiaryEntry({ name: fn, grams: g, kcal100: fd[0], p100: fd[1], c100: fd[2], f100: fd[3] }, pickDay);
              toast(pickDay === C.todayISO() ? '已记入今天' : '已补记到 ' + pickDay); setTimeout(route, 150);
            }
          }]
        });
        var gi = document.getElementById('pickG');
        if (gi) gi.addEventListener('input', function () {
          var g = parseFloat(gi.value) || 0;
          var mm = C.foodMacros(fn, g);
          var pv = document.getElementById('pickPrev');
          if (pv) pv.textContent = g + ' g ≈ ' + Math.round(mm.kcal) + ' kcal · 蛋白 ' + n1(mm.p) + 'g · 碳水 ' + n1(mm.c) + 'g · 脂肪 ' + n1(mm.f) + 'g';
        });
        break;
      }
      case 'food-photo': {
        var pi = document.getElementById('photoIn');
        if (pi) pi.click();
        break;
      }
      case 'photo-del': {
        var di = Number(el.getAttribute('data-i'));
        pvState.items.splice(di, 1);
        if (!pvState.items.length) {
          var p0 = document.getElementById('photoPanel');
          if (p0) { p0.style.display = 'none'; p0.innerHTML = ''; }
          photoMsg('都去掉了，重新拍一张或手填');
        } else {
          renderPhotoPanel({ model: '', low: false });
        }
        break;
      }
      case 'photo-cancel': {
        var p1 = document.getElementById('photoPanel');
        if (p1) { p1.style.display = 'none'; p1.innerHTML = ''; }
        pvState.items = [];
        var pi2 = document.getElementById('photoIn');
        if (pi2) pi2.click();
        break;
      }
      case 'photo-add': {
        if (!pvState.items.length) { toast('先拍一张识别一下'); break; }
        var pDay = pvState.day || C.todayISO();
        pvState.items.forEach(function (it) { addDiaryEntry(it, pDay); });
        var tk = pvTotal();
        toast('已记入' + (pDay === C.todayISO() ? '今天' : ' ' + pDay) + '：' + tk.kcal + ' kcal / 蛋白 ' + tk.p + 'g');
        closeModal();
        pvState.items = [];
        route();
        break;
      }
      case 'food-add-custom': {
        var cname = (document.getElementById('cfName') || {}).value;
        var ck = parseFloat((document.getElementById('cfKcal') || {}).value);
        var cg = parseFloat((document.getElementById('cfG') || {}).value);
        if (!cname || !(ck > 0)) { toast('至少填名称和热量（kcal）'); break; }
        if (!(cg > 0)) { toast('填一下吃了多少 g'); break; }
        var cDay = foodDayOf(document);
        addDiaryEntry({
          name: String(cname).trim().slice(0, 20), grams: cg, kcal100: ck,
          p100: parseFloat((document.getElementById('cfP') || {}).value) || 0,
          c100: parseFloat((document.getElementById('cfC') || {}).value) || 0,
          f100: parseFloat((document.getElementById('cfF') || {}).value) || 0,
          custom: true
        }, cDay);
        toast(cDay === C.todayISO() ? '已记入今天' : '已补记到 ' + cDay); setTimeout(route, 150);
        break;
      }
      case 'food-del':
        delDiaryEntry(el.getAttribute('data-id'), el.getAttribute('data-day') || C.todayISO());
        route();
        break;
      case 'food-edit': {
        var fid = el.getAttribute('data-id');
        var fDay = el.getAttribute('data-day') || C.todayISO();
        var fe = ((p.diaryFood || {})[fDay] || []).filter(function (x) { return x.id === fid; })[0];
        if (fe) foodEditModal(fe, fDay);
        break;
      }
      case 'water-add': {
        var n = +el.getAttribute('data-v');
        var w = p.water || (p.water = {});
        var cur = w[C.todayISO()] || 0;
        w[C.todayISO()] = cur === n ? n - 1 : n;
        S.save(); renderNutrition();
        break;
      }
      case 'photo-add': photoAddModal(); break;
      case 'photo-del':
        confirmModal('删除这张照片？', '存在本机，删了找不回。', '删除', function () {
          PH.remove(el.getAttribute('data-id')).then(function () { renderBody(); });
        }, true);
        break;
      case 'apply-nutrition':
        S.applyNutrition(p.id); toast('已按新体重换档'); route();
        break;
      case 'recalc':
        S.applyNutrition(p.id); toast('已重新计算'); route();
        break;
      case 'manual-nutrition': nutritionModal(); break;
      case 'choose-template': newPlanModal(); break;
      case 'use-template': templateConfirm(el.getAttribute('data-t')); break;
      case 'use-plan': if (p) { S.setPlan(p.id, el.getAttribute('data-pid')); renderPlan(); } break;
      case 'new-plan': newPlanModal(); break;
      case 'ai-plan': aiPlanModal(); break;
      case 'ai-menu': aiMenuModal(); break;
      case 'ai-menu-reset':
        var ovSnap = JSON.parse(JSON.stringify((p.menuOverrides || {})[todayDay().key] || {}));
        var aiSnap = JSON.parse(JSON.stringify((p.menuAI || {})[todayDay().key] || null));
        S.clearMenuAI(p.id, todayDay().key);
        renderToday();
        toast('已恢复默认菜单', {
          label: '撤销', fn: function () {
            var pp = activeP();
            if (aiSnap) S.setMenuAI(pp.id, todayDay().key, aiSnap);
            Object.keys(ovSnap).forEach(function (k) {
              var o = ovSnap[k]; S.setMenuOverride(pp.id, todayDay().key, k, o.name, o.grams);
            });
            renderToday(); toast('已恢复');
          }
        });
        break;
      case 'clone-plan':
        if (p) { S.clonePlan(p.id, S.activePlan(p).id); renderPlan(); toast('已复制成新计划'); }
        break;
      case 'rename-plan': {
        if (!p) break;
        var cpl = S.activePlan(p);
        modal({
          title: '计划改名',
          body: '<div class="field"><label>名称</label><input class="input" id="rpName" value="' + esc(cpl.name) + '"></div>',
          actions: [{ label: '取消', cls: 'ghost' }, {
            label: '保存', cls: 'primary', fn: function (m) {
              var nm = m.querySelector('#rpName').value.trim();
              if (!nm) { toast('名字不能空'); return false; }
              S.renamePlan(p.id, cpl.id, nm);
              setTimeout(renderPlan, 10);
            }
          }]
        });
        break;
      }
      case 'del-plan':
        if (p) confirmModal('删除这套计划？', '只删这套训练安排，体重和训练记录都留着。', '删除', function () {
          S.removePlan(p.id, S.activePlan(p).id); renderPlan(); toast('已删除');
        }, true);
        break;
      case 'export-plan':
        if (p) {
          var pl = S.activePlan(p);
          download('训练计划-' + (pl.name || 'plan') + '.json', S.exportPlan(p.id));
          modal({
            title: '计划导出了，怎么发给家人',
            sub: '文件名：训练计划-' + (pl.name || 'plan') + '.json',
            body: '<div class="item"><div class="grow"><div class="t">1. 把文件发给他</div>' +
              '<div class="s">微信 / QQ / 邮件都行，就是个几十 KB 的 JSON 文件。</div></div></div>' +
              '<div class="item"><div class="grow"><div class="t">2. 他在自己手机装好软件、注册一个账号</div>' +
              '<div class="s">账号是本机的，不用同步我的数据。</div></div></div>' +
              '<div class="item"><div class="grow"><div class="t">3. 他点「计划 → 导入」，选这个文件</div>' +
              '<div class="s">导入后自动启用这套计划；他的体重、记录不会受影响。</div></div></div>' +
              '<p class="tiny muted" style="margin-top:10px">只包含计划本身（动作 / 组数 / 次数 / 星期），不含你的账号、体重和训练记录。</p>',
            actions: [{ label: '知道了', cls: 'primary' }]
          });
        }
        break;
      case 'import-plan':
        if (p) pickFile(function (text) {
          try { S.importPlan(p.id, text); renderPlan(); toast('计划已导入并启用'); }
          catch (e) { toast(e.message || '导入失败'); }
        });
        break;
      case 'plan-code': {
        var pc = S.activePlan(p);
        var exCount = (pc.days || []).reduce(function (n, d) { return n + ((d.exercises || []).length); }, 0);
        if (!exCount) { toast('这套计划里还没有动作，先加几个再分享'); break; }
        var code = window.FITShare.encode({ name: pc.name, days: pc.days });
        modal({
          title: '分享口令',
          sub: '复制下面这段发给他，他粘贴到「口令导入」就能用',
          body:
            '<div class="field"><textarea class="input mono" id="codeOut" rows="8" readonly>' + esc(code) + '</textarea></div>' +
            '<div class="row2" style="margin-top:10px">' +
            '<button class="btn ghost" data-act="code-copy">复制口令</button>' +
            '<button class="btn ghost" data-act="code-native">用系统分享</button></div>' +
            '<p class="tiny muted" style="margin-top:10px">只含计划（动作 / 组数 / 次数 / 星期），不含账号、体重和训练记录。口令很长是正常的，直接复制粘贴，别手打。</p>',
          actions: [{ label: '关闭', cls: 'primary' }]
        });
        break;
      }
      case 'code-copy': {
        var ta = document.getElementById('codeOut');
        if (!ta) break;
        try {
          ta.removeAttribute('readonly');
          ta.select();
          ta.setSelectionRange(0, ta.value.length);
          var ok = document.execCommand('copy');
          ta.setAttribute('readonly', 'readonly');
          if (ok) { toast('口令已复制'); break; }
        } catch (e) {}
        try {
          ta.removeAttribute('readonly');
          ta.select();
        } catch (e2) {}
        toast('已全选，按 Ctrl/⌘+C 复制');
        break;
      }
      case 'code-native': {
        var ta2 = document.getElementById('codeOut');
        var txt = ta2 ? ta2.value : '';
        if (navigator.share) {
          navigator.share({ title: '训练计划口令', text: txt }).catch(function () {});
        } else {
          toast('这个环境不支持系统分享，用「复制口令」吧');
        }
        break;
      }
      case 'plan-import-code':
        modal({
          title: '口令导入',
          sub: '把对方发来的口令粘进来（以 FITP1: 开头）',
          body: '<div class="field"><textarea class="input mono" id="codeIn" rows="8" placeholder="FITP1:..."></textarea></div>' +
            '<p class="tiny muted" style="margin-top:10px">粘贴后点「导入」；口令里的计划会自动加到你现在的档案并启用。</p>',
          actions: [
            { label: '取消', cls: 'ghost' },
            {
              label: '导入', cls: 'primary', fn: function (m) {
                var txt = m.querySelector('#codeIn').value;
                if (!txt.trim()) { toast('先把口令粘进来'); return false; }
                try {
                  var plan = window.FITShare.decode(txt);
                  var id = S.addPlan(p.id, { name: plan.name, days: plan.days });
                  S.setPlan(p.id, id);
                  closeModal();
                  renderPlan();
                  toast('已导入「' + plan.name + '」并启用');
                } catch (e) {
                  toast(e.message || '口令用不了');
                  return false;
                }
              }
            }
          ]
        });
        break;
      case 'add-preset': {
        var cre = S.addPreset(el.getAttribute('data-k'));
        if (!cre) { toast('这个预设已经在档案里了'); break; }
        renderStart(); toast('已加入「' + cre.name + '」，可以直接用');
        break;
      }
      case 'create-profile': {
        var nm2 = (document.getElementById('npName') || {}).value || '';
        nm2 = nm2.trim();
        if (!nm2) { toast('先填一个称呼'); break; }
        var goal = document.getElementById('npGoal').value;
        var prof = S.addProfile({
          name: nm2,
          sex: document.getElementById('npSex').value,
          age: +document.getElementById('npAge').value || 25,
          heightCm: +document.getElementById('npHeight').value || 175,
          weightKg: +document.getElementById('npWeight').value || 70,
          activityFactor: +document.getElementById('npAct').value || 1.45,
          goal: goal,
          templateId: goal === 'fatloss' ? 'A' : goal === 'muscle' ? 'B' : 'C'
        });
        go('today');
        toast('档案「' + prof.name + '」建好了');
        break;
      }
      case 'diet-tag': {
        if (!p) break;
        var tg = el.getAttribute('data-k');
        var cur = ((p.diet || {}).exclude || []).slice();
        var ix = cur.indexOf(tg);
        if (ix >= 0) cur.splice(ix, 1); else cur.push(tg);
        S.setDiet(p.id, cur);
        renderMe();
        break;
      }
      case 'swap-item': menuSwap(el.getAttribute('data-key'), el.getAttribute('data-slot')); break;
      case 'swap-pick': {
        closeModal();
        S.setMenuOverride(p.id, el.getAttribute('data-key'), el.getAttribute('data-slot'), el.getAttribute('data-name'), +el.getAttribute('data-grams'));
        renderToday();
        toast('换好了，热量已重算');
        break;
      }
      case 'swap-grams': {
        var gEl = document.getElementById('swG');
        var gv = gEl ? +gEl.value : 0;
        if (!gv || gv < 5 || gv > 1500) { toast('克数填 5–1500 之间'); break; }
        closeModal();
        S.setMenuOverride(p.id, el.getAttribute('data-key'), el.getAttribute('data-slot'), el.getAttribute('data-name'), gv);
        renderToday();
        toast('已按 ' + gv + ' g 计算');
        break;
      }
      case 'swap-reset': {
        var slot = el.getAttribute('data-slot');
        var key2 = el.getAttribute('data-key');
        var ovAll = (p.menuOverrides || {})[key2] || {};
        // 恢复 = 删掉这个槽位的替换（没有替换就什么都不用写，别留一条「原名=原名」的脏数据）
        if (Object.prototype.hasOwnProperty.call(ovAll, slot)) {
          S.setMenuOverride(p.id, key2, slot, '', 0);
          closeModal(); renderToday(); toast('已恢复');
        } else {
          closeModal(); renderToday(); toast('本来就是默认的');
        }
        break;
      }
      case 'insight-all': insightModal(); break;
      case 'close-modal': closeModal(); break;
      case 'ai-toggle': {
        ui.aiOpen = !ui.aiOpen;
        renderMe();
        break;
      }
      case 'ai-food': {
        var fq = (document.getElementById('aiFoodQ') || {}).value || '';
        var fmsg = document.getElementById('aiFoodMsg');
        var fp = activeP();
        if (!fq.trim()) { if (fmsg) fmsg.textContent = '先写一下吃了什么，比如「两碗米饭 + 半份红烧肉」。'; break; }
        if (!aiReady()) { if (fmsg) fmsg.textContent = 'AI 还没开启：我的 → AI 教练 里选「我自己填 API Key」。'; break; }
        if (fmsg) fmsg.textContent = 'AI 正在算…';
        FITAI.parseFood(fq, fp, nutriOf(fp)).then(function (r) {
          var m3 = document.getElementById('aiFoodMsg');
          if (!r || !r.ok) { if (m3) m3.textContent = '没算出来：' + ((r && r.msg) || '再描述具体一点') + (r && r.raw ? '（' + r.raw + '）' : ''); return; }
          var f = r.food;
          var set = function (id, v) { var el = document.getElementById(id); if (el) el.value = v; };
          set('cfName', f.name);
          set('cfKcal', f.kcal100);
          set('cfP', f.p100);
          set('cfC', f.c100);
          set('cfF', f.f100);
          set('cfG', f.grams);
          var tot = function (v) { return Math.round(v * f.grams / 100 * 10) / 10; };
          if (m3) m3.innerHTML = '算好了：<b>' + esc(f.name) + '</b> ' + f.grams + ' g ≈ <b class="lime">' + Math.round(f.kcal100 * f.grams / 100) + ' kcal</b>' +
            '<br><span class="tiny dim">蛋白 ' + tot(f.p100) + ' g · 碳水 ' + tot(f.c100) + ' g · 脂肪 ' + tot(f.f100) + ' g；已填到下面表单，数字能改，点「加入记录」才算记上。</span>';
          var g = document.getElementById('cfG');
          if (g && g.scrollIntoView) g.scrollIntoView({ block: 'center' });
        }).catch(function (err) {
          var m4 = document.getElementById('aiFoodMsg');
          if (m4) m4.textContent = '出错：' + ((err && err.message) || '网络问题');
        });
        break;
      }
      case 'ai-save': {
        var mode = document.getElementById('aiMode').value;
        var opt = {
          mode: mode,
          baseUrl: (document.getElementById('aiBase') || {}).value || FITAI.DEFAULT_BASE,
          model: (document.getElementById('aiModel') || {}).value || '',
          key: (document.getElementById('aiKey') || {}).value || ''
        };
        FITAI.save(opt);
        renderMe();
        toast('AI 设置已保存');
        break;
      }
      case 'vision-save': {
        var vM = document.getElementById('vModel');
        var vB = document.getElementById('vBase');
        var vK = document.getElementById('vKey');
        var vs = window.FITVision.save({
          model: vM ? vM.value : '',
          baseUrl: vB ? vB.value : '',
          key: vK && vK.value ? vK.value : null
        });
        toast(vs.ready ? '视觉模型已保存：' + vs.model + (vs.own ? '' : '（默认）') : '还没填 Key，拍照识别用不了');
        renderMe();
        break;
      }
      case 'ai-test': {
        var msg = document.getElementById('aiMsg');
        if (msg) msg.textContent = '正在测试…';
        FITAI.test().then(function (r) {
          var m2 = document.getElementById('aiMsg');
          if (m2) m2.textContent = r.ok ? '连接成功：' + (r.text || 'AI 说你好') : '连接失败：' + (r.error || '未知错误');
        });
        break;
      }
      case 'ai-review': {
        if (!p) break;
        var nut3 = nutriOf(p);
        modal({
          title: 'AI 复盘', sub: '只发聚合数字，不发账号和照片',
          body: '<div id="aiRev" class="small muted">正在生成…</div>',
          actions: [{ label: '关闭', cls: 'ghost' }]
        });
        FITAI.review(p, nut3).then(function (r) {
          var box = document.getElementById('aiRev');
          if (!box) return;
          if (!r) { box.innerHTML = 'AI 还没开启。去「我的 → AI 教练」选接入方式。'; return; }
          var nx = r.next || { kind: 'none' };
          box.innerHTML = '<div style="font-weight:700;margin-bottom:8px">' + esc(r.verdict) + '</div>' +
            (r.points && r.points.length ? '<ul class="ai-points">' + r.points.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') +
            (r.missing ? '<div class="tiny dim" style="margin-top:8px">还缺：' + esc(r.missing) + '</div>' : '') +
            (nx.kind !== 'none' ? '<div class="hr"></div><div class="small" style="font-weight:700">下一步只改一个变量</div>' +
              '<div class="small" style="margin-top:6px">' + esc(nx.kind === 'kcal' ? '每日热量 ' + (nx.delta > 0 ? '+' : '') + nx.delta + ' kcal' : (nx.exercise || '') + ' 改成 ' + nx.sets + ' 组') + '</div>' +
              (nx.why ? '<div class="tiny dim" style="margin-top:4px">' + esc(nx.why) + '</div>' : '') +
              '<button class="btn sm" data-act="apply-advice" style="margin-top:8px">照这个改</button>' : '') +
            '<div class="tiny dim" style="margin-top:10px">这些是建议，不会自动改你的计划；点「照这个改」才会真的改，改完可以随时改回来。</div>';
          ui.advice = nx;
          // 记住这次复盘，下次复盘时会让 AI 先判断「上次那条建议有没有执行/有效」
          S.setPref(p.id, 'aiMemo', { date: C.todayISO(), verdict: r.verdict || '', next: nx });
        }).catch(function (e) {
          var b2 = document.getElementById('aiRev');
          if (b2) b2.textContent = '这次没成：' + (e.message || '再试一次');
        });
        break;
      }
      case 'ai-ask': {
        if (!p) break;
        aiAsk(document.getElementById('aiQ') ? document.getElementById('aiQ').value.trim() : '');
        break;
      }
      case 'ai-quick':
        aiAsk(el.getAttribute('data-q'));
        break;
      case 'ai-ex': {
        var ei2 = +el.getAttribute('data-e');
        aiExerciseModal(ei2);
        break;
      }
      case 'ai-ex-fill':
        if (document.getElementById('aiExQ')) document.getElementById('aiExQ').value = el.getAttribute('data-q');
        break;
      case 'ai-ex-send': {
        var ei3 = +el.getAttribute('data-e');
        var q3 = (document.getElementById('aiExQ') || {}).value || '';
        aiExerciseAsk(ei3, q3);
        break;
      }
      case 'ai-meal': {
        if (!p) break;
        var nut5 = nutriOf(p);
        modal({
          title: '这顿行不行？', sub: '把今天吃过的一起算进去',
          body: '<div id="aiMeal" class="small muted">正在判断…</div>',
          actions: [{ label: '关闭', cls: 'ghost' }]
        });
        var iso5 = C.todayISO();
        var items5 = ((p.diaryFood || {})[iso5] || []);
        FITAI.askMeal(items5, C.intakeOn(p, iso5, nut5), { kcal: nut5.kcal, p: nut5.p, c: nut5.c, f: nut5.f }, p, nut5).then(function (t) {
          var bx = document.getElementById('aiMeal');
          if (bx) bx.innerHTML = '<div class="small" style="line-height:1.9;white-space:pre-wrap">' + esc(t) + '</div>';
        }).catch(function (e) {
          var bx2 = document.getElementById('aiMeal');
          if (bx2) bx2.textContent = '没连上 AI：' + (e.message || '未知错误');
        });
        break;
      }
      case 'apply-advice': {
        if (!p || !ui.advice) break;
        applyAdvice(p, ui.advice, el);
        break;
      }
      case 'start': {
        if (!S.getDay(p.id, el.getAttribute('data-key'))) { toast('这一天没有训练安排'); break; }
        beginSession(el.getAttribute('data-key'));
        break;
      }
      case 'start-today': {
        closeModal();
        var tk = C.dayKeyForDate(new Date());
        if (!S.getDay(p.id, tk)) { toast('今天是休息日，去计划页加训练'); go('plan'); break; }
        beginSession(tk);
        break;
      }
      case 'start-rest': {
        var today = C.dayKeyForDate(new Date());
        if (!S.getDay(p.id, today)) {
          // 休息日临时练：生成一份 15 分钟轻量课表
          S.saveDay(p.id, {
            key: today, title: '临时轻练', tag: '恢复', cardio: 15,
            exercises: [
              { name: '自重深蹲', sets: 3, lo: 12, hi: 15, rest: 60, unit: '次', tip: '膝盖跟着脚尖方向', alt: '箱式深蹲' },
              { name: '俯卧撑', sets: 3, lo: 8, hi: 12, rest: 60, unit: '次', tip: '身体一条线', alt: '跪姿俯卧撑' },
              { name: '平板支撑', sets: 3, lo: 30, hi: 45, rest: 45, unit: '秒', tip: '臀部别塌', alt: '跪姿平板' }
            ]
          });
          toast('已生成 15 分钟轻练');
        }
        beginSession(today);
        break;
      }
      case 'resume': go('session'); break;
      case 'finish': finishModal(); break;
      case 'discard': confirmModal('放弃这次训练？', '已经填的组数不会保存。', '放弃', function () { S.discardSession(); stopRest(); go('today'); }, true); break;
      case 'set-done': {
        var ei = +el.getAttribute('data-e'), si = +el.getAttribute('data-s');
        var s = S.updateSession(function (ss) {
          var st = ss.entries[ei].sets[si];
          st.done = !st.done;
        });
        var cur = s.entries[ei].sets[si];
        if (cur.done) {
          var day = S.getDay(p.id, s.dayKey);
          var rest = day && day.exercises[ei] ? day.exercises[ei].rest : 90;
          startRest(rest);
          beep();
          speakSet(s, ei, si, cur);
          if (cur.w > 0 && cur.r > 0) {
            var val = e1rm(cur.w, cur.r);
            var name = s.entries[ei].name;
            var old = (p.records || {})[name];
            if (!old || val > old.e1rm + 0.01) {
              var recs = Object.assign({}, p.records || {});
              recs[name] = { kg: cur.w, reps: cur.r, e1rm: Math.round(val * 10) / 10, date: C.todayISO() };
              S.updateProfile(p.id, { records: recs });
              toast('新纪录：' + name + ' ' + n1(cur.w) + 'kg × ' + cur.r + '（1RM ≈ ' + Math.round(val) + 'kg）');
            }
          }
        }
        renderSession();
        break;
      }
      case 'stop-rest': stopRest(); break;
      case 'add-ex': exModal(el.getAttribute('data-key'), -1); break;
      case 'edit-ex': exModal(el.getAttribute('data-key'), +el.getAttribute('data-i')); break;
      case 'del-ex': {
        var key = el.getAttribute('data-key'), di = +el.getAttribute('data-i');
        confirmModal('删除这个动作？', '只影响这一天的计划。', '删除', function () {
          var day = S.getDay(p.id, key);
          day.exercises.splice(di, 1);
          S.saveDay(p.id, day); renderDay(key);
        }, true);
        break;
      }
      case 'save-day': saveDayFromForm(el.getAttribute('data-key')); break;
      case 'del-day':
        confirmModal('设为休息日？', '这一天的动作会被清空。', '确定', function () {
          S.removeDay(p.id, el.getAttribute('data-key'));
          go('plan'); toast('已设为休息日');
        }, true);
        break;
      case 'export': {
        download('健身计划-全部备份-' + C.todayISO() + '.json', A.exportAll(), 'application/json');
        toast('已导出：账号 + 所有档案数据');
        break;
      }
      case 'export-csv': {
        var rows = [['日期', '体重kg', '备注']].concat((p.weights || []).map(function (w) { return [w.date, w.kg, w.note || '']; }));
        var csv = '\uFEFF' + rows.map(function (r) { return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n');
        download('体重-' + esc(p.name) + '-' + C.todayISO() + '.csv', csv, 'text/csv');
        break;
      }
      case 'import':
        pickFile(function (text) {
          try {
            var probe = JSON.parse(text);
            if (probe && probe.auth) { restoreBackup(text); return; }
            // 旧版单档案备份：写进当前账号
            S.importJSON(text);
            renderChip(); route(); toast('导入成功');
          } catch (err) { toast('导入失败：' + (err && err.message)); }
        });
        break;
      case 'reset':
        confirmModal('清空全部数据？', '所有档案、体重、训练记录都会删除，恢复成初始示例。', '清空', function () {
          S.resetAll(); renderChip(); go('today'); route(); toast('已重置');
        }, true);
        break;
      default: break;
    }
  });

  document.addEventListener('input', function (e) {
    var el = e.target;
    if (!el.getAttribute) return;
    var act = el.getAttribute('data-act');
    if (el.id === 'eatQ') {
      var q2 = String(el.value || '').trim().toLowerCase();
      var rows3 = document.querySelectorAll('#eatList .eat-row');
      for (var r3 = 0; r3 < rows3.length; r3++) {
        var ss3 = rows3[r3].getAttribute('data-s') || '';
        rows3[r3].style.display = (!q2 || ss3.indexOf(q2) >= 0) ? '' : 'none';
      }
      return;
    }
    if (el.id === 'libQ') {
      ui.libQ = el.value;
      var q = String(el.value || '').trim().toLowerCase();
      var cells = view.querySelectorAll('.lib-cell');
      var shown = 0;
      for (var i = 0; i < cells.length; i++) {
        var nm = cells[i].getAttribute('data-k') || '';
        var info = libInfo(nm) || {};
        var hay = (nm + ' ' + (info.e || '') + ' ' + (info.m || []).join(' ')).toLowerCase();
        var ok = !q || hay.indexOf(q) >= 0;
        cells[i].style.display = ok ? '' : 'none';
        if (ok) shown++;
      }
      var empty = document.getElementById('libEmpty');
      if (empty) empty.style.display = shown ? 'none' : '';
      return;
    }
    if (act === 'set-w' || act === 'set-r') {
      var ei = +el.getAttribute('data-e'), si = +el.getAttribute('data-s');
      var val = el.value === '' ? 0 : parseFloat(el.value);
      S.updateSession(function (s) {
        if (act === 'set-w') s.entries[ei].sets[si].w = val;
        else s.entries[ei].sets[si].r = val;
      });
      if (act === 'set-w') {
        var prog = document.getElementById('sessionProg');
        if (prog) prog.textContent = countDone(S.getActiveSession()) + ' / ' + countSets(S.getActiveSession()) + ' 组';
      }
    }
  });

  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { stopRest(); closeModal(); } });

  function saveDayFromForm(key) {
    var p = activeP();
    var d = S.getDay(p.id, key);
    if (!d) d = S.newDay(key);
    d.title = document.getElementById('dayTitle').value.trim() || D.DAY_NAMES[key] + '训练';
    d.tag = document.getElementById('dayTag').value;
    d.cardio = +document.getElementById('dayCardio').value || 0;
    var sync2 = S.saveDay(p.id, d);
    toast('已保存' + (sync2 ? ' · 今天这次训练也同步了' : ''));
    go('plan');
  }

  function finishModal() {
    var s = S.getActiveSession();
    if (!s) return;
    if (!countDone(s)) {
      confirmModal('一组都没勾', '确定要结束吗？这次不会算作完成。', '结束', function () {
        S.discardSession(); stopRest(); go('today');
      }, true);
      return;
    }
    var mins = Math.max(1, Math.round((Date.now() - s.startedAt) / 60000));
    modal({
      title: '完成训练',
      sub: '用时约 ' + mins + ' 分钟 · 完成 ' + countDone(s) + '/' + countSets(s) + ' 组',
      body: '<div class="field"><label>今天感觉如何（可选）</label><input class="input" id="sNote" placeholder="例如：卧推 60kg 轻松，下次加 2.5kg"></div>',
      actions: [
        { label: '再练会', cls: 'ghost' },
        {
          label: '保存', cls: 'primary', fn: function (m) {
            var p2 = S.getProfile(s.profileId);
            S.finishSession(m.querySelector('#sNote').value.trim());
            stopRest(); go('today'); toast('训练完成，做得好');
            if (aiReady() && p2) aiSessionSummary(p2);
          }
        }
      ]
    });
  }

  // 训练后小结（AI 开启时才弹）
  function aiSessionSummary(p) {
    var s = (p.sessions || [])[0];
    if (!s) return;
    modal({
      title: 'AI 小结', sub: '这次练得怎么样、下次加多少',
      body: '<div id="aiSum" class="small muted">正在生成…</div>',
      actions: [{ label: '好', cls: 'ghost' }]
    });
    FITAI.summarizeSession(s, p, nutriOf(p)).then(function (t) {
      var box = document.getElementById('aiSum');
      if (box) box.innerHTML = '<div class="small" style="line-height:1.9;white-space:pre-wrap">' + esc(String(t || '').trim()) + '</div>';
    }).catch(function (e) {
      var box2 = document.getElementById('aiSum');
      if (box2) box2.textContent = '没连上 AI：' + (e.message || '未知错误');
    });
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    var lastStorageWarn = 0;
    window.addEventListener('fitplan:storagefail', function () {
      var now = Date.now();
      if (now - lastStorageWarn < 60000) return;
      lastStorageWarn = now;
      toast('保存失败：本地存储写不进去（空间满或被浏览器限制），刚才这条可能没存上');
    });
    // 先把可能丢在镜像里的账号找回来，再决定去登录页还是首页
    A.restoreMirror(function (restored) {
      var fromNative = false;
      // 本机原生备份兜底：换了端口/清过缓存时，localStorage 会“空”，但壳里还留着一份
      if (!A.current() && !restored && window.FitPlan && FitPlan.restore) {
        try {
          var raw = FitPlan.restore();
          if (raw) { A.importAll(raw); restored = true; fromNative = true; }
        } catch (e) { }
      }
      var user = A.current();
      if (user) S.init(user.id);
      var st = S.getActiveSession && user ? S.getActiveSession() : null;
      if (location.hash && location.hash.indexOf('#/session') === 0 && !st) location.hash = '#/today';
      if (!location.hash) location.hash = user ? '#/today' : '#/auth';
      route();
      syncReminders();
      if (restored) toast(fromNative ? '已从本机备份恢复账号和数据' : '已从本机镜像找回账号，自动登录');
      if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
        navigator.serviceWorker.register('sw.js').catch(function () { });
      }
      // 安卓壳：进来自动查一次新版页面（装好就重启，用户无感；失败静默）
      if (window.FITUpdate && FITUpdate.native()) {
        setTimeout(function () {
          try {
            FITUpdate.check(FITUpdate.getUrl(), function (res) {
              if (res && res.installed) location.reload();
            });
          } catch (e) { }
        }, 2500);
      }
    });
    window.addEventListener('hashchange', route);
    document.getElementById('tabbar').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-tab]') : null;
      if (!b) return;
      stopRest(); go(b.getAttribute('data-tab'));
    });

    // 安卓壳：把“账号 + 全部数据”定期写进原生备份文件，换端口/清缓存也能找回
    var bkT = null;
    function nativeBackupSoon() {
      if (!window.FitPlan || !FitPlan.backup) return;
      if (bkT) clearTimeout(bkT);
      bkT = setTimeout(function () {
        bkT = null;
        try { FitPlan.backup(JSON.stringify(A.exportAll())); } catch (e) { }
      }, 2500);
    }
    if (window.FitPlan && FitPlan.backup) {
      var _save = S.save;
      S.save = function () { var r = _save.apply(S, arguments); nativeBackupSoon(); return r; };
      ['register', 'login', 'logout', 'changePassword', 'deleteAccount'].forEach(function (k) {
        var f = A[k];
        if (typeof f !== 'function') return;
        A[k] = function () { var r = f.apply(A, arguments); nativeBackupSoon(); return r; };
      });
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState !== 'hidden') return;
        try { FitPlan.backup(JSON.stringify(A.exportAll())); } catch (e) { }
      });
      nativeBackupSoon();
    }

    // 回到前台：补算休息计时 + 补发提醒
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { resumeRest(); checkMissedNotify(); }
    });
    window.addEventListener('focus', function () { resumeRest(); checkMissedNotify(); });
    window.addEventListener('pageshow', function () { resumeRest(); });

    // 页面内通知（浏览器降级 / 休息结束）
    document.addEventListener('fitplan-notify', function (e) {
      var d = e.detail || {};
      if (d.title) toast(d.title + (d.body ? ' · ' + d.body : ''));
    });

    // 恢复未走完的休息计时（刷新/切后台后再回来）
    try {
      var raw = sessionStorage.getItem('fitplan.rest');
      if (raw) {
        var r = JSON.parse(raw);
        if (r && r.endAt && r.endAt > Date.now()) {
          restState = r;
          var sec = Math.round((r.endAt - Date.now()) / 1000);
          var el = document.createElement('div');
          el.id = 'rest'; el.className = 'rest-timer';
          el.innerHTML = '<span class="small muted">休息</span><b id="restNum">' + sec + 's</b><button class="btn icon" data-act="stop-rest">' + ic('x', 14) + '</button>';
          document.body.appendChild(el);
          restTimer = setInterval(tickRest, 500);
        } else {
          sessionStorage.removeItem('fitplan.rest');
        }
      }
    } catch (e) {}
  }

  var lastNotifyCheck = Date.now();
  function checkMissedNotify() {
    if (document.hidden) return;
    lastNotifyCheck = Date.now();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
