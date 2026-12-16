/* 练习场景展示名。新增场景时同步此目录，测试会校验练习页与目录一致。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PracticeScenes = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  var SCENE_NAMES = {
    'price-haggle': '客户砍价砍到你没脾气',
    'need-discovery': '客户说随便看看但其实有刚需',
    'fear-closing': '客户犹豫不决怎么临门一脚',
    'client-acquisition': '朋友圈 300 条没人理',
    'solution-design': '4 室学区房预算只有 400 万',
    'contract-signing': '签约当天客户反悔',
    'after-sale-service': '老客户要装修你管不管',
    'digital-tools': '门店要求用新系统你嫌麻烦',
    'empathy-anxiety': '客户焦虑到说话发抖',
    'judge-reconsider': '客户说我再想想真犹豫还是假拒绝',
    'responsibility-tax': '客户算错首付差 15 万你提醒吗',
    'ethics-yingyang': '业主要你做阴阳合同避税干不干',
    'service-post-sale': '业主急售你压价还是帮他提速',
    'empathy-angry': '客户生气拍桌子',
    'judge-two-houses': '两套房拿不定帮他选',
    'responsibility-key': '把客户钥匙搞丢了',
    'ethics-redpacket': '客户塞红包让你独家带看',
    'service-followup': '客户买完房半年了还管不管',
    'decor-quote-expensive': '客户说报价比隔壁贵 2 万',
    'decor-render-bigger': '客户说效果图要砸承重墙',
    'decor-live-budget': '客户发朋友圈问"装修要不要找设计师"',
    'decor-waterproof': '工长说防水不用做满 1.8 米',
    'decor-furniture-late': '客户说软装等硬装完再说',
    'decor-handoff-rush': '客户要赶紧签字搬进去',
    'decor-empathy-budget': '客户装修预算超了 8 万急哭了',
    'decor-empathy-tile-joint': '客户验收时瓷砖缝不齐拍桌子',
    'decor-judge-reconsider': '客户看完方案说我再想想真犹豫还是假拒绝',
    'decor-judge-two-schemes': '现代简约 vs 新中式拿不定帮他选',
    'decor-responsibility-budget': '客户签合同时预算算漏了橱柜增项差 3 万',
    'decor-responsibility-sample': '带客户看样板间碰坏了一块瓷砖',
    'decor-ethics-ghost': '业主要你合同写低价做增项避税干不干',
    'decor-ethics-bribe': '工长塞红包让你帮他隐瞒工期延误',
    'decor-service-followup': '客户装完半年了还管不管',
    'decor-service-rush': '客户要赶婚期能不能提前完工',
    'decor-briefing-confirm': '三方交底：图纸、点位与材料确认',
    'decor-pressure-record': '给水打压：读数与时长怎么记',
    'decor-rectification-review': '整改复核：不能只说“已经改了”',
  };

  function sceneName(sceneId, recordedName) {
    var name = String(recordedName || '').trim();
    if (name) return name;
    var id = String(sceneId || '');
    return SCENE_NAMES[id] || id || '场景练习';
  }

  return { SCENE_NAMES: SCENE_NAMES, sceneName: sceneName };
});
