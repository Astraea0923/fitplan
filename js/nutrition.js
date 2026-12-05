/* 健身计划 · 饮食增强：采购清单 / 替换表 / 外食估算 / 饮水目标 */
window.FITNutrition = (function () {
  'use strict';

  var CAT = {
    '生燕麦': '主食干货', '全麦面包': '主食干货', '荞麦面(生)': '主食干货', '米饭': '熟食/现做',
    '杂粮饭': '熟食/现做', '红薯': '蔬果', '土豆': '蔬果', '玉米': '蔬果',
    '鸡胸肉': '肉蛋奶', '去皮鸡腿肉': '肉蛋奶', '牛里脊': '肉蛋奶', '猪里脊': '肉蛋奶',
    '三文鱼': '肉蛋奶', '龙利鱼': '肉蛋奶', '虾仁': '肉蛋奶', '鸡蛋': '肉蛋奶',
    '全脂牛奶': '肉蛋奶', '无糖豆浆': '肉蛋奶', '无糖希腊酸奶': '肉蛋奶', '乳清蛋白粉': '肉蛋奶',
    '北豆腐': '肉蛋奶', '西兰花': '蔬果', '菠菜': '蔬果', '生菜': '蔬果', '油麦菜': '蔬果',
    '番茄': '蔬果', '黄瓜': '蔬果', '胡萝卜': '蔬果', '冬瓜': '蔬果', '菌菇': '蔬果',
    '香蕉': '蔬果', '苹果': '蔬果', '坚果': '干货调料', '橄榄油': '干货调料'
  };
  var ORDER = ['肉蛋奶', '蔬果', '主食干货', '熟食/现做', '干货调料'];

  /* 一周采购：把 7 天餐单按份量汇总，返回 [{cat, items:[{name, grams}]}] */
  function shoppingList(scale) {
    var D = window.FIT_DATA, C = window.FITCalc, s = scale || 1, sum = {};
    D.DAY_KEYS.forEach(function (k) {
      D.MEALS[k].forEach(function (meal) {
        (meal.items || meal).forEach(function (it) {
          var name = it[0], g = it[1] * s;
          sum[name] = (sum[name] || 0) + g;
        });
      });
    });
    var groups = {};
    Object.keys(sum).forEach(function (n) {
      var cat = CAT[n] || '干货调料';
      (groups[cat] = groups[cat] || []).push({ name: n, grams: Math.round(sum[n]) });
    });
    return ORDER.filter(function (c) { return groups[c]; }).map(function (c) {
      groups[c].sort(function (a, b) { return b.grams - a.grams; });
      return { cat: c, items: groups[c] };
    });
  }

  /* 按「你现在实际用的菜单」汇总一周采购（含 AI 菜谱 / 单点替换 / 自定义食材） */
  var GROUP_OF = { '主食': '主食干货', '蛋白': '肉蛋奶', '蔬菜': '蔬果', '水果': '蔬果', '脂肪': '干货调料', '调料': '干货调料' };
  function shoppingListFrom(dayPlans) {
    var D = window.FIT_DATA, sum = {};
    (dayPlans || []).forEach(function (dp) {
      (dp.plan || []).forEach(function (meal) {
        (meal.items || []).forEach(function (it) {
          if (!it || !it.name) return;
          sum[it.name] = (sum[it.name] || 0) + (it.grams || 0);
        });
      });
    });
    var groups = {};
    Object.keys(sum).forEach(function (n) {
      var cat = CAT[n] || GROUP_OF[(D.FOOD_CAT || {})[n]] || '干货调料';
      (groups[cat] = groups[cat] || []).push({ name: n, grams: Math.round(sum[n]) });
    });
    return ORDER.filter(function (c) { return groups[c]; }).map(function (c) {
      groups[c].sort(function (a, b) { return b.grams - a.grams; });
      return { cat: c, items: groups[c] };
    });
  }

  /* 替换表：同类互换（按 100g 可食部大致等价） */
  var SWAPS = [
    { cat: '蛋白质 · 每 100g 生重', note: '换着吃不容易腻，蛋白量基本不变',
      pairs: [
        ['鸡胸肉 100g', '虾仁 110g / 龙利鱼 110g / 牛里脊 90g'],
        ['鸡蛋 2 个（100g）', '鸡胸肉 50g / 无糖希腊酸奶 150g'],
        ['乳清蛋白粉 25g', '鸡蛋 110g / 无糖希腊酸奶 200g'],
        ['北豆腐 200g', '鸡蛋 150g / 虾仁 120g']
      ] },
    { cat: '碳水 · 熟重', note: '主食按熟重换，生米 100g ≈ 熟饭 260g',
      pairs: [
        ['米饭 200g', '杂粮饭 200g / 红薯 190g'],
        ['红薯 200g', '土豆 220g / 玉米 180g'],
        ['生燕麦 50g', '全麦面包 75g / 荞麦面(生) 45g']
      ] },
    { cat: '蔬菜 · 不限量', note: '绿叶菜、瓜类、菌菇随便加，热量极低',
      pairs: [
        ['西兰花 200g', '菠菜 / 油麦菜 / 生菜 200g'],
        ['番茄 200g', '黄瓜 200g / 冬瓜 250g']
      ] },
    { cat: '脂肪 · 每天定量', note: '坚果和油最容易超标，用勺量',
      pairs: [
        ['坚果 25g', '橄榄油 12g / 牛油果 60g'],
        ['橄榄油 10g', '坚果 20g']
      ] }
  ];

  /* 外食估算：一份大约多少，怎么点 */
  var OUT = [
    { name: '快餐盖饭（鸡腿/牛肉）', kcal: [650, 900], p: [25, 40], tip: '米饭吃 2/3，肉选烤/卤不选炸，酱汁少浇。' },
    { name: '兰州拉面 / 牛肉面', kcal: [600, 850], p: [20, 30], tip: '加一份牛肉，面留 1/3，汤别喝完。' },
    { name: '麻辣烫', kcal: [500, 800], p: [25, 40], tip: '选清汤，多点肉和豆制品，少丸子少粉，蘸料只放醋蒜。' },
    { name: '汉堡套餐', kcal: [900, 1300], p: [30, 45], tip: '单点汉堡 + 无糖饮料，薯条换沙拉。' },
    { name: '火锅', kcal: [800, 1500], p: [40, 60], tip: '清汤锅，涮肉和菜，麻酱换生抽+蒜+醋，主食半份。' },
    { name: '烧烤 / 夜宵', kcal: [700, 1200], p: [30, 50], tip: '烤鸡翅去皮，多烤蔬菜，别配啤酒。' },
    { name: '沙拉（轻食店）', kcal: [350, 650], p: [20, 35], tip: '酱料单独放，只用一半；不够就加一份鸡胸。' },
    { name: '家常炒菜', kcal: [500, 800], p: [20, 35], tip: '先夹菜再吃饭，油多的菜过一下水。' }
  ];

  /* 饮水：体重 × 35ml，训练日 +500ml */
  function waterTarget(kg, trainDay) {
    var ml = Math.round((kg * 35 + (trainDay ? 500 : 0)) / 100) * 100;
    return Math.max(1500, ml);
  }

  /* 某天菜单的总蛋白，用于提示“这天够不够” */
  function dayProtein(dayKey, kcal) {
    var C = window.FITCalc;
    return C.dayTotals(dayKey, kcal || 2700).p;
  }

  return { shoppingList: shoppingList, shoppingListFrom: shoppingListFrom, SWAPS: SWAPS, OUT: OUT, waterTarget: waterTarget, dayProtein: dayProtein, CAT: CAT };
})();
