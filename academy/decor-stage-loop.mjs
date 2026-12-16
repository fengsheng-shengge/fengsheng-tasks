// 家装三岗位 × 15 阶段的学习上下文与本地结果聚合。
// 岗位/维度权重仍以 data/v3/dimensions_multi.json 为准；本模块不计算能力分、不生成验收结论。

export const DECOR_POSITIONS = Object.freeze({
  DSGN: Object.freeze({ positionId: 'DESIGNER', name: '全案设计师' }),
  MGR: Object.freeze({ positionId: 'PM_DECOR', name: '项目经理' }),
  TRADES: Object.freeze({ positionId: 'CRAFTSMAN', name: '技术工人' }),
  PROJ: Object.freeze({ positionId: 'FOREMAN', name: '工长交付' }),
  QA: Object.freeze({ positionId: 'QA_INSPECTOR', name: '质检监理' }),
});

const DIM_NAMES = Object.freeze({
  // 与 care-test 的 DECOR 卷及 data/v3/dimensions_multi.json 一致。
  'DIM-1': '品牌获客',
  'DIM-2': '住户画像',
  'DIM-3': '全案设计',
  'DIM-4': '方案呈现',
  'DIM-5': '施工交底',
  'DIM-6': '交付兑现',
  'DIM-7': '数字化工具',
  // 兼容旧 domain-config.js / 历史报告中的同 ID 异名，仅用于读取已有测评分。
  'DIM-2_ALIASES': ['方案呈现'],
  'DIM-3_ALIASES': ['透明报价'],
  'DIM-4_ALIASES': ['合同解读'],
  'DIM-5_ALIASES': ['施工管理'],
  'DIM-6_ALIASES': ['验收标准'],
});

