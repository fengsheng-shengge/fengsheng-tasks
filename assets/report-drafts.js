/*
 * 风声 · 场景交付报告本地草稿
 * 仅提供事实记录、本机存储与草稿打印；不生成结论、评分、排名或正式发布。
 * UMD：浏览器挂到 window.ReportDrafts，Node 可直接 require。
 */
(function (root, factory) {
  const api = factory(root && root.ReportDrafts);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ReportDrafts = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (previousApi) {
  'use strict';

  const SCHEMA_VERSION = 1;
  const STORAGE_PREFIX = 'fengsheng.reportDraft.v1.record.';
  const INDEX_KEY = 'fengsheng.reportDraft.v1.index';
  const ACTIVE_KEY = 'fengsheng.reportDraft.v1.active';
  const EMPTY = '待补充';
  const VERIFY = '待核验';
  const FORMAL_PUBLISH_ENABLED = false;

  const BOUNDARY = '内部草稿·未经身份核验/独立核验/门店授权发布，不得作为正式客户报告。本文件仅呈现人工录入的记录，不自动生成市场结论、项目排名、学校或入学承诺、价格变动预测、投资建议或法律结论；待补充、待核验事项须另行核实。';

  function field(name, label, options) {
    return Object.assign({
      name: name,
      label: label,
      kind: 'text',
      full: false,
      empty: EMPTY,
      placeholder: '',
      hint: ''
    }, options || {});
  }

  const BASIC_FIELDS = [
    field('clientName', '客户称呼（选填）', {
      placeholder: '如：陈先生 / 李女士；也可留空'
    }),
    field('city', '城市', {
      placeholder: '填写本次服务所在城市'
    }),
    field('storeName', '门店名称（仅本地草稿备注，不是签署）', {
      placeholder: '填写门店或团队备注；不代表签署、认证或授权',
      hint: '此处只用于区分本地草稿，不是电子签署，也不代表门店已审核或授权。'
    }),
    field('serviceScene', '服务场景', {
      placeholder: '如：商圈勘察后 / 楼盘比较 / 带看记录 / 签约后交接'
    }),
    field('clientNeeds', '客户需求', {
      kind: 'textarea',
      full: true,
      placeholder: '只记录客户明确表达的需求、预算口径与偏好；未明确的内容不要补写。'
    })
  ];

  const FACT_FIELD = field('facts', '事实记录', {
    kind: 'textarea',
    full: true,
    placeholder: '记录已发生的沟通、实地所见、房屋或项目现状；区分亲见、客户转述与待核实信息。'
  });

  const SOURCE_FIELD = field('sources', '来源 / 核验说明', {
    kind: 'textarea',
    full: true,
    empty: VERIFY,
    placeholder: '记录信息来源、文件或页面名称、查询时间，以及已完成的核验；未核实请明确写“待核验”。'
  });

  const RISK_FIELD = field('risks', '风险与待核事项', {
    kind: 'textarea',
    full: true,
    empty: VERIFY,
    placeholder: '记录产权、抵押查封、租赁、费用、交付、入学政策等待核事项；此处不作法律判断或结论。'
  });

  const ACTION_FIELD = field('nextActions', '下一步行动', {
    kind: 'textarea',
    full: true,
    placeholder: '记录责任人、待办事项、约定时间与需要补充的材料；未确定的时间不要代填。'
  });

  const TYPE_CONFIGS = {
    district: {
      type: 'district',
      label: '商圈板块',
      shortLabel: '板块',
      title: '商圈 / 板块交付记录',
      description: '并列记录板块 A、B 的实地信息与待核事项，不生成优劣排名或市场判断。',
      groups: [{
        id: 'districtComparison',
        title: '板块 A / B 记录',
        description: '仅填写实际调查或有据可查的信息；A / B 为对照记录，不代表推荐顺序。',
        fields: [
          field('districtA', '板块 A 名称', { placeholder: '填写板块或商圈名称' }),
          field('districtB', '板块 B 名称', { placeholder: '填写板块或商圈名称' }),
          field('commuteA', 'A · 通勤记录', { kind: 'textarea', placeholder: '记录起终点、时段、方式与实测或查询依据。' }),
          field('commuteB', 'B · 通勤记录', { kind: 'textarea', placeholder: '记录起终点、时段、方式与实测或查询依据。' }),
          field('amenitiesA', 'A · 商业 / 生活配套', { kind: 'textarea', placeholder: '记录已看到或已核实的配套、营业状态与位置。' }),
          field('amenitiesB', 'B · 商业 / 生活配套', { kind: 'textarea', placeholder: '记录已看到或已核实的配套、营业状态与位置。' }),
          field('educationA', 'A · 教育信息与核验', {
            kind: 'textarea',
            empty: VERIFY,
            placeholder: '只记录学校、招生政策等信息的来源与核验状态；不作入学、学区或排序承诺。'
          }),
          field('educationB', 'B · 教育信息与核验', {
            kind: 'textarea',
            empty: VERIFY,
            placeholder: '只记录学校、招生政策等信息的来源与核验状态；不作入学、学区或排序承诺。'
          }),
          field('restrictionsA', 'A · 限制与不利因素', {
            kind: 'textarea',
            empty: VERIFY,
            placeholder: '记录规划、施工、噪音、通行、交易或其他限制，并注明待核来源。'
          }),
          field('restrictionsB', 'B · 限制与不利因素', {
            kind: 'textarea',
            empty: VERIFY,
            placeholder: '记录规划、施工、噪音、通行、交易或其他限制，并注明待核来源。'
          }),
          field('costsA', 'A · 成本记录', {
            kind: 'textarea',
            empty: VERIFY,
            placeholder: '记录价格、税费、物业、停车、通勤等实际口径与来源；不预测涨跌。'
          }),
          field('costsB', 'B · 成本记录', {
            kind: 'textarea',
            empty: VERIFY,
            placeholder: '记录价格、税费、物业、停车、通勤等实际口径与来源；不预测涨跌。'
          })
        ]
      }]
    },

    property: {
      type: 'property',
      label: '楼盘 / 小区推荐',
      shortLabel: '楼盘',
      title: '楼盘 / 小区推荐记录',
      description: '最多并列记录 3 个候选项目的匹配事实、成本口径与核查状态，不自动排名或推荐。',
      groups: [1, 2, 3].map(function (index) {
        const prefix = 'property' + index;
        return {
          id: 'propertyCandidate' + index,
          title: '候选 ' + index,
          description: '候选编号仅用于区分记录，不表示优先级、评分或推荐名次。',
          fields: [
            field(prefix + 'Name', '候选 ' + index + ' · 项目 / 小区名称', {
              full: true,
              placeholder: '填写项目或小区名称；未确定可留空'
            }),
            field(prefix + 'Match', '候选 ' + index + ' · 需求匹配记录', {
              kind: 'textarea',
              placeholder: '对照客户已明确的需求，记录户型、面积、位置、通勤等事实；不生成匹配分数。'
            }),
            field(prefix + 'Cost', '候选 ' + index + ' · 费用与成本记录', {
              kind: 'textarea',
              empty: VERIFY,
              placeholder: '记录报价、税费、物业、停车等费用的口径、时间和来源；不承诺最终费用。'
            }),
            field(prefix + 'Check', '候选 ' + index + ' · 核查与来源状态', {
              kind: 'textarea',
              empty: VERIFY,
              placeholder: '记录产权、预售或现售、抵押查封、交付、学校政策等事项的核验进度。'
            })
          ]
        };
      })
    },

    showing: {
      type: 'showing',
      label: '六维带看',
      shortLabel: '带看',
      title: '六维带看观察记录',
      description: '沿用安全、健康、整洁、温暖、美观、惬意六个观察维度，只记录事实，不打分。',
      groups: [{
        id: 'showingContext',
        title: '带看对象',
        description: '记录本次带看的基本信息，不根据房屋情况推断客户结论。',
        fields: [
          field('showingProperty', '带看项目 / 小区 / 房源', {
            placeholder: '填写可识别的项目、小区或房源备注'
          }),
          field('viewingAt', '带看时间 / 场次', {
            placeholder: '填写实际带看时间或场次；未确定可留空'
          })
        ]
      }, {
        id: 'sixDimensions',
        title: '六维现场观察',
        description: '以下均为文本观察项，不是评分项。请区分亲眼所见、现场听取与尚待核实的信息。',
        fields: [
          field('safetyObservation', '安全 · 现场观察', {
            kind: 'textarea',
            placeholder: '如门禁、消防通道、照明、设施稳固性等实际观察；不作安全保证。'
          }),
          field('healthObservation', '健康 · 现场观察', {
            kind: 'textarea',
            placeholder: '如采光、通风、噪音、异味、渗水痕迹等实际观察；不检测、不推断健康结果。'
          }),
          field('tidinessObservation', '整洁 · 现场观察', {
            kind: 'textarea',
            placeholder: '如室内保养、公共区域卫生、垃圾与杂物堆放等实际观察。'
          }),
          field('warmthObservation', '温暖 · 现场观察', {
            kind: 'textarea',
            placeholder: '如沟通中了解的邻里、物业响应与社区氛围；转述内容请注明来源。'
          }),
          field('aestheticsObservation', '美观 · 现场观察', {
            kind: 'textarea',
            placeholder: '如建筑外观、园林、公共空间与装修现状；只描述可见事实，不替客户判定喜好。'
          }),
          field('comfortObservation', '惬意 · 现场观察', {
            kind: 'textarea',
            placeholder: '如日常通行、休闲空间、生活便利与现场感受；区分个人感受和可核实事实。'
          })
        ]
      }]
    },

    decor_briefing: {
      type: 'decor_briefing',
      label: '家装三方交底',
      shortLabel: '交底',
      title: '三方交底与点位确认记录',
      description: '整理设计师、施工方与业主对图纸、工艺、水电及设备点位的人工记录；不代替现场核验、签署或验收。',
      groups: [{
        id: 'briefingBasics',
        title: '交底项目与参与方',
        description: '记录实际到场人员、交底范围与图纸版本；未到场或授权情况须如实注明。',
        fields: [
          field('decorProjectName', '家装项目 / 房号备注', {
            placeholder: '填写可识别的项目、房源或房号备注'
          }),
          field('briefingAt', '交底时间 / 场次', {
            placeholder: '填写实际交底日期、时段或场次'
          }),
          field('briefingParticipants', '设计师 / 工长 / 业主及其他参与人', {
            kind: 'textarea',
            full: true,
            placeholder: '记录姓名或称呼、角色、到场方式；委托他人时注明授权材料待核。'
          }),
          field('briefingScope', '交底范围与图纸版本', {
            kind: 'textarea',
            full: true,
            placeholder: '记录本次涉及的空间、图纸名称、版本日期及未纳入范围。'
          })
        ]
      }, {
        id: 'briefingPoints',
        title: '图纸、工艺与点位核对',
        description: '以下为文本记录项，可写图号、位置、数量、照片编号和待确认分歧；系统不判断设计或施工是否可行。',
        fields: [
          field('drawingConfirmation', '图纸核对与版本记录', {
            kind: 'textarea',
            full: true,
            placeholder: '记录平面、天花、立面、节点图等核对情况及仍需修改的图号。'
          }),
          field('processConfirmation', '工艺说明与样板位置', {
            kind: 'textarea',
            full: true,
            placeholder: '记录现场说明的工艺、材料、样板位置和待写入合同或方案的事项。'
          }),
          field('electricalPoints', '水电 / 开关插座点位记录', {
            kind: 'textarea',
            full: true,
            placeholder: '按空间记录点位、高度或特殊要求、现场标记及待复核项。'
          }),
          field('plumbingPoints', '给排水与水路点位记录', {
            kind: 'textarea',
            full: true,
            placeholder: '记录进水、排水、阀门、净水或热水设备等位置与待核条件。'
          }),
          field('equipmentPoints', '定制 / 设备 / 灯具定位记录', {
            kind: 'textarea',
            full: true,
            placeholder: '记录橱柜、门窗、空调、新风、地暖、灯具等定位及需供应商复核的内容。'
          }),
          field('customDimensions', '定制尺寸与现场复测事项', {
            kind: 'textarea',
            full: true,
            placeholder: '记录已量尺寸、复测节点、误差或冲突；不代替专业测量。'
          }),
          field('changeRecord', '现场变更与待确认事项', {
            kind: 'textarea',
            full: true,
            empty: VERIFY,
            placeholder: '记录变更位置、提出人、影响范围及需另行书面确认的事项；不代填价格或工期结论。'
          })
        ]
      }, {
        id: 'briefingSite',
        title: '房屋原状、影像与后续分工',
        description: '仅整理亲眼所见、参与人陈述和影像索引；房屋质量、责任归属及费用影响需另行核实。',
        fields: [
          field('existingCondition', '交底前房屋现状与影像索引', {
            kind: 'textarea',
            full: true,
            placeholder: '记录已有痕迹、设施状态、照片或视频编号；区分亲见与转述。'
          }),
          field('responsibilities', '后续资料、复测与责任人记录', {
            kind: 'textarea',
            full: true,
            placeholder: '记录待补图纸、授权、材料清单、复测安排及责任人；未确定时间不要代填。'
          })
        ]
      }]
    },

    decor_hidden: {
      type: 'decor_hidden',
      label: '隐蔽 / 打压检查',
      shortLabel: '隐蔽',
      title: '水电隐蔽与打压检查记录',
      description: '记录隐蔽范围、影像索引、仪表读数、现场陈述和待复核偏差；知识条目不等于现场证据，不输出合格结论。',
      groups: [{
        id: 'hiddenBasics',
        title: '检查范围与在场人员',
        description: '本模板只帮助整理人工观察和原始记录，不能替代具备相应能力人员的检查、试验或验收。',
        fields: [
          field('decorProjectName', '家装项目 / 房号备注', {
            placeholder: '填写可识别的项目、房源或房号备注'
          }),
          field('inspectionAt', '检查 / 试验时间', {
            placeholder: '填写实际检查或试验日期、时段'
          }),
          field('inspectionScope', '隐蔽工程部位与封闭状态', {
            kind: 'textarea',
            full: true,
            placeholder: '记录空间、管线区段、是否已封闭及可见范围。'
          }),
          field('siteParticipants', '在场人员与各自角色', {
            kind: 'textarea',
            full: true,
            placeholder: '记录业主、施工、监理或其他在场人员；不代表身份或资质已核验。'
          }),
          field('concealmentEvidence', '照片 / 视频 / 图档索引', {
            kind: 'textarea',
            full: true,
            placeholder: '记录影像编号、拍摄位置、时间、竣工走向图或其他资料及其保管位置。'
          })
        ]
      }, {
        id: 'hiddenRecords',
        title: '分项原始记录',
        description: '按实际情况抄录管材、设备、仪表和观察结果；没有做的项目明确写“未检查 / 未试验”，不得补造数值。',
        fields: [
          field('waterPressureMaterial', '给水管材、管径与试验条件备注', {
            kind: 'textarea',
            full: true,
            placeholder: '记录管材标识、管径、工作压力来源、试验起止时间和使用仪表；待核内容明确标注。'
          }),
          field('waterPressureRecord', '给水打压过程与读数记录', {
            kind: 'textarea',
            full: true,
            placeholder: '逐项记录试验压力、稳压时长、起止读数、连接处观察及复测情况；系统不判定是否符合标准。'
          }),
          field('drainageRecord', '排水 / 通水观察记录', {
            kind: 'textarea',
            full: true,
            placeholder: '记录通水、排水声音、渗漏或返水等实际观察及对应位置。'
          }),
          field('circuitRecord', '回路、器件与电气测量记录', {
            kind: 'textarea',
            full: true,
            placeholder: '记录回路标识、器件型号、仪表读数、测试人和未测项目；不依据文本推定用电安全。'
          }),
          field('waterproofRecord', '防水范围、闭水 / 淋水记录', {
            kind: 'textarea',
            full: true,
            placeholder: '记录施工范围、影像、起止时间、楼下或相邻位置观察；未做闭水或淋水须注明。'
          }),
          field('installationObservation', '管线敷设、固定与交叉部位观察', {
            kind: 'textarea',
            full: true,
            placeholder: '只描述可见走向、固定、接头、间距或交叉保护等事实，不作安全或质量保证。'
          })
        ]
      }, {
        id: 'hiddenFollowup',
        title: '偏差、异议与复核安排',
        description: '记录现场分歧和待复核事项；是否允许封闭、整改或进入下一工序，应由有权人员依据实际检查另行确认。',
        fields: [
          field('deviationsAndRetest', '偏差、渗漏 / 异常与复测安排', {
            kind: 'textarea',
            full: true,
            empty: VERIFY,
            placeholder: '记录位置、现象、在场人意见、整改资料、复测时间与责任人；不作工程结论。'
          })
        ]
      }]
    },

    decor_rectification: {
      type: 'decor_rectification',
      label: '整改与复核',
      shortLabel: '整改',
      title: '整改清单与复核记录',
      description: '逐条整理问题、责任分工、整改证据和复核过程；不自动关闭问题、不评分，也不生成验收或法律结论。',
      groups: [{
        id: 'rectificationBasics',
        title: '复核项目与问题来源',
        description: '问题可来自巡检、验收、客户反馈或其他记录；来源文件与现场事实应分开标注。',
        fields: [
          field('decorProjectName', '家装项目 / 房号备注', {
            placeholder: '填写可识别的项目、房源或房号备注'
          }),
          field('reviewAt', '本次复核时间 / 批次', {
            placeholder: '填写实际复核日期、时段或批次名称'
          }),
          field('issueSource', '问题来源与对应记录编号', {
            kind: 'textarea',
            full: true,
            placeholder: '记录巡检表、验收单、聊天记录、照片或客户反馈的来源与日期。'
          })
        ]
      }, {
        id: 'rectificationItems',
        title: '问题、整改证据与逐项复核',
        description: '建议一条问题对应一个位置、一份责任约定和一组证据；下列均为自由文本，不自动改变问题状态。',
        fields: [
          field('issueList', '问题位置、现象与编号清单', {
            kind: 'textarea',
            full: true,
            placeholder: '逐项记录编号、空间位置、可见现象和来源；不要把原因推断或责任判断写成既定事实。'
          }),
          field('responsibleParties', '整改责任人、配合方与约定时限', {
            kind: 'textarea',
            full: true,
            empty: VERIFY,
            placeholder: '记录各方认可的责任人、联系方式备注、约定完成时间及待确认事项。'
          }),
          field('rectificationEvidence', '整改措施与前后影像 / 单据', {
            kind: 'textarea',
            full: true,
            placeholder: '按问题编号记录实际措施、完成时间、照片视频、材料或第三方单据索引。'
          }),
          field('reinspectionRecords', '逐项复核过程与复测数据', {
            kind: 'textarea',
            full: true,
            empty: VERIFY,
            placeholder: '按问题编号记录复核人、时间、方法、读数、影像和仍需补充的证据；系统不判定通过。'
          }),
          field('remainingIssues', '未完成、未复核或仍有分歧的事项', {
            kind: 'textarea',
            full: true,
            empty: VERIFY,
            placeholder: '记录尚未整改、无法复核或意见不一致的问题及原因，不自动关闭。'
          }),
          field('manualClosureRecord', '人工关闭 / 签署记录（非系统结论）', {
            kind: 'textarea',
            full: true,
            empty: VERIFY,
            placeholder: '仅记录有权人员另行作出的书面确认、签署日期和文件位置；此处不是电子签署，系统不自动关闭问题。'
          }),
          field('disputeAndFollowup', '争议、后续沟通与待核路径', {
            kind: 'textarea',
            full: true,
            empty: VERIFY,
            placeholder: '记录争议焦点、已沟通内容、待补充材料及其他专业核验或协商路径；不作法律判断。'
          })
        ]
      }]
    },

    generic: {
      type: 'generic',
      label: '通用交付',
      shortLabel: '通用',
      title: '其他阶段通用交付记录',
      description: '适用于尚未归入特定场景的服务沟通、阶段交接与待办记录。',
      groups: []
    }
  };

  const TYPE_ORDER = [
    'district', 'property', 'showing',
    'decor_briefing', 'decor_hidden', 'decor_rectification',
    'generic'
  ];

  /* Section 视觉角色映射：按 section id 渲染不同的视觉卡变体。
   *  — role 是 CSS class 后缀，icon 是内嵌 SVG 字符串，intro 是 hero 简短描述。
   *  — 所有 SVG 都是 24×24，currentColor 上色，print 里全部 display:none。
   */
  const SECTION_ROLE_META = {
    basic: { role: 'basic',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="8" r="3.5"/><path d="M4 20c1.5-4 5-6 8-6s6.5 2 8 6"/></svg>',
      intro: '客户画像与服务场景确认' },
    districtComparison: { role: 'comparison',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 3h8v18H3zM13 3h8v18h-8z"/><path d="M11 12h2"/></svg>',
      intro: '板块 A / B 并列对照（不代表推荐顺序）' },
    propertyCandidate: { role: 'candidate',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 20V9l8-5 8 5v11"/><path d="M9 20v-5h6v5"/><path d="M4 20h16"/></svg>',
      intro: '候选项目（编号不代表优先级）' },
    showingContext: { role: 'showing',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/></svg>',
      intro: '本次带看基本信息' },
    sixDimensions: { role: 'sixdim',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M12 2l3 5h6l-5 4 2 6-6-4-6 4 2-6-5-4h6z"/></svg>',
      intro: '六维现场观察（只记录、不打分）' },
    briefingBasics: { role: 'basics',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M5 4h10l4 4v12H5z"/><path d="M15 4v4h4M8 12h8M8 16h5"/></svg>',
      intro: '交底项目与参与方' },
    briefingPoints: { role: 'points',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 4h16v16H4z"/><circle cx="9" cy="10" r="1.3" fill="currentColor"/><circle cx="15" cy="10" r="1.3" fill="currentColor"/><circle cx="9" cy="16" r="1.3" fill="currentColor"/><circle cx="15" cy="16" r="1.3" fill="currentColor"/><path d="M4 7h16M4 13h16"/></svg>',
      intro: '图纸、工艺与点位核对' },
    briefingSite: { role: 'site',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="7" width="18" height="13" rx="1.5"/><path d="M8 7l1.5-3h5L16 7"/><circle cx="12" cy="13" r="3"/></svg>',
      intro: '房屋原状、影像与后续分工' },
    hiddenBasics: { role: 'basics',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="3" width="18" height="18" rx="1"/><path d="M3 9h18M9 9v12"/></svg>',
      intro: '检查范围与在场人员' },
    hiddenRecords: { role: 'records',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="13" r="7"/><path d="M12 8v5l3 3M4 13h2M18 13h2M12 4V2"/></svg>',
      intro: '分项原始记录（抄录读数与观察）' },
    hiddenFollowup: { role: 'followup',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 3l9 16H3z"/><path d="M12 10v5M12 18v.01"/></svg>',
      intro: '偏差、异议与复核安排' },
    rectificationBasics: { role: 'basics',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M5 4h10l4 4v12H5z"/><path d="M15 4v4h4"/></svg>',
      intro: '复核项目与问题来源' },
    rectificationItems: { role: 'rectify',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"/></svg>',
      intro: '问题、整改证据与逐项复核' },
    facts: { role: 'facts',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="3" width="16" height="18" rx="1"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
      intro: '事实记录（已填写内容，不推断）' },
    sources: { role: 'sources',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 4h12a4 4 0 014 4v12H8a4 4 0 01-4-4z"/><path d="M4 16a4 4 0 014-4h12"/></svg>',
      intro: '来源 / 核验说明' },
    risks: { role: 'risks',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 3l9 16H3z"/><path d="M12 10v5M12 18v.01"/></svg>',
      intro: '风险与待核事项' },
    nextActions: { role: 'actions',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M5 12l4 4L19 6"/></svg>',
      intro: '下一步行动安排' }
  };

  function getSectionRoleMeta(sectionId) {
    if (SECTION_ROLE_META[sectionId]) return SECTION_ROLE_META[sectionId];
    if (/^propertyCandidate\d+$/.test(sectionId)) return SECTION_ROLE_META.propertyCandidate;
    return { role: 'generic',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>',
      intro: '' };
  }

  const REPORT_TYPES = TYPE_ORDER.map(function (type) {
    const config = TYPE_CONFIGS[type];
    return {
      type: config.type,
      label: config.label,
      shortLabel: config.shortLabel,
      title: config.title,
      description: config.description
    };
  });

  const COMMON_FORM_GROUPS = [
    {
      id: 'basic',
      title: '客户与场景',
      description: '客户称呼可留空；城市、门店和服务场景均只作为草稿记录。',
      fields: BASIC_FIELDS
    }
  ];

  const RECORD_FORM_GROUP = {
    id: 'records',
    title: '事实、核验与下一步',
    description: '不要把推测写成事实。所有未核实内容保留为待核验，不生成结论或建议。',
    fields: [FACT_FIELD, SOURCE_FIELD, RISK_FIELD, ACTION_FIELD]
  };

  function isValidType(type) {
    return typeof type === 'string' && Object.prototype.hasOwnProperty.call(TYPE_CONFIGS, type);
  }

  function normalizeType(type) {
    return isValidType(type) ? type : 'generic';
  }

  function parseReportType(input) {
    let value = input;

    if (value && typeof value === 'object') {
      if (typeof value.get === 'function') {
        value = value.get('type');
      } else if (typeof value.search === 'string') {
        value = value.search;
      } else if (typeof value.type === 'string') {
        value = value.type;
      } else {
        value = '';
      }
    }

    value = value == null ? '' : String(value);
    if (isValidType(value)) return value;

    const questionIndex = value.indexOf('?');
    const query = questionIndex >= 0 ? value.slice(questionIndex + 1) : value.replace(/^\?/, '');
    try {
      return normalizeType(new URLSearchParams(query).get('type'));
    } catch (error) {
      return 'generic';
    }
  }

  function parseDraftId(input) {
    let value = input;
    if (value && typeof value === 'object') {
      if (typeof value.get === 'function') {
        value = value.get('draft');
      } else if (typeof value.search === 'string') {
        value = value.search;
      } else {
        value = '';
      }
    }

    value = value == null ? '' : String(value);
    if (isValidDraftId(value)) return value;
    const questionIndex = value.indexOf('?');
    const query = questionIndex >= 0 ? value.slice(questionIndex + 1) : value.replace(/^\?/, '');
    try {
      const id = new URLSearchParams(query).get('draft');
      return isValidDraftId(id) ? id : null;
    } catch (error) {
      return null;
    }
  }

  function getTypeConfig(type) {
    return TYPE_CONFIGS[normalizeType(type)];
  }

  function getFormGroups(type) {
    const config = getTypeConfig(type);
    return COMMON_FORM_GROUPS.concat(config.groups, [RECORD_FORM_GROUP]);
  }

  function getReportSections(type) {
    const config = getTypeConfig(type);
    const sections = [{
      id: 'basic',
      title: '客户与场景',
      fields: BASIC_FIELDS
    }];

    config.groups.forEach(function (group) {
      sections.push({
        id: group.id,
        title: group.title,
        description: group.description || '',
        fields: group.fields
      });
    });

    sections.push({ id: 'facts', title: '事实记录', fields: [FACT_FIELD] });
    sections.push({ id: 'sources', title: '来源 / 核验说明', fields: [SOURCE_FIELD] });
    sections.push({ id: 'risks', title: '风险与待核事项', fields: [RISK_FIELD] });
    sections.push({ id: 'nextActions', title: '下一步行动', fields: [ACTION_FIELD] });
    return sections;
  }

  function getFieldNames(type) {
    const names = [];
    getFormGroups(normalizeType(type)).forEach(function (group) {
      group.fields.forEach(function (item) {
        names.push(item.name);
      });
    });
    return names;
  }

  const DEMO_NOTICE = '演示样例·虚构项目·非真实现场·非验收结论。知识依据不等于现场验收证据；载入编辑后仍为演示草稿，不得冒充真实记录。';

  const DEMO_COMMON_DATA = {
    clientName: '演示（虚构）客户·林女士',
    city: '演示（虚构）城市·临江区示例街道',
    storeName: '演示（虚构）门店·示例服务组（非真实签署或认证）',
    serviceScene: '家装服务·虚构演示场景',
    clientNeeds: '仅用于展示记录格式：业主希望把设计图纸、施工点位、隐蔽影像与后续整改事项对应到同一套本地草稿；所有人物、地址、时间和事项均为虚构。'
  };

  const DEMO_DATA = {
    decor_briefing: {
      decorProjectName: '演示（虚构）项目·示例家园 3 栋 1202 室',
      briefingAt: '虚构时间：2026-12-18 09:30—11:20',
      briefingParticipants: '虚构角色：业主林女士、设计师周工、工长陈工、项目协调员小许；均为演示姓名，不代表实际到场、身份或资质已核验。',
      briefingScope: '演示范围：客餐厅、主卧、厨房与两个卫生间；对照“示例施工图 V3（虚构图号 D-01～D-12）”，阳台改造不在本次记录范围内。',
      drawingConfirmation: '演示记录：现场逐张翻阅平面、天花、立面与节点图；电视墙立面索引和主卫门垛尺寸被圈出，待设计师在 V4 图纸中复核，图纸尚未完成本示例的书面签署。',
      processConfirmation: '演示记录：设计师说明厨房墙砖铺贴与卫生间防水示意做法，工长指出样板间位置；实际材料批次、工艺参数和合同口径仍需对照有效文件，不能据此认定施工方案可行。',
      electricalPoints: '演示记录：客厅电视墙标注 2 个五孔插座与 1 个网络点位，沙发两侧各 1 个充电点位；主卧双控开关、厨房小家电回路位置用蓝色标记，具体高度和回路分配待按图复核。',
      plumbingPoints: '演示记录：厨房水槽下方预留进水、排水及净水设备位置；主卫浴室柜、马桶和淋浴区点位按现场弹线抄写，阀门位置与热水器管路走向待设备供应商复核。',
      equipmentPoints: '演示记录：中央空调出风口、衣柜、洗碗机、灯具与窗帘盒位置存在交叉核对项；定制柜设计师需复测主卧衣柜和厨房高柜，设备型号及尺寸单均为虚构待核资料。',
      customDimensions: '演示记录：厨房高柜暂定宽 600 mm 仅作格式示例，主卫门套与墙面完成面尺寸待瓦工阶段复测；本次没有形成可用于下单的最终尺寸，也不代替专业测量。',
      changeRecord: '演示变更：业主提出将餐厅吊灯点位向窗边移动约 30 cm，设计师记录为“待确认”；涉及的电路、吊顶和费用影响均未核定，需另行书面确认，不能视为已同意变更。',
      existingCondition: '演示现状：入户门右侧可见一处约 5 cm 浅表痕迹，主卫墙角有旧照片编号 IMG-DEMO-006；上述内容为虚构描述，原始影像并未随草稿提供，房屋质量和责任原因待核。',
      responsibilities: '演示分工：设计师负责整理 V4 图纸，工长负责核对现场标记，协调员负责收集设备尺寸单，业主负责确认变更；约定 2026-12-20 再次沟通，均为虚构安排，并非现实承诺。',
      facts: '以下均为虚构演示内容，非真实现场记录：三方围绕图纸版本、水电点位、设备尺寸和房屋原状进行了口头核对，记录中保留了待修改图号与待确认变更，不表示各方已完成确认或签署。',
      sources: '演示知识索引（不是本项目现场证据）：JZ-D4-001《三方交底注意事项（设计师+工长+业主）》；JZ-P2-001《施工管理流程：全案设计交底》；JZ-M3-003《项目管理标准：质量追溯机制》。知识依据不等于现场验收证据，真实使用时应另附有效图纸、授权、照片及签署文件。',
      risks: '非真实现场的演示风险提示：图纸版本、委托授权、点位尺寸、设备条件、原状成因和变更费用均待核实；本记录不判断结构安全、工程质量、责任归属或费用承担，也不构成法律意见。',
      nextActions: '演示待办：设计师复核并回传 V4 图纸；设备商提供虚构型号的尺寸资料；工长保存现场标记照片；业主与相关方另行确认变更。现实中的责任人、期限和确认方式必须由实际参与方重新填写。'
    },

    decor_hidden: {
      decorProjectName: '演示（虚构）项目·示例家园 3 栋 1202 室',
      inspectionAt: '虚构时间：2026-12-22 14:00—16:10',
      inspectionScope: '演示范围：厨房、主卫及客餐厅局部给水管和电气管线；记录时部分区段尚未封闭，主卫吊顶内仅能从检修口观察，其他已封闭部位标为不可见。',
      siteParticipants: '虚构角色：业主林女士、工长陈工、水电工赵工和监理角色顾工；人员与资质均未实际核验，本字段不表示存在第三方监理或其已作出认可。',
      concealmentEvidence: '演示索引：照片 DEMO-H-018～DEMO-H-031、视频 DEMO-H-V02、走向图 DEMO-MEP-V1；这些编号仅演示如何留存资料，实际文件未包含在草稿中，拍摄时间、位置与完整性需另行核对。',
      waterPressureMaterial: '演示记录：管身标识抄写为“示例 PPR 管 DN20（虚构）”，仪表编号 DEMO-G-01，工作压力来源记录为现场口述；试验起止时间为 14:20 与 15:20，仪表检定状态和管材批次均待核。',
      waterPressureRecord: '以下数字纯属虚构的填写示例：14:20 记录试验压力 0.90 MPa，15:20 记录 0.86 MPa，随后按现场所述切换至工作压力检查；厨房一处接头被纸巾包裹观察，未见渗漏仅为该演示时刻的肉眼描述，不据此判定合格。',
      drainageRecord: '演示记录：厨房水槽排水进行一次通水观察，主卫地漏与淋浴区各进行一次倒水观察；文字仅记录“排水顺畅、未见返水”的虚构现场陈述，未做通球、灌水或其他专业试验，隐蔽后的管道状态仍需核对。',
      circuitRecord: '演示记录：配电箱回路标签为 DEMO-K1～K6，现场抄录一只 RCD 器件标称参数 30 mA；绝缘电阻、回路连续性等仪表数值未完整提供，标注为“未测 / 待补原始记录”，不能凭器件型号或文本推定回路安全。',
      waterproofRecord: '演示记录：主卫防水范围与高度只有现场口述，闭水试验起止时间记为 2026-12-21 18:00 至 2026-12-22 08:00；楼下顶面和相邻墙面未在本演示中实际查验，需补充真实影像、观察人和时间记录。',
      installationObservation: '演示记录：可见区段的冷热水管、线管与固定卡按位置拍照，厨房水电管线交叉处记为待复核；无法看到的墙内、地下和吊顶封闭区段不作推断，间距、固定方式及工艺是否适用应由专业人员核对有效依据。',
      deviationsAndRetest: '演示异常：主卫门外一处线管固定松动被拍照编号 DEMO-H-027，厨房接头附近有少量水迹待区分来源；安排为虚构的 2026-12-23 复查，是否整改、是否复测及能否封闭均未由本工具决定。',
      facts: '以下均为虚构演示内容，非真实现场、非真实仪表数据：本页仅整理隐蔽部位、影像索引、压力读数抄写和肉眼观察，未包含原始照片、视频、仪器导出文件或有权人员签署，不能作为真实施工或验收证据。',
      sources: '演示知识索引（不是本次试验记录）：JZ-STD-HYD-001《室内给水管道打压试验标准（国标原文）》；JZ-STD-ACC-015《电路改造验收硬数值》；JZ-M3-003《项目管理标准：质量追溯机制》。知识依据不等于现场验收证据，适用版本、材质、设计要求和实测数据须另行核对。',
      risks: '非真实现场的演示风险提示：压力读数、仪表状态、管材信息、电气测试、防水观察及影像完整性均待核实；本工具不自动判定合格，不推定无渗漏或用电安全，也不作出允许封闭、进入下道工序或责任归属的工程结论。',
      nextActions: '演示待办：补取仪表原始照片与检定资料，核对管材和设计压力，补齐电路实测记录及楼下观察记录；对松动固定和水迹进行人工复查。现实中的复测项目、时间、责任人和封闭决定须由实际相关方另行确认。'
    },

    decor_rectification: {
      decorProjectName: '演示（虚构）项目·示例家园 3 栋 1202 室',
      reviewAt: '虚构时间：2026-12-28 10:00—11:15；复核批次 DEMO-R-02',
      issueSource: '演示来源：2026-12-26 虚构巡检记录 DEMO-I-01、客户文字反馈 DEMO-MSG-03 和照片 DEMO-P-011～014；原始单据未随草稿提供，问题描述与原因判断须分开核实。',
      issueList: '演示清单：R-01 主卫门套下方收口缝隙；R-02 厨房吊柜一扇柜门闭合不齐；R-03 客厅墙面在编号 DEMO-P-012 照片中显示局部起伏。以上位置与现象均为虚构，不代表已完成专业测量或原因鉴定。',
      responsibleParties: '演示分工：工长陈工协调 R-01 与 R-03，定制柜安装方负责 R-02，业主林女士参与复核；约定完成时间分别写为 2026-12-27 和 2026-12-28，仅为虚构协商记录，不表示责任已被各方确认。',
      rectificationEvidence: '演示记录：R-01 附整改前后照片 DEMO-R01-A/B，R-02 附铰链调整短视频 DEMO-R02-V，R-03 附局部重新找平后的照片 DEMO-R03-A；实际文件未包含在本页，照片时间、位置及施工用料仍待核对。',
      reinspectionRecords: '演示复核：R-01 由业主与工长目视查看并记录“缝隙较整改前减小”，R-02 记录柜门开合三次的人工观察，R-03 尚未提供复测工具、方法和数值；本工具不把这些文字自动改为“通过”，也不关闭任何问题。',
      remainingIssues: '演示遗留：R-03 仍待按实际约定的方法复测，R-01 的收口颜色与相邻墙面是否一致存在不同意见，R-02 需继续观察使用；没有足够资料的项目保留为待复核，不能因填写了整改措施就视为完成。',
      manualClosureRecord: '演示说明：目前没有针对 R-01～R-03 的有效书面关闭或签署文件；如现实中由有权人员另行确认，应记录其真实姓名、日期、意见和文件位置。此字段不是电子签名，也不代表系统或门店批准关闭。',
      disputeAndFollowup: '演示分歧：业主认为 R-03 应扩大检查范围，施工方认为只需处理可见局部；双方约定另约时间共同核对合同、图纸及检测方式。责任、费用、工期或赔付争议未由本工具作法律判断，必要时应咨询相应专业机构。',
      facts: '以下均为虚构演示内容，非真实现场或真实整改：本页按编号记录问题来源、整改陈述、影像索引和复核过程，部分事项尚无复测数据与书面确认，因此没有自动形成“全部整改完成”或“验收通过”的结论。',
      sources: '演示知识索引（不是整改证据或验收文件）：JZ-STD-ACC-009《T/CIDAA 007-2025 新版验收交付标准与四类模板》；JZ-M3-003《项目管理标准：质量追溯机制》；JZ-STD-ACC-015《电路改造验收硬数值》。知识依据不等于现场验收证据，合同约定、适用标准版本和实际复测资料须另行核验。',
      risks: '非真实现场的演示风险提示：问题成因、责任归属、整改质量、复测方法和签署权限均待核实；本清单不自动关闭问题、不评分，不构成验收、工程质量、工期、费用、赔偿或法律结论。',
      nextActions: '演示待办：补齐 R-03 的复测记录与 R-01 的颜色确认，保存 R-02 后续使用观察，整理各方另行签署的真实文件；若仍有分歧，再约定现场核对或咨询专业人员。所有现实责任与期限均须由实际相关方重新确认。'
    }
  };

  function makeDemoData(type, specific) {
    const data = Object.assign({}, DEMO_COMMON_DATA, specific);
    getFieldNames(type).forEach(function (name) {
      if (!cleanString(data[name]).trim()) {
        throw new Error('演示样例 ' + type + '.' + name + ' 缺少具体内容。');
      }
    });
    return data;
  }

  const DEMO_DRAFTS = {
    decor_briefing: normalizeDraft({
      type: 'decor_briefing',
      isDemo: true,
      data: makeDemoData('decor_briefing', DEMO_DATA.decor_briefing)
    }),
    decor_hidden: normalizeDraft({
      type: 'decor_hidden',
      isDemo: true,
      data: makeDemoData('decor_hidden', DEMO_DATA.decor_hidden)
    }),
    decor_rectification: normalizeDraft({
      type: 'decor_rectification',
      isDemo: true,
      data: makeDemoData('decor_rectification', DEMO_DATA.decor_rectification)
    })
  };

  const demoCaseRegistry = [
    {
      id: 'decor-briefing-kitchen', type: 'decor_briefing',
      title: '示例家园：厨房改造与图纸 V3 交底',
      summary: '对照图纸、设备尺寸、水电点位与待确认变更，展示三方交底如何保留分歧。',
      draft: DEMO_DRAFTS.decor_briefing
    },
    {
      id: 'decor-hidden-pressure', type: 'decor_hidden',
      title: '示例家园：给水打压与线管固定复查',
      summary: '抄录虚构仪表读数和影像编号，保留未测项目、可见异常与复测安排。',
      draft: DEMO_DRAFTS.decor_hidden
    },
    {
      id: 'decor-rectification-finish', type: 'decor_rectification',
      title: '示例家园：收口、柜门与墙面复核批次',
      summary: '按问题编号记录整改前后证据、人工复核与遗留分歧，不自动关闭问题。',
      draft: DEMO_DRAFTS.decor_rectification
    }
  ];

  // 阶段入口可能再次执行同一 UMD；继承已经注册的扩展案例，避免全局 API 被覆盖后丢案例。
  if (previousApi && typeof previousApi.getDemoCases === 'function') {
    previousApi.getDemoCases().forEach(function (item) {
      if (demoCaseRegistry.some(function (existing) { return existing.id === item.id; })) return;
      demoCaseRegistry.push({
        id: item.id,
        type: item.type,
        title: item.title,
        summary: item.summary,
        draft: item.draft,
        sequence: demoCaseRegistry.length
      });
      if (!DEMO_DRAFTS[item.type]) DEMO_DRAFTS[item.type] = item.draft;
    });
  }

  function getDemoCase(type, caseId) {
    const normalizedType = normalizeType(type);
    const matches = demoCaseRegistry.filter(function (item) { return item.type === normalizedType; });
    const found = caseId
      ? matches.find(function (item) { return item.id === caseId; })
      : matches[0];
    if (!found) return null;
    return {
      id: found.id,
      type: found.type,
      title: found.title,
      summary: found.summary,
      draft: normalizeDraft(found.draft)
    };
  }

  function getDemoCases(type) {
    const typeOrder = TYPE_ORDER;
    return demoCaseRegistry
      .filter(function (item) { return !type || item.type === normalizeType(type); })
      .slice()
      .sort(function (a, b) {
        const typeDiff = typeOrder.indexOf(a.type) - typeOrder.indexOf(b.type);
        return typeDiff || (a.sequence || 0) - (b.sequence || 0);
      })
      .map(function (item) {
        return {
          id: item.id,
          type: item.type,
          title: item.title,
          summary: item.summary,
          draft: normalizeDraft(item.draft)
        };
      });
  }

  function getDemoDraft(type, caseId) {
    const item = getDemoCase(type, caseId);
    return item ? item.draft : null;
  }

  function registerDemoCase(definition) {
    const source = definition && typeof definition === 'object' ? definition : {};
    const type = normalizeType(source.type);
    if (!isValidType(source.type) || !isValidDraftId(source.id)) {
      throw new Error('演示案例缺少有效 type 或 id。');
    }
    if (!source.title || !source.summary) throw new Error('演示案例缺少标题或简介：' + source.id);
    const draft = normalizeDraft({ type: type, isDemo: true, data: source.data });
    getFieldNames(type).forEach(function (name) {
      if (draft.data[name].trim().length < 4) {
        throw new Error('演示案例 ' + source.id + '.' + name + ' 缺少完整内容。');
      }
    });
    const existingIndex = demoCaseRegistry.findIndex(function (item) { return item.id === source.id; });
    const record = {
      id: source.id,
      type: type,
      title: String(source.title),
      summary: String(source.summary),
      draft: draft,
      sequence: existingIndex >= 0 ? demoCaseRegistry[existingIndex].sequence : demoCaseRegistry.length
    };
    if (existingIndex >= 0) demoCaseRegistry[existingIndex] = record;
    else demoCaseRegistry.push(record);
    if (!DEMO_DRAFTS[type]) DEMO_DRAFTS[type] = draft;
    const eventDocument = typeof globalThis !== 'undefined' ? globalThis.document : null;
    if (eventDocument && typeof CustomEvent === 'function') {
      eventDocument.dispatchEvent(new CustomEvent('report-demo-case-registered', {
        detail: { id: source.id, type: type }
      }));
    }
    return getDemoCase(type, source.id);
  }

  const preloadedDemoCases = typeof globalThis !== 'undefined' && Array.isArray(globalThis.ReportDemoCases)
    ? globalThis.ReportDemoCases
    : [];
  preloadedDemoCases.forEach(function (item) {
    if (!item || demoCaseRegistry.some(function (existing) { return existing.id === item.id; })) return;
    const normalizedType = normalizeType(item.type);
    const draft = normalizeDraft({ type: normalizedType, isDemo: true, data: item.data });
    demoCaseRegistry.push({
      id: item.id,
      type: normalizedType,
      title: item.title,
      summary: item.summary,
      draft: draft,
      sequence: demoCaseRegistry.length
    });
    if (!DEMO_DRAFTS[normalizedType]) DEMO_DRAFTS[normalizedType] = draft;
  });

  function isValidDraftId(id) {
    return typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id);
  }

  function cleanString(value) {
    if (typeof value === 'string') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return '';
  }

  function pickData(type, source) {
    const input = source && typeof source === 'object' ? source : {};
    const data = {};
    getFieldNames(type).forEach(function (name) {
      data[name] = cleanString(input[name]);
    });
    return data;
  }

  function validTimestamp(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
  }

  function normalizeDraft(input) {
    const source = input && typeof input === 'object' ? input : {};
    const type = normalizeType(source.type);
    const dataSource = source.data && typeof source.data === 'object' ? source.data : source;
    return {
      version: SCHEMA_VERSION,
      id: isValidDraftId(source.id) ? source.id : null,
      type: type,
      data: pickData(type, dataSource),
      isDemo: source.isDemo === true,
      createdAt: validTimestamp(source.createdAt),
      updatedAt: validTimestamp(source.updatedAt),
      status: 'local_draft',
      formalPublished: false
    };
  }

  function createEmptyDraft(type, data) {
    return normalizeDraft({
      type: normalizeType(type),
      data: data || {}
    });
  }

  function hasContent(data, type) {
    const normalized = data && data.data ? data : { type: type || (data && data.type), data: data };
    const draft = normalizeDraft(normalized);
    return getFieldNames(draft.type).some(function (name) {
      return draft.data[name].trim() !== '';
    });
  }

  function escapeHTML(value) {
    const replacements = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    };
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
      return replacements[character];
    });
  }

  function multilineHTML(value) {
    return escapeHTML(value).replace(/\r\n|\r|\n/g, '<br>');
  }

  function displayValue(raw, empty) {
    const text = cleanString(raw);
    if (text.trim() === '') {
      return {
        value: empty || EMPTY,
        pending: true,
        pendingState: empty === VERIFY ? 'unverified' : 'missing'
      };
    }
    return { value: text, pending: false, pendingState: '' };
  }

  function buildReportViewModel(input, options) {
    const draft = normalizeDraft(input);
    const unsavedChanges = !!(options && options.unsavedChanges);
    const sections = getReportSections(draft.type).map(function (section) {
      return {
        id: section.id,
        title: section.title,
        description: section.description || '',
        fields: section.fields.map(function (item) {
          const shown = displayValue(draft.data[item.name], item.empty);
          return {
            name: item.name,
            label: item.label,
            value: shown.value,
            pending: shown.pending,
            pendingState: shown.pendingState,
            kind: item.kind,
            full: item.full === true,
            raw: draft.data[item.name]
          };
        })
      };
    });

    return {
      id: draft.id,
      type: draft.type,
      isDemo: draft.isDemo === true,
      demoNotice: draft.isDemo === true ? DEMO_NOTICE : '',
      typeLabel: getTypeConfig(draft.type).label,
      typeTitle: getTypeConfig(draft.type).title,
      createdAt: draft.createdAt,
      updatedAt: draft.updatedAt,
      status: 'local_draft',
      formalPublished: false,
      unsavedChanges: unsavedChanges,
      generatedConclusions: [],
      boundary: BOUNDARY,
      sections: sections
    };
  }

  function formatTimestamp(timestamp) {
    const value = validTimestamp(timestamp);
    if (!value) return '尚未保存';
    try {
      return new Date(value).toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      });
    } catch (error) {
      return '时间待核验';
    }
  }

  function fieldDisplayLabel(item, section) {
    let label = item.label;
    if (section.id === 'districtComparison') {
      label = label.replace(/^板块\s*[AB]\s*名称$/, '板块名称');
      label = label.replace(/^[AB]\s*[·•]\s*/, '');
    }
    if (/^propertyCandidate\d+$/.test(section.id)) {
      label = label.replace(/^候选\s*\d+\s*[·•]\s*/, '');
    }
    return label;
  }

  function renderFieldHTML(item, pairSide, options) {
    const opts = options || {};
    const pendingClass = item.pendingState ? ' is-' + item.pendingState : '';
    const value = item.pending
      ? '<span class="report-pending' + pendingClass + '">' + escapeHTML(item.value) + '</span>'
      : '<span class="report-value">' + multilineHTML(item.value) + '</span>';
    let layout = 'report-field-wide';
    if (item.kind !== 'textarea') {
      layout = 'report-field-compact' + (item.full ? ' report-field-wide' : '');
    } else if (!item.full) {
      // A/B 对照、候选记录与六维观察天然成对，并排更便于阅读；客户需求等待长文本保持整行。
      layout = 'report-field-pair';
    }
    if (pairSide === 'right') layout += ' report-field-col-right';
    if (pairSide === 'left') layout += ' report-field-col-left';
    if (opts.column) layout += ' report-field-' + opts.column.toLowerCase();
    const state = item.pending ? ' is-pending is-pending-' + item.pendingState : '';
    const labelClass = opts.hideLabel ? ' report-field-label-hidden' : '';
    const dtClass = opts.hideLabel ? ' class="report-field-label-sr"' : '';
    let labelHTML = escapeHTML(opts.displayLabel || item.label);
    if (opts.column) {
      labelHTML = '<span class="report-col-badge" aria-label="板块 ' + escapeHTML(opts.column) + '">' +
        escapeHTML(opts.column) + '</span>' +
        '<span class="report-field-label-text">' + labelHTML + '</span>';
    }
    if (opts.dimension) {
      const parts = labelHTML.split(' · ');
      if (parts.length === 2) {
        labelHTML = '<span class="report-dimension-marker">' + parts[0] + '</span>' +
          '<span class="report-dimension-rest"> · ' + parts[1] + '</span>';
      }
    }
    return '<div class="report-field ' + layout + state + labelClass + '" data-field="' + escapeHTML(item.name) + '">' +
      '<dt' + dtClass + '>' + labelHTML + '</dt>' +
      '<dd>' + value + '</dd>' +
      '</div>';
  }

  /*
   * 返回可直接放入预览容器的安全 HTML。所有用户字段均先转义，来源也不会变成链接。
   * 正式渲染入口被明确禁用，不存在 formal/publish 绕过参数。
   */
  function renderReportHTML(input, options) {
    if (options && (options.formal === true || options.publish === true || options.mode === 'formal')) {
      const error = new Error('正式发布与正式导出已禁用；只能渲染内部草稿。');
      error.code = 'FORMAL_PUBLISH_DISABLED';
      throw error;
    }

    const model = buildReportViewModel(input, options);
    const counts = model.sections.reduce(function (total, section) {
      section.fields.forEach(function (field) {
        total.all += 1;
        if (field.pending) {
          if (field.pendingState === 'unverified') total.unverified += 1;
          else total.missing += 1;
        } else {
          total.filled += 1;
        }
      });
      return total;
    }, { all: 0, filled: 0, unverified: 0, missing: 0 });

    const tocItems = model.sections.map(function (section, index) {
      const number = String(index + 1).padStart(2, '0');
      const candidate = section.id.match(/^propertyCandidate(\d+)$/);
      const title = candidate
        ? '候选 ' + String(candidate[1]).padStart(2, '0')
        : section.title;
      return '<a href="#report-section-' + escapeHTML(section.id) + '">' +
        '<span class="report-toc-index">' + number + '</span>' +
        '<span class="report-toc-title">' + escapeHTML(title) + '</span>' +
        '</a>';
    }).join('');
    const toc = '<nav class="report-toc" aria-label="报告章节">' +
      '<div class="report-toc-head"><span>报告目录</span><span class="report-toc-en">CONTENTS</span></div>' +
      '<div class="report-toc-grid">' + tocItems + '</div>' +
      '<div class="report-counts" aria-label="字段空项统计，不代表核验结论">' +
        '<span><strong>' + counts.filled + '</strong> / ' + counts.all + ' 项已填写</span>' +
        '<span class="count-unverified"><strong>' + counts.unverified + '</strong> 项待核验空项</span>' +
        '<span class="count-missing"><strong>' + counts.missing + '</strong> 项待补充空项</span>' +
        '<span class="report-counts-note">仅统计空项，不代表内容已核验</span>' +
      '</div>' +
      '</nav>';

    const sectionsHTML = model.sections.map(function (section, sectionIndex) {
      const isCandidate = /^propertyCandidate(\d+)$/.test(section.id);
      const candidateMatch = section.id.match(/^propertyCandidate(\d+)$/);
      const sectionTitle = candidateMatch
        ? '候选 ' + String(candidateMatch[1]).padStart(2, '0')
        : section.title;
      const note = section.description && (!isCandidate || candidateMatch[1] === '1')
        ? '<p class="report-section-note">' + escapeHTML(section.description) + '</p>'
        : '';
      const comparisonHead = section.id === 'districtComparison'
        ? '<div class="report-comparison-head" aria-hidden="true"><span class="report-comparison-axis report-field-label-sr">记录项</span><span>板块 A</span><span>板块 B</span></div>'
        : '';
      let halfIndex = 0;
      const hideSingleLabel = section.fields.length === 1 &&
        section.fields[0].label === section.title;
      const fieldsHTML = section.fields.map(function (item) {
        // 连续的半宽字段左右配对；遇到整行字段后重新从左栏开始。
        const half = item.full !== true;
        const side = half ? (halfIndex % 2 === 0 ? 'left' : 'right') : '';
        if (half) halfIndex += 1;
        else halfIndex = 0;
        const column = /[AB]$/.test(item.name) ? item.name.slice(-1) : '';
        return renderFieldHTML(item, side, {
          hideLabel: hideSingleLabel,
          displayLabel: fieldDisplayLabel(item, section),
          column: column,
          dimension: section.id === 'sixDimensions'
        });
      }).join('');
      const roleMeta = getSectionRoleMeta(section.id);
      const hero = roleMeta.intro
        ? '<div class="report-section-hero" role="note" aria-label="章节说明">' +
          '<span class="report-section-hero-icon" aria-hidden="true">' + roleMeta.icon + '</span>' +
          '<span class="report-section-hero-intro">' + escapeHTML(roleMeta.intro) + '</span>' +
          '</div>'
        : '';
      return '<section class="report-section report-section-role-' + escapeHTML(roleMeta.role) + '" id="report-section-' + escapeHTML(section.id) +
        '" data-section="' + escapeHTML(section.id) + '" data-section-role="' + escapeHTML(roleMeta.role) + '">' +
        '<h2><span class="report-section-index" aria-hidden="true">' +
          String(sectionIndex + 1).padStart(2, '0') + '</span>' +
          '<span class="report-section-title">' + escapeHTML(sectionTitle) + '</span></h2>' +
        note + hero + comparisonHead +
        '<dl class="report-grid">' + fieldsHTML + '</dl>' +
        '</section>';
    }).join('');

    const demoBanner = model.isDemo
      ? '<div class="report-demo-banner" role="note" data-demo="true"><strong>演示样例·虚构项目·非真实现场·非验收结论</strong><span>知识依据不等于现场验收证据；本草稿载入编辑后仍保留演示标记，不得冒充真实记录。</span></div>'
      : '';
    const demoWatermark = model.isDemo ? '演示样例 · 虚构项目 · 非验收结论' : '内部草稿 · 不得作为正式客户报告';

    return '<div class="report-doc" data-report-type="' + escapeHTML(model.type) + '"' + (model.isDemo ? ' data-demo="true"' : '') + '>' +
      '<div class="report-watermark" aria-hidden="true">' + escapeHTML(demoWatermark) + '</div>' +
      '<div class="report-print-fixed" aria-hidden="true">内部草稿·未经身份核验/独立核验/门店授权发布，不得作为正式客户报告。待补充、待核验事项须另行核实。</div>' +
      '<header class="report-masthead">' +
        '<div class="report-brand"><span class="report-brand-mark">风</span><span>风声聚匠星云 · 场景交付记录</span></div>' +
        '<div class="report-title-row">' +
          '<div class="report-heading">' +
            '<span class="report-draft-badge">内部草稿</span>' +
            '<h1>' + escapeHTML(model.typeTitle) + '</h1>' +
            '<p class="report-subtitle">只记录已填写事实与待核事项，不生成评分、排名、预测或正式结论。</p>' +
          '</div>' +
          '<span class="report-doc-code" aria-hidden="true">DELIVERY<br>RECORD</span>' +
        '</div>' +
      '</header>' +
      demoBanner +
      '<div class="report-boundary report-boundary-top" role="note">' + escapeHTML(BOUNDARY) + '</div>' +
      '<dl class="report-meta">' +
        '<div class="report-meta-item"><dt>报告编号</dt><dd>' + escapeHTML(model.id || '保存后生成') + '</dd></div>' +
        '<div class="report-meta-item"><dt>场景类型</dt><dd>' + escapeHTML(model.typeLabel) + '</dd></div>' +
        '<div class="report-meta-item"><dt>保存状态</dt><dd>' + escapeHTML(model.unsavedChanges ? '含未保存修改' : formatTimestamp(model.updatedAt)) + '</dd></div>' +
      '</dl>' +
      '<div class="report-stats" role="region" aria-label="填写进度概览">' +
        '<div class="report-stat report-stat-filled"><strong>' + counts.filled + '</strong><span>已填写</span></div>' +
        '<div class="report-stat report-stat-unverified"><strong>' + counts.unverified + '</strong><span>待核验</span></div>' +
        '<div class="report-stat report-stat-missing"><strong>' + counts.missing + '</strong><span>待补充</span></div>' +
        '<div class="report-stat-note">仅统计空项，不代表内容已核验或准确</div>' +
      '</div>' +
      toc +
      sectionsHTML +
      '<footer class="report-footer">' +
        '<div class="report-boundary" role="note">' + escapeHTML(BOUNDARY) + '</div>' +
        '<p>本页由本机草稿打印，未上传云端，无公开链接，也不构成正式交付或签署文件。</p>' +
      '</footer>' +
      '</div>';
  }

  function formalPublishDenied() {
    return {
      ok: false,
      enabled: false,
      code: 'FORMAL_PUBLISH_DISABLED',
      message: '正式发布已禁用。此工具只能保存、预览和打印内部草稿。'
    };
  }

  function publishDraft() {
    return formalPublishDenied();
  }

  function exportFormalReport() {
    return formalPublishDenied();
  }

  function createDraftId() {
    const randomPart = Math.random().toString(36).slice(2, 10);
    return 'rpt_' + Date.now().toString(36) + '_' + randomPart;
  }

  function createDraftStore(storage, options) {
    if (!storage || typeof storage.getItem !== 'function' ||
        typeof storage.setItem !== 'function' || typeof storage.removeItem !== 'function') {
      throw new Error('需要可用的 localStorage 兼容存储。');
    }

    const settings = options || {};
    const prefix = settings.keyPrefix || STORAGE_PREFIX;
    const indexKey = settings.indexKey || INDEX_KEY;
    const now = typeof settings.now === 'function' ? settings.now : Date.now;
    const idFactory = typeof settings.createId === 'function' ? settings.createId : createDraftId;
    let readErrors = [];

    function keyFor(id) {
      return prefix + id;
    }

    function readIndex() {
      try {
        const raw = storage.getItem(indexKey);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        const seen = Object.create(null);
        return parsed.filter(function (id) {
          if (!isValidDraftId(id) || seen[id]) return false;
          seen[id] = true;
          return true;
        });
      } catch (error) {
        readErrors.push({ operation: 'index', error: error });
        return [];
      }
    }

    function writeIndex(ids) {
      storage.setItem(indexKey, JSON.stringify(ids));
    }

    function readRecord(id) {
      if (!isValidDraftId(id)) return null;
      try {
        const raw = storage.getItem(keyFor(id));
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') {
          readErrors.push({ id: id, error: new Error('草稿记录格式无效') });
          return null;
        }
        return normalizeDraft(parsed);
      } catch (error) {
        readErrors.push({ id: id, error: error });
        return null;
      }
    }

    function save(input) {
      const requested = input && typeof input === 'object' ? input : {};
      let id = requested.id;
      if (id != null && !isValidDraftId(id)) {
        const error = new Error('报告 ID 无效。');
        error.code = 'INVALID_DRAFT_ID';
        throw error;
      }

      let existing = null;
      if (id) existing = readRecord(id);
      if (!id) {
        id = idFactory();
        if (!isValidDraftId(id)) {
          const error = new Error('草稿 ID 生成器返回了无效 ID。');
          error.code = 'INVALID_DRAFT_ID';
          throw error;
        }
      }

      const timestamp = validTimestamp(now()) || Date.now();
      const createdAt = existing && existing.createdAt
        ? existing.createdAt
        : (validTimestamp(requested.createdAt) || timestamp);
      const draft = normalizeDraft({
        version: SCHEMA_VERSION,
        id: id,
        type: requested.type || (existing && existing.type) || 'generic',
        data: requested.data && typeof requested.data === 'object'
          ? requested.data
          : requested,
        isDemo: (existing && existing.isDemo === true) || requested.isDemo === true,
        createdAt: createdAt,
        updatedAt: timestamp
      });

      storage.setItem(keyFor(id), JSON.stringify(draft));
      const ids = readIndex().filter(function (item) { return item !== id; });
      ids.unshift(id);
      writeIndex(ids);
      return draft;
    }

    function create(type, data) {
      return save({ type: normalizeType(type), data: data || {} });
    }

    function get(id) {
      return readRecord(id);
    }

    function list() {
      readErrors = [];
      const drafts = readIndex().map(function (id) {
        return readRecord(id);
      }).filter(Boolean);
      drafts.sort(function (a, b) {
        return (b.updatedAt || 0) - (a.updatedAt || 0) ||
          (b.createdAt || 0) - (a.createdAt || 0) ||
          String(b.id).localeCompare(String(a.id));
      });
      return drafts;
    }

    function update(id, data) {
      const existing = get(id);
      if (!existing) {
        const error = new Error('草稿不存在或已损坏，无法更新。');
        error.code = 'DRAFT_NOT_FOUND';
        throw error;
      }
      return save({
        id: id,
        type: existing.type,
        createdAt: existing.createdAt,
        data: Object.assign({}, existing.data, data || {})
      });
    }

    function remove(id) {
      if (!isValidDraftId(id)) return false;
      storage.removeItem(keyFor(id));
      const ids = readIndex().filter(function (item) { return item !== id; });
      writeIndex(ids);
      return true;
    }

    function getReadErrors() {
      return readErrors.slice();
    }

    return {
      list: list,
      listIds: readIndex,
      get: get,
      create: create,
      save: save,
      update: update,
      remove: remove,
      keyFor: keyFor,
      getReadErrors: getReadErrors,
      indexKey: indexKey
    };
  }

  function initBrowserApp() {
    const doc = document;
    const form = doc.getElementById('draft-form');
    if (!form) return;

    const elements = {
      form: form,
      composerActions: doc.getElementById('composer-actions'),
      typeSelect: doc.getElementById('report-type'),
      formGroups: doc.getElementById('form-groups'),
      sectionNavLinks: doc.getElementById('section-nav-links'),
      draftList: doc.getElementById('draft-list'),
      draftCount: doc.getElementById('draft-count'),
      newButton: doc.getElementById('new-draft'),
      draftManagerToggle: doc.getElementById('draft-manager-toggle'),
      deleteButton: doc.getElementById('delete-draft'),
      saveButton: doc.getElementById('save-draft'),
      printButton: doc.getElementById('print-draft'),
      printPreviewButton: doc.getElementById('print-draft-preview'),
      previewButton: doc.getElementById('preview-draft'),
      backEditButton: doc.getElementById('back-edit'),
      editView: doc.getElementById('editor-view'),
      draftManager: doc.getElementById('draft-manager'),
      previewView: doc.getElementById('preview-view'),
      preview: doc.getElementById('report-preview'),
      demoPreviewNotice: doc.getElementById('demo-preview-notice'),
      openDemoLibrary: doc.getElementById('open-demo-library'),
      demoLibrary: doc.getElementById('demo-library'),
      demoLibraryGroups: doc.getElementById('demo-library-groups'),
      closeDemoLibrary: doc.getElementById('close-demo-library'),
      demoCaseTitle: doc.getElementById('demo-case-title'),
      demoCaseSwitcher: doc.getElementById('demo-case-switcher'),
      previousDemoCase: doc.getElementById('previous-demo-case'),
      nextDemoCase: doc.getElementById('next-demo-case'),
      demoLibraryBack: doc.getElementById('demo-library-back'),
      exitDemoPreview: doc.getElementById('exit-demo-preview'),
      previewTitle: doc.getElementById('preview-title'),
      previewDescription: doc.getElementById('preview-description'),
      loadDemoButton: doc.getElementById('load-demo-draft'),
      pageTitle: doc.getElementById('page-title'),
      pageDescription: doc.getElementById('type-description'),
      typeEyebrow: doc.getElementById('type-eyebrow'),
      saveStatus: doc.getElementById('save-status'),
      storageWarning: doc.getElementById('storage-warning'),
      activeMeta: doc.getElementById('active-meta'),
      sceneGenerator: doc.getElementById('scene-report-generator'),
      sceneSource: doc.getElementById('scene-report-source'),
      generateSceneButton: doc.getElementById('generate-scene-report')
    };

    let storage = null;
    let store = null;
    let storageAvailable = true;
    const requestedType = parseReportType(window.location.search);
    const requestedDraftId = parseDraftId(window.location.search);
    let hasDraftParam = false;
    let explicitType = false;
    let decorStagePrefill = null;
    let demoPreviewRequested = false;
    let requestedCaseId = null;
    try {
      const params = new URLSearchParams(window.location.search);
      hasDraftParam = params.has('draft');
      explicitType = params.has('type');
      requestedCaseId = params.get('case');
      // 阶段训练预填：只接受与本页报告类型一致的预填数据，且不视为显式类型入口。
      decorStagePrefill = window.__fsDecorStagePrefill && window.__fsDecorStagePrefill.type === requestedType
        ? normalizeDraft({ type: requestedType, data: window.__fsDecorStagePrefill.data })
        : null;
      if (decorStagePrefill) explicitType = false;
      // 扩展案例可能由后续脚本注册；这里只识别明确的 demo 入口，数据在初始化时再解析。
      demoPreviewRequested = !hasDraftParam && params.get('demo') === '1' && params.has('type');
    } catch (error) {
      explicitType = false;
      decorStagePrefill = null;
      demoPreviewRequested = false;
    }
    let current = (demoPreviewRequested
      ? (getDemoDraft(requestedType, requestedCaseId) || getDemoDraft(requestedType))
      : null) || createEmptyDraft(requestedType);
    let activeDemoCase = demoPreviewRequested
      ? (getDemoCase(requestedType, requestedCaseId) || getDemoCase(requestedType))
      : null;
    let demoReturnState = null;
    let libraryTrigger = null;
    let persisted = false;
    let dirty = false;
    let saveTimer = null;
    let fieldRefs = Object.create(null);
    const sceneKey = (() => {
      try { return new URLSearchParams(window.location.search).get('fromScene') || ''; } catch (error) { return ''; }
    })();
    const learnRole = (() => {
      try { return new URLSearchParams(window.location.search).get('learnRole') || ''; } catch (error) { return ''; }
    })();

    function configuredScene() {
      const api = window.DecorSceneMap;
      if (!api || !sceneKey) return null;
      const parts = sceneKey.split(':');
      return api.getScene(parts[0], parts[1] || sceneKey);
    }

    function setupSceneGenerator() {
      const scene = configuredScene();
      if (!elements.sceneGenerator) return;
      if (!scene || demoPreviewRequested || requestedDraftId) {
        elements.sceneGenerator.hidden = true;
        return;
      }
      elements.sceneGenerator.hidden = false;
      if (elements.sceneSource) {
        elements.sceneSource.textContent = '场景：' + scene.title + '。点击后读取本机课程、练习、测评和通用考核记录，预填为内部学习/交付草稿；现场检查项仍须人工填写与核验。';
      }
      if (elements.generateSceneButton) {
        elements.generateSceneButton.addEventListener('click', function () {
          if (!window.DecorSceneResults || !window.localStorage) {
            setStatus('场景结果模块或本机存储不可用，未生成记录。', 'error');
            return;
          }
          const generated = window.DecorSceneResults.buildReportData(window.localStorage, scene, learnRole || scene.roleId);
          current = createEmptyDraft(generated.type, generated.data);
          persisted = false;
          dirty = true;
          renderForm();
          setStatus('已读取真实本机训练记录并预填；尚未保存。请补充现场事实、核验与责任人，训练分数不能证明工程合格。', 'unsaved');
          elements.formGroups.scrollIntoView({ block: 'start', behavior: 'auto' });
        });
      }
    }

    function setStatus(message, tone) {
      elements.saveStatus.textContent = message || '';
      elements.saveStatus.dataset.tone = tone || 'neutral';
    }

    function setStorageWarning(message) {
      elements.storageWarning.hidden = !message;
      elements.storageWarning.textContent = message || '';
    }

    function safeActiveId() {
      try {
        return window.localStorage.getItem(ACTIVE_KEY);
      } catch (error) {
        return null;
      }
    }

    function rememberActiveId(id) {
      try {
        if (id) window.localStorage.setItem(ACTIVE_KEY, id);
        else window.localStorage.removeItem(ACTIVE_KEY);
      } catch (error) {
        // 草稿保存本身会给出错误；活跃编号记忆失败不影响编辑。
      }
    }

    function confirmDiscard() {
      if (!dirty) return true;
      return window.confirm('当前草稿有尚未保存的修改。确定放弃修改并继续吗？');
    }

    function createElement(tag, className, text) {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (text != null) node.textContent = text;
      return node;
    }

    function renderDemoLibrary() {
      if (!elements.demoLibraryGroups) return;
      elements.demoLibraryGroups.replaceChildren();
      // type → role 映射（与 SECTION_ROLE_META 一致）
      const TYPE_ROLE = {
        district: 'comparison', property: 'candidate', showing: 'sixdim',
        decor_briefing: 'points', decor_hidden: 'records',
        decor_rectification: 'rectify', generic: 'basics'
      };
      REPORT_TYPES.forEach(function (config) {
        const cases = getDemoCases(config.type);
        const role = TYPE_ROLE[config.type] || 'generic';
        const roleMeta = getSectionRoleMeta(
          config.type === 'property' ? 'propertyCandidate1' :
          config.type === 'showing' ? 'sixDimensions' :
          config.type + (config.type === 'decor_briefing' ? 'Points' :
                         config.type === 'decor_hidden' ? 'Records' :
                         config.type === 'decor_rectification' ? 'Items' :
                         config.type === 'district' ? 'Comparison' : 'Basic')
        );
        const group = createElement('section', 'demo-type-group');
        group.dataset.demoGroup = config.type;
        group.dataset.demoRole = role;
        const heading = createElement('h3', 'demo-type-heading');
        heading.appendChild(createElement('span', 'demo-type-icon', roleMeta.icon));
        heading.appendChild(createElement('strong', '', config.label));
        heading.appendChild(createElement('span', '', cases.length + ' 个虚构案例'));
        group.appendChild(heading);
        const grid = createElement('div', 'demo-case-grid');
        cases.forEach(function (item) {
          const itemRole = TYPE_ROLE[item.type] || 'generic';
          const itemRoleMeta = getSectionRoleMeta(
            item.type === 'property' ? 'propertyCandidate1' :
            item.type === 'showing' ? 'sixDimensions' :
            item.type + (item.type === 'decor_briefing' ? 'Points' :
                         item.type === 'decor_hidden' ? 'Records' :
                         item.type === 'decor_rectification' ? 'Items' :
                         item.type === 'district' ? 'Comparison' : 'Basic')
          );
          const card = createElement('button', 'demo-case-card demo-case-role-' + itemRole);
          card.type = 'button';
          card.dataset.demoCase = item.id;
          card.dataset.demoType = item.type;
          card.dataset.demoRole = itemRole;
          const topRow = createElement('div', 'demo-card-top');
          topRow.appendChild(createElement('span', 'demo-card-icon', itemRoleMeta.icon));
          topRow.appendChild(createElement('span', 'demo-case-card-title', item.title));
          card.appendChild(topRow);
          card.appendChild(createElement('span', 'demo-case-card-summary', item.summary));
          card.appendChild(createElement('span', 'demo-case-card-action', '查看完整报告 →'));
          card.addEventListener('click', function () { presentDemoCase(item.id); });
          grid.appendChild(card);
        });
        group.appendChild(grid);
        elements.demoLibraryGroups.appendChild(group);
      });
    }

    function openDemoLibrary(trigger) {
      if (!elements.demoLibrary) return;
      libraryTrigger = trigger || doc.activeElement;
      renderDemoLibrary();
      elements.demoLibrary.hidden = false;
      doc.body.style.overflow = 'hidden';
      const selected = elements.demoLibrary.querySelector('[data-demo-case="' +
        (activeDemoCase ? activeDemoCase.id : requestedCaseId || '') + '"]');
      (selected || elements.closeDemoLibrary).focus();
    }

    function closeDemoLibrary(restoreFocus) {
      if (!elements.demoLibrary || elements.demoLibrary.hidden) return;
      elements.demoLibrary.hidden = true;
      doc.body.style.overflow = '';
      if (restoreFocus !== false && libraryTrigger && typeof libraryTrigger.focus === 'function') {
        libraryTrigger.focus({ preventScroll: true });
      }
      libraryTrigger = null;
    }

    function updateDemoUrl(item) {
      try {
        const url = new URL(window.location.href);
        url.search = '';
        url.searchParams.set('type', item.type);
        url.searchParams.set('demo', '1');
        url.searchParams.set('case', item.id);
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      } catch (error) {
        // 本地 file 预览等环境不允许改写地址时，不影响案例浏览。
      }
    }

    function rememberEditorForDemo() {
      if (demoReturnState || elements.editView.hidden) return;
      demoReturnState = {
        draft: workingDraft(),
        persisted: persisted,
        dirty: dirty,
        hadPendingSave: !!saveTimer
      };
      if (saveTimer) window.clearTimeout(saveTimer);
      saveTimer = null;
    }

    function presentDemoCase(caseId) {
      const item = getDemoCase(current.type, caseId) || getDemoCase(requestedType, caseId) ||
        getDemoCases().find(function (candidate) { return candidate.id === caseId; });
      if (!item) return;
      if (!activeDemoCase) {
        if (!confirmDiscard()) return;
        rememberEditorForDemo();
      }
      closeDemoLibrary(false);
      activeDemoCase = item;
      current = item.draft;
      persisted = false;
      dirty = false;
      renderForm();
      updateDraftList();
      updateDemoUrl(item);
      showPreview({ demoLanding: true });
      setStatus('正在浏览虚构案例，尚未写入本机；点击“使用此案例并编辑”后才保存。', 'neutral');
    }

    function switchDemoCase(offset) {
      if (!activeDemoCase) return;
      const cases = getDemoCases(activeDemoCase.type);
      const index = cases.findIndex(function (item) { return item.id === activeDemoCase.id; });
      const next = cases[(index + offset + cases.length) % cases.length];
      if (next) presentDemoCase(next.id);
    }

    function restoreEditorAfterDemo() {
      closeDemoLibrary(false);
      if (demoReturnState) {
        current = demoReturnState.draft;
        persisted = demoReturnState.persisted;
        dirty = demoReturnState.dirty;
        const shouldSchedule = demoReturnState.hadPendingSave && dirty;
        demoReturnState = null;
        activeDemoCase = null;
        renderForm();
        updateDraftList();
        if (shouldSchedule) scheduleSave();
        setStatus('已返回进入案例前的草稿；案例浏览没有替换或保存它。', 'neutral');
      } else {
        activeDemoCase = null;
        current = createEmptyDraft(current.type);
        persisted = false;
        dirty = false;
        renderForm();
        updateDraftList();
        setStatus('已退出虚构案例；可新建空白草稿，或从本机草稿列表继续。', 'neutral');
      }
      demoPreviewRequested = false;
      backToEdit();
      try {
        const url = new URL(window.location.href);
        url.search = '';
        if (current.id) url.searchParams.set('draft', current.id);
        else url.searchParams.set('type', current.type);
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      } catch (error) {
        // 地址不可写不影响返回编辑。
      }
    }

    function renderForm() {
      const config = getTypeConfig(current.type);
      elements.typeSelect.value = current.type;
      elements.pageTitle.textContent = config.title;
      elements.pageDescription.textContent = config.description;
      elements.typeEyebrow.textContent = config.label + ' · 本地记录模板';
      if (elements.demoPreviewNotice) {
        elements.demoPreviewNotice.hidden = !current.isDemo;
        elements.demoPreviewNotice.textContent = current.isDemo
          ? (current.id ? '演示草稿·虚构项目·非真实现场·非验收结论；修改和保存后仍保留演示标记。' : DEMO_NOTICE)
          : '';
      }
      elements.formGroups.replaceChildren();
      elements.sectionNavLinks.replaceChildren();
      fieldRefs = Object.create(null);

      getFormGroups(current.type).forEach(function (group, groupIndex) {
        const section = createElement('section', 'form-section');
        section.id = 'form-' + group.id;
        const navLink = createElement('a', 'section-nav-link');
        navLink.href = '#form-' + group.id;
        navLink.appendChild(createElement('span', 'section-nav-index', String(groupIndex + 1).padStart(2, '0')));
        navLink.appendChild(createElement('span', 'section-nav-label', group.title));
        elements.sectionNavLinks.appendChild(navLink);
        const heading = createElement('div', 'section-heading');
        heading.appendChild(createElement('h2', '', group.title));
        if (group.description) heading.appendChild(createElement('p', '', group.description));
        section.appendChild(heading);

        const grid = createElement('div', 'field-grid');
        group.fields.forEach(function (item) {
          const wrapper = createElement('div', 'field' + (item.full ? ' field-full' : ''));
          const inputId = 'field-' + item.name;
          const label = createElement('label', 'field-label', item.label);
          label.htmlFor = inputId;
          wrapper.appendChild(label);

          let input;
          if (item.kind === 'textarea') {
            input = doc.createElement('textarea');
            input.rows = 4;
          } else {
            input = doc.createElement('input');
            input.type = 'text';
          }
          input.id = inputId;
          input.name = item.name;
          input.maxLength = item.kind === 'textarea' ? 12000 : 300;
          input.autocomplete = 'off';
          input.placeholder = item.placeholder || '';
          input.value = current.data[item.name] || '';
          input.dataset.field = item.name;
          input.addEventListener('input', handleInput);
          wrapper.appendChild(input);

          if (item.hint) wrapper.appendChild(createElement('p', 'field-hint', item.hint));
          grid.appendChild(wrapper);
          fieldRefs[item.name] = input;
        });
        section.appendChild(grid);
        elements.formGroups.appendChild(section);
      });

      elements.deleteButton.disabled = !persisted;
      elements.activeMeta.textContent = (current.isDemo ? '演示草稿·虚构内容 · ' : '') + (current.id
        ? '当前草稿 ' + current.id + ' · 仅本机可见'
        : '新草稿 · 保存后生成报告编号');
    }

    function collectData() {
      const data = {};
      getFieldNames(current.type).forEach(function (name) {
        const input = fieldRefs[name];
        data[name] = input ? input.value : '';
      });
      return data;
    }

    function workingDraft() {
      const data = collectData();
      return normalizeDraft({
        id: current.id,
        type: current.type,
        data: data,
        createdAt: current.createdAt,
        updatedAt: current.updatedAt,
        isDemo: current.isDemo === true
      });
    }

    function updateDraftList() {
      if (!store) {
        elements.draftList.replaceChildren(createElement('p', 'empty-list', '浏览器存储不可用，暂时无法读取草稿。'));
        elements.draftCount.textContent = '0';
        return;
      }

      let drafts = [];
      try {
        drafts = store.list();
        const errors = store.getReadErrors();
        if (errors.length) {
          setStorageWarning('有 ' + errors.length + ' 条本机草稿无法读取，已在列表中跳过。请勿清理浏览器站点数据，可先联系技术支持检查存储。');
        } else {
          setStorageWarning('');
        }
      } catch (error) {
        storageAvailable = false;
        setStorageWarning('无法读取本机草稿存储。你仍可编辑和打印当前页面，但刷新前请先打印 / PDF 留存。');
      }

      elements.draftList.replaceChildren();
      elements.draftCount.textContent = String(drafts.length);
      if (!drafts.length) {
        elements.draftList.appendChild(createElement('p', 'empty-list', '还没有已保存草稿。填写内容后点击“保存草稿”。'));
        return;
      }

      drafts.forEach(function (draft) {
        const item = createElement('div', 'draft-item' + (draft.id === current.id ? ' is-active' : ''));
        const open = createElement('button', 'draft-open');
        open.type = 'button';
        open.dataset.openId = draft.id;
        const title = draft.data.clientName.trim() || draft.data.city.trim() || '未命名草稿';
        const subtitle = draft.data.city.trim() && draft.data.clientName.trim() ? draft.data.city : getTypeConfig(draft.type).label;
        const typeLine = createElement('span', 'draft-type-line');
        typeLine.appendChild(createElement('span', 'draft-type', getTypeConfig(draft.type).label));
        if (draft.isDemo) typeLine.appendChild(createElement('span', 'draft-demo-badge', '演示·虚构'));
        open.appendChild(typeLine);
        open.appendChild(createElement('span', 'draft-title', title));
        open.appendChild(createElement('span', 'draft-meta', subtitle + ' · ' + formatTimestamp(draft.updatedAt)));

        const remove = createElement('button', 'draft-remove', '删除');
        remove.type = 'button';
        remove.dataset.deleteId = draft.id;
        remove.setAttribute('aria-label', '删除草稿：' + title);
        item.appendChild(open);
        item.appendChild(remove);
        elements.draftList.appendChild(item);
      });
    }

    function saveCurrent(options) {
      const settings = options || {};
      if (!store) {
        setStatus('本机存储不可用，无法保存；请使用打印 / PDF 留存。', 'error');
        return null;
      }

      if (!persisted && !hasContent(collectData(), current.type)) {
        setStatus('尚未填写内容，无需保存空草稿。', 'neutral');
        return null;
      }

      if (saveTimer) {
        window.clearTimeout(saveTimer);
        saveTimer = null;
      }

      try {
        const saved = store.save({
          id: current.id,
          type: current.type,
          createdAt: current.createdAt,
          data: collectData(),
          isDemo: current.isDemo === true
        });
        current = saved;
        persisted = true;
        dirty = false;
        rememberActiveId(saved.id);
        elements.deleteButton.disabled = false;
        elements.activeMeta.textContent = (saved.isDemo ? '演示草稿·虚构内容 · ' : '') +
          '当前草稿 ' + saved.id + ' · 仅本机可见';
        setStatus((settings.auto ? '已自动保存 · ' : '草稿已保存 · ') + formatTimestamp(saved.updatedAt), 'success');
        updateDraftList();
        return saved;
      } catch (error) {
        storageAvailable = false;
        setStatus('保存失败：浏览器存储空间不足或被禁用。请立即打印 / PDF 留存，勿刷新页面。', 'error');
        return null;
      }
    }

    function scheduleSave() {
      if (!persisted && !hasContent(collectData(), current.type)) return;
      if (saveTimer) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(function () {
        saveCurrent({ auto: true });
      }, 900);
    }

    function handleInput() {
      dirty = true;
      setStatus('有未保存修改', 'unsaved');
      scheduleSave();
    }

    function syncSectionScrollOffset() {
      if (!elements.composerActions) return;
      const height = Math.ceil(elements.composerActions.getBoundingClientRect().height);
      // 无布局的 DOM 测试环境读不到高度；保留小屏操作条的安全回退。
      const offset = height ? height + 16 : 96;
      doc.documentElement.style.scrollPaddingTop = offset + 'px';
    }

    function setDraftManagerOpen(open) {
      if (!elements.draftManager || !elements.draftManagerToggle) return;
      elements.draftManager.classList.toggle('is-open', !!open);
      elements.draftManager.classList.toggle('is-collapsed', !open);
      elements.draftManagerToggle.setAttribute('aria-expanded', String(!!open));
    }

    function openDraft(id) {
      if (!confirmDiscard()) return;
      if (!store) return;
      let draft = null;
      try {
        draft = store.get(id);
      } catch (error) {
        draft = null;
      }
      if (!draft) {
        setStatus('该草稿不存在或无法读取。', 'error');
        updateDraftList();
        return;
      }
      if (saveTimer) window.clearTimeout(saveTimer);
      current = draft;
      persisted = true;
      dirty = false;
      rememberActiveId(id);
      elements.previewView.hidden = true;
      elements.editView.hidden = false;
      elements.previewButton.setAttribute('aria-pressed', 'false');
      elements.preview.replaceChildren();
      renderForm();
      updateDraftList();
      setDraftManagerOpen(false);
      setStatus('已打开本机草稿 · ' + formatTimestamp(draft.updatedAt), 'neutral');
      elements.formGroups.scrollIntoView({ block: 'start', behavior: 'auto' });
    }

    function startNew(type) {
      if (saveTimer) window.clearTimeout(saveTimer);
      current = createEmptyDraft(type);
      persisted = false;
      dirty = false;
      rememberActiveId(null);
      elements.previewView.hidden = true;
      elements.editView.hidden = false;
      elements.previewButton.setAttribute('aria-pressed', 'false');
      elements.preview.replaceChildren();
      renderForm();
      updateDraftList();
      setDraftManagerOpen(false);
      setStatus('新草稿仅保存在当前浏览器；填写后会自动保存。', 'neutral');
    }

    function clearDraftUrlAfterDelete() {
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('draft');
        url.hash = '';
        window.history.replaceState(null, '', url.pathname + url.search);
      } catch (error) {
        // file:// 或受限 WebView 不允许改地址时，不影响本机删除结果。
      }
    }

    function deleteDraft(id) {
      if (!store || !id) return;
      let draft = null;
      try {
        draft = store.get(id);
      } catch (error) {
        draft = null;
      }
      const label = draft && (draft.data.clientName || draft.data.city) || '这份草稿';
      if (!window.confirm('确定删除“' + label + '”吗？此操作只删除本机草稿，且无法恢复。')) return;

      try {
        store.remove(id);
        if (current.id === id) {
          current = createEmptyDraft(current.type);
          persisted = false;
          dirty = false;
          rememberActiveId(null);
          elements.previewView.hidden = true;
          elements.editView.hidden = false;
          elements.previewButton.setAttribute('aria-pressed', 'false');
          elements.preview.replaceChildren();
          clearDraftUrlAfterDelete();
          renderForm();
        }
        updateDraftList();
        setStatus('草稿已从本机删除。', 'neutral');
      } catch (error) {
        setStatus('删除失败：浏览器存储不可用，请检查设置后重试。', 'error');
      }
    }

    function setPreviewLanding(isDemoLanding) {
      const isCase = !!isDemoLanding && !!activeDemoCase;
      if (elements.loadDemoButton) elements.loadDemoButton.hidden = !isDemoLanding;
      if (elements.exitDemoPreview) elements.exitDemoPreview.hidden = !isCase;
      if (elements.demoCaseTitle) {
        elements.demoCaseTitle.hidden = !isCase;
        elements.demoCaseTitle.textContent = isCase ? activeDemoCase.title : '';
      }
      if (elements.demoCaseSwitcher) elements.demoCaseSwitcher.hidden = !isCase;
      if (elements.previewTitle) elements.previewTitle.textContent = isCase ? '模拟案例完整预览' : '草稿预览';
      if (elements.previewDescription) {
        elements.previewDescription.textContent = isCase
          ? '虚构内容仅用于学习填写方式；可切换案例，或使用此案例生成独立的可编辑演示草稿。'
          : '请逐项核对。浏览器打印目标可选择“另存为 PDF”。';
      }
      if (elements.draftManager) elements.draftManager.hidden = !!isDemoLanding;
      elements.backEditButton.hidden = !!isDemoLanding;
      elements.printPreviewButton.hidden = false;
      const workspace = elements.previewView.closest('.workspace');
      if (workspace) workspace.classList.toggle('is-demo-landing', !!isDemoLanding);
    }

    function showPreview(options) {
      const demoLanding = !!(options && options.demoLanding);
      // 案例浏览时编辑表单处于隐藏状态，不能从空字段重新收集并覆盖当前案例。
      const draft = activeDemoCase ? current : workingDraft();
      elements.preview.innerHTML = renderReportHTML(draft, { unsavedChanges: dirty });
      elements.editView.hidden = true;
      elements.previewView.hidden = false;
      elements.previewButton.setAttribute('aria-pressed', 'true');
      setPreviewLanding(demoLanding);
      elements.previewView.scrollIntoView({ block: 'start', behavior: 'auto' });
    }

    function loadDemoDraft() {
      if (!current.isDemo) return;
      const saved = saveCurrent();
      if (!saved) return;
      activeDemoCase = null;
      demoReturnState = null;
      demoPreviewRequested = false;
      setPreviewLanding(false);
      backToEdit();
      setStatus('已载入可编辑演示草稿；内容仍为虚构，保存和打印均保留演示标记。', 'unsaved');
      try {
        const url = new URL(window.location.href);
        url.search = '';
        url.searchParams.set('draft', saved.id);
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      } catch (error) {
        // 某些本地文件预览环境不允许改写地址；不影响已保存草稿和编辑。
      }
    }

    function backToEdit() {
      elements.previewView.hidden = true;
      elements.editView.hidden = false;
      elements.previewButton.setAttribute('aria-pressed', 'false');
      setPreviewLanding(false);
      if (elements.demoPreviewNotice) elements.demoPreviewNotice.hidden = !current.isDemo;
      elements.formGroups.scrollIntoView({ block: 'start', behavior: 'auto' });
    }

    function printDraft() {
      if (!activeDemoCase && store && (dirty || !persisted)) saveCurrent({ auto: true });
      showPreview({ demoLanding: !!activeDemoCase });
      window.setTimeout(function () {
        window.print();
      }, 60);
    }

    elements.typeSelect.addEventListener('change', function () {
      const nextType = normalizeType(elements.typeSelect.value);
      if (nextType === current.type) return;
      if (!confirmDiscard()) {
        elements.typeSelect.value = current.type;
        return;
      }
      startNew(nextType);
    });

    elements.newButton.addEventListener('click', function () {
      if (!confirmDiscard()) return;
      startNew(current.type);
      elements.typeSelect.focus({ preventScroll: true });
      elements.typeSelect.scrollIntoView({ block: 'start', behavior: 'auto' });
    });

    elements.draftManagerToggle.addEventListener('click', function () {
      setDraftManagerOpen(elements.draftManagerToggle.getAttribute('aria-expanded') !== 'true');
    });

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      saveCurrent();
    });

    elements.saveButton.addEventListener('click', function () {
      saveCurrent();
    });

    elements.deleteButton.addEventListener('click', function () {
      if (current.id) deleteDraft(current.id);
    });

    elements.draftList.addEventListener('click', function (event) {
      const target = event.target.closest('button');
      if (!target) return;
      if (target.dataset.openId) openDraft(target.dataset.openId);
      if (target.dataset.deleteId) deleteDraft(target.dataset.deleteId);
    });

    elements.previewButton.addEventListener('click', function () { showPreview(); });
    if (elements.openDemoLibrary) elements.openDemoLibrary.addEventListener('click', function () { openDemoLibrary(this); });
    if (elements.closeDemoLibrary) elements.closeDemoLibrary.addEventListener('click', function () { closeDemoLibrary(); });
    if (elements.demoLibraryBack) elements.demoLibraryBack.addEventListener('click', function () { openDemoLibrary(elements.demoLibraryBack); });
    if (elements.previousDemoCase) elements.previousDemoCase.addEventListener('click', function () { switchDemoCase(-1); });
    if (elements.nextDemoCase) elements.nextDemoCase.addEventListener('click', function () { switchDemoCase(1); });
    if (elements.exitDemoPreview) elements.exitDemoPreview.addEventListener('click', restoreEditorAfterDemo);
    if (elements.demoLibrary) {
      elements.demoLibrary.addEventListener('click', function (event) {
        if (event.target === elements.demoLibrary) closeDemoLibrary();
      });
      elements.demoLibrary.addEventListener('keydown', function (event) {
        if (event.key === 'Escape') {
          event.preventDefault();
          closeDemoLibrary();
          return;
        }
        if (event.key !== 'Tab') return;
        const focusable = Array.from(elements.demoLibrary.querySelectorAll('button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
          .filter(function (node) { return node.offsetParent !== null || node === doc.activeElement; });
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && doc.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && doc.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      });
    }
    doc.addEventListener('report-demo-case-registered', function (event) {
      const detail = event.detail || {};
      if (!demoPreviewRequested || demoReturnState) return;
      if (detail.type && detail.type !== requestedType) return;
      const matched = getDemoCase(requestedType, requestedCaseId) || getDemoCase(requestedType);
      if (!matched) return;
      if (activeDemoCase && activeDemoCase.id === matched.id && !elements.previewView.hidden) return;
      activeDemoCase = matched;
      current = matched.draft;
      persisted = false;
      dirty = false;
      renderForm();
      updateDraftList();
      showPreview({ demoLanding: true });
      setStatus('当前为演示样例预览，尚未保存；点击“使用此案例并编辑”后才写入本机。', 'neutral');
    });
    if (elements.loadDemoButton) elements.loadDemoButton.addEventListener('click', loadDemoDraft);
    elements.backEditButton.addEventListener('click', backToEdit);
    elements.printButton.addEventListener('click', printDraft);
    elements.printPreviewButton.addEventListener('click', printDraft);

    // 浏览器菜单或快捷键打印时，也确保打印的是当前内容的安全草稿预览。
    window.addEventListener('beforeprint', function () {
      if (elements.editView.hidden === false || elements.previewView.hidden) showPreview();
    });

    window.addEventListener('beforeunload', function (event) {
      if (dirty) {
        event.preventDefault();
        event.returnValue = '';
      }
    });

    window.addEventListener('pagehide', function () {
      if (dirty && store && (persisted || hasContent(collectData(), current.type))) {
        saveCurrent({ auto: true });
      }
    });

    try {
      storage = window.localStorage;
      store = createDraftStore(storage);
    } catch (error) {
      storageAvailable = false;
      store = null;
    }

    renderForm();
    syncSectionScrollOffset();
    if (typeof window.ResizeObserver === 'function') {
      const actionResizeObserver = new window.ResizeObserver(syncSectionScrollOffset);
      actionResizeObserver.observe(elements.composerActions);
    } else {
      window.addEventListener('resize', syncSectionScrollOffset, { passive: true });
    }
    // 阶段训练记录只预填未保存的新草稿；不覆盖当前报告，也不自动写入索引。
    if (decorStagePrefill) {
      current = decorStagePrefill;
      persisted = false;
      dirty = false;
      renderForm();
      setStatus('已带入本阶段系统训练记录，请核对并补充真实现场信息；点击保存后才会生成草稿编号。', 'neutral');
      try { delete window.__fsDecorStagePrefill; } catch (error) { window.__fsDecorStagePrefill = null; }
    }
    setupSceneGenerator();
    if (store) {
      updateDraftList();
      if (hasDraftParam) {
        // ?draft=<id> 是精确定位，优先于 active 和 type；缺失或非法时不得静默改开其他草稿。
        const exactDraft = store.get(requestedDraftId);
        if (exactDraft) {
          current = exactDraft;
          persisted = true;
          dirty = false;
          rememberActiveId(exactDraft.id);
          setStatus('已按草稿编号打开本机记录。', 'neutral');
        } else {
          current = createEmptyDraft(requestedType);
          persisted = false;
          dirty = false;
          setStatus('该草稿不存在、编号无效或无法读取，未改为打开其他草稿。', 'error');
        }
        renderForm();
        updateDraftList();
      } else if (decorStagePrefill) {
        // 预填已在上面完成渲染，这里只同步草稿列表，不回落到 active 草稿。
        updateDraftList();
      } else if (demoPreviewRequested && activeDemoCase) {
        // 只渲染未保存的 normalize 样例；不读 active、不写 storage、不进入编辑。
        persisted = false;
        dirty = false;
        renderForm();
        updateDraftList();
        showPreview({ demoLanding: true });
        setStatus('当前为演示样例预览，尚未保存；点击“使用此案例并编辑”后才写入本机。', 'neutral');
      } else {
        const activeId = safeActiveId();
        if (activeId) {
          const active = store.get(activeId);
          if (active && (!explicitType || active.type === requestedType)) {
            current = active;
            persisted = true;
            renderForm();
            updateDraftList();
            setStatus('已恢复上次打开的本机草稿。', 'neutral');
          } else if (active) {
            rememberActiveId(null);
          }
        }
        // Explicit scene entry (?type=property) must not silently show a draft
        // of another report type. Reopen the latest draft of the requested type,
        // or start a fresh one; older drafts remain available in the list.
        if (explicitType && current.type !== requestedType) {
          const latestOfType = store.list().find(function (draft) { return draft.type === requestedType; });
          if (latestOfType) {
            current = latestOfType;
            persisted = true;
            rememberActiveId(latestOfType.id);
            setStatus('已打开该类型最近的本机草稿；其他报告仍在左侧列表中。', 'neutral');
          } else {
            current = createEmptyDraft(requestedType);
            persisted = false;
            setStatus('新的' + getTypeConfig(requestedType).label + '草稿；点击保存后才会出现在草稿列表。', 'neutral');
          }
          renderForm();
          updateDraftList();
        }
      }
    } else {
      updateDraftList();
      setStorageWarning('浏览器禁止访问本地存储。当前仍可填写、预览和打印，但无法保存或刷新恢复。');
      if (demoPreviewRequested) showPreview({ demoLanding: true });
    }

    // 供浏览器端只读排错；不暴露发布、云端或公开链接能力。
    if (typeof window !== 'undefined') {
      window.__reportDraftLocal = {
        get current() { return workingDraft(); },
        get storageAvailable() { return storageAvailable; }
      };
    }
  }

  if (typeof document !== 'undefined') {
    // 报告页以经典脚本加载，阶段入口还会 import 同一 UMD 资源；
    // 同一文档只能绑定一套事件，否则开关、保存和离开提示会重复执行。
    const initKey = '__reportDraftAppInitialized';
    if (!document[initKey]) {
      document[initKey] = true;
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initBrowserApp, { once: true });
      } else {
        initBrowserApp();
      }
    }
  }

  return {
    SCHEMA_VERSION: SCHEMA_VERSION,
    STORAGE_PREFIX: STORAGE_PREFIX,
    INDEX_KEY: INDEX_KEY,
    ACTIVE_KEY: ACTIVE_KEY,
    EMPTY: EMPTY,
    VERIFY: VERIFY,
    BOUNDARY: BOUNDARY,
    FORMAL_PUBLISH_ENABLED: FORMAL_PUBLISH_ENABLED,
    REPORT_TYPES: REPORT_TYPES,
    TYPE_CONFIGS: TYPE_CONFIGS,
    COMMON_FORM_GROUPS: COMMON_FORM_GROUPS,
    getTypeConfig: getTypeConfig,
    isValidType: isValidType,
    normalizeType: normalizeType,
    parseReportType: parseReportType,
    parseDraftId: parseDraftId,
    DEMO_NOTICE: DEMO_NOTICE,
    DEMO_DRAFTS: DEMO_DRAFTS,
    getDemoDraft: getDemoDraft,
    getDemoCases: getDemoCases,
    getDemoCase: getDemoCase,
    registerDemoCase: registerDemoCase,
    getFormGroups: getFormGroups,
    getReportSections: getReportSections,
    getFieldNames: getFieldNames,
    isValidDraftId: isValidDraftId,
    normalizeDraft: normalizeDraft,
    createEmptyDraft: createEmptyDraft,
    hasContent: hasContent,
    escapeHTML: escapeHTML,
    buildReportViewModel: buildReportViewModel,
    formatTimestamp: formatTimestamp,
    renderReportHTML: renderReportHTML,
    publishDraft: publishDraft,
    exportFormalReport: exportFormalReport,
    createDraftId: createDraftId,
    createDraftStore: createDraftStore,
    initBrowserApp: initBrowserApp
  };
});
