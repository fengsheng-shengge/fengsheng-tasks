import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  BUSINESS_LINES,
  businessLineDomains,
  filterDictionaryEntries,
} from '../lib/knowledge/dictionary-filter.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

const SCENE_CONFIG = {
  lines: [
    { code: 'purchase', domains: ['签约前', '购房'] },
    { code: 'lease', domains: ['租住', '租房'] },
    { code: 'decor', domains: ['家装服务', '居住中'] },
    { code: 'owner', domains: ['业主', '业主出售'] },
    { code: 'career', domains: ['职业成长', '能力画像'] },
    { code: 'cross', domains: ['跨域通用', '法规政策'] },
  ],
};

function entry(id, overrides = {}) {
  return {
    id,
    name: id,
    domain: '签约前',
    subScene: '带看服务',
    entryType: 'LAW',
    severity: 'hard',
    priority: 'P0',
    stage_tags: ['b3'],
    consumer_tags: ['buyer'],
    layer: 'qi',
    tags: { stage: ['pre'], clientType: ['buyer'], layer: ['qi'] },
    ...overrides,
  };
}

function ids(results) {
  return results.map(item => item.id);
}

test('businessLine filters exactly by configured domains and isolates all six lines', () => {
  const fixtures = {
    purchase: ['签约前', '购房'],
    lease: ['租住', '租房'],
    decor: ['家装服务'],
    owner: ['业主'],
    career: ['职业成长'],
    cross: ['跨域通用', '法规政策'],
  };
  const entries = [];
  for (const [line, domains] of Object.entries(fixtures)) {
    domains.forEach((domain, index) => entries.push(entry(`${line}-${index}`, {
      domain,
      stage_tags: [],
      consumer_tags: [],
    })));
  }
  entries.push(entry('outside-all-lines', { domain: '未配置域', stage_tags: [], consumer_tags: [] }));

  for (const line of BUSINESS_LINES) {
    const expected = entries.filter(item => fixtures[line].includes(item.domain)).map(item => item.id);
    assert.deepEqual(ids(filterDictionaryEntries(entries, { businessLine: line }, SCENE_CONFIG)), expected, line);
  }

  assert.deepEqual(
    ids(filterDictionaryEntries(entries, { bl: 'lease' }, SCENE_CONFIG)),
    ['lease-0', 'lease-1'],
    'bl is accepted as an alias of businessLine',
  );
  assert.equal(filterDictionaryEntries(entries, {}, SCENE_CONFIG).length, entries.length);
  assert.equal(filterDictionaryEntries(entries, { businessLine: 'all' }, null).length, entries.length);
});

test('businessLine combines with explicit domain using AND and supports sceneDomain fallback', () => {
  const entries = [
    entry('purchase-contract', { domain: '签约前' }),
    entry('purchase-home', { domain: '购房' }),
    entry('lease-rent', { domain: '租住' }),
    entry('legacy-domain', { domain: '', sceneDomain: '购房' }),
  ];
  assert.deepEqual(
    ids(filterDictionaryEntries(entries, { businessLine: 'purchase', domain: '签约前' }, SCENE_CONFIG)),
    ['purchase-contract'],
  );
  assert.deepEqual(
    ids(filterDictionaryEntries(entries, { businessLine: 'purchase', domain: '购房' }, SCENE_CONFIG)),
    ['purchase-home', 'legacy-domain'],
  );
  assert.deepEqual(
    ids(filterDictionaryEntries(entries, { businessLine: 'lease', domain: '签约前' }, SCENE_CONFIG)),
    [],
  );
});

test('missing or invalid business-line domains fail closed instead of returning the full library', () => {
  const entries = [entry('visible-only-without-filter')];
  const invalidConfigs = [
    undefined,
    null,
    {},
    { lines: [] },
    { lines: [{ code: 'purchase' }] },
    { lines: [{ code: 'purchase', domains: [] }] },
    { lines: [{ code: 'purchase', domains: null }] },
    { lines: [{ code: 'lease', domains: ['租住'] }] },
  ];

  for (const sceneConfig of invalidConfigs) {
    assert.throws(
      () => filterDictionaryEntries(entries, { businessLine: 'purchase' }, sceneConfig),
      error => error.code === 'BUSINESS_LINE_CONFIG_UNAVAILABLE',
    );
  }

  assert.throws(
    () => filterDictionaryEntries(entries, { businessLine: 'unknown' }, SCENE_CONFIG),
    error => error.code === 'INVALID_BUSINESS_LINE',
  );
  assert.equal(businessLineDomains(SCENE_CONFIG, 'purchase').has('签约前'), true);
  assert.equal(businessLineDomains(SCENE_CONFIG, 'missing'), null);
});