// sceneIds 只链接已经存在的练习。exact=直接对应；related=同维度/相邻能力的通用场景。
// 没有真实工种对话时保留 related，并在页面明确“相关通用场景”，不伪造专属题库。
const STAGE_ROWS = [
  ['DSGN', 'd1', '现场勘测', 'DIM-2', '住户画像与现场勘测',
    ['JZ-D1-001', 'JZ-D1-002'], ['decor-render-bigger', 'decor-live-budget'], 'related',
    '现有练习覆盖需求沟通与结构红线，并非量房操作专属对话。'],
  ['DSGN', 'd2', '全案方案', 'DIM-3', '全案设计与方案呈现',
    ['JZ-D2-001', 'JZ-ABIL-DSGN-002'], ['decor-render-bigger', 'decor-judge-two-schemes'], 'related',
    '练习覆盖方案取舍与风格沟通，不替代完整方案设计训练。'],
  ['DSGN', 'd3', '合同&报价', 'DIM-4', '报价呈现与合同沟通',
    ['JZ-D3-001', 'JZ-D3-003'], ['decor-quote-expensive', 'decor-responsibility-budget'], 'exact',
    '报价异议、漏项与增项沟通可直接练习；并非本阶段专属试卷。'],
  ['DSGN', 'd4', '硬装交底', 'DIM-5', '施工交底与材料确认',
    ['JZ-D4-001', 'JZ-D4-002', 'JZ-P2-003'], ['decor-waterproof'], 'related',
    '现有场景练防水交底，其他交底事项请结合知识词条与现场清单。'],
  ['DSGN', 'd5', '软装定制', 'DIM-3', '全案预算与软装衔接',
    ['JZ-D5-001', 'JZ-D5-003'], ['decor-furniture-late'], 'exact',
    '软装预算、进场顺序与合同沟通可直接练习。'],
  ['DSGN', 'd6', '验收交付', 'DIM-6', '交付验收与质保移交',
    ['JZ-D6-001', 'JZ-D6-002'], ['decor-handoff-rush', 'decor-empathy-tile-joint'], 'exact',
    '练习覆盖催签与瓷砖整改沟通；不替代真实现场验收。'],

  ['MGR', 'm1', '预算管控', 'DIM-5', '施工预算与材料采购协同',
    ['JZ-M1-001', 'JZ-M1-002'], ['decor-quote-expensive'], 'related',
    '现有场景练报价与预算沟通，不是项目成本核算专属模拟。'],
  ['MGR', 'm2', '团队协调', 'DIM-5', '工种排班与多方协同',
    ['JZ-M2-001', 'JZ-M2-002'], ['decor-waterproof', 'decor-ethics-bribe'], 'related',
    '练习覆盖班组沟通与工期责任，不生成真实排班或工资结论。'],
  ['MGR', 'm3', '工期推进', 'DIM-5', '工期节点与客户沟通',
    ['JZ-P3-002', 'JZ-M2-003'], ['decor-service-rush', 'decor-ethics-bribe'], 'related',
    '练习覆盖赶工与延期沟通，不自动计算项目工期。'],
  ['MGR', 'm4', '质量巡检', 'DIM-5', '节点验收与整改闭环',
    ['JZ-M3-001', 'JZ-M3-002', 'JZ-P4-002'], ['decor-waterproof', 'decor-handoff-rush'], 'related',
    '练习覆盖防水与催签沟通；隐蔽工程验收必须以真实现场证据为准。'],

  ['TRADES', 't0', '放线工', 'DIM-5', '施工定位与图纸确认',
    ['JZ-T0-001', 'JZ-T0-002', 'JZ-T0-003'], ['decor-waterproof'], 'related',
    '暂无放线专属对话；可先练施工沟通，并学习本阶段真实词条。'],
  ['TRADES', 't1', '水电工', 'DIM-5', '水电施工与测试留证',
    ['JZ-T1-001', 'JZ-T1-002', 'JZ-STD-HYD-001'], ['decor-waterproof'], 'related',
    '暂无水电开槽/打压专属对话；防水场景仅用于班组沟通。'],
  ['TRADES', 't2', '泥瓦工', 'DIM-5', '瓷砖、防水与找平施工',
    ['JZ-T2-001', 'JZ-T2-002', 'JZ-T2-003'], ['decor-waterproof', 'decor-empathy-tile-joint'], 'related',
    '练习覆盖防水要求与瓷砖问题沟通，不是工艺操作仿真。'],
  ['TRADES', 't3', '木工', 'DIM-5', '吊顶、柜体与成品安装',
    ['JZ-T3-001', 'JZ-T3-002', 'JZ-T3-003'], ['decor-furniture-late'], 'related',
    '暂无木工专属对话；软装进场场景仅用于工序衔接沟通。'],
  ['TRADES', 't4', '油漆工', 'DIM-6', '涂饰施工与完工自检',
    ['JZ-T4-001', 'JZ-T4-002', 'JZ-T4-003'], ['decor-empathy-tile-joint', 'decor-handoff-rush'], 'related',
    '暂无油漆专属对话；可练验收整改沟通，不替代工艺实操。'],
  ['PROJ', 'p1', '现场复核与进场准备', 'DIM-5', '施工交底',
    ['JZ-P1-001', 'JZ-P1-002', 'JZ-P3-003', 'JZ-T1-003'], ['decor-briefing-confirm'], 'related',
    '先完成现场复核和安全红线确认；没有逐题场景时使用 AI 对练。'],
  ['PROJ', 'p2', '拆改、图纸与材料交接', 'DIM-5', '施工交底',
    ['JZ-P2-001', 'JZ-P2-002', 'JZ-MAT-004', 'JZ-T1-003'], ['decor-responsibility-sample'], 'related',
    '把图纸疑问、拆改限制和材料不符项在施工前书面留痕。'],
  ['PROJ', 'p3', '水电隐蔽与施工组织', 'DIM-5', '施工交底',
    ['JZ-P4-002', 'JZ-STD-HYD-001', 'JZ-STD-HYD-003', 'JZ-STD-ACC-015'], ['decor-pressure-record'], 'exact',
    '学习打压和电路验收依据，记录真实读数；未核验不得标记合格。'],
  ['PROJ', 'p4', '泥木吊顶与中期整改', 'DIM-5', '施工交底',
    ['JZ-P4-003', 'JZ-T2-001', 'JZ-T3-001', 'JZ-PROC-002'], ['decor-empathy-tile-joint'], 'exact',
    '按位置记录空鼓、吊顶和柜体问题，整改后逐项复核。'],
  ['PROJ', 'p5', '油漆安装与硬装检查', 'DIM-6', '交付兑现',
    ['JZ-P5-001', 'JZ-P5-003', 'JZ-STD-AIR-006'], ['decor-rectification-review'], 'related',
    '完成硬装自检和问题清单，未闭环项不带入竣工交付。'],
  ['PROJ', 'p6', '竣工交付与质保交接', 'DIM-6', '交付兑现',
    ['JZ-P6-001', 'JZ-STD-ACC-005', 'JZ-D6-002'], ['decor-handoff-rush', 'decor-service-followup'], 'exact',
    '练习如实交付和后续回访，保留整改复核与质保记录。'],
  ['QA', 'q1', '材料与成品进场验收', 'DIM-5', '施工交底',
    ['JZ-MAT-003', 'JZ-MAT-004', 'JZ-STD-ACC-007'], ['decor-responsibility-sample'], 'exact',
    '记录材料批次、凭证和不符项；学习成绩不等于材料检测结论。'],
  ['QA', 'q2', '水电与防水隐蔽验收', 'DIM-5', '施工交底',
    ['JZ-P4-002', 'JZ-STD-ACC-015', 'JZ-STD-ACC-016', 'JZ-STD-HYD-001', 'JZ-RULE-002'], ['decor-pressure-record'], 'exact',
    '逐项录入管材、压力、时长、压降、电路与防水证据；没有现场数据就保留待核验。'],
  ['QA', 'q3', '泥木中期质量检查', 'DIM-5', '施工交底',
    ['JZ-P4-003', 'JZ-T2-001', 'JZ-T3-001', 'JZ-T4-003'], ['decor-empathy-tile-joint'], 'exact',
    '把问题写到具体位置和检查项，明确责任人与复核要求。'],
  ['QA', 'q4', '竣工资料与整改复核', 'DIM-6', '交付兑现',
    ['JZ-P5-001', 'JZ-P5-003', 'JZ-STD-AIR-006', 'JZ-STD-ACC-009', 'JZ-M3-003'], ['decor-rectification-review'], 'exact',
    '只有人工复核和证据齐全才关闭问题；系统不会根据考试分数自动判定整改合格。'],
];

