/* 家装岗位任务课程目录。只组织现有知识条目，不复制或虚构课件正文。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DecorCatalog = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DECOR_ROLES = [
    { id: 'DESIGNER', name: '室内设计师', workbenchRole: 'DSGN', description: '量房、需求转译、方案报价、合同交底与软装落地', position: 'DESIGNER' },
    { id: 'PM_DECOR', name: '装修项目经理', workbenchRole: 'MGR', description: '项目启动、工期协同、巡检变更、验收结算与质保', position: 'PM_DECOR' },
    { id: 'FOREMAN', name: '工长', workbenchRole: 'PROJ', description: '现场勘测、图纸材料、班组施工、隐蔽验收与交付', position: 'FOREMAN' },
    { id: 'ELECTRICIAN', name: '水电工程师', workbenchRole: 'TRADES', description: '点位弹线、开槽布管、给水打压、通电测试与隐蔽配合', position: 'CRAFTSMAN' },
    { id: 'TILER', name: '瓦工', workbenchRole: 'TRADES', description: '基层找平、防水配合、瓷砖铺贴、空鼓防治与成品保护', position: 'CRAFTSMAN' },
    { id: 'CARPENTER', name: '木工', workbenchRole: 'TRADES', description: '放样下料、龙骨吊顶、柜体安装、细部收口与防裂', position: 'CRAFTSMAN' },
    { id: 'PAINTER', name: '油漆工', workbenchRole: 'TRADES', description: '基层处理、腻子打磨、乳胶漆施工与墙面验收', position: 'CRAFTSMAN' },
    { id: 'WATERPROOF', name: '防水工', workbenchRole: 'TRADES', description: '防水构造、施工高度、闭水试验、渗漏修复与复检', position: 'CRAFTSMAN' },
    { id: 'QA_INSPECTOR', name: '装修质检监理', workbenchRole: 'QA', description: '材料与工序检查、隐蔽验收、节点验收、整改复核与交付资料', position: 'QA_INSPECTOR' },
  ];

  var courses = [];
  function add(roleId, stageId, stageName, suffix, title, summary, entryIds) {
    courses.push({
      id: 'decor-' + roleId.toLowerCase() + '-' + suffix,
      roleId: roleId,
      stageId: stageId,
      stageName: stageName,
      title: title,
      summary: summary,
      entryIds: entryIds,
    });
  }

  // 室内设计师：按设计签约到落地交付的真实任务组织。
  add('DESIGNER', 'd1', '量房与需求', 'survey', '量房复核与住户需求画像', '从尺寸、梁位、管线到家庭结构与收纳规划，形成可用于方案的输入。', ['JZ-D1-001', 'JZ-D1-002', 'JZ-D1-003', 'JZ-ABIL-DSGN-001']);
  add('DESIGNER', 'd2', '方案设计', 'plan', '户型诊断与方案呈现', '围绕居住需求做户型诊断、风格选择和小空间优化，而不是套用交易话术。', ['JZ-ABIL-DSGN-001', 'JZ-ABIL-DSGN-002', 'JZ-D2-002', 'JZ-D2-003']);
  add('DESIGNER', 'd3', '报价合同', 'quote', '透明报价与增项边界', '把项目、工程量、材料和增项规则讲清楚，识别闭口价合同与口头变更风险。', ['JZ-ABIL-DSGN-003', 'JZ-CON-001', 'JZ-D3-001', 'JZ-D3-003']);
  add('DESIGNER', 'd3', '报价合同', 'contract', '合同解读与变更留证', '理解合同关键条款、变更单和纠纷证据，不向客户作无依据的法律承诺。', ['JZ-ABIL-DSGN-004', 'JZ-RULE-001', 'JZ-CON-003']);
  add('DESIGNER', 'd4', '施工交底', 'briefing', '图纸、点位与材料三方交底', '把设计意图、工艺样板、水电点位和房屋现状交给工长与业主确认。', ['JZ-D4-001', 'JZ-P2-001', 'JZ-P2-002', 'JZ-D4-002']);
  add('DESIGNER', 'd5', '施工跟进', 'site', '设计落地与材料衔接', '跟进硬装节点、材料进场与设计变更，避免图纸和现场脱节。', ['JZ-P1-002', 'JZ-P3-001', 'JZ-MAT-004', 'JZ-D5-003']);
  add('DESIGNER', 'd6', '竣工软装', 'delivery', '软装到位与竣工交付', '按清单核对家具、窗帘、灯具与入住条件，明确质保和后续服务边界。', ['JZ-D5-001', 'JZ-D5-002', 'JZ-D6-003', 'JZ-D6-002']);

  // 项目经理：统筹、协同、质量与经营闭环。
  add('PM_DECOR', 'm1', '项目启动', 'kickoff', '项目启动会与团队分工', '明确业主需求、图纸材料、岗位责任、物业要求和项目节点。', ['JZ-M1-001', 'JZ-M1-002', 'JZ-M1-003', 'JZ-P1-001']);
  add('PM_DECOR', 'm1', '项目启动', 'survey', '进场勘测与施工准备', '核对房屋现状、管线、承重与安全条件，完成物业报备和问题清单。', ['JZ-P1-001', 'JZ-T1-003', 'JZ-P3-003']);
  add('PM_DECOR', 'm2', '计划协同', 'coordination', '工期编排与多班组协同', '安排硬装工序、班组交接、客户沟通和材料到场，减少等待与返工。', ['JZ-P1-002', 'JZ-P3-002', 'JZ-M2-002', 'JZ-M2-003']);
  add('PM_DECOR', 'm3', '质量巡检', 'inspection', '现场巡检与质量追溯', '通过日巡检、关键节点拍照和问题闭环保留质量追溯证据。', ['JZ-M3-001', 'JZ-M3-003', 'JZ-P3-001', 'JZ-P3-003']);
  add('PM_DECOR', 'm3', '质量巡检', 'changes', '变更、增项与纠纷证据', '把口头需求转为书面变更，核对费用与责任边界，保存沟通和施工证据。', ['JZ-D3-003', 'JZ-RULE-001', 'JZ-RULE-002', 'JZ-ABIL-PROJ-004']);
  add('PM_DECOR', 'm4', '验收结算', 'acceptance', '节点验收与竣工资料', '组织隐蔽、中期和竣工验收，核对标准、整改项与交付资料。', ['JZ-ABIL-PROJ-002', 'JZ-P4-002', 'JZ-P6-001', 'JZ-STD-ACC-005']);
  add('PM_DECOR', 'm4', '验收结算', 'settlement', '竣工结算与质保售后', '核对结算、尾款、交付两书、保修期限和投诉处理记录。', ['JZ-M4-001', 'JZ-P6-002', 'JZ-D6-002', 'JZ-POST-001']);

  // 工长：现场负责人路径，不与项目经理或工人混为一门课。
  add('FOREMAN', 'p1', '进场勘测', 'survey', '现场复核与施工准备', '复核尺寸、现状、管线和安全红线，组织进场前条件确认。', ['JZ-P1-001', 'JZ-P1-002', 'JZ-P3-003']);
  add('FOREMAN', 'p2', '图纸材料', 'drawing', '图纸确认与设计交底', '核对图纸、点位、工艺和材料封样，疑问在施工前形成书面确认。', ['JZ-P2-002', 'JZ-P2-001', 'JZ-D4-001']);
  add('FOREMAN', 'p2', '图纸材料', 'materials', '材料进场与工序衔接', '核对材料、进场顺序和成品保护，安排班组按工序交接。', ['JZ-MAT-004', 'JZ-STD-ACC-007', 'JZ-P1-002']);
  add('FOREMAN', 'p3', '施工组织', 'schedule', '工期节点与现场安全', '管理班组、工期、现场安全和每日施工记录，及时暴露阻塞。', ['JZ-P3-002', 'JZ-P3-001', 'JZ-P3-003']);
  add('FOREMAN', 'p4', '隐蔽验收', 'hidden', '水电与防水隐蔽验收', '封槽、封闭前组织打压、通水、电路和防水检查，留存影像与签字。', ['JZ-P4-002', 'JZ-STD-HYD-001', 'JZ-PROC-002', 'JZ-STD-ACC-015']);
  add('FOREMAN', 'p4', '中期验收', 'midcheck', '中期质量与空鼓整改', '检查瓷砖、墙面、木作等中期质量，明确整改责任和复核结果。', ['JZ-P4-003', 'JZ-T2-001', 'JZ-T4-003']);
  add('FOREMAN', 'p5', '硬装验收', 'hardfinish', '硬装质量与环境检查', '组织硬装、油漆、安装和室内环境检查，未闭环问题不带入交付。', ['JZ-P5-001', 'JZ-P5-003', 'JZ-STD-AIR-006', 'JZ-STD-ACC-013']);
  add('FOREMAN', 'p6', '竣工交付', 'handover', '整体交付、结算配合与质保', '完成整改复查、成品保护、竣工资料和保修交接。', ['JZ-P6-001', 'JZ-STD-ACC-005', 'JZ-D6-002', 'JZ-STD-ACC-007']);

  // 水电工程师。
  add('ELECTRICIAN', 't0', '定位放线', 'setting', '水电点位与标高弹线', '依据图纸和家具尺寸完成水平、垂直、插座与开关点位复核。', ['JZ-T0-001', 'JZ-T0-002', 'JZ-T0-003']);
  add('ELECTRICIAN', 't1', '开槽布管', 'slot', '开槽、布管与承重红线', '区分可施工墙体与承重红线，按规范完成开槽、管线敷设和安全防护。', ['JZ-T1-002', 'JZ-T1-003', 'JZ-D4-002', 'JZ-P1-003']);
  add('ELECTRICIAN', 't1', '给水施工', 'pipe', '给水管道施工与通水检查', '核对管材、连接、坡度与支架，封闭前完成通水和接口检查。', ['JZ-STD-HYD-003', 'JZ-P1-003', 'JZ-STD-ACC-016']);
  add('ELECTRICIAN', 't1', '打压测试', 'pressure', '给水打压与压降判读', '按工作压力、管材和稳压时间判读试验结果，区分规范口径与现场话术。', ['JZ-STD-HYD-001', 'JZ-STD-HYD-002', 'JZ-STD-HYD-003']);
  add('ELECTRICIAN', 'p4', '隐蔽验收', 'electrical', '电路验收与隐蔽资料', '检查漏电保护、绝缘、管内占空和线路净距，留存封槽前影像。', ['JZ-STD-ACC-015', 'JZ-P4-002', 'LIV-HOM-054']);

  // 瓦工。
  add('TILER', 't2', '基层找平', 'base', '墙面找平与基层检查', '检查垂直度、平整度和基层强度，完成抹灰找平和施工前缺陷处理。', ['JZ-T2-003', 'JZ-T4-003', 'LIV-DEC-026']);
  add('TILER', 't2', '防水配合', 'waterproof-base', '湿区基层与防水配合', '了解防水高度、上翻和闭水条件，不破坏已完成的防水层。', ['JZ-STD-WPF-001', 'JZ-STD-WPF-004', 'JZ-PROC-002']);
  add('TILER', 't2', '瓷砖铺贴', 'tile', '铺贴工艺与空鼓防治', '从基层、粘结、留缝到铺贴过程控制空鼓，发现问题及时返工。', ['JZ-T2-001', 'JZ-P4-003', 'LIV-DEC-014']);
  add('TILER', 't2', '验收保护', 'finish', '空鼓检查、勾缝与成品保护', '按真实空鼓表现自检，完成勾缝、清理和后续工序成品保护。', ['LIV-DEC-014', 'JZ-P4-003', 'JZ-STD-ACC-007']);

  // 木工。
  add('CARPENTER', 't3', '放样下料', 'setting', '吊顶放样与龙骨定位', '依据标高和图纸放线，核对吊杆、龙骨、管线和设备位置。', ['JZ-T0-001', 'JZ-T3-001', 'JZ-D4-001']);
  add('CARPENTER', 't3', '吊顶施工', 'ceiling', '轻钢龙骨吊顶与防裂', '控制龙骨、膨胀螺丝、双层石膏板和接缝构造，降低开裂风险。', ['JZ-T3-001', 'JZ-PROC-001']);
  add('CARPENTER', 't3', '柜体安装', 'cabinet', '柜体安装与细部收口', '核对柜体尺寸、安装顺序、收口和与其他材料的交接。', ['JZ-T3-002', 'JZ-MAT-004', 'JZ-D5-003']);
  add('CARPENTER', 't3', '验收交接', 'handover', '木作自检与成品保护', '检查吊顶、柜体和收口缺陷，完成整改及与油漆、安装工序交接。', ['JZ-P5-001', 'JZ-STD-ACC-007', 'JZ-P4-003']);

  // 油漆工。
  add('PAINTER', 't4', '基层处理', 'base', '墙面基层与缺陷检查', '识别开裂、空鼓、不平和潮湿问题，先处理基层再进入涂饰。', ['JZ-T4-003', 'LIV-DEC-013', 'LIV-DEC-026']);
  add('PAINTER', 't4', '腻子打磨', 'putty', '腻子批刮与打磨', '控制腻子层、打磨平整和环保材料要求，为底漆面漆提供合格基层。', ['JZ-T4-002', 'JZ-MAT-003']);
  add('PAINTER', 't4', '乳胶漆施工', 'wall', '底漆面漆与乳胶漆工艺', '按材料工艺完成涂饰，控制色差、流坠、开裂和现场保护。', ['JZ-T4-001', 'JZ-T4-002', 'JZ-MAT-003']);
  add('PAINTER', 't4', '墙面验收', 'acceptance', '涂饰验收与整改复查', '对照墙面验收项检查平整、开裂、色差和污染，完成整改闭环。', ['JZ-P5-003', 'JZ-T4-003', 'JZ-P5-001']);

  // 防水工。
  add('WATERPROOF', 't2', '渗漏诊断', 'diagnosis', '渗漏来源与责任边界', '区分给水、排水、雨水和相邻渗漏，先查原因再确定维修方案。', ['LIV-MNT-005', 'LIV-MNT-010', 'LIV-MNT-011', 'JZ-RULE-002']);
  add('WATERPROOF', 't2', '防水构造', 'height', '防水高度与节点构造', '按现行标准核对墙面高度、上翻、根部和地漏节点，不混用旧口径。', ['JZ-STD-WPF-001', 'JZ-STD-WPF-002', 'JZ-STD-WPF-004']);
  add('WATERPROOF', 't2', '防水施工', 'application', '厨卫防水施工与闭水试验', '完成基层、防水层和关键节点处理，按流程闭水并固定检查证据。', ['JZ-PROC-002', 'JZ-STD-WPF-001', 'JZ-STD-WPF-004', 'JZ-RULE-002']);
  add('WATERPROOF', 'p4', '验收复检', 'testing', '渗漏复检与相邻损害证据', '会同工长、监理和业主检查楼下及相邻部位，保存闭水、影像和整改记录。', ['JZ-RULE-002', 'JZ-P4-002', 'LIV-DEC-010']);
  add('WATERPROOF', 'p6', '维修保修', 'warranty', '维修补漏与保修跟踪', '记录维修范围、复检结果和保修责任，避免只做表面封堵。', ['JZ-D6-002', 'JZ-POST-001', 'LIV-MNT-011']);

  // 装修质检监理。
  add('QA_INSPECTOR', 'q1', '进场材料', 'materials', '材料与成品进场验收', '核对材料、环保等级、规格和成品保护，发现不符先隔离再要求整改。', ['JZ-MAT-003', 'JZ-MAT-004', 'JZ-STD-ACC-007']);
  add('QA_INSPECTOR', 'q2', '隐蔽验收', 'hidden', '水电与防水隐蔽工程验收', '在封闭前检查打压、通水、电路、防水和影像资料，未合格不得封槽。', ['JZ-P4-002', 'JZ-STD-ACC-015', 'JZ-STD-ACC-016', 'JZ-RULE-002']);
  add('QA_INSPECTOR', 'q3', '中期节点', 'midcheck', '泥木与中期质量检查', '检查空鼓、找平、吊顶、柜体及节点质量，列出可复核的整改项。', ['JZ-P4-003', 'JZ-T2-001', 'JZ-T3-001', 'JZ-T4-003']);
  add('QA_INSPECTOR', 'q4', '竣工交付', 'completion', '硬装、环境与资料验收', '核对硬装、涂饰、室内环境、验收程序和交工资料，区分强制与推荐标准。', ['JZ-P5-001', 'JZ-P5-003', 'JZ-STD-AIR-006', 'JZ-STD-ACC-005']);
  add('QA_INSPECTOR', 'q4', '整改闭环', 'rectification', '问题清单、整改复核与质量报告', '记录问题位置、依据、责任人和复查结果，保留前后照片与签字。', ['JZ-M3-003', 'JZ-ABIL-PROJ-002', 'JZ-STD-ACC-009']);

  var WORKBENCH_LEARN_MAP = {
    DSGN: {
      d1: 'decor-designer-survey', d2: 'decor-designer-plan', d3: 'decor-designer-quote',
      d4: 'decor-designer-briefing', d5: 'decor-designer-site', d6: 'decor-designer-delivery',
    },
    MGR: {
      m1: 'decor-pm-kickoff', m2: 'decor-pm-coordination', m3: 'decor-pm-inspection', m4: 'decor-pm-acceptance',
    },
    PROJ: {
      p1: 'decor-foreman-survey', p2: 'decor-foreman-drawing', p3: 'decor-foreman-schedule',
      p4: 'decor-foreman-hidden', p5: 'decor-foreman-hardfinish', p6: 'decor-foreman-handover',
    },
    TRADES: {
      t0: { chooseRole: true },
      t1: 'decor-electrician-slot',
      t2: 'decor-tiler-tile',
      t3: 'decor-carpenter-setting',
      t4: 'decor-painter-base',
    },
  };

  function getRole(id) {
    return DECOR_ROLES.find(function (role) { return role.id === id; }) || null;
  }
  function getCourse(id) {
    return courses.find(function (course) { return course.id === id; }) || null;
  }
  function coursesForRole(roleId) {
    return courses.filter(function (course) { return course.roleId === roleId; });
  }
  function roleForWorkbench(workbenchRole) {
    return DECOR_ROLES.find(function (role) { return role.workbenchRole === workbenchRole; }) || null;
  }

  return {
    DECOR_ROLES: DECOR_ROLES,
    DECOR_COURSES: courses,
    WORKBENCH_LEARN_MAP: WORKBENCH_LEARN_MAP,
    getRole: getRole,
    getCourse: getCourse,
    coursesForRole: coursesForRole,
    roleForWorkbench: roleForWorkbench,
  };
});
