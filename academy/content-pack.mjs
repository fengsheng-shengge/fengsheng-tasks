// 学习成长中心 · 内容包运行时（纯函数，Node 与浏览器共用）
// 唯一运行时数据源：CONTENT_PACKS 中登记的 JSON。
// 内容源在 docs/academy-content/（md + selfcheck），端侧只读这里登记的 JSON。

export const CONTENT_PACKS = Object.freeze({
  'PK-BK-DIM2': Object.freeze({
    packId: 'PK-BK-DIM2',
    path: '/data/academy-pk-bk-dim2.json',
    diagnosticPath: '/data/academy-pk-bk-dim2-diagnostic.json',
    practicePath: '/data/academy-pk-bk-dim2-practice-extension.json',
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
export const DIAGNOSTIC_POINTS_PER_ITEM = 20;

// 0 / 1 / 2 档行为锚点，内容源：docs/academy-content/20261220-BK-DIM2-demand-insight-v1.1.md §6 评分表。
export const BEHAVIOR_ANCHORS = Object.freeze({
  '资格核验': Object.freeze({
    2: '问全 4 项（户籍/社保或个税年限/名下房/贷款记录）+ 明确「官方审核为准」',
    1: '问了 1–2 项；未说官方审核',
    0: '没问资格；或说「包过/我帮您搞定」',
  }),
  '预算硬顶': Object.freeze({
    2: '追问硬顶 + 首付来源 + 月供',
    1: '只问总价或首付之一',
    0: '没追硬顶',
  }),
  '时间线': Object.freeze({
    2: '问到最晚入住 + 倒推',
    1: '问了时间，未倒推',
    0: '没问入住时间',
  }),
  '决策链': Object.freeze({
    2: '问出出钱 / 拍板 / 反对 ≥2 项并获得回应',
    1: '只问「谁做主」1 项',
    0: '没问家里人',
  }),
  '复述确认': Object.freeze({
    2: '复述 + 客户确认或纠正',
    1: '有复述，客户未确认',
    0: '没有复述（直接不通过）',
  }),
});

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

// 测 / 练两块补充 JSON 与主包分开存放，不改 M2 主 JSON。
export async function loadPackSupplements(packId, options = {}) {
  const meta = CONTENT_PACKS[packId];
  if (!meta || !meta.diagnosticPath || !meta.practicePath) throw new Error('学习包没有登记补充内容：' + packId);
  const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchImpl) throw new Error('当前环境没有 fetch，无法加载学习包补充内容');
  const read = async (url, label) => {
    const res = await fetchImpl(url, { cache: 'no-cache' });
    if (!res || res.ok === false) throw new Error(label + '加载失败 HTTP ' + (res && res.status));
    return res.json();
  };
  const [diagnostic, practice] = await Promise.all([
    read(meta.diagnosticPath, '诊断内容'),
    read(meta.practicePath, '练习内容'),
  ]);
  return { diagnostic, practice };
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

// 诊断（测）+ 练习轮次（练）的结构校验；不通过就不渲染，避免空壳。
export function validateSupplements(diagnostic, practice, dataset, pack) {
  const errs = [];
  const ok = (cond, msg) => { if (!cond) errs.push(msg); };
  if (!diagnostic || !practice || !dataset) return ['缺少 diagnostic / practice / dataset'];

  ok(diagnostic.packId === 'PK-BK-DIM2', 'diagnostic.packId 不一致');
  ok(diagnostic.dimensionCode === 'DIM-2', 'diagnostic 只能写 DIM-2');
  ok(diagnostic.scoring && diagnostic.scoring.questionCount === 5 && diagnostic.scoring.perQuestion === 20 && diagnostic.scoring.total === 100, 'diagnostic 计分必须是 5×20=100');
  ok(diagnostic.scoring && diagnostic.scoring.passLine === null, 'diagnostic 不得设合格线');

  const position = (dataset.positions || []).find((p) => p.code === 'BK' && p.domainCode === 'TRANSACTION');
  const compIds = position ? stageIds(position, 'competencies') : new Set();
  const types = new Set((dataset.assessmentTypes || []).map((t) => t.code));
  const questions = diagnostic.questions || [];
  ok(questions.length === 5, 'diagnostic 必须 5 题');
  ok(new Set(questions.map((q) => q.id)).size === questions.length, 'diagnostic 有重复 id');
  for (const q of questions) {
    ok(q.id && q.prompt && q.feedback && q.source, 'diagnostic 字段不全：' + (q.id || '?'));
    ok(types.has(q.assessmentType), 'diagnostic 题型未知：' + q.id);
    ok(compIds.has(q.competencyId), 'diagnostic 能力项未知：' + q.id);
    ok(['G1', 'G2', 'G3'].includes(q.objectiveId), 'diagnostic 目标非法：' + q.id);
    ok(Array.isArray(q.options) && q.options.length >= 2, 'diagnostic 选项不足：' + q.id);
    ok(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < (q.options || []).length, 'diagnostic 答案越界：' + q.id);
  }
  for (const gid of ['G1', 'G2', 'G3']) ok(questions.some((q) => q.objectiveId === gid), 'diagnostic 未覆盖目标：' + gid);

  ok(practice.packId === 'PK-BK-DIM2', 'practice.packId 不一致');
  const main = practice.main || {};
  ok(main.id && main.title && Array.isArray(main.hiddenInfo) && main.hiddenInfo.length === 5, '练习主场景必须含 5 条隐藏信息');
  const rounds = main.rounds || [];
  ok(rounds.length === 4, '练习主场景必须 4 轮');
  for (const round of rounds.filter((r) => Array.isArray(r.options))) {
    ok(round.options.length === 4, '练习轮次必须 4 个选项：' + round.id);
    ok(round.options.some((o) => o.key === round.correct), '练习正确项不存在：' + round.id);
    ok(round.options.every((o) => o.key && o.text && o.feedback), '练习逐项反馈缺失：' + round.id);
  }
  const recap = rounds.find((r) => r.required === true);
  ok(!!recap && !!recap.modelAnswer && !!recap.rule, '复述确认必须有答案句与规则');
  const variants = practice.variants || [];
  ok(variants.length === 2, '练习变式必须 2 个');
  ok(variants.every((v) => v.id && v.title && v.prompt && Array.isArray(v.questions) && v.questions.length > 0), '练习变式字段不全');

  if (pack) ok(pack.packId === diagnostic.packId && pack.packId === practice.packId, '补充内容与主包 packId 不一致');
  return errs;
}

export function scoreDiagnostic(diagnostic, answers) {
  const questions = (diagnostic && diagnostic.questions) || [];
  const perQuestion = Number((diagnostic && diagnostic.scoring && diagnostic.scoring.perQuestion) || DIAGNOSTIC_POINTS_PER_ITEM);
  const detail = questions.map((q) => {
    const given = answers ? answers[q.id] : null;
    const answered = given !== null && given !== undefined && given !== '';
    return {
      id: q.id,
      given: answered ? Number(given) : null,
      answer: Number(q.answer),
      correct: answered && Number(given) === Number(q.answer),
    };
  });
  const correct = detail.filter((d) => d.correct).length;
  return {
    correct,
    total: detail.length,
    score: correct * perQuestion,
    max: detail.length * perQuestion,
    detail,
  };
}

// 诊断只写 DIM-2，不动已存在的其他维度，也不补 0。
export function buildDiagnosticCareUpdate(care, score) {
  const next = care && typeof care === 'object' && !Array.isArray(care) ? { ...care } : {};
  const value = Number(score);
  if (!Number.isFinite(value)) return next;
  next.dim_scores = { ...(next.dim_scores || {}) };
  next.dim_scores['DIM-2'] = Math.max(0, Math.min(100, Math.round(value)));
  return next;
}

export function readDiagnosticScore(care) {
  const dims = care && care.dim_scores;
  const value = dims ? dims['DIM-2'] : null;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

// 练的记录走现有 fs_practice_journal_v1，只写 TRANSACTION 域，不碰其他域。
export function buildPracticeJournalUpdate(journal, { score, ts } = {}) {
  const next = journal && typeof journal === 'object' && !Array.isArray(journal) ? { ...journal } : {};
  const value = Math.max(0, Math.min(100, Math.round(Number(score))));
  if (!Number.isFinite(value)) return next;
  next.domains = { ...(next.domains || {}) };
  next.domains.TRANSACTION = { ...(next.domains.TRANSACTION || {}) };
  const key = 'PK-BK-DIM2-PRACTICE';
  const prev = next.domains.TRANSACTION[key] || {};
  next.domains.TRANSACTION[key] = {
    attempts: Number(prev.attempts || 0) + 1,
    bestScore: Math.max(Number(prev.bestScore || 0), value),
    lastScore: value,
    updatedAt: ts || new Date().toISOString(),
  };
  return next;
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

// 考→评写回：只有三层全过才产出 AcademyLedger.record 入参；pct 用知识层 score。
export function buildExamWriteback({ passed, knowledgeScore, positionId = 'BK', id, ts } = {}) {
  if (!passed) return null;
  const pct = Math.max(0, Math.min(100, Math.round(Number(knowledgeScore))));
  if (!Number.isFinite(pct)) return null;
  return {
    domain: 'TRANSACTION',
    dim: 'DIM-2',
    pct,
    score: pct,
    total: 100,
    mode: 'PK-BK-DIM2',
    positionId,
    id: String(id || ''),
    ts: ts || new Date().toISOString(),
  };
}

// 评：只读 DIM-2；没有记录时返回 tested=false，页面显示「未测」，不显示 0 分。
export function formatDim2Record(record) {
  if (!record) return { tested: false, text: '未测（不补 0）' };
  const best = Number(record.best);
  const last = Number(record.last);
  if (!Number.isFinite(best) || !Number.isFinite(last)) return { tested: false, text: '未测（不补 0）' };
  const date = typeof record.lastTs === 'string' && record.lastTs ? record.lastTs.slice(0, 10) : '';
  return {
    tested: true,
    best,
    last,
    lastTs: record.lastTs || '',
    text: '最好 ' + best + ' · 最近 ' + last + (date ? ' · ' + date : ''),
  };
}

// 评：下一步优先补最短板；全过后指向复测与 DIM-4（待批）。
export function buildNextStep({ knowledge, behavior, literacy } = {}) {
  if (!knowledge || !knowledge.passed) return { label: '回看 10 题错题，再考一次', href: '#exam' };
  if (!behavior || !behavior.passed) return { label: '回主场景重练，重点补 0 档维度', href: '#practice' };
  if (!literacy || !literacy.passed) return { label: '重看 3 条红线，再提交红线门', href: '#gate' };
  return { label: '7 天后复测；下一步进入 DIM-4 带看（待批）', href: '#learn' };
}
