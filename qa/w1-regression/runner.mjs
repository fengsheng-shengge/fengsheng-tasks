#!/usr/bin/env node
/**
 * 风声 W1「止血」批次 · LS11-109 收口回归入口。
 *
 * 只读：线上只发 GET/HEAD，不提交表单、不写生产；本地由 local-server.mjs 仿真 Pages。
 * 产出：out/<时间戳>-<目标>/acceptance.{csv,md} + raw.json + page-probes.csv + sitemap-status.csv + logs/
 *
 * 判定口径（写死，不允许临时放宽）：
 *   1. BLOCKED 不算通过；NOT_RUN 不算通过。
 *   2. 13 页任一次 /api/event 出现 503 → LS11-101 FAIL。
 *   3. /data/truth.json 与 /api/knowledge-stats（或 /api/entries）不一致
 *      → LS11-102、LS11-109 的「口径一致」项 BLOCKED，并把两个数字都写进证据，禁止静默取一个。
 *   4. /entry/<不存在id> 页面级探测必须返回 404；返回 200 即 LS11-106 FAIL。
 *   5. LS11-109 收口结论：存在 FAIL → FAIL；否则存在 BLOCKED/NOT_RUN → BLOCKED；全部 PASS 才 PASS。
 */
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { httpRequest, jsonOf, mapLimit } from './lib/http.mjs';
import { launchChrome, probePage } from './lib/cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const OUT_ROOT = path.join(HERE, 'out');

const PAGES = [
  { path: '/', name: '首页' },
  { path: '/scene/', name: '场景导航' },
  { path: '/knowledge/', name: '知识底座' },
  { path: '/knowledge/quiz/', name: '知识测验' },
  { path: '/knowledge/atlas/', name: '知识图谱' },
  { path: '/academy/', name: '学习成长中心' },
  { path: '/academy/exam/', name: '岗位考核' },
  { path: '/academy/practice/', name: '场景练习' },
  { path: '/dictionary/', name: '数据字典' },
  { path: '/entry/?id=PRE-CONT-001', name: '词条详情（PRE-CONT-001）' },
  { path: '/trust-package/', name: '信任包' },
  { path: '/about/', name: '关于' },
  { path: '/reports/', name: '场景报告' },
];

// LS11-104 合并后目标：卡片的 scenes 与 exam_qs（不是 data-fs-count 的维度/课程计数）。
const ACADEMY_DOMAINS = [
  { domain: 'DECOR', scenes: 19, exam: 240 },
  { domain: 'SPECIAL', scenes: 18, exam: 240 },
  { domain: 'TRANSACTION', scenes: 18, exam: 240 },
  { domain: 'ASSET', scenes: 18, exam: 240 },
  { domain: 'AFTER', scenes: 18, exam: 240 },
];

// /reports/ 为内部页，#449 明确移除 canonical，不判失败；其它 12 页必须有。
const CANONICAL_EXEMPT = new Set(['/reports/']);
const MISSING_ID = 'LS11-109-NO-SUCH-ID';

const DEFAULT_ONLINE = 'https://fengsheng.tech';
const DEFAULT_SETTLE = 2600;

const RULES = [
  'BLOCKED / NOT_RUN 均不算通过。',
  '13 页任一次 /api/event 返回 503 → LS11-101 FAIL。',
  '/data/truth.json 与 /api/knowledge-stats、/api/entries 不一致 → LS11-109 的「口径一致」项 BLOCKED；证据里同时保留各数字与差值，不静默取一个。',
  'LS11-102 本批只有三条验收：借用内容打标且 counts_to_profile=false、87→0、首题避开禁用示例且带借用提示；相关词条类型分布仅作观测，不参与 102 判定。',
  'LS11-104 只看 5 域卡片 scenes / exam_qs 是否达到合并后目标（DECOR 19/240，SPECIAL 18/240，TRANSACTION/ASSET/AFTER 18/240）；基线未合并，当前判 FAIL。',
  '/entry/<不存在id> 必须返回 404；返回 200 → LS11-106 FAIL。',
  'LS11-109 收口结论：前置 105/107/108 未出包 → BLOCKED；前置满足后，有 FAIL → FAIL；否则有 BLOCKED/NOT_RUN → BLOCKED；全 PASS 才 PASS。',
];

function parseArgs(argv) {
  const out = {
    target: 'both',
    onlineBase: DEFAULT_ONLINE,
    localBase: null,
    base: null,
    label: null,
    settle: DEFAULT_SETTLE,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--target') out.target = next();
    else if (a === '--base') out.base = next();
    else if (a === '--local-base') out.localBase = next();
    else if (a === '--online-base') out.onlineBase = next();
    else if (a === '--label') out.label = next();
    else if (a === '--settle') out.settle = Number(next());
    else if (a === '--help' || a === '-h') out.help = true;
    else throw new Error(`未知参数: ${a}`);
  }
  return out;
}

function stamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const oh = pad(Math.floor(Math.abs(off) / 60));
  const om = pad(Math.abs(off) % 60);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${oh}:${om}`;
}

function dirStamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

const trimBase = (u) => String(u).replace(/\/+$/, '');
const withBase = (base, pagePath) => trimBase(base) + pagePath;

function gitInfo() {
  const read = (args) => {
    try {
      const r = spawnSync('git', args, { cwd: REPO, encoding: 'utf8' });
      return r.status === 0 ? r.stdout.trim() : '';
    } catch {
      return '';
    }
  };
  return {
    commit: read(['rev-parse', '--short', 'HEAD']),
    branch: read(['branch', '--show-current']),
    dirty: read(['status', '--porcelain']) !== '',
    node: process.version,
  };
}

function toNumber(text) {
  const m = String(text || '').replace(/,/g, '').match(/\d+/);
  return m ? Number(m[0]) : null;
}

async function runCheck(name, cmd, cmdArgs, cwd, logDir) {
  const logPath = path.join(logDir, `${name}.log`);
  const started = Date.now();
  const result = await new Promise((resolve) => {
    const child = spawn(cmd, cmdArgs, { cwd, env: process.env });
    let buf = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      buf += '\n[TIMEOUT] 超过 180s 被终止\n';
    }, 180000);
    child.stdout.on('data', (d) => {
      buf += d.toString();
    });
    child.stderr.on('data', (d) => {
      buf += d.toString();
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output: buf, ms: Date.now() - started });
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: -1, output: `${buf}\n[SPAWN ERROR] ${e.message}`, ms: Date.now() - started });
    });
  });
  await writeFile(logPath, result.output, 'utf8');
  return { ...result, logPath: path.relative(process.cwd(), logPath) };
}

async function startLocalServer(root, logDir) {
  const logPath = path.join(logDir, 'local-server.log');
  const stream = createWriteStream(logPath);
  const child = spawn(process.execPath, [path.join(HERE, 'local-server.mjs'), '--root', root, '--port', '0'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.pipe(stream);
  child.stderr.pipe(stream);

  const port = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('本地 Pages 仿真服务启动超时')), 20000);
    child.stdout.on('data', (d) => {
      buf += d.toString();
      const m = buf.match(/LISTENING (\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`本地服务提前退出 code=${code}`));
    });
  });

  return {
    base: `http://127.0.0.1:${port}`,
    logPath,
    async stop() {
      child.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 300));
      if (child.exitCode == null) child.kill('SIGKILL');
      stream.end();
    },
  };
}

function parseSitemap(xml) {
  const urls = [];
  const re = /<loc>\s*([^<\s]+)\s*<\/loc>/g;
  let m;
  while ((m = re.exec(xml))) urls.push(m[1]);
  return urls;
}

function sameNotation(value) {
  if (value == null) return 'n/a';
  return String(value);
}

