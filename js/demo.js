/* 动作示意动画（离线、纯 SVG+CSS，不是真人视频）
 * 说明：按动作所属的「发力模式」给一个通用火柴人动画，帮你看懂方向与节奏；
 *       真正学动作还是看要点文字（每个动作 3 条关键 + 2 条常见错误）。
 * 用法：FIT_DEMO.svg('杠铃卧推') → '<div class="dm dm-press">...</div>'
 */
(function (global) {
  var PATTERNS = [
    { k: 'press', label: '推 · 向外延伸', match: ['卧推', '推举', '推胸', '飞鸟', '俯卧撑', '双杠', '臂屈伸', '三头下压', '夹胸', '上斜'] },
    { k: 'pull', label: '拉 · 向身体收', match: ['划船', '下拉', '引体', '硬拉', '下压', '面拉', '弯举'] },
    { k: 'squat', label: '蹲 · 屈髋屈膝', match: ['深蹲', '箭步', '腿举', '腿屈伸', '髋外展', '臀桥', '蚌式', '分腿蹲'] },
    { k: 'core', label: '核心 · 卷曲收紧', match: ['卷腹', '举腿', '平板', '鸟狗', '腹', '躯干'] },
    { k: 'cardio', label: '有氧 · 交替发力', match: ['跑', '走', '跳', '绳', '波比', '爬山', '登山', '划船机', '爬楼梯', '游泳', '药球', '壶铃'] },
    { k: 'hold', label: '静态 · 保持张力', match: ['支撑', '静蹲', '拉伸'] }
  ];

  function patternOf(name) {
    var n = String(name || '');
    for (var i = 0; i < PATTERNS.length; i++) {
      var p = PATTERNS[i];
      for (var j = 0; j < p.match.length; j++) {
        if (n.indexOf(p.match[j]) >= 0) return p;
      }
    }
    return { k: 'press', label: '示意动作' };
  }

  function svg(name) {
    var p = patternOf(name);
    return '<div class="dm dm-' + p.k + '" role="img" aria-label="' + p.label + ' 示意动画">' +
      '<svg viewBox="0 0 200 130" width="100%" height="100%" preserveAspectRatio="xMidYMid meet">' +
      '<g class="dm-floor"><line x1="24" y1="118" x2="176" y2="118"/></g>' +
      '<g class="dm-fig">' +
      '<circle class="dm-head" cx="100" cy="26" r="11"/>' +
      '<line class="dm-torso" x1="100" y1="38" x2="100" y2="82"/>' +
      '<line class="dm-arm-l" x1="100" y1="48" x2="74" y2="70"/>' +
      '<line class="dm-arm-r" x1="100" y1="48" x2="126" y2="70"/>' +
      '<line class="dm-leg-l" x1="100" y1="82" x2="84" y2="116"/>' +
      '<line class="dm-leg-r" x1="100" y1="82" x2="116" y2="116"/>' +
      '</g>' +
      '</svg><div class="dm-cap">' + p.label + ' · 示意，不是真人视频</div></div>';
  }

  global.FIT_DEMO = { svg: svg, patternOf: patternOf, patterns: PATTERNS };
})(window);