// 岗位归一化单一口径：工作台五岗位（DSGN/PROJ/MGR/TRADES/QA）↔ 目录 roleId
// （DESIGNER/FOREMAN/PM_DECOR/CRAFTSMAN/QA_INSPECTOR）↔ 旧链接写法，一律映射到工作台 key。
export const POSITION_ALIASES = Object.freeze({
  DSGN: 'DSGN', DESIGNER: 'DSGN',
  PROJ: 'PROJ', FOREMAN: 'PROJ',
  MGR: 'MGR', PM_DECOR: 'MGR', PROJ_MGR: 'MGR',
  TRADES: 'TRADES', CRAFTSMAN: 'TRADES',
  QA: 'QA', QA_INSPECTOR: 'QA',
});

export const ROLE_ID_BY_POSITION = Object.freeze({
  DSGN: 'DESIGNER', PROJ: 'FOREMAN', MGR: 'PM_DECOR', TRADES: 'CRAFTSMAN', QA: 'QA_INSPECTOR',
});

export function normalizePosition(value) {
  const raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return POSITION_ALIASES[raw] || '';
}

export function roleIdOf(value) {
  const key = normalizePosition(value) || (typeof value === 'string' ? value.trim().toUpperCase() : '');
  return ROLE_ID_BY_POSITION[key] || '';
}

