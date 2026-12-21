// 学习成长中心 · 内容包运行时（纯函数，Node 与浏览器共用）
// 唯一运行时数据源：CONTENT_PACKS 中登记的 JSON。
// 内容源在 docs/academy-content/（md + selfcheck），端侧只读这里登记的 JSON。

export const CONTENT_PACKS = Object.freeze({
  'PK-BK-DIM2': Object.freeze({
    packId: 'PK-BK-DIM2',
    path: '/data/academy-pk-bk-dim2.json',
    courseIds: Object.freeze(['BK-01', 'BK-02']),
  }),
});

// 课号 → 学习包。课程仍以 BK-01 / BK-02 存在于 v1.4.2 的 courses[]，不新增 127 号课。
export const PACK_COURSE_ROUTES = Object.freeze({
  'BK-01': 'PK-BK-DIM2',
  'BK-02': 'PK-BK-DIM2',
});

// 屏上必显的 4 句硬话（交接单 §屏上必显）
export const PACK_HARD_LINES = Object.freeze([
  '已收录 3 条做法 / 条数不等于重要度',
  '复述确认 0 档 → 不通过；任一业务维度 0 档 → 不通过',
  '素养 3 题全对才通过（不计入 100 分）',
  '未测维度不补 0',
]);

export const KNOWLEDGE_POINTS_PER_ITEM = 10;
export const KNOWLEDGE_PASS_LINE = 80;
export const BEHAVIOR_PASS_LINE = 80;

export function packIdForCourse(courseId) {
  return PACK_COURSE_ROUTES[String(courseId || '').trim().toUpperCase()] || '';
}

export function packPath(packId) {
  const meta = CONTENT_PACKS[packId];
  if (!meta) throw new Error('未知学习包：' + packId);
  return meta.path;
}

export async function loadContentPack(packId, options = {}) {
  const meta = CONTENT_PACKS[packId];
  if (!meta) throw new Error('未知学习包：' + packId);
  const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchImpl) throw new Error('当前环境没有 fetch，无法加载学习包');
  const res = await fetchImpl(meta.path, { cache: 'no-cache' });
  if (!res || res.ok === false) throw new Error('学习包加载失败 HTTP ' + (res && res.status));
  return res.json();
}

function stageIds(position, key) {
  return new Set((position.stages || []).flatMap((stage) => (stage[key] || []).map((x) => x.id)));
}

export function validateContentPack(pack, dataset) {
  const errs = [];
  const ok = (cond, msg) => { if (!cond) errs.push(msg); };
  if (!pack || !dataset) return ['缺少 pack 或 dataset'];

  const meta = CONTENT_PACKS[pack.packId];
  ok(!!meta, 'packId 未在 CONTENT_PACKS 登记：' + pack.packId);
  ok(pack.packName === 'DIM-2 需求洞察·学习包', 'packName 不一致');
  ok(pack.domainCode === 'TRANSACTION' && pack.positionCode === 'BK' && pack.dimensionCode === 'DIM-2', 'scope 必须是 TRANSACTION/BK/DIM-2');

  ok(Array.isArray(pack.courseIds) && pack.courseIds.length === 2, 'courseIds 必须 2 个');
  ok(JSON.stringify((pack.courseIds || []).slice().sort()) === JSON.stringify(['BK-01', 'BK-02']), 'courseIds 必须是 BK-01/BK-02');
  ok((pack.courseIds || []).every((id) => (dataset.courses || []).some((c) => c.id === id)), 'courseIds 有课号不在 v1.4.2 courses[]');
  ok((dataset.courses || []).length === (dataset.stats || {}).courses, 'courses.length 与 stats.courses 不一致');
  ok(!(dataset.courses || []).some((c) => c.id === pack.packId), '学习包不得写入 courses[]');

  const position = (dataset.positions || []).find((p) => p.domainCode === pack.domainCode && p.code === pack.positionCode);
  ok(!!position, 'v1.4.2 找不到岗位 BK');
  const compIds = position ? stageIds(position, 'competencies') : new Set();
  const litIds = position ? stageIds(position, 'literacy') : new Set();
  ok((pack.competencyIds || []).every((id) => compIds.has(id)), 'competencyIds 有未知能力项');
  ok((pack.literacyIds || []).length === 3 && (pack.literacyIds || []).every((id) => litIds.has(id)), 'literacyIds 必须有 3 个且在 v1.4.2 中');

  ok(pack.duration && pack.duration.lessons === 24 && pack.duration.quiz === 10 && pack.duration.total === 34, 'duration 必须是 24/10/34');
  ok(pack.duration && pack.duration.lessons + pack.duration.quiz === pack.duration.total, 'duration 合计不一致');

  ok(Array.isArray(pack.objectives) && pack.objectives.length === 3, 'objectives 必须 3 条');
  ok(new Set((pack.objectives || []).map((o) => o.competencyId)).size === 3, '3 条目标必须一条对一条能力项');
  ok((pack.objectives || []).every((o) => o.id && o.text && compIds.has(o.competencyId)), 'objectives 字段或能力项不合法');

  ok(Array.isArray(pack.microLessons) && pack.microLessons.length === 3, 'microLessons 必须 3 节');
  ok((pack.microLessons || []).every((m) => m.id && m.title && m.minutes === 8 && Array.isArray(m.keyPoints)), 'microLessons 每节必须 8 分钟且含要点');
  ok((pack.microLessons || []).reduce((n, m) => n + Number(m.minutes || 0), 0) === (pack.duration || {}).lessons, 'micro 分钟合计 != duration.lessons');

  const types = new Set(((dataset.assessmentTypes) || []).map((t) => t.code));
  const items = pack.items || [];
  ok(items.length === 10, 'items 必须 10 题');
  ok(new Set(items.map((it) => it.id)).size === items.length, 'items 有重复 id');
  for (const it of items) {
    ok(it.id && it.prompt && it.assessmentType && it.feedback && it.source, 'item 字段不全：' + (it.id || '?'));
    ok(types.has(it.assessmentType), 'item 题型不在 assessmentTypes：' + it.id + ' ' + it.assessmentType);
    ok(compIds.has(it.competencyId), 'item competencyId 未知：' + it.id);
    ok(['G1', 'G2', 'G3'].includes(it.objectiveId), 'item objectiveId 非法：' + it.id);
    ok(Array.isArray(it.options) && it.options.length >= 2, 'item options 不足：' + it.id);
    ok(Number.isInteger(it.answer) && it.answer >= 0 && it.answer < (it.options || []).length, 'item answer 越界：' + it.id);
  }
  for (const gid of ['G1', 'G2', 'G3']) ok(items.some((it) => it.objectiveId === gid), '目标没有对应题：' + gid);

  const gates = pack.literacyGate || [];
  ok(gates.length === 3, 'literacyGate 必须 3 题');
  ok(new Set(gates.map((g) => g.literacyId)).size === 3, '3 道红线门必须覆盖 3 个不同素养 ID');
  for (const g of gates) {
    ok(litIds.has(g.literacyId), '红线门 literacyId 未知：' + g.id);
    ok(types.has(g.assessmentType), '红线门题型不在 assessmentTypes：' + g.id);
    ok(Array.isArray(g.options) && g.options.length >= 2, '红线门 options 不足：' + g.id);
    ok(Number.isInteger(g.answer) && g.answer >= 0 && g.answer < (g.options || []).length, '红线门 answer 越界：' + g.id);
    ok(g.feedback && g.source, '红线门缺反馈或来源：' + g.id);
  }

  const tiers = (pack.scoring || {}).tiers || [];
  ok(tiers.length === 5, 'scoring.tiers 必须 5 维');
  ok(tiers.reduce((n, t) => n + Number(t.full || 0), 0) === 100, 'scoring 满分 != 100');
  ok(tiers.reduce((n, t) => n + Number(t.mid || 0), 0) === 60, 'scoring 1 档合计 != 60');
  ok(tiers.every((t) => Number(t.mid) === Math.round(Number(t.full) * 0.6)), 'scoring 1 档必须满分×0.6 四舍五入');
  ok(tiers.every((t) => ['G1', 'G2', 'G3'].includes(t.goal)), 'scoring tier goal 非法');
  ok((pack.scoring || {}).passSuggested === 80, 'scoring.passSuggested 必须是 80');

  return errs;
}