async function collectTarget({ label, base, settle, outDir, online }) {
  const logDir = path.join(outDir, 'logs');
  await mkdir(logDir, { recursive: true });

  console.log(`\n[${label}] 仓库闸门：check_data_contract.py / smoke_test_worker.mjs`);
  const contract = await runCheck('check_data_contract', 'python3', ['scripts/check_data_contract.py'], REPO, logDir);
  const smoke = await runCheck('smoke_test_worker', process.execPath, ['scripts/smoke_test_worker.mjs'], REPO, logDir);

  console.log(`[${label}] Chrome 启动（pages=13, settle=${settle}ms）`);
  const chrome = await launchChrome({ proxy: process.env.HTTPS_PROXY || process.env.https_proxy });
  const probes = [];
  const academyDomains = [];
  try {
    for (const page of PAGES) {
      process.stdout.write(`  - ${page.path} ... `);
      const probe = await probePage(chrome, withBase(base, page.path), { settleMs: settle });
      probe.page = page;
      probes.push(probe);
      console.log(`HTTP ${probe.status || 'ERR'} · event=${probe.eventStatuses.join('/') || 'none'} · consoleErr=${probe.errors.length}`);
    }

    // LS11-104：逐域读卡片 scenes / exam_qs（与 data-fs-count 的维度/课程计数无关）。
    console.log(`[${label}] LS11-104 五域卡片 scenes/exam_qs`);
    for (const d of ACADEMY_DOMAINS) {
      const probe = await probePage(chrome, withBase(base, `/academy/?domain=${d.domain}`), { settleMs: settle });
      const scenesText = probe.idText?.tcSceneCount ?? probe.idText?.pcSceneCount ?? null;
      const examText = probe.idText?.academyQuizCount2 ?? probe.idText?.academyQuizTotal ?? probe.idText?.academyQuizBig ?? null;
      academyDomains.push({
        domain: d.domain,
        status: probe.status,
        scenesText,
        examText,
        scenes: toNumber(scenesText),
        exam: toNumber(examText),
        expectedScenes: d.scenes,
        expectedExam: d.exam,
      });
      console.log(`  - ${d.domain}: scenes=${scenesText ?? 'n/a'} exam_qs=${examText ?? 'n/a'} (期望 ${d.scenes}/${d.exam})`);
    }
  } finally {
    await chrome.close();
  }

  const sameOriginHeaders = {
    Origin: 'https://fengsheng.tech',
    'Sec-Fetch-Site': 'same-origin',
    'User-Agent': 'Mozilla/5.0 (W1-regression)',
  };

  console.log(`[${label}] 词条口径：truth / knowledge-stats / entries`);
  const [truthRes, statsRes, entriesRes] = await Promise.all([
    httpRequest(withBase(base, '/data/truth.json'), { timeoutSec: 30 }),
    httpRequest(withBase(base, '/api/knowledge-stats'), { headers: sameOriginHeaders, timeoutSec: 30 }),
    httpRequest(withBase(base, '/api/entries?limit=1'), { headers: sameOriginHeaders, timeoutSec: 30 }),
  ]);
  const truthJson = jsonOf(truthRes);
  const statsJson = jsonOf(statsRes);
  const entriesJson = jsonOf(entriesRes);
  const truthTotal = truthJson?.entries?.total ?? null;
  const statsTotal = statsJson?.total_entries ?? null;
  const entriesTotal = entriesJson?.total ?? null;
  const pageTruthRaw = probes.find((p) => p.page.path === '/')?.truthValues?.[0] ?? null;
  const pageTotal = toNumber(pageTruthRaw);

  console.log(`[${label}] 词条详情借用标注 / 画像隔离抽样`);
  const [relatedRes, buyerRes, renterRes, sellerRes, landlordRes] = await Promise.all([
    httpRequest(withBase(base, '/api/entry/related?id=PRE-CONT-001'), { headers: sameOriginHeaders, timeoutSec: 30 }),
    httpRequest(withBase(base, '/api/entries?clientType=buyer&limit=20'), { headers: sameOriginHeaders, timeoutSec: 30 }),
    httpRequest(withBase(base, '/api/entries?clientType=renter&limit=20'), { headers: sameOriginHeaders, timeoutSec: 30 }),
    httpRequest(withBase(base, '/api/entries?clientType=seller&limit=20'), { headers: sameOriginHeaders, timeoutSec: 30 }),
    httpRequest(withBase(base, '/api/entries?clientType=landlord&limit=20'), { headers: sameOriginHeaders, timeoutSec: 30 }),
  ]);
  const relatedJson = jsonOf(relatedRes);
  const related = Array.isArray(relatedJson?.related) ? relatedJson.related : [];

  const consumerSamples = [
    ['buyer', buyerRes],
    ['renter', renterRes],
    ['seller', sellerRes],
    ['landlord', landlordRes],
  ].map(([tag, res]) => {
    const j = jsonOf(res);
    const list = Array.isArray(j?.entries) ? j.entries : [];
    const bad = list.filter((e) => {
      const ct = e?.tags?.clientType;
      const arr = Array.isArray(ct) ? ct : ct ? [ct] : [];
      return !arr.includes(tag);
    });
    return { tag, status: res.status, total: j?.total ?? null, sampled: list.length, bad: bad.length, ids: bad.slice(0, 3).map((e) => e.id) };
  });

  console.log(`[${label}] 真 404 与 sitemap`);
  const [entryPage404, entryApi404, sitemapRes] = await Promise.all([
    httpRequest(withBase(base, `/entry/${MISSING_ID}`), { timeoutSec: 30 }),
    httpRequest(withBase(base, `/api/entry?id=${MISSING_ID}`), { headers: sameOriginHeaders, timeoutSec: 30 }),
    httpRequest(withBase(base, '/sitemap.xml'), { timeoutSec: 30 }),
  ]);

  let sitemapUrls = [];
  let sitemapStatus = sitemapRes.status;
  if (sitemapRes.status === 200) {
    sitemapUrls = parseSitemap(sitemapRes.body).map((u) => {
      const parsed = new URL(u);
      return {
        original: u,
        target: online ? u : trimBase(base) + parsed.pathname + parsed.search,
      };
    });
  }
  const sitemapResults = await mapLimit(sitemapUrls, 4, async (item) => {
    const r = await httpRequest(item.target, { timeoutSec: 25 });
    return {
      url: item.original,
      target: item.target,
      status: r.status,
      finalUrl: r.finalUrl,
      ms: r.ms,
      error: r.error,
    };
  });
  const sitemapStats = {
    total: sitemapUrls.length,
    ok200: sitemapResults.filter((x) => x.status === 200).length,
    s3xx: sitemapResults.filter((x) => x.status >= 300 && x.status < 400).length,
    s4xx: sitemapResults.filter((x) => x.status >= 400 && x.status < 500).length,
    s5xx: sitemapResults.filter((x) => x.status >= 500).length,
    errors: sitemapResults.filter((x) => x.status === 0).length,
  };

  return {
    label,
    base,
    online,
    repo: gitInfo(),
    generatedAt: stamp(),
    settle,
    contract,
    smoke,
    probes,
    academyDomains,
    truth: { status: truthRes.status, total: truthTotal, bodyBytes: truthRes.body.length },
    stats: { status: statsRes.status, total: statsTotal, domains: statsJson?.total_domains ?? null },
    entries: { status: entriesRes.status, total: entriesTotal },
    pageTruth: { raw: pageTruthRaw, total: pageTotal },
    related: {
      status: relatedRes.status,
      total: relatedJson?.total ?? null,
      count: related.length,
      annotated: related.filter((x) => typeof x?.reference === 'boolean').length,
      maxSameType: Object.values(
        related.reduce((acc, x) => {
          const k = x?.entryType || '?';
          acc[k] = (acc[k] || 0) + 1;
          return acc;
        }, {})
      ).reduce((a, b) => Math.max(a, b), 0),
      types: Object.entries(
        related.reduce((acc, x) => {
          const k = x?.entryType || '?';
          acc[k] = (acc[k] || 0) + 1;
          return acc;
        }, {})
      ).map(([k, v]) => `${k}:${v}`).join(','),
      fields: related[0] ? Object.keys(related[0]).join(',') : '',
      countsField: related.some((x) => Object.prototype.hasOwnProperty.call(x || {}, 'counts_to_profile')),
    },
    consumerSamples,
    entryPage404: { status: entryPage404.status, finalUrl: entryPage404.finalUrl, error: entryPage404.error },
    entryApi404: { status: entryApi404.status, body: entryApi404.body.slice(0, 200) },
    sitemap: { status: sitemapStatus, stats: sitemapStats, results: sitemapResults },
  };
}

