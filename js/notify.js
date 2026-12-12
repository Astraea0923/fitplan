/* 健身计划 · 通知与提醒
   平台优先级：Android APK 原生桥（FitPlan.notifyAt）→ 浏览器 Notification → 仅页面内提示。
   iOS 的 PWA 没有后台通知能力：锁屏不会响，回到前台由 app.js 用绝对时间补提示。 */
window.FITNotify = (function () {
  'use strict';

  function bridge() {
    return window.FitPlan && typeof window.FitPlan.notifyAt === 'function' ? window.FitPlan : null;
  }
  function hasNotif() { return typeof window.Notification !== 'undefined'; }

  function permission() {
    if (bridge()) return Promise.resolve('granted');
    if (!hasNotif()) return Promise.resolve('unsupported');
    return Promise.resolve(Notification.permission);
  }
  function request() {
    if (bridge() || !hasNotif()) return permission();
    try {
      var r = Notification.requestPermission();
      return r && r.then ? r : Promise.resolve(Notification.permission);
    } catch (e) { return Promise.resolve('denied'); }
  }

  var timers = {};

  function cancel(id) {
    if (timers[id]) { clearTimeout(timers[id]); delete timers[id]; }
    var b = bridge();
    if (b && typeof b.cancel === 'function') { try { b.cancel(id); } catch (e) {} }
  }

  function fire(title, body) {
    // 页面内广播，app.js 收到后弹 toast / 响铃
    try { document.dispatchEvent(new CustomEvent('fitplan-notify', { detail: { title: title, body: body } })); } catch (e) {}
  }

  function schedule(id, at, title, body) {
    cancel(id);
    var delay = at - Date.now();
    if (delay <= 0) return;
    var b = bridge();
    if (b) {
      try { b.notifyAt(id, title, body, at); } catch (e) {}
    }
    if (delay < 2000000000) {
      timers[id] = setTimeout(function () {
        delete timers[id];
        if (!document.hidden && hasNotif() && Notification.permission === 'granted') {
          try { new Notification(title, { body: body, icon: 'icons/icon-192.png', tag: id }); } catch (e) { fire(title, body); }
        } else {
          fire(title, body);
        }
      }, delay);
    }
  }

  function atClock(base, hh, mm) {
    var d = new Date(base.getTime());
    d.setHours(hh, mm, 0, 0);
    return d;
  }

  // 生成未来 48 小时内要触发的提醒
  function nextEvents(rem, trainDays) {
    var out = [];
    var now = new Date();
    var end = now.getTime() + 48 * 3600 * 1000;

    // 训练提醒：默认 18:30，只在计划里的训练日提醒
    if (rem.training !== false) {
      var tt = rem.trainingTime || '18:30';
      var tp = tt.split(':');
      for (var i = 0; i < 7; i++) {
        var d = new Date(now.getTime() + i * 86400000);
        var wd = d.getDay(); // 0=Sun
        if (trainDays.indexOf(wd) < 0) continue;
        var t = atClock(d, +tp[0], +tp[1]);
        if (t.getTime() <= now.getTime() + 60000 || t.getTime() > end) continue;
        out.push({ id: 'train-' + t.toISOString().slice(0, 10), at: t.getTime(), title: '今天该练了', body: '打开健身计划，看一眼今天的课表。' });
      }
    }

    // 喝水：9:00–21:00 每 2 小时
    if (rem.water && rem.water.on !== false) {
      var from = (rem.water.from || 9), to = (rem.water.to || 21);
      for (var j = 0; j < 2; j++) {
        var day = new Date(now.getTime() + j * 86400000);
        for (var h = from; h <= to; h += 2) {
          var w = atClock(day, h, 0);
          if (w.getTime() <= now.getTime() + 60000 || w.getTime() > end) continue;
          out.push({ id: 'water-' + w.toISOString().slice(0, 13), at: w.getTime(), title: '喝水时间', body: '喝 1 杯水（约 250ml），别等渴了才喝。' });
        }
      }
    }

    // 每周复盘：周日 20:00
    if (rem.review !== false) {
      var rt = rem.reviewTime || '20:00';
      var rp = rt.split(':');
      for (var k = 0; k < 8; k++) {
        var rd = new Date(now.getTime() + k * 86400000);
        if (rd.getDay() !== 0) continue;
        var r2 = atClock(rd, +rp[0], +rp[1]);
        if (r2.getTime() <= now.getTime() + 60000 || r2.getTime() > end) continue;
        out.push({ id: 'review-' + r2.toISOString().slice(0, 10), at: r2.getTime(), title: '本周复盘', body: '体重 7 日均值、训练完成率、下周要不要改计划。' });
      }
    }
    return out;
  }

  function syncPrefs(rem, trainDays) {
    var list = nextEvents(rem || {}, trainDays || []);
    list.forEach(function (e) { schedule(e.id, e.at, e.title, e.body); });
    return list;
  }

  return {
    permission: permission, request: request,
    schedule: schedule, cancel: cancel,
    nextEvents: nextEvents, syncPrefs: syncPrefs,
    supported: function () { return !!bridge() || hasNotif(); }
  };
})();