test('b/l/d stage queries use only stage_tags; legacy stages use only old stage fields', () => {
  const entries = [
    entry('b3-current', { id: 'b3-current', stage_tags: ['b3'], tags: { stage: ['pre'] } }),
    entry('legacy-pre-only', { stage_tags: [], tags: { stage: ['pre'] } }),
    entry('old-pre-with-b1-tags', { stage_tags: ['b1'], tags: { stage: ['pre'] } }),
    entry('l2-current', { stage_tags: ['l2'], tags: { stage: ['pre'] } }),
    entry('d4-current', { stage_tags: ['d4'], tags: { stage: ['mid'] } }),
    entry('post-only', { stage_tags: [], tags: { stage: ['post'] } }),
  ];

  assert.deepEqual(ids(filterDictionaryEntries(entries, { stage: 'b3' }, SCENE_CONFIG)), ['b3-current']);
  assert.deepEqual(ids(filterDictionaryEntries(entries, { stage: 'l2' }, SCENE_CONFIG)), ['l2-current']);
  assert.deepEqual(ids(filterDictionaryEntries(entries, { stage: 'd4' }, SCENE_CONFIG)), ['d4-current']);
  assert.deepEqual(
    ids(filterDictionaryEntries(entries, { stage: 'pre' }, SCENE_CONFIG)),
    ['b3-current', 'legacy-pre-only', 'old-pre-with-b1-tags', 'l2-current'],
    'pre reads only tags.stage/entry.stage, regardless of stage_tags',
  );
  assert.deepEqual(ids(filterDictionaryEntries(entries, { stage: 'post' }, SCENE_CONFIG)), ['post-only']);
  assert.deepEqual(
    ids(filterDictionaryEntries(entries, {}, SCENE_CONFIG)),
    ids(entries),
    'omitting stage imposes no restriction',
  );
});

test('consumer_tags take precedence and empty values fall back to legacy clientType', () => {
  const entries = [
    entry('new-buyer', { consumer_tags: ['buyer'], tags: { clientType: ['tenant'] } }),
    entry('new-tenant', { consumer_tags: ['tenant'], tags: { clientType: ['buyer'] } }),
    entry('empty-new-falls-back', { consumer_tags: [], tags: { clientType: ['owner'] } }),
    entry('missing-new-falls-back', { consumer_tags: undefined, tags: { clientType: ['renter'] } }),
    entry('top-level-legacy', { consumer_tags: null, tags: {}, clientType: ['seller'] }),
    entry('all-consumer', { consumer_tags: ['all'], tags: { clientType: ['buyer'] } }),
  ];

  assert.deepEqual(ids(filterDictionaryEntries(entries, { clientType: 'buyer' }, SCENE_CONFIG)), ['new-buyer']);
  assert.deepEqual(ids(filterDictionaryEntries(entries, { clientType: 'tenant' }, SCENE_CONFIG)), ['new-tenant']);
  assert.deepEqual(ids(filterDictionaryEntries(entries, { clientType: 'owner' }, SCENE_CONFIG)), ['empty-new-falls-back']);
  assert.deepEqual(ids(filterDictionaryEntries(entries, { clientType: 'renter' }, SCENE_CONFIG)), ['missing-new-falls-back']);
  assert.deepEqual(ids(filterDictionaryEntries(entries, { clientType: 'seller' }, SCENE_CONFIG)), ['top-level-legacy']);
  assert.equal(filterDictionaryEntries(entries, { clientType: 'all' }, SCENE_CONFIG).length, entries.length);
});

test('renter/tenant alias groups preserve both legacy and current consumer matching', () => {
  const entries = [
    { id: 'A', consumer_tags: ['renter'], domain: '租住' },
    { id: 'B', tags: { clientType: 'tenant' }, domain: '租住' },
    { id: 'C', consumer_tags: ['buyer'], tags: { clientType: 'tenant' }, domain: '租住' },
  ];
  const config = { lines: [{ code: 'lease', domains: ['租住'] }] };
  const options = { aliasGroups: [['renter', 'tenant']] };
  assert.deepEqual(filterDictionaryEntries(entries, { businessLine: 'lease', clientType: 'tenant' }, config, options).map(e => e.id), ['A', 'B']);
  assert.deepEqual(filterDictionaryEntries(entries, { businessLine: 'lease', clientType: 'renter' }, config, options).map(e => e.id), ['A', 'B']);
});

