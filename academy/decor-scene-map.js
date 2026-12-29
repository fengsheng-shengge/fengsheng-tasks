/* 家装工作台场景注册表：连接任务课、真实词条、练习、通用测考与报告。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root.DecorCatalog || require('./decor-catalog.js'));
  else root.DecorSceneMap = factory(root.DecorCatalog);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (catalog) {
  'use strict';

  var EXAM_LABELS = {
    'DIM-1': '品牌获客', 'DIM-2': '住户画像', 'DIM-3': '全案设计',
    'DIM-4': '方案呈现', 'DIM-5': '施工交底', 'DIM-6': '交付兑现', 'DIM-7': '数字化工具',
  };

  var scenes = [];
  function add(workbenchRole, stageId, title, summary, options) {
    var opts = options || {};
    var scene = {
      key: (opts.key || workbenchRole + ':' + stageId),
      workbenchRole: workbenchRole,
      stageId: stageId,
      roleId: opts.roleId || '',
      roleIds: opts.roleIds || (opts.roleId ? [opts.roleId] : []),
      title: title,
      summary: summary,
      primaryCourseId: opts.courseId,
      relatedCourseIds: opts.relatedCourseIds || [],
      entryIds: opts.entryIds || [],
      practice: {
        mode: opts.sceneIds && opts.sceneIds.length ? 'structured' : 'ai_only',
        sceneIds: opts.sceneIds || [],
        note: opts.sceneIds && opts.sceneIds.length
          ? '场景选择与作答记录保存在本机，分数是沟通训练结果，不是工程验收结论。'
          : '本阶段暂无逐题专属练习，可使用 AI 对练；AI 对话不自动评分，也不冒充场景考核。',
      },
      care: { dim: opts.careDim || '', note: '能力测评为通用家装情景题，不等同于本岗位实操认证。' },
      exam: {
        mode: opts.examMode || (opts.examDim ? 'dim' : 'general'),
        dim: opts.examDim || '',
        label: EXAM_LABELS[opts.examDim] || '通用家装考核',
        scope: opts.examDim ? 'general_dim' : 'general',
        note: opts.examDim
          ? '这是“' + EXAM_LABELS[opts.examDim] + '”维度的通用家装试卷，不是本场景专属考题；成绩只回写对应维度。'
          : '当前只有通用家装考核，没有本阶段专属试卷；不得把通用成绩当作本场景考核通过。',
      },
      reportType: opts.reportType || 'generic',
      nextAction: opts.nextAction || '完成任务课后，进入对应练习；再用通用测评与考核检查能力短板。',
    };
    scenes.push(scene);
  }

  // 设计师六阶段。
  add('DSGN', 'd1', '量房复核与住户需求', '核对尺寸、梁位管线、房屋缺陷和家庭使用需求。', {
    roleId: 'DESIGNER', courseId: 'decor-designer-survey',
    entryIds: ['JZ-D1-001', 'JZ-D1-002', 'JZ-D1-003'], examDim: 'DIM-2', careDim: 'DIM-2',
    sceneIds: ['decor-live-budget'], nextAction: '完成量房与住户画像后，练习把设计价值和需求问清。',
  });
  add('DSGN', 'd2', '户型诊断与方案呈现', '围绕真实约束做布局、风格与预算取舍，不碰结构红线。', {
    roleId: 'DESIGNER', courseId: 'decor-designer-plan',
    entryIds: ['JZ-ABIL-DSGN-001', 'JZ-ABIL-DSGN-002', 'JZ-D2-002'], examDim: 'DIM-3', careDim: 'DIM-3',
    sceneIds: ['decor-render-bigger', 'decor-judge-two-schemes', 'decor-judge-reconsider'], nextAction: '练习在效果、结构和居住需求之间给出可执行的替代方案。',
  });
  add('DSGN', 'd3', '报价合同与变更边界', '核对报价漏项、材料口径、增项规则与书面变更。', {
    roleId: 'DESIGNER', courseId: 'decor-designer-quote', relatedCourseIds: ['decor-designer-contract'],
    entryIds: ['JZ-ABIL-DSGN-003', 'JZ-CON-001', 'JZ-D3-003'], examDim: 'DIM-4', careDim: 'DIM-4',
    sceneIds: ['decor-quote-expensive', 'decor-responsibility-budget', 'decor-ethics-ghost', 'decor-empathy-budget'], nextAction: '完成报价与合同课，练习解释差异并主动暴露漏项。',
  });
  add('DSGN', 'd4', '三方交底与点位确认', '图纸、工艺、材料、点位和房屋现状在施工前书面确认。', {
    roleId: 'DESIGNER', courseId: 'decor-designer-briefing',
    relatedCourseIds: ['decor-foreman-drawing'], entryIds: ['JZ-D4-001', 'JZ-P2-001', 'JZ-P2-002', 'JZ-D4-002'],
    examDim: 'DIM-5', careDim: 'DIM-5', sceneIds: ['decor-briefing-confirm'], reportType: 'decor_briefing',
    nextAction: '逐项完成图纸、点位、材料和原状确认；报告只整理人工记录，不代替现场签字。',
  });
  add('DSGN', 'd5', '设计落地与软装衔接', '跟进材料、定制、家具和施工变更，避免图纸与现场脱节。', {
    roleId: 'DESIGNER', courseId: 'decor-designer-site', relatedCourseIds: ['decor-designer-delivery'],
    entryIds: ['JZ-P1-002', 'JZ-P3-001', 'JZ-MAT-004', 'JZ-D5-003'], examDim: 'DIM-3', careDim: 'DIM-3',
    sceneIds: ['decor-furniture-late', 'decor-service-rush'], nextAction: '练习在预算和工期变化时安排软装与材料进场顺序。',
  });
  add('DSGN', 'd6', '竣工清单与交付整改', '按合同和交付清单核对问题、整改、质保与资料。', {
    roleId: 'DESIGNER', courseId: 'decor-designer-delivery',
    entryIds: ['JZ-D6-003', 'JZ-D6-002', 'JZ-STD-ACC-005'], examDim: 'DIM-6', careDim: 'DIM-6',
    sceneIds: ['decor-handoff-rush', 'decor-empathy-tile-joint'], reportType: 'decor_rectification',
    nextAction: '练习在客户催入住时仍如实记录问题；整改完成后再由现场责任人复核关闭。',
  });

  // 工长六阶段：保留原 p 键，课程语义按实际工作台名称对齐。
  add('PROJ', 'p1', '现场复核与进场准备', '核对房屋现状、结构与管线，完成物业和施工条件确认。', {
    roleId: 'FOREMAN', courseId: 'decor-foreman-survey',
    entryIds: ['JZ-P1-001', 'JZ-P1-002', 'JZ-P3-003', 'JZ-T1-003'], examDim: 'DIM-5', careDim: 'DIM-5',
    sceneIds: [], nextAction: '先完成现场复核和安全红线确认；没有逐题场景时使用 AI 对练。',
  });
  add('PROJ', 'p2', '拆改、图纸与材料交接', '确认拆改边界、图纸工艺、材料进场和成品保护。', {
    roleId: 'FOREMAN', courseId: 'decor-foreman-drawing', relatedCourseIds: ['decor-foreman-materials'],
    entryIds: ['JZ-P2-001', 'JZ-P2-002', 'JZ-MAT-004', 'JZ-T1-003'], examDim: 'DIM-5', careDim: 'DIM-5',
    sceneIds: [], reportType: 'decor_briefing', nextAction: '把图纸疑问、拆改限制和材料不符项在施工前书面留痕。',
  });
  add('PROJ', 'p3', '水电隐蔽与施工组织', '完成水电施工、打压通水、电路检查与封槽前影像。', {
    roleId: 'FOREMAN', courseId: 'decor-foreman-hidden',
    relatedCourseIds: ['decor-electrician-pressure', 'decor-electrician-electrical'],
    entryIds: ['JZ-P4-002', 'JZ-STD-HYD-001', 'JZ-STD-HYD-003', 'JZ-STD-ACC-015'], examDim: 'DIM-5', careDim: 'DIM-5',
    sceneIds: ['decor-pressure-record'], reportType: 'decor_hidden', nextAction: '学习打压和电路验收依据，记录真实读数；未核验不得标记合格。',
  });
  add('PROJ', 'p4', '泥木吊顶与中期整改', '检查瓷砖、防水配合、吊顶柜体及空鼓整改。', {
    roleId: 'FOREMAN', courseId: 'decor-foreman-midcheck',
    relatedCourseIds: ['decor-tiler-tile', 'decor-carpenter-ceiling', 'decor-waterproof-application'],
    entryIds: ['JZ-P4-003', 'JZ-T2-001', 'JZ-T3-001', 'JZ-PROC-002'], examDim: 'DIM-5', careDim: 'DIM-5',
    sceneIds: ['decor-empathy-tile-joint'], reportType: 'decor_rectification', nextAction: '按位置记录空鼓、吊顶和柜体问题，整改后逐项复核。',
  });
  add('PROJ', 'p5', '油漆安装与硬装检查', '核对涂饰、地板、安装、成品保护和室内环境资料。', {
    roleId: 'FOREMAN', courseId: 'decor-foreman-hardfinish', relatedCourseIds: ['decor-painter-acceptance'],
    entryIds: ['JZ-P5-001', 'JZ-P5-003', 'JZ-STD-AIR-006'], examDim: 'DIM-6', careDim: 'DIM-6',
    sceneIds: [], nextAction: '完成硬装自检和问题清单，未闭环项不带入竣工交付。',
  });
  add('PROJ', 'p6', '竣工交付与质保交接', '组织整改复查、竣工资料、结算配合和保修交接。', {
    roleId: 'FOREMAN', courseId: 'decor-foreman-handover',
    entryIds: ['JZ-P6-001', 'JZ-STD-ACC-005', 'JZ-D6-002'], examDim: 'DIM-6', careDim: 'DIM-6',
    sceneIds: ['decor-handoff-rush', 'decor-service-followup'], reportType: 'decor_rectification', nextAction: '练习如实交付和后续回访，保留整改复核与质保记录。',
  });

  // 项目经理四阶段：预算、协同、工期、质量，分别连接对应任务课。
  add('MGR', 'm1', '预算成本与项目启动', '明确需求、清单、预算缓冲、团队责任和开工条件。', {
    roleId: 'PM_DECOR', courseId: 'decor-pm_decor-kickoff', relatedCourseIds: ['decor-pm_decor-survey', 'decor-designer-quote'],
    entryIds: ['JZ-M1-001', 'JZ-M1-002', 'JZ-D3-003'], examDim: 'DIM-1', careDim: 'DIM-1',
    sceneIds: ['decor-quote-expensive', 'decor-responsibility-budget'], nextAction: '练习核对预算漏项和启动分工，不把预估说成结算承诺。',
  });
  add('MGR', 'm2', '班组协同与工期计划', '编排工序、材料到场和客户沟通，及时暴露阻塞。', {
    roleId: 'PM_DECOR', courseId: 'decor-pm_decor-coordination',
    entryIds: ['JZ-P1-002', 'JZ-P3-002', 'JZ-M2-002', 'JZ-M2-003'], examDim: 'DIM-7', careDim: 'DIM-7',
    sceneIds: ['decor-service-rush'], nextAction: '练习在婚期等约束下重排工序，不承诺未核实的工期。',
  });
  add('MGR', 'm3', '进度预警与变更留证', '跟踪节点、延期预警、业主沟通和书面变更。', {
    roleId: 'PM_DECOR', courseId: 'decor-pm_decor-changes', relatedCourseIds: ['decor-pm_decor-inspection'],
    entryIds: ['JZ-M3-001', 'JZ-M3-003', 'JZ-D3-003', 'JZ-RULE-001'], examDim: 'DIM-5', careDim: 'DIM-5',
    sceneIds: ['decor-ethics-bribe'], reportType: 'decor_rectification', nextAction: '用进度照片和变更单保留证据，练习不隐瞒延期。',
  });
  add('MGR', 'm4', '质量巡检与验收闭环', '组织隐蔽、中期、竣工验收及整改复核资料。', {
    roleId: 'PM_DECOR', courseId: 'decor-pm_decor-inspection', relatedCourseIds: ['decor-pm_decor-acceptance', 'decor-qa_inspector-hidden'],
    entryIds: ['JZ-M3-001', 'JZ-M3-003', 'JZ-P4-002', 'JZ-STD-ACC-009'], examDim: 'DIM-5', careDim: 'DIM-5',
    sceneIds: ['decor-handoff-rush', 'decor-empathy-tile-joint'], reportType: 'decor_rectification', nextAction: '从“看过工地”转为按位置、依据、责任人和复核结果闭环。',
  });

  // 技术工人工作台阶段；具体工种由 URL / 本地选择决定。
  var tradeRoles = ['ELECTRICIAN', 'TILER', 'CARPENTER', 'PAINTER', 'WATERPROOF'];
  add('TRADES', 't0', '弹线定位与点位复核', '按图纸、家具尺寸和标高完成定位，疑问先确认。', {
    roleIds: tradeRoles, courseId: 'decor-electrician-setting',
    relatedCourseIds: ['decor-carpenter-setting'], entryIds: ['JZ-T0-001', 'JZ-T0-002', 'JZ-T0-003'],
    examDim: 'DIM-5', careDim: 'DIM-5', sceneIds: [], nextAction: '先选择具体工种，再学习对应点位和放样任务。',
  });
  add('TRADES', 't1', '水电开槽、布管与打压', '按结构红线施工，完成给水打压、通水和隐蔽资料。', {
    roleId: 'ELECTRICIAN', roleIds: tradeRoles, courseId: 'decor-electrician-slot',
    relatedCourseIds: ['decor-electrician-pipe', 'decor-electrician-pressure', 'decor-electrician-electrical'],
    entryIds: ['JZ-T1-002', 'JZ-T1-003', 'JZ-STD-HYD-001', 'JZ-STD-HYD-003'], examDim: 'DIM-5', careDim: 'DIM-5',
    sceneIds: [], reportType: 'decor_hidden', nextAction: '水电工优先完成打压与电路课；其他工种只了解交接，不跨岗认定实操能力。',
  });
  add('TRADES', 't2', '防水、找平与瓷砖铺贴', '按基层、防水、铺贴和成品保护分工完成工序。', {
    roleId: 'TILER', roleIds: tradeRoles, courseId: 'decor-tiler-tile',
    relatedCourseIds: ['decor-tiler-base', 'decor-waterproof-application', 'decor-waterproof-height'],
    entryIds: ['JZ-T2-001', 'JZ-T2-003', 'JZ-STD-WPF-001', 'JZ-PROC-002'], examDim: 'DIM-5', careDim: 'DIM-5',
    sceneIds: ['decor-waterproof', 'decor-empathy-tile-joint'], reportType: 'decor_hidden',
    nextAction: '防水工重点做闭水与复检，瓦工重点做基层和空鼓防治；报告不代替现场蓄水检查。',
  });
  add('TRADES', 't3', '木工放样、吊顶与柜体', '完成标高放样、龙骨吊顶、柜体安装和细部收口。', {
    roleId: 'CARPENTER', roleIds: tradeRoles, courseId: 'decor-carpenter-setting',
    relatedCourseIds: ['decor-carpenter-ceiling', 'decor-carpenter-cabinet', 'decor-carpenter-handover'],
    entryIds: ['JZ-T3-001', 'JZ-T3-002', 'JZ-PROC-001'], examDim: 'DIM-5', careDim: 'DIM-5',
    sceneIds: [], nextAction: '按木工任务课完成放样、吊顶或柜体学习，并留下自检问题。',
  });
  add('TRADES', 't4', '墙面基层、涂饰与验收', '先处理开裂、潮湿和平整度，再完成腻子、底漆和面漆。', {
    roleId: 'PAINTER', roleIds: tradeRoles, courseId: 'decor-painter-base',
    relatedCourseIds: ['decor-painter-putty', 'decor-painter-wall', 'decor-painter-acceptance'],
    entryIds: ['JZ-T4-001', 'JZ-T4-002', 'JZ-T4-003', 'JZ-P5-003'], examDim: 'DIM-6', careDim: 'DIM-6',
    sceneIds: [], reportType: 'decor_rectification', nextAction: '按基层、腻子、涂饰和验收顺序学习，整改后复查。',
  });

  // 质检监理独立工作台。
  add('QA', 'q1', '材料与成品进场验收', '核对材料、环保资料、规格型号和进场成品保护。', {
    roleId: 'QA_INSPECTOR', courseId: 'decor-qa_inspector-materials',
    entryIds: ['JZ-MAT-003', 'JZ-MAT-004', 'JZ-STD-ACC-007'], examDim: 'DIM-5', careDim: 'DIM-5',
    sceneIds: ['decor-responsibility-sample'], nextAction: '记录材料批次、凭证和不符项；学习成绩不等于材料检测结论。',
  });
  add('QA', 'q2', '水电与防水隐蔽验收', '封槽、封闭前核查真实试验记录、影像和待整改项。', {
    roleId: 'QA_INSPECTOR', courseId: 'decor-qa_inspector-hidden',
    relatedCourseIds: ['decor-electrician-pressure', 'decor-electrician-electrical', 'decor-waterproof-testing'],
    entryIds: ['JZ-P4-002', 'JZ-STD-ACC-015', 'JZ-STD-ACC-016', 'JZ-STD-HYD-001', 'JZ-RULE-002'],
    examDim: 'DIM-5', careDim: 'DIM-5', sceneIds: ['decor-pressure-record'], reportType: 'decor_hidden',
    nextAction: '逐项录入管材、压力、时长、压降、电路与防水证据；没有现场数据就保留待核验。',
  });
  add('QA', 'q3', '泥木中期质量检查', '检查空鼓、找平、吊顶、柜体和涂饰基层，列出位置与依据。', {
    roleId: 'QA_INSPECTOR', courseId: 'decor-qa_inspector-midcheck',
    entryIds: ['JZ-P4-003', 'JZ-T2-001', 'JZ-T3-001', 'JZ-T4-003'], examDim: 'DIM-5', careDim: 'DIM-5',
    sceneIds: ['decor-empathy-tile-joint'], reportType: 'decor_rectification', nextAction: '把问题写到具体位置和检查项，明确责任人与复核要求。',
  });
  add('QA', 'q4', '竣工资料与整改复核', '核对硬装、环境、交付资料，逐项复查问题并保留关闭证据。', {
    roleId: 'QA_INSPECTOR', courseId: 'decor-qa_inspector-rectification',
    relatedCourseIds: ['decor-qa_inspector-completion'],
    entryIds: ['JZ-P5-001', 'JZ-P5-003', 'JZ-STD-AIR-006', 'JZ-STD-ACC-009', 'JZ-M3-003'],
    examDim: 'DIM-6', careDim: 'DIM-6', sceneIds: ['decor-rectification-review'], reportType: 'decor_rectification',
    nextAction: '只有人工复核和证据齐全才关闭问题；系统不会根据考试分数自动判定整改合格。',
  });

  function getScene(workbenchRole, stageId, roleId) {
    if (workbenchRole === 'ELECTRICIAN' && stageId === 'pressure') {
      return scenes.find(function (scene) { return scene.key === 'ELECTRICIAN:pressure'; }) || null;
    }
    return scenes.find(function (scene) {
      return scene.workbenchRole === workbenchRole &&
        (scene.stageId === stageId || scene.key === stageId) &&
        (!roleId || !scene.roleId || scene.roleId === roleId || scene.roleIds.indexOf(roleId) >= 0);
    }) || null;
  }

  function scenesForWorkbench(workbenchRole) {
    return scenes.filter(function (scene) { return scene.workbenchRole === workbenchRole; });
  }

  function resolve(workbenchRole, stageId, selectedTrade) {
    var scene = getScene(workbenchRole, stageId, selectedTrade);
    if (!scene) return { scene: null, roleId: '', course: null };
    var roleId = scene.roleId || '';
    if (workbenchRole === 'TRADES') {
      var validTrade = selectedTrade && tradeRoles.indexOf(selectedTrade) >= 0;
      roleId = validTrade ? selectedTrade : (stageId === 't0' ? '' : scene.roleId);
    }
    var courseId = scene.primaryCourseId;
    if (workbenchRole === 'TRADES' && selectedTrade) {
      var roleCourses = catalog.coursesForRole(selectedTrade);
      var stageCourse = roleCourses.find(function (course) { return course.stageId === stageId; });
      if (stageCourse) courseId = stageCourse.id;
      else if (stageId === 't2' && selectedTrade === 'WATERPROOF') courseId = 'decor-waterproof-application';
      else if (stageId === 't1' && selectedTrade === 'ELECTRICIAN') courseId = 'decor-electrician-slot';
    }
    return { scene: scene, roleId: roleId, course: catalog.getCourse(courseId), courseId: courseId };
  }

  function sceneForCourse(courseId) {
    return scenes.find(function (scene) { return scene.primaryCourseId === courseId; }) ||
      scenes.find(function (scene) { return scene.relatedCourseIds.indexOf(courseId) >= 0; }) || null;
  }

  // 水电打压是独立的深度学习样板，不改变工作台 t1 的基础映射。
  add('ELECTRICIAN', 'pressure', '给水打压与压降判读', '按管材、工作压力、试验压力和稳压时长记录真实结果。', {
    roleId: 'ELECTRICIAN', courseId: 'decor-electrician-pressure', relatedCourseIds: ['decor-electrician-pipe'],
    entryIds: ['JZ-STD-HYD-001', 'JZ-STD-HYD-002', 'JZ-STD-HYD-003'], examDim: 'DIM-5', careDim: 'DIM-5',
    sceneIds: ['decor-pressure-record'], reportType: 'decor_hidden', nextAction: '完成打压知识学习后记录现场读数；题库只有通用施工交底维度。',
  });

  return {
    SCENES: scenes,
    EXAM_LABELS: EXAM_LABELS,
    getScene: getScene,
    scenesForWorkbench: scenesForWorkbench,
    resolve: resolve,
    sceneForCourse: sceneForCourse,
  };
});
