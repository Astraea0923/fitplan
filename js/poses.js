/* 动作姿势示意图 + 该动作练到的肌肉（自绘，离线可用）
   FIT_POSE.figure(name)  → 120×120 火柴人，按动作摆姿势（带杠铃/哑铃/器械/地面）
   FIT_POSE.muscles(labels) → 小人体，高亮这个动作练到的肌肉（数据来自 bodymap.js）
   肌群数据来源：react-body-highlighter（MIT），见 bodymap.js 文件头 */
(function () {
  var LIME = '#c9f24a';
  var DIM = '#3b4b5c';
  var BASE = '#1e2b39';

  var SLUG = {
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

  // 姿势：spine 脊柱 [肩, 髋]；armL/armR [肩, 肘, 腕]；legL/legR [髋, 膝, 踝]
  var P = {
    bench: {
      head: [24, 70], spine: [[31, 74], [72, 77]],
      armL: [[45, 74], [45, 60], [45, 44]], armR: [[49, 76], [50, 62], [50, 46]],
      legL: [[72, 77], [84, 94], [100, 94]], legR: [[72, 77], [82, 98], [97, 99]],
      props: [{ t: 'rect', x: 12, y: 84, w: 96, h: 5, r: 3 }, { t: 'bar', a: [28, 44], b: [66, 44] }],
      cap: '躺平 · 杠在胸上方推'
    },
    pushup: {
      head: [22, 58], spine: [[29, 62], [92, 84]],
      armL: [[34, 65], [34, 80], [34, 95]], armR: [[40, 67], [40, 82], [40, 95]],
      legL: [[92, 84], [98, 92], [108, 96]], legR: [[92, 84], [96, 94], [106, 98]],
      props: [{ t: 'line', a: [14, 97], b: [112, 97] }],
      cap: '身体一条线 · 手撑地'
    },
    squat: {
      head: [60, 22], spine: [[60, 30], [57, 54]],
      armL: [[58, 33], [52, 28], [45, 28]], armR: [[62, 33], [68, 28], [75, 28]],
      legL: [[56, 54], [40, 72], [42, 96]], legR: [[58, 54], [52, 78], [50, 97]],
      props: [{ t: 'bar', a: [42, 28], b: [78, 28] }, { t: 'line', a: [26, 98], b: [64, 98] }],
      cap: '屈髋屈膝 · 蹲到大腿接近水平'
    },
    lunge: {
      head: [56, 26], spine: [[56, 34], [56, 58]],
      armL: [[58, 38], [68, 54], [72, 68]], armR: [[54, 38], [64, 54], [68, 68]],
      legL: [[56, 58], [74, 72], [78, 97]], legR: [[56, 58], [40, 74], [32, 92]],
      props: [{ t: 'line', a: [20, 97], b: [92, 97] }],
      cap: '前腿屈、后腿沉 · 膝盖对脚尖'
    },
    deadlift: {
      head: [44, 26], spine: [[50, 32], [66, 52]],
      armL: [[54, 38], [50, 60], [48, 78]], armR: [[60, 42], [56, 62], [54, 80]],
      legL: [[66, 52], [62, 72], [60, 97]], legR: [[66, 52], [70, 74], [70, 97]],
      props: [{ t: 'bar', a: [34, 80], b: [74, 80] }, { t: 'line', a: [30, 98], b: [92, 98] }],
      cap: '背直 · 杠贴着腿起'
    },
    row: {
      head: [34, 34], spine: [[41, 40], [70, 58]],
      armL: [[46, 44], [50, 62], [52, 78]], armR: [[50, 47], [54, 64], [56, 78]],
      legL: [[70, 58], [72, 78], [70, 97]], legR: [[70, 58], [78, 78], [82, 97]],
      props: [{ t: 'bar', a: [38, 78], b: [72, 78] }, { t: 'line', a: [26, 98], b: [90, 98] }],
      cap: '俯身 · 手把杠/把手拉向腹部'
    },
    pull: {
      head: [60, 34], spine: [[60, 42], [60, 70]],
      armL: [[52, 44], [48, 32], [45, 20]], armR: [[68, 44], [72, 32], [75, 20]],
      legL: [[60, 70], [52, 86], [58, 96]], legR: [[60, 70], [68, 88], [74, 96]],
      props: [{ t: 'bar', a: [36, 18], b: [84, 18] }],
      cap: '悬挂 · 肩胛先下沉再拉'
    },
    press: {
      head: [58, 26], spine: [[58, 34], [58, 66]],
      armL: [[52, 38], [48, 28], [46, 18]], armR: [[64, 38], [70, 28], [74, 18]],
      legL: [[58, 66], [50, 82], [48, 97]], legR: [[58, 66], [66, 82], [68, 97]],
      props: [{ t: 'db', x: 46, y: 16, w: 74, y2: 16 }, { t: 'line', a: [36, 98], b: [82, 98] }],
      cap: '举过头顶 · 别耸肩塌腰'
    },
    lateral: {
      head: [60, 26], spine: [[60, 34], [60, 66]],
      armL: [[53, 38], [38, 40], [24, 38]], armR: [[67, 38], [82, 40], [96, 38]],
      legL: [[60, 66], [52, 82], [50, 97]], legR: [[60, 66], [68, 82], [70, 97]],
      props: [{ t: 'db', x: 22, y: 38, w: 98, y2: 38 }, { t: 'line', a: [38, 98], b: [84, 98] }],
      cap: '抬到肩高 · 小拇指略高'
    },
    curl: {
      head: [60, 26], spine: [[60, 34], [60, 66]],
      armL: [[53, 38], [52, 56], [58, 42]], armR: [[67, 38], [68, 56], [62, 42]],
      legL: [[60, 66], [52, 82], [50, 97]], legR: [[60, 66], [68, 82], [70, 97]],
      props: [{ t: 'db', x: 57, y: 40, w: 63, y2: 40 }, { t: 'line', a: [38, 98], b: [84, 98] }],
      cap: '大臂夹住不动 · 只转前臂'
    },
    pushdown: {
      head: [60, 26], spine: [[60, 34], [60, 66]],
      armL: [[53, 38], [52, 56], [50, 74]], armR: [[67, 38], [68, 56], [70, 74]],
      legL: [[60, 66], [52, 82], [50, 97]], legR: [[60, 66], [68, 82], [70, 97]],
      props: [{ t: 'line', a: [50, 8], b: [50, 74] }, { t: 'line', a: [70, 8], b: [70, 74] }],
      cap: '大臂贴身体 · 只伸肘'
    },
    plank: {
      head: [24, 56], spine: [[31, 60], [94, 80]],
      armL: [[38, 64], [36, 80], [34, 95]], armR: [[44, 66], [42, 82], [40, 95]],
      legL: [[94, 80], [100, 90], [110, 95]], legR: [[94, 80], [98, 92], [108, 97]],
      props: [{ t: 'line', a: [16, 97], b: [114, 97] }],
      cap: '肘在肩下 · 臀别塌别撅'
    },
    crunch: {
      head: [74, 44], spine: [[66, 50], [40, 70]],
      armL: [[64, 52], [58, 44], [64, 40]], armR: [[60, 54], [54, 46], [60, 42]],
      legL: [[40, 70], [58, 58], [44, 40]], legR: [[40, 70], [62, 60], [50, 42]],
      props: [{ t: 'line', a: [16, 74], b: [96, 74] }],
      cap: '下背贴地 · 用腹肌卷起来'
    },
    bridge: {
      head: [18, 66], spine: [[25, 70], [58, 74]],
      armL: [[30, 74], [26, 84], [22, 94]], armR: [[36, 76], [32, 86], [28, 94]],
      legL: [[58, 74], [70, 60], [78, 92]], legR: [[58, 74], [74, 62], [84, 92]],
      props: [{ t: 'line', a: [12, 96], b: [100, 96] }],
      cap: '脚跟发力 · 臀顶起来停 1 秒'
    },
    calf: {
      head: [60, 24], spine: [[60, 32], [60, 66]],
      armL: [[52, 36], [48, 52], [46, 66]], armR: [[68, 36], [72, 52], [74, 66]],
      legL: [[60, 66], [56, 82], [56, 94]], legR: [[60, 66], [64, 82], [64, 94]],
      props: [{ t: 'line', a: [36, 98], b: [84, 98] }, { t: 'tip', a: [56, 94], b: [56, 88] }],
      cap: '踮到最高 · 停一下再落'
    },
    cardio: {
      head: [58, 26], spine: [[58, 34], [56, 64]],
      armL: [[52, 38], [40, 48], [34, 60]], armR: [[64, 38], [76, 46], [82, 56]],
      legL: [[56, 64], [40, 80], [30, 96]], legR: [[56, 64], [72, 82], [84, 92]],
      props: [{ t: 'line', a: [20, 98], b: [100, 98] }, { t: 'arrow', a: [96, 60], b: [112, 54] }],
      cap: '步幅打开 · 呼吸跟节奏'
    },
    legcurl: {
      head: [22, 78], spine: [[29, 80], [72, 82]],
      armL: [[36, 80], [34, 92], [40, 92]], armR: [[42, 82], [40, 94], [46, 94]],
      legL: [[72, 82], [88, 88], [80, 68]], legR: [[72, 82], [90, 92], [84, 72]],
      props: [{ t: 'rect', x: 14, y: 88, w: 96, h: 5, r: 3 }],
      cap: '趴着把小腿往臀勾'
    }
  };

  var RULES = [
    [/平板支撑|支撑|鸟狗|死虫|侧桥/, 'plank'],
    [/卷腹|仰卧起坐|举腿|两头起/, 'crunch'],
    [/臀桥|髋|蚌式|外展|内收|后踢|夹臀/, 'bridge'],
    [/提踵|小腿/, 'calf'],
    [/腿弯举|腿屈伸|腿举|哈克/, 'legcurl'],
    [/硬拉|早安式|山羊|挺身|髋铰链/, 'deadlift'],
    [/箭步|弓步|保加利亚|登台阶/, 'lunge'],
    [/深蹲|蹲跳|哈克深蹲/, 'squat'],
    [/卧推|飞鸟|夹胸|俯卧撑|臂屈伸|推胸|史密斯/, 'bench'],
    [/引体|下拉|面拉|直臂|悬垂/, 'pull'],
    [/划船|T 杠|杠铃划船|坐姿划船/, 'row'],
    [/侧平举|侧平|前平举|飞鸟展肩/, 'lateral'],
    [/下压|臂屈伸|三头|仰卧臂/, 'pushdown'],
    [/弯举|腕弯|二头/, 'curl'],
    [/推举|推肩|肩推|阿诺德|直立划船|耸肩/, 'press'],
    [/跑|走|单车|划船机|跳绳|波比|爬山|游泳|椭圆|爬楼|开合|跳/, 'cardio']
  ];

  function poseOf(name) {
    var s = String(name || '');
    for (var i = 0; i < RULES.length; i++) if (RULES[i][0].test(s)) return RULES[i][1];
    return 'press';
  }

  function poly(pts, w, color) {
    if (!pts || pts.length < 2) return '';
    return '<polyline points="' + pts.map(function (p) { return p[0] + ',' + p[1]; }).join(' ') +
      '" fill="none" stroke="' + (color || LIME) + '" stroke-width="' + (w || 4) + '" stroke-linecap="round" stroke-linejoin="round"/>';
  }

  function figure(name) {
    var p = P[poseOf(name)] || P.press;
    var out = '<svg viewBox="0 0 120 120" class="pose-svg" aria-hidden="true">';

    // 器材 / 地面（先画，压在人后面）
    (p.props || []).forEach(function (o) {
      if (o.t === 'rect') out += '<rect x="' + o.x + '" y="' + o.y + '" width="' + o.w + '" height="' + o.h + '" rx="' + (o.r || 2) + '" fill="' + DIM + '"/>';
      if (o.t === 'line') out += '<line x1="' + o.a[0] + '" y1="' + o.a[1] + '" x2="' + o.b[0] + '" y2="' + o.b[1] + '" stroke="' + DIM + '" stroke-width="3" stroke-linecap="round"/>';
      if (o.t === 'bar') {
        out += '<line x1="' + o.a[0] + '" y1="' + o.a[1] + '" x2="' + o.b[0] + '" y2="' + o.b[1] + '" stroke="' + LIME + '" stroke-width="3.4" stroke-linecap="round"/>';
        out += '<circle cx="' + o.a[0] + '" cy="' + o.a[1] + '" r="5" fill="none" stroke="' + LIME + '" stroke-width="3"/>';
        out += '<circle cx="' + o.b[0] + '" cy="' + o.b[1] + '" r="5" fill="none" stroke="' + LIME + '" stroke-width="3"/>';
      }
      if (o.t === 'db') {
        out += '<line x1="' + o.x + '" y1="' + o.y + '" x2="' + o.w + '" y2="' + o.y2 + '" stroke="' + LIME + '" stroke-width="3.2" stroke-linecap="round"/>';
        out += '<circle cx="' + o.x + '" cy="' + o.y + '" r="3.4" fill="' + LIME + '"/>';
        out += '<circle cx="' + o.w + '" cy="' + o.y2 + '" r="3.4" fill="' + LIME + '"/>';
      }
      if (o.t === 'arrow') {
        out += '<path d="M' + o.a[0] + ',' + o.a[1] + ' L' + o.b[0] + ',' + o.b[1] + '" stroke="' + DIM + '" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="3 3"/>';
      }
      if (o.t === 'tip') {
        out += '<path d="M' + o.a[0] + ',' + o.a[1] + ' L' + o.b[0] + ',' + o.b[1] + '" stroke="' + DIM + '" stroke-width="2" stroke-linecap="round"/>';
      }
    });

    // 人
    out += '<g stroke="' + LIME + '" fill="none" stroke-linecap="round" stroke-linejoin="round">';
    out += poly(p.spine, 5.4);
    out += poly(p.armL, 3.6) + poly(p.armR, 3.6);
    out += poly(p.legL, 4.2) + poly(p.legR, 4.2);
    out += '</g>';
    if (p.head) out += '<circle cx="' + p.head[0] + '" cy="' + p.head[1] + '" r="7" fill="' + LIME + '"/>';
    out += '</svg>';
    return out;
  }

  // ---------- 肌肉图 ----------
  var ANT = ['chest', 'front-deltoids', 'biceps', 'abs', 'obliques', 'quadriceps', 'forearm', 'abductors'];
  var POST = ['trapezius', 'upper-back', 'lower-back', 'back-deltoids', 'triceps', 'gluteal', 'hamstring', 'calves', 'left-soleus', 'right-soleus', 'adductor', 'forearm'];

  function slugsOf(labels) {
    var out = [];
    (labels || []).forEach(function (m) {
      (SLUG[m] || []).forEach(function (s) { if (out.indexOf(s) < 0) out.push(s); });
    });
    return out;
  }

  function polyPath(points, fill) {
    var d = '';
    points.forEach(function (pt) {
      var n = String(pt).trim().split(/[\s,]+/).map(Number);
      var seg = '';
      for (var i = 0; i + 1 < n.length; i += 2) seg += (seg ? ' L' : 'M') + n[i] + ',' + n[i + 1];
      if (seg) d += seg + ' Z';
    });
    return '<path d="' + d + '" fill="' + fill + '" stroke="#2b4054" stroke-width=".5"/>';
  }

  function muscles(labels) {
    var keep = slugsOf(labels);
    var body = window.FIT_BODY || { anterior: [], posterior: [] };
    var a = keep.filter(function (s) { return ANT.indexOf(s) >= 0; }).length;
    var b = keep.filter(function (s) { return POST.indexOf(s) >= 0; }).length;
    var useAnt = a >= b;
    var list = useAnt ? body.anterior : body.posterior;
    var out = '<svg viewBox="0 8 100 186" class="mus-svg" aria-hidden="true">' +
      '<defs><linearGradient id="mgm" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="#e6ff86"/><stop offset="1" stop-color="#9ed01c"/></linearGradient></defs>';
    list.forEach(function (g) {
      var on = keep.indexOf(g.m) >= 0;
      out += polyPath(g.p, on ? 'url(#mgm)' : BASE);
    });
    if (useAnt) out += '<ellipse cx="50" cy="12.4" rx="9.1" ry="11.8" fill="' + BASE + '" stroke="#2b4054" stroke-width=".5"/>';
    out += '</svg>';
    return { html: out, side: useAnt ? '正面' : '背面' };
  }

  window.FIT_POSE = {
    SLUG: SLUG,
    slugOf: slugsOf,
    figure: figure,
    muscles: muscles,
    caption: function (name) { var p = P[poseOf(name)] || P.press; return p.cap; },
    panel: function (name, info) {
      var mu = muscles((info && info.m) || []);
      return '<div class="pose-row">' +
        '<div class="pose-box">' + figure(name) + '<span class="pose-cap">' + (window.FIT_POSE.caption(name)) + '</span></div>' +
        '<div class="pose-box">' + mu.html + '<span class="pose-cap">练到 · ' + mu.side + '</span></div>' +
        '</div>';
    }
  };
})();