test('layer prefers entry.layer then tags.layer and never uses ability_layer', () => {
  const entries = [
    entry('explicit-shu', { layer: 'shu', tags: { layer: ['qi'] }, ability_layer: 'dao' }),
    entry('legacy-fa', { layer: '', tags: { layer: ['fa'] }, ability_layer: 'shu' }),
    entry('ability-only', { layer: undefined, tags: {}, ability_layer: 'qi' }),
  ];
  assert.deepEqual(ids(filterDictionaryEntries(entries, { layer: 'shu' }, SCENE_CONFIG)), ['explicit-shu']);
  assert.deepEqual(ids(filterDictionaryEntries(entries, { layer: 'qi' }, SCENE_CONFIG)), []);
  assert.deepEqual(ids(filterDictionaryEntries(entries, { layer: 'fa' }, SCENE_CONFIG)), ['legacy-fa']);
  assert.deepEqual(ids(filterDictionaryEntries(entries, { layer: 'dao' }, SCENE_CONFIG)), []);
});

test('all dimensions are ANDed, including subSceneGroup and keyword', () => {
  const target = entry('target', {
    name: '目标词条',
    alias: ['购房定金可退吗'],
  });
  const filters = {
    businessLine: 'purchase',
    clientType: 'buyer',
    stage: 'b3',
    layer: 'qi',
    domain: '签约前',
    subScene: '带看服务',
    entryType: 'LAW',
    severity: 'hard',
    priority: 'P0',
    subSceneGroup: '带看匹配',
    keyword: '定金',
  };
  assert.deepEqual(ids(filterDictionaryEntries([target], filters, SCENE_CONFIG)), ['target']);

  const mismatches = {
    businessLine: 'lease',
    clientType: 'seller',
    stage: 'b4',
    layer: 'dao',
    domain: '购房',
    subScene: '合同审查',
    entryType: 'RISK',
    severity: 'soft',
    priority: 'P3',
    subSceneGroup: '谈判斡旋',
    keyword: '不存在的关键词',
  };

  for (const [dimension, value] of Object.entries(mismatches)) {
    const query = { ...filters, [dimension]: value };
    assert.deepEqual(
      ids(filterDictionaryEntries([target], query, SCENE_CONFIG)),
      [],
      `${dimension} must be an additional AND condition`,
    );
  }

  // A near match failing one dimension must not be ORed into a full match.
  const wrongClient = entry('wrong-client', {
    ...target,
    id: 'wrong-client',
    consumer_tags: ['seller'],
    tags: { ...target.tags, clientType: ['seller'] },
  });
  const wrongStage = entry('wrong-stage', { ...target, id: 'wrong-stage', stage_tags: ['b4'] });
  assert.deepEqual(
    ids(filterDictionaryEntries([target, wrongClient, wrongStage], filters, SCENE_CONFIG)),
    ['target'],
  );
});

test('keyword searches exactly name/detail/oneLineAnswer/consumerQ/ownerQ/subScene/alias/cp', () => {
  const fields = [
    ['name', 'NameNeedle'],
    ['detail', 'DetailNeedle'],
    ['oneLineAnswer', 'AnswerNeedle'],
    ['consumerQ', 'ConsumerNeedle'],
    ['ownerQ', 'OwnerNeedle'],
    ['subScene', 'SceneNeedle'],
    ['alias', ['AliasNeedle']],
    ['cp', ['CpNeedle']],
  ];

  for (const [field, value] of fields) {
    const item = entry(`keyword-${field}`, {
      name: '', detail: '', oneLineAnswer: '', consumerQ: '', ownerQ: '',
      subScene: '', alias: [], cp: [], [field]: value,
    });
    const keyword = Array.isArray(value) ? value[0] : value;
    assert.deepEqual(
      ids(filterDictionaryEntries([item], { keyword: keyword.toLowerCase() }, SCENE_CONFIG)),
      [item.id],
      field,
    );
  }

  const olaOnly = entry('ola-not-searched', {
    name: '', detail: '', oneLineAnswer: '', consumerQ: '', ownerQ: '',
    subScene: '', alias: [], cp: [], ola: 'OlaNeedle',
  });
  assert.deepEqual(ids(filterDictionaryEntries([olaOnly], { keyword: 'OlaNeedle' }, SCENE_CONFIG)), []);
});

test('real knowledge-scenes.json exposes non-empty domains for all supported business lines', async () => {
  const raw = await readFile(path.join(ROOT, 'data/knowledge-scenes.json'), 'utf8');
  const config = JSON.parse(raw);
  for (const line of BUSINESS_LINES) {
    const domains = businessLineDomains(config, line);
    assert.ok(domains && domains.size > 0, `${line} should have domains`);
  }
});

async function loadWorkerForTest() {
  const sourcePath = path.join(ROOT, '_worker.js');
  let source = await readFile(sourcePath, 'utf8');
  for (const specifier of [
    './lib/knowledge/dictionary-filter.mjs',
    './lib/knowledge/entry-query.mjs',
  ]) {
    const absolute = pathToFileURL(path.join(ROOT, specifier)).href;
    source = source.replace(`'${specifier}'`, JSON.stringify(absolute));
  }
  const url = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
  return (await import(url)).default;
}

