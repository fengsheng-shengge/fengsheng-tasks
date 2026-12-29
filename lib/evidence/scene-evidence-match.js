/**
 * scene-evidence-match.js
 * ────────────────────────────────────────────────────────
 * 工作台场景卡「相关循证依据」卡片级匹配。
 *
 * 匹配顺序：
 *   1. scene_cards.json 的 evidenceRef —— 卡片自带的精选依据，按引用顺序优先；
 *   2. 在 stage / consumer / module 过滤后的候选池里做文本打分
 *      （命中 name / alias / consumerQ，查询词来自 kb_query.keyword 或卡片标题）；
 *   3. 都拿不到时回退旧的「按池顺序取前 N 条」，避免出现 0 条卡。
 *
 * 该文件是纯函数模块：浏览器挂到 window.FsKbEvidenceMatch，
 * Node 侧直接 require 用于单元测试。
 */
(function (global) {
  'use strict';

  var MAX_ITEMS = 6;
  var SCORE_THRESHOLD = 60;
  var CARD_ID_BOOST = 1000;
  var CROSS_CONSUMER_PENALTY = 40;

  // 只过滤功能性短语，保留「预算 / 学区 / 中介」这类主题词。
  var STOP_PHRASES = [
    '怎么办', '怎么样', '怎么', '什么', '可以', '要不要', '不要', '我们', '你们',
    '给你', '给您', '一个', '这个', '那个', '的话', '如何', '哪些', '还是', '就是',
    '不是', '需要', '问题', '情况', '方案', '办法', '今天', '现在', '应该', '可能',
    '时候', '多少', '为什么', '有没有', '是不是', '值不值得', '什么样', '一定要',
    '一般', '靠谱吗', '算笔账', '笔账'
  ];

  // 含这些字的 n-gram 多为跨词碎片（「了怎」「个务」「给您」），不作为命中项。
  var FUNC_CHARS = '的了着过呢吧啊呀哦嘛么怎咋我你您他她它们给让把被这那哪啥个不要是有和与就都也还又很太更最';

  // 泛化 alias 单独命中不说明主题，按需求降权（直接忽略）。
  var GENERIC_ALIAS = {
    '自己买房': 1, '买房': 1, '卖房': 1, '房子': 1, '中介': 1, '客户': 1,
    '业主': 1, '怎么办': 1, '注意事项': 1
  };

  // 买家卡命中「租房」类词条等跨消费者内容时降权，避免主题跑偏。
  var CROSS_CONSUMER_TERMS = {
    buyer: ['租房', '租客', '出租', '房东', '收租'],
    seller: ['租房', '租客'],
    renter: ['买房', '购房'],
    landlord: ['买房', '购房']
  };

  function asText(value) {
    return value == null ? '' : String(value);
  }

  function entryId(entry) {
    return asText(entry && (entry.entry_id || entry.id));
  }

  function uniquePush(list, seen, item) {
    var id = entryId(item);
    var key = id || ('__idx_' + list.length);
    if (seen[key]) return false;
    seen[key] = true;
    list.push(item);
    return true;
  }

  function normalizeQuery(query) {
    var text = asText(query).replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '');
    // 先删长短语，避免「怎么办」删掉后只剩「么办」一类的残片。
    STOP_PHRASES.slice().sort(function (a, b) { return b.length - a.length; }).forEach(function (phrase) {
      text = text.split(phrase).join('');
    });
    return text;
  }

  function tokenize(query) {
    var text = normalizeQuery(query);
    var tokens = [];
    var seen = {};
    for (var size = 2; size <= 4; size++) {
      for (var i = 0; i <= text.length - size; i++) {
        var token = text.substr(i, size);
        if (/[0-9A-Za-z]/.test(token)) continue;
        var hasFuncChar = false;
        for (var j = 0; j < token.length; j++) {
          if (FUNC_CHARS.indexOf(token.charAt(j)) >= 0) { hasFuncChar = true; break; }
        }
        if (hasFuncChar || seen[token]) continue;
        seen[token] = true;
        tokens.push(token);
      }
    }
    return tokens;
  }

  function usableAliases(entry) {
    var aliases = entry && entry.alias;
    if (!Array.isArray(aliases)) return [];
    return aliases.filter(function (alias) {
      var text = asText(alias).trim();
      return text && !GENERIC_ALIAS[text];
    }).map(asText);
  }

  function hitIn(text, token) {
    return text.indexOf(token) >= 0;
  }

  function isCardIdHit(entry, cardId) {
    if (!cardId) return false;
    var target = asText(cardId);
    var fields = [entry.cardId, entry.card_id, entry.sceneId, entry.scene_id, entry.sceneCardId];
    for (var i = 0; i < fields.length; i++) {
      if (asText(fields[i]) === target) return true;
    }
    return false;
  }

  function scoreEntry(entry, tokens, ctx) {
    ctx = ctx || {};
    var name = asText(entry && (entry.name || entry.title));
    var aliases = usableAliases(entry);
    var consumerQ = asText(entry && entry.consumerQ);
    var score = 0;

    tokens.forEach(function (token) {
      var weight = token.length;
      if (hitIn(name, token)) score += weight * 6;
      for (var i = 0; i < aliases.length; i++) {
        if (hitIn(aliases[i], token)) { score += weight * 3; break; }
      }
      if (hitIn(consumerQ, token)) score += weight * 3;
    });

    var crossTerms = CROSS_CONSUMER_TERMS[ctx.consumer] || [];
    for (var i = 0; i < crossTerms.length; i++) {
      if (name.indexOf(crossTerms[i]) >= 0) { score -= CROSS_CONSUMER_PENALTY; break; }
    }

    if (isCardIdHit(entry, ctx.cardId)) score += CARD_ID_BOOST;
    return score;
  }

  function stageMatches(entry, stageTags) {
    if (!stageTags || !stageTags.length) return true;
    var tags = entry.stage_tags || [];
    for (var i = 0; i < stageTags.length; i++) {
      if (tags.indexOf(stageTags[i]) >= 0) return true;
    }
    return false;
  }

  function consumerMatches(entry, consumer) {
    if (!consumer || consumer === 'all') return true;
    var tags = entry.consumer_tags || [];
    return tags.length === 0 || tags.indexOf(consumer) >= 0;
  }

  function moduleMatches(entry, module) {
    if (!module || module === 'ANY') return true;
    return (entry.module_tags || []).indexOf(module) >= 0;
  }

  function filterPool(pool, ctx, module) {
    return pool.filter(function (entry) {
      return stageMatches(entry, ctx.stageTags)
        && consumerMatches(entry, ctx.consumer)
        && moduleMatches(entry, module);
    });
  }

  function moduleChain(ctx) {
    var chain = [];
    [ctx.module, ctx.expectedModule, 'TRANSACTION'].forEach(function (module) {
      if (module && chain.indexOf(module) < 0) chain.push(module);
    });
    chain.push('ANY');
    return chain;
  }

  function matchCardEvidence(pool, ctx, options) {
    ctx = ctx || {};
    options = options || {};
    var max = options.max || MAX_ITEMS;
    var threshold = typeof options.threshold === 'number' ? options.threshold : SCORE_THRESHOLD;

    var result = {
      matches: [],
      meta: {
        moduleUsed: '',
        moduleFallback: false,
        candidateCount: 0,
        qualifiedCount: 0,
        evidenceCount: 0,
        query: '',
        legacyFallback: false
      }
    };
    if (!Array.isArray(pool) || pool.length === 0) return result;

    var chain = moduleChain(ctx);
    var candidates = [];
    for (var i = 0; i < chain.length; i++) {
      candidates = filterPool(pool, ctx, chain[i]);
      if (candidates.length > 0) {
        result.meta.moduleUsed = chain[i];
        result.meta.moduleFallback = i > 0;
        break;
      }
    }
    result.meta.candidateCount = candidates.length;
    if (candidates.length === 0) return result;

    var matches = [];
    var seen = {};

    // 优先级一：卡片自带的 evidenceRef，按引用顺序。
    var byId = {};
    pool.forEach(function (entry) {
      var id = entryId(entry);
      if (id && !byId[id]) byId[id] = entry;
    });
    var evidenceRef = Array.isArray(ctx.evidenceRef) ? ctx.evidenceRef : [];
    for (var r = 0; r < evidenceRef.length && matches.length < max; r++) {
      var refEntry = byId[asText(evidenceRef[r]).trim()];
      if (refEntry) uniquePush(matches, seen, refEntry);
    }
    result.meta.evidenceCount = matches.length;

    // 优先级二：关键词命中打分（无关键词时不打分，走旧逻辑）。
    var query = asText(ctx.keyword) || (ctx.useTitleFallback ? asText(ctx.title) : '');
    result.meta.query = query;
    var qualified = [];
    if (query) {
      var tokens = tokenize(query);
      qualified = candidates.map(function (entry, index) {
        return { entry: entry, score: scoreEntry(entry, tokens, ctx), index: index };
      }).filter(function (item) {
        return item.score >= threshold;
      }).sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        return a.index - b.index;
      });
      result.meta.qualifiedCount = qualified.length;
      qualified.forEach(function (item) {
        if (matches.length < max) uniquePush(matches, seen, item.entry);
      });
    }

    // 卡片自带依据时补足到 6 条；纯关键词卡只展示达到阈值的条目，
    // 避免为了凑数把不相关词条塞进卡片。完全没有结果时才回退旧逻辑。
    if (result.meta.evidenceCount > 0) {
      for (var c = 0; c < candidates.length && matches.length < max; c++) {
        uniquePush(matches, seen, candidates[c]);
      }
    }

    if (matches.length === 0) {
      result.meta.legacyFallback = true;
      candidates.slice(0, max).forEach(function (entry) {
        uniquePush(matches, seen, entry);
      });
    }

    result.matches = matches.slice(0, max);
    return result;
  }

  var API = {
    MAX_ITEMS: MAX_ITEMS,
    SCORE_THRESHOLD: SCORE_THRESHOLD,
    tokenize: tokenize,
    scoreEntry: scoreEntry,
    matchCardEvidence: matchCardEvidence
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  } else {
    global.FsKbEvidenceMatch = API;
  }
})(typeof window !== 'undefined' ? window : globalThis);