function buildRows(result) {
  const rows = [];
  const observations = [];
  const add = (ticket, item, verdict, evidence) => rows.push({ ticket, item, verdict, evidence });
  const isLocal = !result.online;

  const contractText = result.contract.output.match(/manifest: total=\d+ domains=\d+ shards=\d+ entries=\d+/)?.[0]
    || result.contract.output.split('\n').filter(Boolean).slice(-1)[0]
    || '';
  add(
    'LS11-109',
    'scripts/check_data_contract.py 退出码=0',
    result.contract.code === 0 ? 'PASS' : 'FAIL',
    `exit=${result.contract.code}; ${contractText}; log=${path.basename(result.contract.logPath)}`
  );

  const smokePass = (result.smoke.output.match(/✅/g) || []).length;
  const smokeFail = (result.smoke.output.match(/❌/g) || []).length;
  add(
    'LS11-109',
    'scripts/smoke_test_worker.mjs 退出码=0',
    result.smoke.code === 0 ? 'PASS' : 'FAIL',
    `exit=${result.smoke.code}; checks_pass=${smokePass}; checks_fail=${smokeFail}; log=${path.basename(result.smoke.logPath)}`
  );

  const pageProbes = result.probes;
  const eventProbes = result.probes;
  const allEventStatuses = eventProbes.flatMap((p) => p.eventStatuses.map((s) => ({ page: p.page.path, status: s })));
  const has503 = allEventStatuses.filter((x) => x.status === 503);
  const noEventPages = pageProbes.filter((p) => !p.eventSent).map((p) => p.page.path);
  const noRequestPages = pageProbes.filter((p) => !p.eventRequested).map((p) => p.page.path);
  const noResponsePages = pageProbes.filter((p) => p.eventRequested && !p.eventSent).map((p) => p.page.path);
  const eventSummary = pageProbes
    .map((p) => `${p.page.path}=${p.eventStatuses.length ? p.eventStatuses.join('/') : 'none'}`)
    .join('; ');
  let eventVerdict;
  if (isLocal) eventVerdict = 'BLOCKED';
  else if (has503.length) eventVerdict = 'FAIL';
  else if (noRequestPages.filter((p) => p !== '/reports/').length) eventVerdict = 'BLOCKED';
  else eventVerdict = 'PASS';
  const badForNoRequest = pageProbes
    .filter((p) => !p.eventRequested)
    .flatMap((p) => (p.badResponses || []).map((b) => `${p.page.path}:${b.status}${b.path}`))
    .slice(0, 6);
  add(
    'LS11-101',
    '13 页 /api/event 无 503',
    eventVerdict,
    isLocal
      ? `本地仿真无 D1 绑定，埋点不落库，不能复现线上 503；观测=${eventSummary}; not_sent_pages=${noEventPages.join(',') || 'none'}`
      : `503_pages=${new Set(has503.map((x) => x.page)).size}; 503_hits=${has503.length}; not_sent_pages=${noEventPages.join(',') || 'none'}; no_request_pages=${noRequestPages.join(',') || 'none'}; sent_no_response=${noResponsePages.join(',') || 'none'}; no_request_bad=${badForNoRequest.join(' | ') || 'none'}; isolated_sessions=${pageProbes.every((p) => p.storageCleared)}; ${eventSummary}`
  );

  const console503 = result.probes.flatMap((p) => p.console503.map((m) => `${p.page.path}: ${m}`));
  add(
    'LS11-101',
    '页面无 /api/event 503 控制台告警',
    isLocal ? 'BLOCKED' : console503.length ? 'FAIL' : 'PASS',
    isLocal ? '本地仿真无 503，告警不可复现' : `alerts=${console503.length}${console503.length ? '; ' + console503.slice(0, 3).join(' | ') : ''}`
  );

  const { truth, stats, entries, pageTruth } = result;
  const truthMismatch = truth.total != null && stats.total != null && truth.total !== stats.total;
  const entriesMismatch = truth.total != null && entries.total != null && truth.total !== entries.total;
  const pageMismatch = truth.total != null && pageTruth.total != null && truth.total !== pageTruth.total;
  const caliberEvidence = `truth=${sameNotation(truth.total)}(HTTP ${truth.status}); stats=${sameNotation(stats.total)}(HTTP ${stats.status}); entries=${sameNotation(entries.total)}(HTTP ${entries.status}); page=${sameNotation(pageTruth.total)}(raw=${pageTruth.raw}); delta_truth_stats=${truth.total != null && stats.total != null ? stats.total - truth.total : 'n/a'}`;
  let caliberVerdict;
  if (truth.total == null || stats.total == null) caliberVerdict = 'BLOCKED';
  else if (truthMismatch || entriesMismatch) caliberVerdict = 'BLOCKED';
  else if (pageMismatch) caliberVerdict = 'FAIL';
  else caliberVerdict = 'PASS';
  // LS11-102 本批验收只有三条；口径一致归 LS11-109，不混入 102。

  add(
    'LS11-102',
    '借用内容打标且 counts_to_profile=false',
    'BLOCKED',
    `待 102 合并后复验；线上 related 字段=${result.related.fields || 'n/a'}; counts_to_profile_present=${result.related.countsField ? 'yes' : 'no'}`
  );
  add(
    'LS11-102',
    '借用内容计数 87→0',
    'BLOCKED',
    '待 102 合并后复验；线上无 87 计数口径，需开发给出合并前后计数证据'
  );
  add(
    'LS11-102',
    '首题避开禁用示例且带借用提示',
    'BLOCKED',
    '待 102 合并后复验；需首题样本与借用提示的页面/接口证据'
  );

  observations.push({
    item: '相关词条类型分布（LAW 7/10，同类型≤2 未生效）',
    result: '观测',
    evidence: `HTTP ${result.related.status}; count=${result.related.count}; annotated=${result.related.annotated}; max_same_type=${result.related.maxSameType}; types=${result.related.types || 'n/a'}; 说明=该口径不属于 W1-102 本批验收，仅作现状观测`,
  });

  const consumerBad = result.consumerSamples.reduce((n, x) => n + x.bad, 0);
  const consumerStatusOk = result.consumerSamples.every((x) => x.status === 200);
  observations.push({
    item: '画像隔离：clientType 过滤抽样无串画像（非 102 本批三条验收）',
    result: '观测',
    evidence: result.consumerSamples.map((x) => `${x.tag}:HTTP${x.status}/total=${x.total}/sampled=${x.sampled}/bad=${x.bad}`).join('; ')
      + `; overall=${consumerStatusOk && consumerBad === 0 ? 'no_cross_profile_in_sample' : 'cross_profile_or_error'}`,
  });

  add(
    'LS11-103',
    'W1 工单验收项（任务书未提供口径）',
    'NOT_RUN',
    '任务说明只给出 101/102/104/105/106/107/108，103 无验收口径，未擅自假设'
  );

  const academyList = result.academyDomains || [];
  const scenesMismatch = academyList.filter((x) => x.status !== 200 || x.scenes !== x.expectedScenes);
  const examMismatch = academyList.filter((x) => x.status !== 200 || x.exam !== x.expectedExam);
  const scenesActual = academyList.map((x) => `${x.domain}:${x.scenes ?? 'n/a'}`).join(',');
  const scenesExpected = academyList.map((x) => `${x.domain}:${x.expectedScenes}`).join(',');
  const examActual = academyList.map((x) => `${x.domain}:${x.exam ?? 'n/a'}`).join(',');
  add(
    'LS11-104',
    '5 域卡片 scenes 达到合并后目标（DECOR 19；其余 18）',
    scenesMismatch.length ? 'FAIL' : 'PASS',
    `actual_scenes=${scenesActual || 'n/a'}; expected_scenes=${scenesExpected || 'DECOR:19,SPECIAL:18,TRANSACTION:18,ASSET:18,AFTER:18'}; mismatched=${scenesMismatch.map((x) => `${x.domain}:${x.scenes ?? 'n/a'}≠${x.expectedScenes}`).join(',') || 'none'}; note=基线为未合并状态，当前为合并前值`
  );
  add(
    'LS11-104',
    '5 域卡片 exam_qs 达到合并后目标（均 240）',
    examMismatch.length ? 'FAIL' : 'PASS',
    `actual_exam=${examActual || 'n/a'}; expected_exam=均240; mismatched=${examMismatch.map((x) => `${x.domain}:${x.exam ?? 'n/a'}≠${x.expectedExam}`).join(',') || 'none'}; note=基线为未合并状态，当前为合并前值`
  );

  add('LS11-105', '交互四项（触控/页签/跳转等）', 'NOT_RUN', '需人工或交互脚本；本包只做只读加载回归，105 尚未出包');

  const canonicalMissing = pageProbes
    .filter((p) => !CANONICAL_EXEMPT.has(p.page.path))
    .filter((p) => !p.canonical)
    .map((p) => p.page.path);
  const canonicalPresent = pageProbes.filter((p) => p.canonical).length;
  add(
    'LS11-106',
    '13 页 canonical 存在（/reports/ 按 #449 例外）',
    canonicalMissing.length === 0 ? 'PASS' : 'FAIL',
    `present=${canonicalPresent}/13; missing=${canonicalMissing.join(',') || 'none'}; exempt=/reports/`
  );

  const descMissing = pageProbes.filter((p) => !p.description).map((p) => p.page.path);
  add(
    'LS11-106',
    '13 页 meta description 非空',
    descMissing.length === 0 ? 'PASS' : 'FAIL',
    `present=${13 - descMissing.length}/13; missing=${descMissing.join(',') || 'none'}`
  );

  add(
    'LS11-106',
    '/entry/<不存在id> 页面级真 404',
    result.entryPage404.status === 404 ? 'PASS' : 'FAIL',
    `GET /entry/${MISSING_ID} → HTTP ${result.entryPage404.status}; final=${result.entryPage404.finalUrl}`
  );
  add(
    'LS11-106',
    '/api/entry?id=<不存在id> 接口级 404',
    result.entryApi404.status === 404 ? 'PASS' : 'FAIL',
    `GET /api/entry?id=${MISSING_ID} → HTTP ${result.entryApi404.status}; body=${result.entryApi404.body.replace(/\s+/g, ' ').slice(0, 120)}`
  );

  const exam = pageProbes.find((p) => p.page.path === '/academy/exam/');
  add(
    'LS11-107',
    '考核岗位区性能（TTFB/DCL/Load 观测）',
    'NOT_RUN',
    `无性能阈值且 107 未出包；ttfb=${exam?.nav?.ttfb ?? 'n/a'}ms; dcl=${exam?.nav?.dcl ?? 'n/a'}ms; load=${exam?.nav?.load ?? 'n/a'}ms`
  );

  add('LS11-108', '考试刷新提示', 'NOT_RUN', '需交互验证刷新/离开提示；108 未出包');

  const non200 = pageProbes.filter((p) => p.status !== 200).map((p) => `${p.page.path}:${p.status || 'ERR'}`);
  add(
    'LS11-109',
    '13 页状态码均 200',
    non200.length === 0 ? 'PASS' : 'FAIL',
    `ok=${pageProbes.filter((p) => p.status === 200).length}/13; non200=${non200.join(',') || 'none'}`
  );

  const errPages = pageProbes.filter((p) => p.errors.length > 0);
  const errTotal = pageProbes.reduce((n, p) => n + p.errors.length, 0);
  const errSample = errPages.flatMap((p) => p.errors.map((e) => `${p.page.path}: ${e}`)).slice(0, 4).join(' | ');
  add(
    'LS11-109',
    '13 页 console error 总数=0',
    errTotal === 0 ? 'PASS' : 'FAIL',
    `errors=${errTotal}; pages=${errPages.map((p) => `${p.page.path}:${p.errors.length}`).join(',') || 'none'}; sample=${errSample || 'none'}`
  );

  const ss = result.sitemap.stats;
  const sitemapBad = result.sitemap.results.filter((x) => x.status !== 200);
  add(
    'LS11-109',
    'sitemap 逐条状态码无 4xx/5xx/超时',
    result.sitemap.status === 200 && ss.s4xx === 0 && ss.s5xx === 0 && ss.errors === 0 ? 'PASS' : 'FAIL',
    `sitemap HTTP ${result.sitemap.status}; total=${ss.total}; 200=${ss.ok200}; 3xx=${ss.s3xx}; 4xx=${ss.s4xx}; 5xx=${ss.s5xx}; timeout/err=${ss.errors}; non200=${sitemapBad.slice(0, 8).map((x) => `${x.url}:${x.status || 'ERR'}`).join(' | ') || 'none'}`
  );

  add('LS11-109', '词条口径三处一致（truth/stats/页面）', caliberVerdict, caliberEvidence);

  const historyDelta = truth.total != null && stats.total != null ? stats.total - truth.total : null;
  add(
    'LS11-109',
    '历史差异 6,413 vs 6,427 已显式登记',
    truth.total != null && stats.total != null ? 'PASS' : 'BLOCKED',
    `truth=${truth.total}; api=${stats.total}; delta=${historyDelta}; 两值均保留，未静默取一个`
  );

  add(
    'LS11-109',
    '收口前置：105/107/108 已出包并合并',
    'BLOCKED',
    '任务说明明确 105/107/108 尚未出包；109 不得在缺项时判通过'
  );

  const fails = rows.filter((r) => r.verdict === 'FAIL');
  const blocks = rows.filter((r) => r.verdict === 'BLOCKED' || r.verdict === 'NOT_RUN');
  // 按 W1 任务书：105/107/108 尚未出包，109 收口前置不满足 → 收口结论 BLOCKED。
  const prereqReleased = false;
  let finalVerdict = 'PASS';
  if (!prereqReleased) finalVerdict = 'BLOCKED';
  else if (fails.length) finalVerdict = 'FAIL';
  else if (blocks.length) finalVerdict = 'BLOCKED';
  add(
    'LS11-109',
    'W1 收口结论',
    finalVerdict,
    `前置=105/107/108未出包→BLOCKED; 除本行外 FAIL=${fails.length}; BLOCKED/NOT_RUN=${blocks.length}; 明细见本表；日期=${result.generatedAt}`
  );

  for (const r of rows) r.timestamp = result.generatedAt;
  for (const o of observations) o.timestamp = result.generatedAt;
  return { rows, observations };
}