export const DECOR_STAGES = STAGE_ROWS.map(row => {
  const [position, key, name, dim, courseName, entryIds, sceneIds, practiceMatch, practiceNote] = row;
  const stage = {
    domain: 'DECOR',
    position,
    positionId: DECOR_POSITIONS[position].positionId,
    key,
    name,
    dim,
    dimName: DIM_NAMES[dim],
    courseName,
    entryIds,
    sceneIds,
    practiceMatch,
    practiceNote,
    reportType: 'generic',
    reportSample: null,
  };
  if (position === 'MGR' && key === 'm4') {
    stage.reportSample = '/reports/sample-decor.html?domain=DECOR&position=PM_DECOR&scene=d5';
  }
  return Object.freeze(stage);
});

const STAGE_INDEX = new Map(DECOR_STAGES.map(stage => [stage.position + ':' + stage.key, stage]));

export function getDecorStage(position, key) {
  return STAGE_INDEX.get(String(position || '').toUpperCase() + ':' + String(key || '').toLowerCase()) || null;
}

export function stagesForPosition(position) {
  return DECOR_STAGES.filter(stage => stage.position === position);
}

export function buildStageHref(path, stage, extra) {
  if (!stage) return path;
  const params = new URLSearchParams();
  if (path === '/home-design/') {
    params.set('role', stage.position);
    params.set('stage', stage.key);
  } else {
    params.set('domain', 'DECOR');
    params.set('position', stage.positionId);
    params.set('stage', stage.key);
    params.set('from', 'home-design');
  }
  Object.entries(extra || {}).forEach(([key, value]) => {
    if (value != null && value !== '') params.set(key, String(value));
  });
  return path + '?' + params.toString();
}

export function buildAcademyHref(path, stage, extra) {
  const options = Object.assign({ dim: stage && stage.dim }, extra || {});
  return buildStageHref(path, stage, options);
}

