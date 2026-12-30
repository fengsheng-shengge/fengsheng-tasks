/* ========================================================================
 * truth-loader.js — 单一事实源动态渲染器
 * ------------------------------------------------------------------------
 * 所有产品页面引用此脚本，自动从 /data/truth.json 拉取权威数据，
 * 批量更新页面中标记的硬编码数字，彻底消除"词条数/题库数/域数"漂移风险。
 *
 * 使用方式（两步）：
 *   ① 在 HTML 中给需要动态化的元素加 data-truth 属性，用 — 占位，运行时由 truth 注入：
 *        <span data-truth="summary.entries_total" data-format="int">6,427</span> 条词条
 *        <span data-truth="summary.domains_count">—</span> 个知识域
 *        <span data-truth="summary.self_test_total" data-format="int">215</span> 题（care-test 自测）
 *        <span data-truth="summary.word_count_estimate" data-format="wan">307.3</span> 万字
 *
 *   ② 在 </body> 前引用一次本脚本：
 *        <script src="/assets/truth-loader.js"><\/script>
 *
 * data-format 说明：
 *   - "int"（或不写，默认）：千分位整数，如 6427 → "6,427"
 *   - "wan"：转"万"单位，如 3072683 → "307.3"（配合万字文案使用）
 *   - "none" / 任意非空值：不格式化，原样输出（适合纯描述性文案拼接）
 *
 * 高级用法 — 按 id 直接更新（knowledge/academy 已有此模式）：
 *   <div id="dictStatNum">6427</div>
 *   仍可被自动更新，本脚本会同时处理 id="xxx" 且 truth.json 有对应路径的元素
 *
 * 数据源优先级：
 *   ① /data/truth.json（单一事实源，默认）
 *   ② 失败则保留占位符，不白屏
 * ======================================================================== */

