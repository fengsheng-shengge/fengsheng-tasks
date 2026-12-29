#!/usr/bin/env node
/**
 * /api/event 503 告警（无状态版 · 单次运行内完成判定）
 * ------------------------------------------------------------
 * 为什么是无状态：旧版靠「跨运行的连续轮次」计数，状态文件落在 ops/alert-state/ 且被
 * .gitignore 忽略，单轮永远从 0 起、到不了第 2 轮 —— 实际永远不会告警。
 * 现在一次运行内跑 R 轮（默认 3），当轮即出结论，不依赖任何持久化。
 *
 * 判据（「连续两轮」定义：**同一个页面在相邻两轮都被判为 busy**）：
 *   · busy = HTTP 503 / 其它 5xx / 响应体含 D1_ERROR、daily row read limit、exceeded D1
 *   · 任一页面 maxConsecutiveBusy >= 2            → 触发 503 告警
 *   · 或 busy 占比 >= 50% 且 busy 页面数 >= 2     → 触发 503 告警（全站性故障兜底）
 *   · 429 单独计数，**不触发 503 告警**；网络错误单独计数，也不触发 503 告警
 *   · Retry-After 只作为信息展示，**不再作为失败判据**
 *
 * 事实基线（据执行会话回报，未独立复核；不作为判据，只写在正文里供定位）：
 *   migration/010（events 去重唯一索引）于 2026-12-17 01:42Z 在生产 D1 执行
 *   （d1-migrate.yml run 49952753663 success、migration_file=010_add_events_dedupe_unique_index.sql、
 *   bookmark 00001e0b-…、rows_read 90699 / rows_written 139；执行后 4 次同 payload 实测
 *   stored:1/duplicates:0 → 后三次 stored:0/duplicates:1，索引清单已出现 idx_events_dedupe）。
 *   即「客户端重试 × 无唯一约束」的重复写入根因已消除，当前重复只可能来自 CUTOFF 窗口内的旧数据。
 *   因此本脚本的判据只看响应，不依赖 migration 执行状态。
 *
 * 推送身份：飞书自定义机器人（bot）webhook，不用任何个人身份。
 *   地址取 FEISHU_ALERT_WEBHOOK（或兼容的 FS_ALERT_WEBHOOK），格式为飞书群自定义机器人
 *   完整 URL：https://open.feishu.cn/open-apis/bot/v2/hook/<token>
 *   配置位置：repo Settings → Secrets and variables → Actions → Repository secrets。
 *   缺失时优雅降级：stdout 只输出一行 `SKIP: no webhook`，退出码 0——
 *   workflow 不红、不每轮刷配置错误，也不把「没配置 secret」误报成「服务正常」。
 *   --mock 演练在无 secret 时同样可跑（同样输出该行、退出码 0）。
 *
 * 写放大控制：探测事件 uid 固定、ts 取「当前小时起点」、type=health_probe，
 *   migration/010 的唯一索引已生效，同页同小时的重复探测会被忽略（duplicates），
 *   health_probe 不计入 pageview；每页每小时最多 1 行真实写入。
 *
 * 用法：
 *   node scripts/alert_event_503.mjs [--base URL] [--rounds 3] [--interval 15000]
 *        [--timeout 10000] [--pages a,b] [--dry-run]
 *        [--mock ok|alert|flaky|mixed429] [--expect alert|no-alert]
 * 退出码（2026-12-17 最终口径）：
 *   0 = 判定为 NO_ALERT，或未配置 webhook（stdout 仅一行 `SKIP: no webhook`）；
 *   1 = 内部异常、推送失败或 --expect 不符；
 *   2 = 判定为 ALERT（已推送，或 --dry-run 未推送）。
 */

const DEFAULT_PAGES = [
  '/',
  '/workspace/',
  '/knowledge/',
  '/knowledge/atlas/',
  '/knowledge/quiz/',
  '/academy/',
  '/academy/practice/',
  '/academy/exam/',
  '/academy/profile/',
  '/home-design/',
  '/dictionary/',
  '/standard/',
  '/mentor/',
  '/wotu/',
  '/care-test/',
];

