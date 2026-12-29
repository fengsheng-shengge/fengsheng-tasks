// 学习包注册表（纯数据 + 纯函数，Node 与浏览器共用）
//
// 从 content-pack.mjs 拆出的原因：content-pack.mjs 依赖 pack-config-validator.mjs，
// 后者静态 import 'node:fs'，浏览器端 import 会直接失败。任何需要在浏览器里判断
// 「这门课有没有课件」的页面，只 import 本文件，不碰校验器。
//
// 唯一运行时数据源：这里登记的 JSON。新增包只改这一处，路由与入口自动跟随。

export const CONTENT_PACKS = Object.freeze({
  'PK-BK-DIM2': Object.freeze({
    packId: 'PK-BK-DIM2',
    packName: 'DIM-2 需求洞察·学习包',
    path: '/data/academy-pk-bk-dim2.json',
    diagnosticPath: '/data/academy-pk-bk-dim2-diagnostic.json',
    practicePath: '/data/academy-pk-bk-dim2-practice-extension.json',
    courseIds: Object.freeze(['BK-01', 'BK-02']),
    domainCode: 'TRANSACTION',
    positionCode: 'BK',
    dimensionCode: 'DIM-2',
  }),
  'PK-BK-03': Object.freeze({
    packId: 'PK-BK-03',
    packName: 'BK-03 房源核验六查',
    path: '/data/academy-pk-bk-03.json',
    diagnosticPath: null,
    practicePath: '/data/academy-pk-bk-03-practice-extension.json',
    courseIds: Object.freeze(['BK-03']),
    domainCode: 'TRANSACTION',
    positionCode: 'BK',
    dimensionCode: 'DIM-3',
  }),
  'PK-BK-04': Object.freeze({
    packId: 'PK-BK-04',
    packName: 'BK-04 匹配逻辑说清与硬伤披露',
    path: '/data/academy-pk-bk-04.json',
    diagnosticPath: null,
    practicePath: '/data/academy-pk-bk-04-practice-extension.json',
    courseIds: Object.freeze(['BK-04']),
    domainCode: 'TRANSACTION',
    positionCode: 'BK',
    dimensionCode: 'DIM-3',
  }),
  'PK-BK-07': Object.freeze({
    packId: 'PK-BK-07',
    packName: 'BK-07 合同条款与阴阳合同风险',
    path: '/data/academy-pk-bk-07.json',
    diagnosticPath: null,
    practicePath: '/data/academy-pk-bk-07-practice-extension.json',
    courseIds: Object.freeze(['BK-07']),
    domainCode: 'TRANSACTION',
    positionCode: 'BK',
    dimensionCode: 'DIM-5',
  }),
  'PK-BK-09': Object.freeze({
    packId: 'PK-BK-09',
    packName: 'BK-09 交房瑕疵处理与转介绍设计',
    path: '/data/academy-pk-bk-09.json',
    diagnosticPath: null,
    practicePath: '/data/academy-pk-bk-09-practice-extension.json',
    courseIds: Object.freeze(['BK-09']),
    domainCode: 'TRANSACTION',
    positionCode: 'BK',
    dimensionCode: 'DIM-6',
  }),
});

// 课号 → 学习包：从注册表推导，新增包只改上面一处，路由与入口自动跟随。
// 课程仍以 BK-xx 存在于字典 courses[]，学习包不新增课号（126 门课不变）。
export const PACK_COURSE_ROUTES = Object.freeze(
  Object.keys(CONTENT_PACKS).reduce((routes, packId) => {
    for (const courseId of CONTENT_PACKS[packId].courseIds) {
      if (!(courseId in routes)) routes[courseId] = packId;
    }
    return routes;
  }, {}),
);

export function packIdForCourse(courseId) {
  return PACK_COURSE_ROUTES[String(courseId || '').trim().toUpperCase()] || '';
}

export function packPath(packId) {
  const meta = CONTENT_PACKS[packId];
  if (!meta) throw new Error('未注册学习包：' + packId + '（CONTENT_PACKS 无此 packId）');
  return meta.path;
}

// 包入口链接：课号 → 包 → 页面。domain/position 从注册表带出，页面再按 pack 读内容。
export function packEntryHref(packId, extra = {}) {
  const meta = CONTENT_PACKS[packId];
  if (!meta) return '';
  const params = new URLSearchParams();
  params.set('pack', packId);
  if (meta.domainCode) params.set('domain', meta.domainCode);
  if (meta.positionCode) params.set('position', meta.positionCode);
  Object.keys(extra).forEach((key) => {
    if (extra[key] != null && extra[key] !== '') params.set(key, String(extra[key]));
  });
  return '/academy/pack/?' + params.toString();
}