export function scoreKnowledge(items, answers) {
  const detail = (items || []).map((it) => {
    const given = answers ? answers[it.id] : null;
    const answered = given !== null && given !== undefined && given !== '';
    return {
      id: it.id,
      given: answered ? Number(given) : null,
      answer: Number(it.answer),
      correct: answered && Number(given) === Number(it.answer),
    };
  });
  const correct = detail.filter((d) => d.correct).length;
  const score = correct * KNOWLEDGE_POINTS_PER_ITEM;
  return {
    correct,
    totalItems: detail.length,
    score,
    max: detail.length * KNOWLEDGE_POINTS_PER_ITEM,
    passed: detail.length > 0 && score >= KNOWLEDGE_PASS_LINE,
    detail,
  };
}

// 红线门必须 3 题全对，且不计入 100 分。
export function evaluateLiteracyGate(gates, answers) {
  const detail = (gates || []).map((g) => {
    const given = answers ? answers[g.id] : null;
    return { id: g.id, literacyId: g.literacyId, given: given == null ? null : Number(given), answer: Number(g.answer), correct: Number(given) === Number(g.answer) };
  });
  const wrong = detail.filter((d) => !d.correct).map((d) => d.id);
  return { passed: detail.length === 3 && wrong.length === 0, allCorrect: wrong.length === 0, wrong, detail };
}

export function scoreBehavior(tiers, levels) {
  const detail = (tiers || []).map((t) => {
    const raw = levels ? Number(levels[t.name]) : NaN;
    const level = [0, 1, 2].includes(raw) ? raw : null;
    return {
      name: t.name,
      level,
      points: level === 2 ? Number(t.full) : level === 1 ? Number(t.mid) : 0,
      goal: t.goal,
    };
  });
  const complete = detail.every((d) => d.level !== null);
  const score = detail.reduce((n, d) => n + d.points, 0);
  const vetoReasons = complete ? detail.filter((d) => d.level === 0).map((d) => d.name + ' 0 档') : [];
  return {
    complete,
    score,
    max: 100,
    vetoed: vetoReasons.length > 0,
    vetoReasons,
    passed: complete && vetoReasons.length === 0 && score >= BEHAVIOR_PASS_LINE,
    detail,
  };
}

export function evaluatePack({ knowledge, behavior, literacy }) {
  const layers = {
    knowledge: {
      passed: !!(knowledge && knowledge.passed),
      score: knowledge ? knowledge.score : 0,
      passLine: KNOWLEDGE_PASS_LINE,
    },
    behavior: {
      passed: !!(behavior && behavior.passed),
      score: behavior ? behavior.score : 0,
      passLine: BEHAVIOR_PASS_LINE,
      vetoed: !!(behavior && behavior.vetoed),
    },
    literacy: {
      passed: !!(literacy && literacy.passed),
      wrong: literacy ? literacy.wrong : [],
    },
  };
  return {
    passed: layers.knowledge.passed && layers.behavior.passed && layers.literacy.passed,
    layers,
  };
}