(function () {
  'use strict';

  var TRUTH_URL = '/data/truth.json?_=';
  var _truthCache = null;   // 模块内缓存，避免同页重复 fetch
  var _pendingPromise = null; // 单飞：并发调用只发一次 fetch

  /** 根据点号路径从 truth 对象中取嵌套值 */
  function getTruthAtPath(truth, path) {
    if (!truth || !path) return undefined;
    var keys = path.split('.');
    var cur = truth;
    for (var i = 0; i < keys.length; i++) {
      if (cur == null) return undefined;
      cur = cur[keys[i]];
    }
    return cur;
  }

  /** 格式化数值 */
  function formatValue(val, fmt) {
    if (val == null || val === '' || isNaN(Number(val))) return String(val);
    var num = Number(val);
    if (fmt === 'wan') {
      return (num / 10000).toFixed(1);
    }
    if (fmt === 'none') {
      return String(val);
    }
    // 默认 int → 千分位
    return num.toLocaleString('en-US');
  }

  /** fetch truth.json（单飞；若页面已注入 FSJson，则与页面脚本共用同一次在途请求） */
  function fetchTruth() {
    if (_truthCache) return Promise.resolve(_truthCache);
    if (_pendingPromise) return _pendingPromise;

    var url = TRUTH_URL + Date.now();
    _pendingPromise = ((typeof window !== 'undefined' && window.FSJson && typeof window.FSJson.get === 'function')
      ? window.FSJson.get(url)
      : fetch(url).then(function (resp) {
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        return resp.json();
      }))
      .then(function (truth) {
        _truthCache = truth;
        return truth;
      })
      .catch(function (e) {
        console.warn('📚 truth-loader: truth.json 加载失败，保留页面硬编码作为 fallback —', e && e.message);
        return null;
      })
      .finally(function () {
        _pendingPromise = null;
      });

    return _pendingPromise;
  }

  /** 扫描页面中所有 data-truth 元素并更新 */
  function applyTruthToDOM(truth) {
    if (!truth) return;

    var elements = document.querySelectorAll('[data-truth]');
    var updatedCount = 0;

    elements.forEach(function (el) {
      var path = el.getAttribute('data-truth');
      var fmt = el.getAttribute('data-format') || 'int'; // 默认千分位
      var val = getTruthAtPath(truth, path);

      if (val !== undefined && val !== null && val !== '') {
        var formatted = formatValue(val, fmt);
        el.textContent = formatted;
        // 标记已动态化（CSS 可选加 fade-in）
        el.setAttribute('data-truth-resolved', '1');
        updatedCount++;
      } else {
        console.warn('📚 truth-loader: 路径 ' + path + ' 在 truth.json 中未找到，保留硬编码');
      }
    });

    if (updatedCount > 0) {
      console.log('📚 truth-loader: 已从 truth.json 校正 ' + updatedCount + ' 处数字');
    }
  }

  /**
   * 自测题库口径（页面唯一题量口径，与 care-test 测评页同源）：
   *   交易 / 特殊居住 → quiz.json；家装 → quiz_decor.json。
   * 只认这两个自测题库文件的实际题量，不用题库文件合计（含高阶、多岗位生成题），
   * 也不用考核备选池 cap（那是单次组卷上限，不是可测题量）。
   */
  var SELF_TEST_FILE_BY_DOMAIN = {
    TRANSACTION: 'quiz.json',
    SPECIAL: 'quiz.json',
    DECOR: 'quiz_decor.json'
  };

  function selfTestCountForDomain(truth, domain) {
    var file = SELF_TEST_FILE_BY_DOMAIN[domain] || SELF_TEST_FILE_BY_DOMAIN.TRANSACTION;
    var item = truth && truth.quiz && truth.quiz.files && truth.quiz.files[file];
    var n = item && item.total;
    return typeof n === 'number' ? n : undefined;
  }

  /**
   * 考核组卷口径：与上面的「自测题库题量」是两个对象，文案必须各带主语：
   *   自测题库 X 道（能测多少）· 考核单次组卷 Y 题（一次考卷抽多少）。
   *   Y 取 truth.exam.*_per_paper_questions（交易/特殊 120、家装 60），
   *   既不是自测题库题量，也不是考核备选池 cap（240）。
   */
  var EXAM_PAPER_KEY_BY_DOMAIN = {
    TRANSACTION: 'transaction_per_paper_questions',
    ASSET: 'transaction_per_paper_questions',
    AFTER: 'transaction_per_paper_questions',
    SPECIAL: 'transaction_per_paper_questions',
    DECOR: 'decor_per_paper_questions'
  };

  function examPaperCountForDomain(truth, domain) {
    var key = EXAM_PAPER_KEY_BY_DOMAIN[domain] || EXAM_PAPER_KEY_BY_DOMAIN.TRANSACTION;
    var n = truth && truth.exam && truth.exam[key];
    return typeof n === 'number' ? n : undefined;
  }

  /** 写入数值，保留 <small>道</small> 这类单位节点（只替换首个文本节点） */
  function writeNumberToElement(el, val, fmt) {
    var formatted = formatValue(val, fmt);
    var unitNode = el.querySelector('small');
    if (unitNode && unitNode.previousSibling &&
        unitNode.previousSibling.nodeType === 3) {
      unitNode.previousSibling.nodeValue = formatted;
    } else if (unitNode) {
      el.insertBefore(document.createTextNode(formatted), unitNode);
    } else {
      el.textContent = formatted;
    }
  }

  /** 兼容 legacy id 模式（knowledge/academy 已有的 id="dictStatNum" 等） */
  function applyLegacyIds(truth) {
    if (!truth) return;
    var LEGACY_MAP = {
      'dictStatNum':          'summary.entries_total',
      'dictDomainStatNum':    'summary.domains_count',
      'quizStatNum':          'summary.quiz_total_questions',
      'quizStatModules':      'quiz.files_count',
      // care-test 自测口径：215（交易 180 / 家装 35），不是题库文件合计
      'quizHowNum':           'summary.self_test_total',
      'heroEntryCount':       'summary.entries_total',
      'heroDomainCount':      'summary.domains_count',
      'kbMetricEntries':      'summary.entries_total',
      'kbTrustSub':           'summary.entries_total',   // 拼接用
      'kbStructuralBreadth':  'summary.entries_total',
      'guideEntryCount':      'summary.entries_total',
      'guideDomainCount':     'summary.domains_count',
      'kbEntryCountLabel':    'summary.entries_total',
    };

    // 学习中心题量：按当前域取自测题库文件题量（交易/特殊 180、家装 35），
    // 与 care-test 测评页同一口径；不再写死 240/120，也不用题库文件合计。
    var academyDomain = window.CURRENT_DOMAIN
      || new URLSearchParams(window.location.search).get('domain')
      || 'TRANSACTION';
    var academyQuizVal = selfTestCountForDomain(truth, academyDomain);

    var legacyCount = 0;
    Object.keys(LEGACY_MAP).forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      // 若此元素已被 data-truth 标记处理过，则跳过（避免重复覆盖）
      if (el.getAttribute('data-truth-resolved') === '1') return;

      var path = LEGACY_MAP[id];
      var val = getTruthAtPath(truth, path);
      if (val !== undefined) {
        // 特殊拼接型文案需要外部脚本自行处理，这里只更新纯数值 id
        var INTEGER_IDS = [
          'dictStatNum', 'dictDomainStatNum', 'quizStatNum', 'quizStatModules',
          'quizHowNum', 'heroEntryCount', 'heroDomainCount', 'kbMetricEntries',
          'guideEntryCount', 'guideDomainCount', 'kbEntryCountLabel'
        ];
        if (INTEGER_IDS.indexOf(id) !== -1) {
          writeNumberToElement(el, val, el.getAttribute('data-truth-format') || 'int');
          legacyCount++;
        }
        // kbTrustSub / kbStructuralBreadth 这类拼接文案留给页面内联脚本处理
      }
    });

    // 学习中心四个题量 id 同值：只由本脚本写入（页面脚本不再兜底写死数字）
    if (academyQuizVal !== undefined) {
      ['academyQuizCount', 'academyQuizCount2', 'academyQuizBig', 'academyQuizTotal']
        .forEach(function (id) {
          var el = document.getElementById(id);
          if (!el || el.getAttribute('data-truth-resolved') === '1') return;
          writeNumberToElement(el, academyQuizVal, el.getAttribute('data-truth-format') || 'int');
          legacyCount++;
        });
    }

    // 学习中心考核组卷题数：与自测题库题量分属两个对象，只填「考核单次组卷 X 题」里的数字，
    // 主语（考核单次组卷）写在页面静态文案里，避免两个对象混读。
    var examPaperVal = examPaperCountForDomain(truth, academyDomain);
    if (examPaperVal !== undefined) {
      var examNumEl = document.getElementById('academyExamSingleNum');
      if (examNumEl) {
        examNumEl.textContent = String(examPaperVal);
        legacyCount++;
      }
    }

    if (legacyCount > 0) {
      console.log('📚 truth-loader: legacy id 模式校正 ' + legacyCount + ' 处');
    }
  }

  /** 更新数据新鲜度徽章：页面中所有 [data-truth-badge] 会显示 truth.meta.generated_at */
  function applyFreshnessBadge(truth) {
    if (!truth || !truth.meta) return;
    var dateStr = truth.meta.generated_at;
    if (!dateStr) return;

    // 计算"距今 X 天"
    var badge = document.querySelectorAll('[data-truth-badge]');
    badge.forEach(function (el) {
      var html = '<span style="font-size:11px;color:#999;display:inline-flex;align-items:center;gap:4px">' +
                 '<span style="width:6px;height:6px;border-radius:50%;background:#40916c"></span>' +
                 '数据更新于 ' + dateStr + '</span>';
      el.innerHTML = html;
    });
  }

  /** 主入口 */
  function boot() {
    // 等 DOM ready（兼容脚本放 head 或 body 末尾两种情况）
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', run);
    } else {
      run();
    }
  }

  function run() {
    fetchTruth().then(function (truth) {
      if (truth) {
        applyTruthToDOM(truth);
        applyLegacyIds(truth);
        applyFreshnessBadge(truth);
      }
    });
  }

  // 启动
  boot();

  // 暴露给页面内联脚本：允许手动再取一次（例如等待数据后做二次渲染）
  window.TruthLoader = {
    get: fetchTruth,
    refresh: function () {
      _truthCache = null;
      _pendingPromise = null;
      if (typeof window !== 'undefined' && window.FSJson && typeof window.FSJson.clear === 'function') {
        window.FSJson.clear(TRUTH_URL);
      }
      return fetchTruth().then(function (t) {
        applyTruthToDOM(t);
        applyLegacyIds(t);
        return t;
      });
    },
    at: getTruthAtPath,
  };

})();