export function readJson(storage, key, fallback) {
  try {
    const raw = storage && typeof storage.getItem === 'function' ? storage.getItem(key) : null;
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// 仅用于家装阶段卡片：无 domain 的旧成绩仍由 ExamResultsStore/画像按原口径兼容，
// 但不能在工作台被误显示为明确的家装阶段成绩。
export function strictDecorExamResults(all) {
  const result = {};
  if (!isRecord(all)) return result;
  Object.keys(all).forEach(dim => {
    const value = all[dim];
    if (!isRecord(value)) return;
    let decor = null;
    if (isRecord(value.by_domain) && isRecord(value.by_domain.DECOR)) {
      decor = value.by_domain.DECOR;
    } else if (!value.by_domain && value.domain === 'DECOR') {
      decor = value;
    }
    if (decor) result[dim] = decor;
  });
  return result;
}

export function readStrictDecorExams(storage) {
  return strictDecorExamResults(readJson(storage, 'fs_exam_results', {}));
}

function finiteScore(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function practiceJournal(raw) {
  if (!raw) return { version: 1, domains: {} };
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return isRecord(parsed) && isRecord(parsed.domains) ? parsed : { domains: {} };
  } catch {
    return { domains: {} };
  }
}

function contextKey(stage) {
  return stage.positionId + '__' + stage.key;
}

export function stagePracticeRecords(raw, stage) {
  const empty = { attempts: 0, bestScore: null, lastScore: null, lastPracticedAt: null, lastAttempt: null, records: [], relatedHistory: [] };
  if (!stage) return empty;
  const journal = practiceJournal(raw);
  const scenes = isRecord(journal.domains.DECOR) ? journal.domains.DECOR : {};
  const key = contextKey(stage);
  const records = [];
  const relatedHistory = [];

  stage.sceneIds.forEach(sceneId => {
    const scene = scenes[sceneId];
    if (!isRecord(scene)) return;
    const context = isRecord(scene.contexts) ? scene.contexts[key] : null;
    if (context && Number(context.attempts) > 0) {
      records.push({ sceneId, ...context });
    } else if (Number(scene.attempts) > 0 || Object.keys(scene.contexts || {}).length) {
      const otherContexts = isRecord(scene.contexts)
        ? Object.entries(scene.contexts).filter(([key, value]) => key !== contextKey && isRecord(value) && Number(value.attempts) > 0)
        : [];
      if (Number(scene.attempts) > 0 || otherContexts.length) {
        relatedHistory.push({
          sceneId,
          attempts: Number(scene.attempts) > 0 ? Number(scene.attempts) : otherContexts.reduce((sum, [, value]) => sum + Number(value.attempts || 0), 0),
          bestScore: finiteScore(scene.bestScore),
          lastScore: finiteScore(scene.lastScore),
        });
      }
    }
  });

  const attempts = records.reduce((sum, record) => sum + (Number(record.attempts) || 0), 0);
  const bestScores = records.map(record => finiteScore(record.bestScore)).filter(value => value != null);
  const latest = records.slice().sort((a, b) => String(b.lastPracticedAt || '').localeCompare(String(a.lastPracticedAt || '')))[0];
  const rawAttempt = latest && isRecord(latest.lastAttempt) ? latest.lastAttempt : null;
  const lastAttempt = rawAttempt ? {
    timestamp: typeof rawAttempt.timestamp === 'string' ? rawAttempt.timestamp : (latest.lastPracticedAt || null),
    sceneId: typeof rawAttempt.sceneId === 'string' ? rawAttempt.sceneId : latest.sceneId,
    score: finiteScore(rawAttempt.score),
    choices: Array.isArray(rawAttempt.choices) ? rawAttempt.choices.filter(choice => isRecord(choice) && typeof choice.text === 'string' && choice.text.trim()).slice(0, 20).map(choice => ({
      idx: Number.isInteger(choice.idx) ? choice.idx : null,
      text: choice.text.slice(0, 1000),
      feedback: choice.feedback === 'good' ? 'good' : 'bad',
      fbText: typeof choice.fbText === 'string' ? choice.fbText.slice(0, 2000) : '',
    })) : [],
    entryIds: Array.isArray(rawAttempt.entryIds) ? [...new Set(rawAttempt.entryIds.filter(id => typeof id === 'string'))].slice(0, 10) : [],
  } : null;
  return {
    attempts,
    bestScore: bestScores.length ? Math.max(...bestScores) : null,
    lastScore: latest ? finiteScore(latest.lastScore) : null,
    lastPracticedAt: latest && latest.lastPracticedAt || null,
    lastAttempt,
    records,
    relatedHistory,
  };
}

export function careScoreForStage(care, stage) {
  if (!isRecord(care) || !stage) return null;
  if (care.domain && care.domain !== 'DECOR') return null;
  const scores = isRecord(care.dim_scores) ? care.dim_scores : {};
  const names = [stage.dimName].concat(DIM_NAMES[stage.dim + '_ALIASES'] || []);
  for (const name of names) {
    const value = finiteScore(scores[name]);
    if (value != null) return value;
  }
  return null;
}

const NEXT_ACTION_KEYS = ['learn', 'practice', 'exam', 'assess', 'result'];

// 唯一主行动只负责引导，不锁定流程；显式 step 供任务清单使用。
export function stageNextAction(status, explicitStep) {
  if (NEXT_ACTION_KEYS.includes(explicitStep)) return { key: explicitStep, explicit: true };
  if (!status || !status.knowledge || !status.knowledge.complete) return { key: 'learn', explicit: false };
  if (!status.practice || !status.practice.attempts) return { key: 'practice', explicit: false };
  if (!status.exam || status.exam.pct == null) return { key: 'exam', explicit: false };
  if (!status.care || status.care.pct == null) return { key: 'assess', explicit: false };
  return { key: 'result', explicit: false };
}

export function stageLearningStatus(input) {
  const options = input || {};
  const stage = options.stage;
  const progress = isRecord(options.courseProgress) ? options.courseProgress : {};
  const doneRows = Array.isArray(progress[stage.dim]) ? progress[stage.dim] : [];
  const validRows = doneRows.filter(index => Number.isInteger(index) && index >= 0 && index < options.chapterCount);
  const done = new Set(validRows).size;
  const total = Number.isInteger(options.chapterCount) && options.chapterCount > 0 ? options.chapterCount : 5;
  const exam = isRecord(options.exams) ? options.exams[stage.dim] : null;
  const practice = stagePracticeRecords(options.practiceRaw, stage);
  const readIds = new Set(Array.isArray(options.readEntryIds) ? options.readEntryIds : []);
  const read = stage.entryIds.filter(id => readIds.has(id)).length;
  const status = {
    knowledge: {
      read,
      total: stage.entryIds.length,
      complete: read >= stage.entryIds.length,
      nextEntryId: stage.entryIds.find(id => !readIds.has(id)) || stage.entryIds[0],
    },
    course: { done, total, complete: total > 0 && done >= total },
    exam: { pct: exam ? finiteScore(exam.pct) : null, timestamp: exam && exam.timestamp || null },
    care: { pct: careScoreForStage(options.care, stage) },
    practice,
  };
  status.nextAction = stageNextAction(status).key;
  return status;
}

export function stageReportPrefill(input) {
  const options = input || {};
  const stage = options.stage;
  const practice = options.practiceSummary || stagePracticeRecords(null, stage);
  const examPct = options.exam && finiteScore(options.exam.pct);
  const carePct = options.care && finiteScore(options.care.pct);
  const course = options.course || { done: 0, total: 5, complete: false };
  const knowledge = options.knowledge || { read: 0, total: stage.entryIds.length };
  const lines = [
    '以下仅为本机系统训练记录，不是现场事实、项目检测数据或专业验收结论。',
    `阶段：${stage.positionId} / ${stage.key} ${stage.name}`,
    `本阶段家装知识词条：已打开并确认 ${knowledge.read}/${knowledge.total} 条（主动阅读标记，不等同于专业认证）。`,
    `本阶段来源的场景练习：${practice.attempts || 0} 次${practice.lastScore == null ? '' : `，最近一轮 ${practice.lastScore} 分（训练评分，不是现场评分或能力分）`}。`,
    `对应维度通用考核：${examPct == null ? '未记录家装域成绩' : `${examPct} 分（不是本阶段专属试卷）`}。`,
    `对应维度能力测评：${carePct == null ? '未记录' : `${carePct} 分`}。`,
  ];
  return {
    serviceScene: `${DECOR_POSITIONS[stage.position].name} · ${stage.name}（${stage.key}）`,
    clientNeeds: '',
    facts: lines.join('\n'),
    sources: '风声本站 localStorage 学习记录；请另行填写真实现场记录、文件与核验来源。',
    risks: '待核验：现场情况、合同与图纸、材料品牌型号、隐蔽影像、整改复查及客户确认均需以真实资料为准。系统训练记录不得作为验收合格、整改完成或责任认定依据。',
    nextActions: '待补充：由实际服务人员填写现场待办、责任人、约定时间及复查方式；未确定的信息不要代填。',
  };
}

export function stageHomeHref(stage) {
  return buildStageHref('/home-design/', stage);
}

export const REPORT_PREFILL_KEY = 'fs_decor_report_prefill_v1';
const REPORT_TEXT_FIELDS = ['clientName', 'city', 'storeName', 'serviceScene', 'clientNeeds', 'facts', 'sources', 'risks', 'nextActions'];

// sessionStorage 只是跨页面的一次性预填通道，不是报告存储。
export function consumeDecorReportPrefill(storage) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  let raw = null;
  try { raw = storage.getItem(REPORT_PREFILL_KEY); } catch { return null; }
  if (!raw) return null;
  try { storage.removeItem(REPORT_PREFILL_KEY); } catch { /* 仍只消费本次内存值 */ }
  try {
    const parsed = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.type !== 'generic' || !isRecord(parsed.data)) return null;
    const data = {};
    REPORT_TEXT_FIELDS.forEach(name => {
      if (typeof parsed.data[name] === 'string') data[name] = parsed.data[name].slice(0, 12000);
    });
    return Object.keys(data).length ? { type: 'generic', data } : null;
  } catch {
    return null;
  }
}