const D1_ERROR_RE = /D1_ERROR|daily row read limit|exceeded D1|no such table/i;
const MOCK_MODES = new Set(['ok', 'alert', 'flaky', 'mixed429']);

function parseArgs(argv) {
  const out = {
    base: 'https://fengsheng.tech',
    rounds: 3,
    interval: 15000,
    timeout: 10000,
    dryRun: false,
    mock: '',
    expect: '',
    pages: DEFAULT_PAGES.slice(),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--base') out.base = argv[++i];
    else if (a === '--rounds') out.rounds = Number(argv[++i]) || out.rounds;
    else if (a === '--interval') out.interval = Number(argv[++i]) || 0;
    else if (a === '--timeout') out.timeout = Number(argv[++i]) || out.timeout;
    else if (a === '--pages') out.pages = String(argv[++i] || '').split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--mock') out.mock = String(argv[++i] || '');
    else if (a === '--expect') out.expect = String(argv[++i] || '');
  }
  out.base = out.base.replace(/\/+$/, '');
  out.rounds = Math.max(2, Math.min(out.rounds, 6));
  if (out.mock && !MOCK_MODES.has(out.mock)) {
    throw new Error(`--mock 只支持 ${[...MOCK_MODES].join(' / ')}`);
  }
  if (out.expect && out.expect !== 'alert' && out.expect !== 'no-alert') {
    throw new Error('--expect 只支持 alert / no-alert');
  }
  return out;
}

