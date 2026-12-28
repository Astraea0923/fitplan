/* 健身计划 · 轻量 SVG 图表（无依赖） */
window.FITChart = (function () {
  'use strict';

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function smoothPath(pts) {
    if (pts.length < 2) return '';
    var d = 'M' + pts[0][0] + ',' + pts[0][1];
    for (var i = 1; i < pts.length; i++) {
      var p0 = pts[i - 1], p1 = pts[i];
      var cx = (p0[0] + p1[0]) / 2;
      d += ' C' + cx + ',' + p0[1] + ' ' + cx + ',' + p1[1] + ' ' + p1[0] + ',' + p1[1];
    }
    return d;
  }

  function line(el, series, opts) {
    opts = opts || {};
    var goal = opts.goal;
    var h = opts.height || 180;
    if (!series || series.length < 2) {
      el.innerHTML = '<div class="chart-empty">至少记录 2 次体重，曲线才会出现<br><span>下拉或点“记体重”开始</span></div>';
      return;
    }
    var vals = series.map(function (p) { return p.kg; });
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    if (goal && goal < min + 8 && goal > 0) { min = Math.min(min, goal); max = Math.max(max, goal); }
    var span = max - min || 1;
    min -= span * 0.15; max += span * 0.15;
    var W = 340, H = h, padL = 34, padR = 12, padT = 16, padB = 24;
    var iw = W - padL - padR, ih = H - padT - padB;

    function x(i) { return padL + (series.length === 1 ? iw / 2 : (i / (series.length - 1)) * iw); }
    function y(v) { return padT + (1 - (v - min) / (max - min)) * ih; }

    var pts = series.map(function (p, i) { return [x(i), y(p.kg)]; });
    var last = series[series.length - 1];

    // 7 点移动平均
    var avg = series.map(function (p, i) {
      var from = Math.max(0, i - 3), to = Math.min(series.length, i + 4);
      var sum = 0, n = 0;
      for (var j = from; j < to; j++) { sum += series[j].kg; n++; }
      return [x(i), y(sum / n)];
    });

    var gid = 'g' + Math.random().toString(36).slice(2, 7);
    var grid = '';
    for (var t = 0; t <= 3; t++) {
      var v = min + (max - min) * (t / 3);
      var yy = y(v);
      grid += '<line x1="' + padL + '" y1="' + yy + '" x2="' + (W - padR) + '" y2="' + yy + '" stroke="rgba(255,255,255,.06)" stroke-width="1"/>';
      grid += '<text x="' + (padL - 6) + '" y="' + (yy + 3.5) + '" text-anchor="end" font-size="9" fill="#5b6675">' + v.toFixed(1) + '</text>';
    }

    var goalLine = '';
    if (goal) {
      var gy = y(goal);
      goalLine = '<line x1="' + padL + '" y1="' + gy + '" x2="' + (W - padR) + '" y2="' + gy + '" stroke="#ff7a45" stroke-width="1" stroke-dasharray="4 4" opacity=".7"/>' +
        '<text x="' + (W - padR) + '" y="' + (gy - 5) + '" text-anchor="end" font-size="9" fill="#ff9d73">目标 ' + goal + '</text>';
    }

    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="linechart" preserveAspectRatio="none">' +
      '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#d4ff3f" stop-opacity=".28"/><stop offset="100%" stop-color="#d4ff3f" stop-opacity="0"/>' +
      '</linearGradient></defs>' + grid + goalLine +
      '<path d="' + smoothPath(pts) + ' L' + pts[pts.length - 1][0] + ',' + (padT + ih) + ' L' + pts[0][0] + ',' + (padT + ih) + ' Z" fill="url(#' + gid + ')"/>' +
      '<path d="' + smoothPath(avg) + '" fill="none" stroke="rgba(212,255,63,.45)" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="' + smoothPath(pts) + '" fill="none" stroke="#d4ff3f" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>' +
      pts.map(function (p) { return '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="2.5" fill="#0b0f14" stroke="#d4ff3f" stroke-width="1.5"/>'; }).join('') +
      '<circle cx="' + pts[pts.length - 1][0] + '" cy="' + pts[pts.length - 1][1] + '" r="5" fill="#d4ff3f" stroke="#0b0f14" stroke-width="2"/>' +
      '<text x="' + (W - padR) + '" y="' + (H - 6) + '" text-anchor="end" font-size="9" fill="#6b7686">' + esc(last.date.slice(5)) + '</text>' +
      '<text x="' + padL + '" y="' + (H - 6) + '" font-size="9" fill="#6b7686">' + esc(series[0].date.slice(5)) + '</text>' +
      '</svg><div class="chart-legend"><span><i class="dot lime"></i>体重</span><span><i class="dot faint"></i>7 日趋势</span></div>';
    el.innerHTML = svg;
  }

  function bars(el, items, opts) {
    opts = opts || {};
    var max = Math.max.apply(null, items.map(function (i) { return i.v; }).concat([1]));
    el.innerHTML = items.map(function (it) {
      var pct = Math.round((it.v / max) * 100);
      return '<div class="bar-row"><span class="bar-label">' + esc(it.label) + '</span>' +
        '<span class="bar-track"><i style="width:' + pct + '%"></i></span>' +
        '<span class="bar-val">' + esc(it.text || it.v) + '</span></div>';
    }).join('');
  }

  return { line: line, bars: bars };
})();