function csvEscape(v) {
  const s = String(v ?? '');
  return `"${s.replace(/"/g, '""')}"`;
}

async function writeOutputs(result, rows, observations, outDir) {
  const header = ['工单号', '验收项', '判定', '证据字段', '时间戳'];
  const csv = '\uFEFF' + [header, ...rows.map((r) => [r.ticket, r.item, r.verdict, r.evidence, r.timestamp])]
    .map((line) => line.map(csvEscape).join(','))
    .join('\r\n') + '\r\n';
  await writeFile(path.join(outDir, 'acceptance.csv'), csv, 'utf8');

  const obsCsv = '\uFEFF' + [['观测项', '结果', '证据字段', '时间戳'], ...observations.map((o) => [o.item, o.result, o.evidence, o.timestamp])]
    .map((line) => line.map(csvEscape).join(','))
    .join('\r\n') + '\r\n';
  await writeFile(path.join(outDir, 'observations.csv'), obsCsv, 'utf8');

  const pageCsvHeader = ['页面', '路径', '状态码', 'api_event', 'event_requested', 'canonical', 'description', 'console_errors', 'bad_responses', 'truth_rendered', 'ttfb_ms', 'dcl_ms', 'load_ms', 'title'];
  const pageCsv = '\uFEFF' + [pageCsvHeader, ...result.probes.map((p) => [
    p.page.name, p.page.path, p.status || 'ERR', p.eventStatuses.join('/') || 'none', p.eventRequested ?? 0,
    p.canonical || '', p.description ? 'yes' : '',
    p.errors.length, (p.badResponses || []).map((b) => `${b.status}${b.path}`).join('|'), (p.truthValues || []).join('|'),
    p.nav?.ttfb ?? '', p.nav?.dcl ?? '', p.nav?.load ?? '', p.title,
  ])].map((line) => line.map(csvEscape).join(',')).join('\r\n') + '\r\n';
  await writeFile(path.join(outDir, 'page-probes.csv'), pageCsv, 'utf8');

  const sitemapCsv = '\uFEFF' + [['url', 'status', 'final_url', 'ms', 'error'], ...result.sitemap.results.map((x) => [x.url, x.status || 'ERR', x.finalUrl, x.ms, x.error || ''])]
    .map((line) => line.map(csvEscape).join(',')).join('\r\n') + '\r\n';
  await writeFile(path.join(outDir, 'sitemap-status.csv'), sitemapCsv, 'utf8');

  await writeFile(path.join(outDir, 'raw.json'), JSON.stringify({ result, rows }, null, 2), 'utf8');

  const verdictCount = rows.reduce((acc, r) => {
    acc[r.verdict] = (acc[r.verdict] || 0) + 1;
    return acc;
  }, {});
  const { truth, stats, entries, pageTruth } = result;

  const md = [];
  md.push(`# 风声 W1「止血」· LS11-109 收口回归验收表`);
  md.push('');
  md.push(`- 目标：**${result.label}** · \`${result.base}\``);
  md.push(`- 仓库：\`${result.repo.commit || 'n/a'}\` · 分支 \`${result.repo.branch || 'n/a'}\` · Node ${result.repo.node}`);
  md.push(`- 基线状态：**未合并状态**（101/102/104/106 的修复包尚未合并到当前基线；104 按合并后目标判定，因此当前为 FAIL）。`);
  md.push(`- 生成时间：${result.generatedAt}`);
  md.push(`- 判定汇总：PASS ${verdictCount.PASS || 0} · FAIL ${verdictCount.FAIL || 0} · BLOCKED ${verdictCount.BLOCKED || 0} · NOT_RUN ${verdictCount.NOT_RUN || 0}`);
  md.push(`- 运行命令：\`qa/w1-regression/run.sh --target ${result.online ? 'online' : 'local'}\``);
  md.push(`- 只读说明：线上只做页面导航（GET/HEAD）；\`/api/event\` 的 POST 由页面自带 tracker 触发，测试端不构造写请求、不提交表单、不改生产数据。`);
  md.push('');
  md.push(`## 判定口径（写死）`);
  md.push('');
  for (const r of RULES) md.push(`- ${r}`);
  md.push('');
  md.push(`## 词条口径对照（不静默取值）`);
  md.push('');
  md.push(`| 来源 | 值 | HTTP |`);
  md.push(`| :--- | ---: | ---: |`);
  md.push(`| /data/truth.json | ${sameNotation(truth.total)} | ${truth.status} |`);
  md.push(`| /api/knowledge-stats | ${sameNotation(stats.total)} | ${stats.status} |`);
  md.push(`| /api/entries?limit=1 | ${sameNotation(entries.total)} | ${entries.status} |`);
  md.push(`| 首页渲染值（data-truth） | ${sameNotation(pageTruth.total)}（raw=${pageTruth.raw ?? 'n/a'}） | ${result.probes.find((p) => p.page.path === '/')?.status ?? 'ERR'} |`);
  if (truth.total != null && stats.total != null && truth.total !== stats.total) {
    md.push('');
    md.push(`> ⚠️ 历史差异：truth=${truth.total}，接口=${stats.total}，差 ${stats.total - truth.total} 条。按判定口径，LS11-109 口径项记 **BLOCKED**，不取任一值当结论。`);
  }
  md.push('');
  md.push(`## 验收表`);
  md.push('');
  md.push(`| 工单号 | 验收项 | 判定 | 证据字段 | 时间戳 |`);
  md.push(`| :--- | :--- | :---: | :--- | :--- |`);
  for (const r of rows) {
    md.push(`| ${r.ticket} | ${r.item.replace(/\|/g, '\\|')} | **${r.verdict}** | ${r.evidence.replace(/\|/g, '\\|').replace(/\n/g, ' ')} | ${r.timestamp} |`);
  }
  md.push('');
  md.push(`## 观测项（非本批验收）`);
  md.push('');
  md.push(`| 观测项 | 结果 | 证据字段 | 时间戳 |`);
  md.push(`| :--- | :---: | :--- | :--- |`);
  for (const o of observations) {
    md.push(`| ${o.item.replace(/\|/g, '\\|')} | ${o.result} | ${o.evidence.replace(/\|/g, '\\|')} | ${o.timestamp} |`);
  }
  md.push('');
  md.push(`> 观测项不参与 LS11-102 判定，也不计入 PASS/FAIL/BLOCKED/NOT_RUN 汇总。`);
  md.push('');
  md.push(`## 13 页探测明细`);
  md.push('');
  md.push(`| 页面 | 路径 | 状态码 | /api/event | canonical | description | console error | truth 渲染 | TTFB/DCL/Load (ms) |`);
  md.push(`| :--- | :--- | ---: | :--- | :---: | :---: | ---: | ---: | :--- |`);
  for (const p of result.probes) {
    md.push(`| ${p.page.name} | \`${p.page.path}\` | ${p.status || 'ERR'} | ${p.eventStatuses.join('/') || 'none'} | ${p.canonical ? '有' : '无'} | ${p.description ? '有' : '无'} | ${p.errors.length} | ${(p.truthValues || []).join('|') || '—'} | ${p.nav?.ttfb ?? '—'}/${p.nav?.dcl ?? '—'}/${p.nav?.load ?? '—'} |`);
  }
  md.push('');
  md.push(`## sitemap 统计`);
  md.push('');
  md.push(`- sitemap HTTP：${result.sitemap.status}`);
  md.push(`- 条数：${result.sitemap.stats.total} · 200：${result.sitemap.stats.ok200} · 3xx：${result.sitemap.stats.s3xx} · 4xx：${result.sitemap.stats.s4xx} · 5xx：${result.sitemap.stats.s5xx} · 超时/错误：${result.sitemap.stats.errors}`);
  const bad = result.sitemap.results.filter((x) => x.status !== 200);
  md.push(`- 非 200：${bad.length ? bad.map((x) => `\`${x.url}\`(${x.status || 'ERR'})`).join('、') : '无'}`);
  md.push('');
  md.push(`## 仓库闸门输出`);
  md.push('');
  md.push('```text');
  md.push(`$ python3 scripts/check_data_contract.py  → exit ${result.contract.code}`);
  md.push(result.contract.output.trim().split('\n').slice(-8).join('\n'));
  md.push('');
  md.push(`$ node scripts/smoke_test_worker.mjs  → exit ${result.smoke.code}`);
  md.push(result.smoke.output.trim().split('\n').slice(-10).join('\n'));
  md.push('```');
  md.push('');
  md.push(`> 原始数据：\`raw.json\`；逐页：\`page-probes.csv\`；sitemap 逐条：\`sitemap-status.csv\`；观测项：\`observations.csv\`；脚本日志：\`logs/\`。`);
  md.push('');
  await writeFile(path.join(outDir, 'acceptance.md'), md.join('\n'), 'utf8');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`风声 W1 收口回归入口

用法:
  qa/w1-regression/run.sh                      # 本地仿真 + 线上，各跑一次
  qa/w1-regression/run.sh --target local       # 自动起本地 Pages 仿真
  qa/w1-regression/run.sh --target online      # 线上 https://fengsheng.tech
  qa/w1-regression/run.sh --base http://127.0.0.1:7777 --label my-local
  qa/w1-regression/run.sh --target local --local-base http://127.0.0.1:7777
  qa/w1-regression/run.sh --settle 3500          # 加大页面稳定等待（默认 2600ms）

只读: 线上仅 GET/HEAD 导航，/api/event POST 由页面 tracker 自身发出；不提交表单、不写生产。
判定: PASS / FAIL / BLOCKED / NOT_RUN；BLOCKED 与 NOT_RUN 都不算通过。
退出码: 0 全 PASS；1 存在 FAIL；2 无 FAIL 但有 BLOCKED/NOT_RUN；3 运行错误。`);
    return 0;
  }

  const targets = [];
  if (args.base) {
    targets.push({ label: args.label || new URL(args.base).host, base: trimBase(args.base), online: /^https?:/i.test(args.base) && !/127\.0\.0\.1|localhost/.test(args.base) });
  } else if (args.target === 'local') {
    targets.push({ label: args.label || 'local', base: args.localBase ? trimBase(args.localBase) : null, online: false });
  } else if (args.target === 'online') {
    targets.push({ label: args.label || 'online', base: trimBase(args.onlineBase), online: true });
  } else if (args.target === 'both') {
    targets.push({ label: 'local', base: args.localBase ? trimBase(args.localBase) : null, online: false });
    targets.push({ label: 'online', base: trimBase(args.onlineBase), online: true });
  } else {
    throw new Error(`--target 只支持 local|online|both，收到: ${args.target}`);
  }

  await mkdir(OUT_ROOT, { recursive: true });
  const allResults = [];
  let exit = 0;

  for (const t of targets) {
    const outDir = path.join(OUT_ROOT, `${dirStamp()}-${t.label}`);
    const logDir = path.join(outDir, 'logs');
    await mkdir(logDir, { recursive: true });

    let server = null;
    let base = t.base;
    if (!base) {
      console.log(`[${t.label}] 启动本地 Pages 仿真服务 ...`);
      server = await startLocalServer(REPO, logDir);
      base = server.base;
      console.log(`[${t.label}] 本地服务 ${base}`);
    }

    try {
      const result = await collectTarget({ ...t, base, settle: args.settle, outDir });
      if (server) {
        result.localServerLog = path.relative(process.cwd(), server.logPath);
      }
      const { rows, observations } = buildRows(result);
      await writeOutputs(result, rows, observations, outDir);
      allResults.push({ label: t.label, base, outDir, rows });
      const counts = rows.reduce((acc, r) => {
        acc[r.verdict] = (acc[r.verdict] || 0) + 1;
        return acc;
      }, {});
      const finalRow = rows[rows.length - 1];
      console.log(`\n[${t.label}] 完成 → ${path.relative(process.cwd(), outDir)}`);
      console.log(`[${t.label}] 判定: PASS=${counts.PASS || 0} FAIL=${counts.FAIL || 0} BLOCKED=${counts.BLOCKED || 0} NOT_RUN=${counts.NOT_RUN || 0} · 收口=${finalRow.verdict}`);
      if ((counts.FAIL || 0) > 0) exit = Math.max(exit, 1);
      else if ((counts.BLOCKED || 0) + (counts.NOT_RUN || 0) > 0) exit = Math.max(exit, 2);
    } finally {
      if (server) await server.stop();
    }
  }

  console.log('\n产出：');
  for (const r of allResults) {
    console.log(`  ${r.label}: ${path.relative(process.cwd(), r.outDir)}/acceptance.csv · acceptance.md`);
  }
  return exit;
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error('\n[harness error]', e && e.stack || e);
    process.exit(3);
  });