function productSlug(page) {
  const slug = page.replace(/^\//, '').replace(/\/+$/, '').replace(/\//g, '-');
  return (slug || 'home').replace(/[^A-Za-z0-9_.%-]/g, '-').slice(0, 64);
}

function isoCst(d) {
  const t = new Date(d.getTime() + 8 * 3600_000);
  return t.toISOString().replace('T', ' ').slice(0, 19) + ' +08';
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function probe(base, page, timeoutMs) {
  const hourBucket = Math.floor(Date.now() / 3600_000) * 3600_000;
  const payload = [{
    type: 'health_probe',
    uid: 'probe-w1101',
    page,
    url: base + page,
    product: productSlug(page),
    ts: hourBucket,
    data: { probe: 'w1-101', bucket: new Date(hourBucket).toISOString() },
  }];
  const startedAt = Date.now();
  try {
    const res = await fetch(`${base}/api/event`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': base,
        'User-Agent': 'fengsheng-alert/2.0 (+ops; bot)',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text().catch(() => '');
    return {
      page,
      status: res.status,
      retryAfter: res.headers.get('retry-after') || '',
      body: text.slice(0, 300),
      d1Error: D1_ERROR_RE.test(text),
      ms: Date.now() - startedAt,
    };
  } catch (e) {
    return {
      page,
      status: 0,
      retryAfter: '',
      body: String((e && e.message) || e).slice(0, 300),
      d1Error: false,
      networkError: true,
      ms: Date.now() - startedAt,
    };
  }
}

// 分类：ok / busy（503 类，触发 503 告警）/ rate_limited（429，单独计数）/ network（单独计数）
function classify(r) {
  if (r.networkError) return 'network';
  if (r.status === 429) return 'rate_limited';
  if (r.d1Error) return 'busy';
  if (r.status >= 500) return 'busy';
  return 'ok';
}

function mockProbe(mode, round, page) {
  const mk = (status, extra) => Object.assign({ page, status, retryAfter: '', body: '', d1Error: false, ms: 5 }, extra || {});
  if (mode === 'ok') return mk(200, { body: '{"ok":true,"stored":0,"duplicates":1}' });
  if (mode === 'alert') {
    // 前两轮 busy（同一页面连续两轮），第三轮恢复 → 仍应告警
    return round <= 2
      ? mk(503, { retryAfter: '30', body: '{"ok":false,"code":"UPSTREAM_BUSY"}', d1Error: false })
      : mk(200, { body: '{"ok":true}' });
  }
  if (mode === 'flaky') {
    // 只有第一轮 busy，第二轮起恢复 → 不构成「连续两轮」，不应告警
    return round === 1
      ? mk(503, { retryAfter: '30', body: '{"ok":false,"code":"UPSTREAM_BUSY"}' })
      : mk(200, { body: '{"ok":true}' });
  }
  // mixed429：全部 429 → 只计数，不触发 503 告警
  return mk(429, { retryAfter: '60', body: '{"error":"请求过于频繁，请稍后再试"}' });
}

function summarize(roundsResults, pages) {
  const cat = { ok: 0, busy: 0, rate_limited: 0, network: 0 };
  const codes = {};
  const perPage = new Map();
  pages.forEach(p => perPage.set(p, []));
  roundsResults.forEach(roundResults => {
    roundResults.forEach(r => {
      const c = classify(r);
      cat[c] += 1;
      codes[r.status] = (codes[r.status] || 0) + 1;
      if (!perPage.has(r.page)) perPage.set(r.page, []);
      perPage.get(r.page).push(c);
    });
  });
  let maxConsecutiveBusy = 0;
  let busyPages = 0;
  for (const seq of perPage.values()) {
    let run = 0;
    let localMax = 0;
    for (const c of seq) {
      if (c === 'busy') { run += 1; localMax = Math.max(localMax, run); } else { run = 0; }
    }
    if (localMax > 0) busyPages += 1;
    maxConsecutiveBusy = Math.max(maxConsecutiveBusy, localMax);
  }
  const totalProbes = cat.ok + cat.busy + cat.rate_limited + cat.network;
  const busyRatio = totalProbes ? cat.busy / totalProbes : 0;
  const alert = maxConsecutiveBusy >= 2 || (busyRatio >= 0.5 && busyPages >= 2);
  return { cat, codes, maxConsecutiveBusy, busyPages, busyRatio, totalProbes, alert };
}

function buildMessage(ctx) {
  const { summary, roundsResults, rounds, pagesCount, windowFrom, windowTo, base, intervalSec } = ctx;
  const failedPages = [];
  roundsResults.forEach(rr => rr.forEach(r => {
    if (classify(r) === 'busy' && !failedPages.includes(r.page)) failedPages.push(r.page);
  }));
  const codes = Object.keys(summary.codes).sort().map(c => `${c}×${summary.codes[c]}`).join(' / ');
  const lines = [];
  lines.push(`🔴 /api/event 503 告警（连续 ${summary.maxConsecutiveBusy} 轮）`);
  lines.push(`站点：${base}`);
  lines.push(`时间窗：${isoCst(windowFrom)} ~ ${isoCst(windowTo)}（${rounds} 轮 × ${pagesCount} 页，轮间隔 ${intervalSec}s）`);
  lines.push(`分类计数：busy(503/5xx/D1_ERROR) ${summary.cat.busy} / 429 ${summary.cat.rate_limited} / 网络错误 ${summary.cat.network} / 正常 ${summary.cat.ok}`);
  lines.push(`状态码分布：${codes}`);
  lines.push(`连续两轮以上失败的页面：${summary.maxConsecutiveBusy >= 2 ? failedPages.length : 0} 个；busy 占比 ${(summary.busyRatio * 100).toFixed(1)}%`);
  lines.push('');
  failedPages.slice(0, 15).forEach(p => { lines.push(`· ${p}`); });
  lines.push('');
  lines.push('基线（据执行会话回报，未独立复核）：010 去重索引于 2026-12-17 01:42Z 执行（run 49952753663），重复只可能来自窗口内旧数据。');
  lines.push('判据：同一页面相邻两轮 busy，或 busy 占比 ≥50% 且覆盖 ≥2 页；429/网络错误单独计数，不触发 503 告警。');
  lines.push('处置：先看响应体是否含 D1_ERROR（额度耗尽 → 查 /api/stats* 读放大），再决定是否降级统计接口。');
  lines.push('来源：scripts/alert_event_503.mjs（bot webhook，无状态单次判定）');
  return lines.join('\n');
}

async function push(webhook, text) {
  const res = await fetch(webhook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ msg_type: 'text', content: { text } }),
    signal: AbortSignal.timeout(10000),
  });
  const body = await res.text().catch(() => '');
  return { ok: res.ok, status: res.status, body: body.slice(0, 200) };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const webhook = process.env.FEISHU_ALERT_WEBHOOK || process.env.FS_ALERT_WEBHOOK || '';
  // 2026-12-17 最终口径：未配置 webhook 时 stdout 只许一行 `SKIP: no webhook`，退出码 0。
  //   因此这里在探测之前直接短路——不打印轮次/分布/DECISION，也不打任何额外说明。
  //   dry-run 例外：它不依赖 webhook，仍走完整判定以便看正文。
  if (!webhook && !args.dryRun) {
    console.log('SKIP: no webhook');
    return 0;
  }
  const windowFrom = new Date();
  const roundsResults = [];

  if (args.mock) {
    for (let round = 1; round <= args.rounds; round += 1) {
      roundsResults.push(args.pages.map(p => mockProbe(args.mock, round, p)));
    }
  } else {
    for (let round = 1; round <= args.rounds; round += 1) {
      if (round > 1 && args.interval > 0) await sleep(args.interval);
      const results = [];
      for (const page of args.pages) results.push(await probe(args.base, page, args.timeout));
      roundsResults.push(results);
      console.log(`[alert] 第 ${round}/${args.rounds} 轮：` + results.map(r => `${r.page}=${classify(r)}`).join(' '));
    }
  }
  const windowTo = new Date();
  const summary = summarize(roundsResults, args.pages);
  const mode = args.mock ? `mock=${args.mock}` : 'live';

  console.log(`[alert] ${mode} ${args.rounds} 轮 × ${args.pages.length} 页 = ${summary.totalProbes} 次探测`);
  console.log(`[alert] busy=${summary.cat.busy} 429=${summary.cat.rate_limited} network=${summary.cat.network} ok=${summary.cat.ok}；最大连续 busy=${summary.maxConsecutiveBusy}；busy 占比=${(summary.busyRatio * 100).toFixed(1)}%`);
  console.log(`[alert] DECISION: ${summary.alert ? 'ALERT' : 'NO_ALERT'}`);

  const expected = args.expect === 'alert' ? true : (args.expect === 'no-alert' ? false : null);
  if (expected !== null && expected !== summary.alert) {
    console.error(`[alert] --expect=${args.expect} 与实际判定不一致`);
    return 1;
  }
  if (!summary.alert) return 0;

  const message = buildMessage({ summary, roundsResults, rounds: args.rounds, pagesCount: args.pages.length, windowFrom, windowTo, base: args.base, intervalSec: Math.round(args.interval / 1000) });
  if (args.dryRun) {
    console.log('[alert] --dry-run，告警正文如下（未推送）:\n');
    console.log(message);
    return 2;
  }
  if (!webhook) {
    // 兜底分支（正常已在 main 入口短路）：同样只留一行 SKIP、退出码 0。
    console.log('SKIP: no webhook');
    return 0;
  }
  const sent = await push(webhook, message);
  if (!sent.ok) {
    console.error(`[alert] 推送失败 HTTP ${sent.status}: ${sent.body}`);
    return 1;
  }
  console.log('[alert] 已以 bot 身份推送告警');
  // 2026-12-17 最终口径：命中判据且推送成功 → 退出码 2（与 dry-run 同码：代表「有告警」）。
  return 2;
}

main().then(code => process.exit(code)).catch(err => {
  console.error('[alert] 脚本异常:', (err && err.stack) || err);
  process.exit(1);
});
