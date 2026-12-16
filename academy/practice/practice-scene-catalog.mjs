// 仅用于进度统计与一致性测试；场景正文和选项仍以 practice/index.html 为准。
export const PRACTICE_SCENE_CATALOG = {
  TRANSACTION: [
    ['price-haggle', 'DIM-4'],
    ['need-discovery', 'DIM-2'],
    ['fear-closing', 'DIM-4'],
    ['client-acquisition', 'DIM-1'],
    ['solution-design', 'DIM-3'],
    ['contract-signing', 'DIM-5'],
    ['after-sale-service', 'DIM-6'],
    ['digital-tools', 'DIM-7'],
    ['empathy-anxiety', 'SOFT-1'],
    ['judge-reconsider', 'SOFT-2'],
    ['responsibility-tax', 'SOFT-3'],
    ['ethics-yingyang', 'SOFT-4'],
    ['service-post-sale', 'SOFT-5'],
    ['empathy-angry', 'SOFT-1'],
    ['judge-two-houses', 'SOFT-2'],
    ['responsibility-key', 'SOFT-3'],
    ['ethics-redpacket', 'SOFT-4'],
    ['service-followup', 'SOFT-5'],
  ],
  DECOR: [
    ['decor-quote-expensive', 'DIM-3'],
    ['decor-render-bigger', 'DIM-1'],
    ['decor-live-budget', 'DIM-2'],
    ['decor-waterproof', 'DIM-5'],
    ['decor-furniture-late', 'DIM-4'],
    ['decor-handoff-rush', 'DIM-6'],
    ['decor-empathy-budget', 'SOFT-1'],
    ['decor-empathy-tile-joint', 'SOFT-1'],
    ['decor-judge-reconsider', 'SOFT-2'],
    ['decor-judge-two-schemes', 'SOFT-2'],
    ['decor-responsibility-budget', 'SOFT-3'],
    ['decor-responsibility-sample', 'SOFT-3'],
    ['decor-ethics-ghost', 'SOFT-4'],
    ['decor-ethics-bribe', 'SOFT-4'],
    ['decor-service-followup', 'SOFT-5'],
    ['decor-service-rush', 'SOFT-5'],
    // 家装闭环样板场景（施工交底确认 / 打压记录 / 整改复核），与其他场景同口径计入 DECOR 目录
    ['decor-briefing-confirm', 'DIM-5'],
    ['decor-pressure-record', 'DIM-5'],
    ['decor-rectification-review', 'DIM-6'],
  ],
};

PRACTICE_SCENE_CATALOG.SPECIAL = PRACTICE_SCENE_CATALOG.TRANSACTION;
// ASSET / AFTER 与 SPECIAL 一样复用交易场景，只按域分别统计进度
PRACTICE_SCENE_CATALOG.ASSET = PRACTICE_SCENE_CATALOG.TRANSACTION;
PRACTICE_SCENE_CATALOG.AFTER = PRACTICE_SCENE_CATALOG.TRANSACTION;

export function practiceSceneIds(domain) {
  const rows = PRACTICE_SCENE_CATALOG[domain] || PRACTICE_SCENE_CATALOG.TRANSACTION;
  return rows.map(row => row[0]);
}
