// 岗位任务课 · 视图构建（纯函数，Node 与浏览器共用）
//
// 唯一数据源：
//   课程/阶段/能力项 → data/academy-v1.4.3.json（字典 positions[].stages[]）
//   课件是否上线     → academy/content-pack.mjs 的 CONTENT_PACKS（学习包注册表）
// 规则：
//   1. 课程列表只展示字典里该岗位真实存在的阶段与能力项，不自造课程名与正文。
//   2. 没有登记学习包的课程一律标 pending（课件待补），不给"已上线"承诺。
//   3. 进度只读既有本机键：fs_pack_micro_<packId>（学）、fs_academy_ledger_v1（考）。

export const ROLE_TASK_PATH = '/academy/role-courses/';
export const DECOR_TASK_PATH = '/academy/core-courses/?domain=DECOR';
export const MICRO_KEY_PREFIX = 'fs_pack_micro_';
export const LEDGER_KEY = 'fs_academy_ledger_v1';

// 家装岗位任务课已按九类学习身份上线（entry 级课件），本页只做入口，不重复造第二套课表。
export function isDecorDelegated(domainCode) {
  return String(domainCode || '').toUpperCase() === 'DECOR';
}

export function packIdByCourse(packRegistry) {
  const map = {};
  Object.keys(packRegistry || {}).forEach((packId) => {
    const courses = packRegistry[packId].courseIds || [];
    courses.forEach((courseId) => {
      if (!(courseId in map)) map[courseId] = packId;
    });
  });
  return map;
}

function uniq(list) {
  return list.filter((item, index) => item && list.indexOf(item) === index);
}

// 单岗位课程视图：阶段 → 课程 → 能力项 / 维度 / 题型；带 packId 与 status。
export function buildRoleTaskView(dataset, options = {}) {
  const domainCode = String(options.domainCode || '').toUpperCase();
  const positionCode = String(options.positionCode || '').toUpperCase();
  const packMap = options.packMap || packIdByCourse(options.packRegistry);
  const positions = (dataset && dataset.positions) || [];
  const position = positions.find((p) => p.domainCode === domainCode && p.code === positionCode) || null;
  if (!position) {
    return { domainCode, positionCode, position: null, stages: [], totals: { stageCount: 0, courseCount: 0, readyCount: 0, pendingCount: 0 } };
  }
  const courseIndex = new Map(((dataset && dataset.courses) || []).map((c) => [c.id, c]));
  const stages = (position.stages || []).map((stage) => {
    const byCourse = new Map();
    (stage.competencies || []).forEach((comp) => {
      const courseId = String(comp.courseId || '').trim();
      if (!courseId) return;
      if (!byCourse.has(courseId)) byCourse.set(courseId, []);
      byCourse.get(courseId).push(comp);
    });
    const courses = [...byCourse.entries()].map(([courseId, comps]) => {
      const meta = courseIndex.get(courseId) || {};
      const packId = packMap[courseId] || '';
      return {
        courseId,
        name: meta.name || comps[0].courseName || courseId,
        dimensions: uniq(comps.map((c) => c.dimension)),
        competencyCount: comps.length,
        competencies: comps.map((c) => ({ id: c.id, text: c.text, dimension: c.dimension })),
        assessments: uniq((meta.assessments || []).concat(comps.map((c) => String(c.assessment || '').split(/[：:]/)[0].trim()))),
        literacyCount: Number(meta.literacyCount || 0),
        packId,
        status: packId ? 'ready' : 'pending',
      };
    });
    return {
      id: stage.id,
      name: stage.name,
      gate: stage.gate || '',
      deliverable: stage.deliverable || '',
      courses,
    };
  }).filter((stage) => stage.courses.length > 0);

  const allCourses = stages.flatMap((stage) => stage.courses);
  return {
    domainCode,
    positionCode,
    position: { code: position.code, name: position.name, intro: position.intro || '', domain: position.domain || '' },
    stages,
    totals: {
      stageCount: stages.length,
      courseCount: allCourses.length,
      readyCount: allCourses.filter((c) => c.status === 'ready').length,
      pendingCount: allCourses.filter((c) => c.status === 'pending').length,
    },
  };
}

// 学：micro 完成节数 / 总节数。pack 未加载或结构异常时返回 total=null，页面显示"进度待载"。
export function packMicroProgress(rawMicroJson, pack) {
  let done = [];
  try {
    const parsed = typeof rawMicroJson === 'string' ? JSON.parse(rawMicroJson) : rawMicroJson;
    done = Array.isArray(parsed) ? parsed : [];
  } catch (e) { done = []; }
  const lessons = (pack && pack.microLessons) || [];
  if (!lessons.length) return { done: 0, total: null, completed: false };
  const ids = new Set(lessons.map((m) => m.id));
  const finished = done.filter((id) => ids.has(id)).length;
  return { done: finished, total: lessons.length, completed: finished === lessons.length };
}

// 考：从台账原始 JSON 里按 mode=packId 找最近一次成绩；不引入新的键。
export function packExamStatus(rawLedgerJson, domainCode, packId) {
  let ledger = null;
  try {
    ledger = typeof rawLedgerJson === 'string' ? JSON.parse(rawLedgerJson) : rawLedgerJson;
  } catch (e) { ledger = null; }
  const domain = String(domainCode || '').toUpperCase();
  const exams = (ledger && ledger.exams && ledger.exams[domain]) || {};
  let best = null;
  let last = null;
  let lastTs = '';
  Object.keys(exams).forEach((dim) => {
    const attempts = (exams[dim] && exams[dim].attempts) || [];
    attempts.forEach((attempt) => {
      if (!attempt || attempt.mode !== packId) return;
      const pct = Number(attempt.pct);
      if (!Number.isFinite(pct)) return;
      if (best == null || pct > best) best = pct;
      if (last == null || String(attempt.ts || '') >= lastTs) {
        last = pct;
        lastTs = String(attempt.ts || '');
      }
    });
  });
  return { taken: best != null, best, last, lastTs };
}