function workerEnv(sceneAssetStatus = 200) {
  const manifestFetches = [];
  const env = {
    ASSETS: {
      fetch: async request => {
        const pathname = new URL(request.url).pathname;
        if (pathname === '/data/knowledge-scenes.json') {
          if (sceneAssetStatus !== 200) return new Response('missing', { status: sceneAssetStatus });
          return Response.json(SCENE_CONFIG);
        }
        if (pathname === '/data/domains/_manifest.json') {
          manifestFetches.push(pathname);
          return new Response('missing manifest', { status: 404 });
        }
        return new Response('not found', { status: 404 });
      },
    },
  };
  return { env, manifestFetches };
}

function callWorker(worker, env, query) {
  const request = new Request(`https://fengsheng.tech/api/dictionary?${query}`, {
    headers: {
      Host: 'fengsheng.tech',
      Origin: 'https://fengsheng.tech',
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130 Safari/537.36',
    },
  });
  return worker.fetch(request, env, { waitUntil: () => {}, passThroughOnException: () => {} });
}

test('handleDictionary rejects businessLine when scene config is unavailable', async () => {
  const worker = await loadWorkerForTest();
  const { env, manifestFetches } = workerEnv(404);
  const response = await callWorker(worker, env, 'businessLine=purchase');
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.code, 'BUSINESS_LINE_CONFIG_UNAVAILABLE');
  assert.equal(manifestFetches.length, 0, 'must fail before loading entries');
});

test('handleDictionary exposes businessLine and uses a v11 cache key containing bl', async () => {
  const worker = await loadWorkerForTest();
  const matchUrls = [];
  const originalCaches = globalThis.caches;
  globalThis.caches = {
    default: {
      match: async request => {
        matchUrls.push(request.url);
        return null;
      },
      put: async () => undefined,
    },
  };

  try {
    const { env } = workerEnv(200);
    const response = await callWorker(worker, env, 'businessLine=lease&page=2&pageSize=5');
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.businessLine, 'lease');
    assert.equal(body.appliedFilters.businessLine, 'lease');
    assert.equal(body.page, 2);
    assert.equal(body.pageSize, 5);
    assert.match(matchUrls[0], /\/v11\/api\/dictionary\?bl=lease&/);
  } finally {
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});

// 页面 chip 渲染回归：从 dictionary/index.html 抽取真实 renderFilterChips 执行，
// 不引入 jsdom，只提供容器与 escapeHtml 最小桩。
const DICTIONARY_PAGE = path.join(ROOT, 'dictionary/index.html');

function renderFilterChipsFromPage(html, state, filterKey, options, labelMap, hideValues) {
  const match = html.match(/function renderFilterChips\([\s\S]*?\n  \}/);
  assert.ok(match, 'dictionary/index.html 缺少 renderFilterChips');
  const container = { innerHTML: '' };
  const render = new Function(
    'state', '$', 'escapeHtml',
    `${match[0]}\nreturn renderFilterChips;`,
  )(
    state,
    () => container,
    value => String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;'),
  );
  render('filterChips', filterKey, options, labelMap, hideValues);
  return container.innerHTML;
}

function parseFilterChips(html) {
  return [...html.matchAll(/<span class="filter-chip( active)?" data-filter="[^"]*" data-value="([^"]*)">([^<]*)<\/span>/g)]
    .map(match => ({ active: Boolean(match[1]), value: match[2], text: match[3] }));
}

test('clientType=renter 聚合 chip 的 data-value 仍是 renter', async () => {
  const html = await readFile(DICTIONARY_PAGE, 'utf8');
  const out = renderFilterChipsFromPage(
    html,
    { filters: { clientType: 'renter' } },
    'clientType',
    ['tenant', 'renter'],
    { tenant: '租户', renter: '租户' },
    ['all'],
  );
  const chips = parseFilterChips(out).filter(chip => chip.text === '租户');
  assert.equal(chips.length, 1, 'tenant/renter 应聚合为同一个「租户」chip');
  assert.equal(chips[0].value, 'renter', '选中态必须沿用当前原始码，点击前后不漂移');
  assert.equal(chips[0].active, true);
});

test('未映射码 layer=shi 仍生成 chip 且 value 为原码', async () => {
  const html = await readFile(DICTIONARY_PAGE, 'utf8');
  const out = renderFilterChipsFromPage(
    html,
    { filters: {} },
    'layer',
    ['qi', 'shi'],
    { qi: '器' },
    null,
  );
  const chip = parseFilterChips(out).find(item => item.value === 'shi');
  assert.ok(chip, '未映射码 shi 不能丢失筛选入口');
  assert.equal(chip.text, 'shi');
  assert.equal(chip.active, false);
});
