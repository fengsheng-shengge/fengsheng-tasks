/*
 * 风声 · 场景交付报告本地草稿
 * 仅提供事实记录、本机存储与草稿打印；不生成结论、评分、排名或正式发布。
 * UMD：浏览器挂到 window.ReportDrafts，Node 可直接 require。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ReportDrafts = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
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

    generic: {
      type: 'generic',
      label: '通用交付',
      shortLabel: '通用',
      title: '其他阶段通用交付记录',
      description: '适用于尚未归入特定场景的服务沟通、阶段交接与待办记录。',
      groups: []
    }
  };

  const TYPE_ORDER = ['district', 'property', 'showing', 'generic'];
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
      return { value: empty || EMPTY, pending: true };
    }
    return { value: text, pending: false };
  }

  function buildReportViewModel(input, options) {
    const draft = normalizeDraft(input);
    const unsavedChanges = !!(options && options.unsavedChanges);
    const sections = getReportSections(draft.type).map(function (section) {
      return {
        id: section.id,
        title: section.title,
        fields: section.fields.map(function (item) {
          const shown = displayValue(draft.data[item.name], item.empty);
          return {
            name: item.name,
            label: item.label,
            value: shown.value,
            pending: shown.pending,
            raw: draft.data[item.name]
          };
        })
      };
    });

    return {
      id: draft.id,
      type: draft.type,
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

  function renderFieldHTML(item) {
    const value = item.pending
      ? '<span class="report-pending">' + escapeHTML(item.value) + '</span>'
      : '<span class="report-value">' + multilineHTML(item.value) + '</span>';
    const className = item.name === 'clientName' || item.name === 'city' ||
      item.name === 'storeName' || item.name === 'serviceScene' ||
      item.name === 'districtA' || item.name === 'districtB' ||
      /property\dName$/.test(item.name) || item.name === 'showingProperty' ||
      item.name === 'viewingAt'
      ? ' report-field-compact'
      : ' report-field-wide';
    return '<div class="report-field' + className + '" data-field="' + escapeHTML(item.name) + '">' +
      '<dt>' + escapeHTML(item.label) + '</dt>' +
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
    const sectionsHTML = model.sections.map(function (section) {
      return '<section class="report-section" data-section="' + escapeHTML(section.id) + '">' +
        '<h2>' + escapeHTML(section.title) + '</h2>' +
        '<dl class="report-grid">' + section.fields.map(renderFieldHTML).join('') + '</dl>' +
        '</section>';
    }).join('');

    return '<div class="report-doc" data-report-type="' + escapeHTML(model.type) + '">' +
      '<div class="report-watermark" aria-hidden="true">内部草稿 · 不得作为正式客户报告</div>' +
      '<div class="report-print-fixed" aria-hidden="true">内部草稿·未经身份核验/独立核验/门店授权发布，不得作为正式客户报告。待补充、待核验事项须另行核实。</div>' +
      '<header class="report-masthead">' +
        '<div class="report-brand"><span class="report-brand-mark">风</span><span>风声聚匠星云 · 场景交付记录</span></div>' +
        '<span class="report-draft-badge">内部草稿</span>' +
        '<h1>' + escapeHTML(model.typeTitle) + '</h1>' +
        '<p>只记录已填写事实与待核事项，不生成评分、排名、预测或正式结论。</p>' +
      '</header>' +
      '<div class="report-boundary report-boundary-top" role="note">' + escapeHTML(BOUNDARY) + '</div>' +
      '<div class="report-meta">' +
        '<span>报告编号：<strong>' + escapeHTML(model.id || '保存后生成') + '</strong></span>' +
        '<span>场景类型：<strong>' + escapeHTML(model.typeLabel) + '</strong></span>' +
        '<span>保存状态：<strong>' + escapeHTML(model.unsavedChanges ? '含未保存修改' : formatTimestamp(model.updatedAt)) + '</strong></span>' +
      '</div>' +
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
      typeSelect: doc.getElementById('report-type'),
      formGroups: doc.getElementById('form-groups'),
      draftList: doc.getElementById('draft-list'),
      draftCount: doc.getElementById('draft-count'),
      newButton: doc.getElementById('new-draft'),
      deleteButton: doc.getElementById('delete-draft'),
      saveButton: doc.getElementById('save-draft'),
      printButton: doc.getElementById('print-draft'),
      printPreviewButton: doc.getElementById('print-draft-preview'),
      previewButton: doc.getElementById('preview-draft'),
      backEditButton: doc.getElementById('back-edit'),
      editView: doc.getElementById('editor-view'),
      previewView: doc.getElementById('preview-view'),
      preview: doc.getElementById('report-preview'),
      pageTitle: doc.getElementById('page-title'),
      pageDescription: doc.getElementById('type-description'),
      typeEyebrow: doc.getElementById('type-eyebrow'),
      saveStatus: doc.getElementById('save-status'),
      storageWarning: doc.getElementById('storage-warning'),
      activeMeta: doc.getElementById('active-meta')
    };

    let storage = null;
    let store = null;
    let storageAvailable = true;
    const requestedType = parseReportType(window.location.search);
    let explicitType = false;
    let decorStagePrefill = null;
    try {
      explicitType = new URLSearchParams(window.location.search).has('type');
      decorStagePrefill = window.__fsDecorStagePrefill && window.__fsDecorStagePrefill.type === requestedType
        ? normalizeDraft({ type: requestedType, data: window.__fsDecorStagePrefill.data })
        : null;
      if (decorStagePrefill) explicitType = false;
    } catch (error) {
      explicitType = false;
      decorStagePrefill = null;
    }
    let current = createEmptyDraft(requestedType);
    let persisted = false;
    let dirty = false;
    let saveTimer = null;
    let fieldRefs = Object.create(null);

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

    function renderForm() {
      const config = getTypeConfig(current.type);
      elements.typeSelect.value = current.type;
      elements.pageTitle.textContent = config.title;
      elements.pageDescription.textContent = config.description;
      elements.typeEyebrow.textContent = config.label + ' · 本地记录模板';
      elements.formGroups.replaceChildren();
      fieldRefs = Object.create(null);

      getFormGroups(current.type).forEach(function (group) {
        const section = createElement('section', 'form-section');
        section.id = 'form-' + group.id;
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
      elements.activeMeta.textContent = current.id
        ? '当前草稿 ' + current.id + ' · 仅本机可见'
        : '新草稿 · 保存后生成报告编号';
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
        updatedAt: current.updatedAt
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
        open.appendChild(createElement('span', 'draft-type', getTypeConfig(draft.type).label));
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
          data: collectData()
        });
        current = saved;
        persisted = true;
        dirty = false;
        rememberActiveId(saved.id);
        elements.deleteButton.disabled = false;
        elements.activeMeta.textContent = '当前草稿 ' + saved.id + ' · 仅本机可见';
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
      setStatus('新草稿仅保存在当前浏览器；填写后会自动保存。', 'neutral');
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
          renderForm();
        }
        updateDraftList();
        setStatus('草稿已从本机删除。', 'neutral');
      } catch (error) {
        setStatus('删除失败：浏览器存储不可用，请检查设置后重试。', 'error');
      }
    }

    function showPreview() {
      const draft = workingDraft();
      elements.preview.innerHTML = renderReportHTML(draft, { unsavedChanges: dirty });
      elements.editView.hidden = true;
      elements.previewView.hidden = false;
      elements.previewButton.setAttribute('aria-pressed', 'true');
      elements.previewView.scrollIntoView({ block: 'start', behavior: 'auto' });
    }

    function backToEdit() {
      elements.previewView.hidden = true;
      elements.editView.hidden = false;
      elements.previewButton.setAttribute('aria-pressed', 'false');
      elements.formGroups.scrollIntoView({ block: 'start', behavior: 'auto' });
    }

    function printDraft() {
      if (store && (dirty || !persisted)) saveCurrent({ auto: true });
      showPreview();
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
      elements.typeSelect.focus();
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

    elements.previewButton.addEventListener('click', showPreview);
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
    if (decorStagePrefill) {
      // 阶段训练记录只预填未保存的新草稿；不覆盖当前报告，也不自动写入索引。
      current = decorStagePrefill;
      persisted = false;
      dirty = false;
      renderForm();
      setStatus('已带入本阶段系统训练记录，请核对并补充真实现场信息；点击保存后才会生成草稿编号。', 'neutral');
      try { delete window.__fsDecorStagePrefill; } catch (error) { window.__fsDecorStagePrefill = null; }
    }
    if (store) {
      updateDraftList();
      const activeId = decorStagePrefill ? null : safeActiveId();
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
    } else {
      updateDraftList();
      setStorageWarning('浏览器禁止访问本地存储。当前仍可填写、预览和打印，但无法保存或刷新恢复。');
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
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initBrowserApp, { once: true });
    } else {
      initBrowserApp();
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
