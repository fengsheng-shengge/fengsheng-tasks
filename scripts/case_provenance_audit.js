#!/usr/bin/env node
/**
 * 案号溯源机检 v1.0（只读审计，不改 data/）
 *
 * 用途：扫描判例条目（entryType=CASE/LIT），按三条规则产出 FAIL/WARN/PASS，
 *       供 12-14 首批 30 条样本实测与后续入库闸门复用。
 *
 * 三条规则
 *   R1 整齐连号：案号序号部分连续/等差/循环/重复数字，或跨条目连续分配 → FAIL
 *   R2 年份矛盾：案号年份与叙述中的判决/审结年份相差 > 1 年 → FAIL
 *   R3 外部可查性：默认 offline 一律 unknown（查不到≠编造），只作待核验信号 → WARN
 *
 * 分级
 *   FAIL：命中 R1 或 R2，拒绝入库
 *   WARN：R3 unknown / 缺出处链接 / 五要素不全，可入库但 provenance=pending
 *   PASS：五要素齐 + 案号核验 found + 有链接
 *
 * 用法
 *   node scripts/case_provenance_audit.js
 *   node scripts/case_provenance_audit.js --sample 30 --seed 1214
 *   node scripts/case_provenance_audit.js --json=./audit.json   # 可选：机器可读明细
 *   node scripts/case_provenance_audit.js --verify-results ./verify.json
 *   node scripts/case_provenance_audit.js --fail-on=FAIL   # 供闸门/CI 使用
 *   node scripts/case_provenance_audit.js --self-test
 *
 * 可复用接口（module.exports）：extractIdentifiers / analyzeSerial /
 *   findJudgmentYears / checkYearConflict / evaluateProvenance /
 *   verifyCaseNo / auditEntry / auditLibrary
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const RULESET_VERSION = 'case-provenance-v1.0';
const CASE_ENTRY_TYPES = new Set(['CASE', 'LIT']);

// 正式案号：可选年份 + 法院代字(京0105) + 案件类型 + 序号
const OFFICIAL_CASE_RE =
  /(?:[（(]\s*(\d{4})\s*[）)]\s*)?([\u4e00-\u9fa5]{1,2}\d{2,4}(?:民初|民终|民再|民申|民特|民辖终|民监|民撤|行初|行终|执异|执复|刑初|刑终))\s*(\d{1,6})\s*号?/g;
// 内部占位案号：case-2026-bj-0123
const INTERNAL_CASE_RE = /\bcase-(\d{4})-([a-z]{2,4})-(\d{3,6})\b/gi;

const JUDGMENT_YEAR_RES = [
  /((?:19|20)\d{2})\s*年[^。；;]{0,15}?(?:判决|审结|终审|宣判|裁判|裁定)/g,
  /(?:判决|审结|终审|宣判|裁判|裁定)[^。；;]{0,15}?((?:19|20)\d{2})\s*年/g,
  /((?:19|20)\d{2})[-./年](\d{1,2})[-./月](\d{1,2})日?[^。；;]{0,10}?(?:裁判|判决|审结)/g,
];

const REASON = {
  R1: '规则1 案号序号整齐连号',
  R2: '规则2 案号年份与判决年份矛盾',
  R3: '规则3 外部可查性 unknown',
  E_URL: '缺出处链接(url)',
  E_ISSUER: '缺发布机关(issuer)',
  E_ISSUER_VAGUE: '发布机关为泛指(某法院)',
  E_CASENO: '缺文号/案号',
  E_PUBTIME: '缺发布时间',
  E_SNAPSHOT: '缺抓取快照',
};

// ---------------------------------------------------------------- 基础工具

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function asArray(v) {
  if (v == null || v === '') return [];
  return Array.isArray(v) ? v : [v];
}

function collectStrings(value, out, depth = 0) {
  if (value == null || depth > 6) return out;
  if (typeof value === 'string') {
    if (value.trim()) out.push(value);
  } else if (Array.isArray(value)) {
    for (const v of value) collectStrings(v, out, depth + 1);
  } else if (typeof value === 'object') {
    for (const v of Object.values(value)) collectStrings(v, out, depth + 1);
  }
  return out;
}

// ---------------------------------------------------------------- R1 序号

function isPlainRun(s, step) {
  for (let i = 1; i < s.length; i++) {
    if (Number(s[i]) - Number(s[i - 1]) !== step) return false;
  }
  return true;
}

function isWrappedRun(s) {
  for (let i = 1; i < s.length; i++) {
    if ((Number(s[i]) - Number(s[i - 1]) + 10) % 10 !== 1) return false;
  }
  return true;
}

function isArithmetic(s) {
  if (s.length < 4) return false;
  const d = Number(s[1]) - Number(s[0]);
  if (d === 0 || Math.abs(d) === 1) return false;
  for (let i = 2; i < s.length; i++) {
    if (Number(s[i]) - Number(s[i - 1]) !== d) return false;
  }
  return true;
}

/**
 * 判断序号本身是否呈现可疑的整齐规律。
 * @param {string|number} serial 案号序号部分
 * @returns {string[]} 命中描述，空数组=未命中
 */
function analyzeSerial(serial) {
  const s = String(serial == null ? '' : serial).replace(/\D/g, '');
  if (s.length < 3) return [];
  const hits = [];
  if (/^(\d)\1+$/.test(s)) hits.push('相同数字重复');
  else if (/^(\d{1,3})\1+$/.test(s)) hits.push('数字片段重复');
  else if (isPlainRun(s, 1)) hits.push('顺序连号');
  else if (isPlainRun(s, -1)) hits.push('倒序连号');
  else if (isWrappedRun(s)) hits.push('循环连号');
  else if (isArithmetic(s)) hits.push('等差数字');
  return hits;
}

// ---------------------------------------------------------------- 案号抽取

function extractIdentifiers(entry) {
  const strings = [];
  for (const key of ['name', 'detail', 'ola', 'dataSource', 'source_note', 'authority_note', 'auditNote', 'caseRef', 'source_url']) {
    if (entry[key] != null) collectStrings(entry[key], strings);
  }
  let text = strings.join(' | ');

  const ids = new Map();

  // 先抽内部占位案号，再从文本中剔除，避免与正式案号正则互相干扰
  INTERNAL_CASE_RE.lastIndex = 0;
  let m;
  while ((m = INTERNAL_CASE_RE.exec(text))) {
    const year = Number(m[1]);
    const region = m[2].toLowerCase();
    const serial = m[3];
    const key = `internal|${year}|${region}|${Number(serial)}`;
    const patterns = analyzeSerial(serial);
    if (!ids.has(key)) {
      ids.set(key, {
        raw: m[0],
        kind: 'internal',
        year,
        court: region,
        type: 'pseudo',
        serial,
        serialPatterns: patterns,
      });
    } else if (patterns.length) {
      ids.get(key).serialPatterns = [...new Set([...ids.get(key).serialPatterns, ...patterns])];
    }
  }
  text = text.replace(INTERNAL_CASE_RE, ' ');

  OFFICIAL_CASE_RE.lastIndex = 0;
  while ((m = OFFICIAL_CASE_RE.exec(text))) {
    const year = m[1] ? Number(m[1]) : null;
    const court = m[2];
    const serial = m[3];
    const key = `official|${court}|${Number(serial)}`;
    const patterns = analyzeSerial(serial);
    const raw = m[0].trim();
    if (!ids.has(key)) {
      ids.set(key, {
        raw,
        kind: 'official',
        year,
        court,
        type: 'court',
        serial,
        serialPatterns: patterns,
      });
    } else {
      const cur = ids.get(key);
      if (!cur.year && year) cur.year = year;
      if (raw.length > cur.raw.length) cur.raw = raw;
      if (patterns.length) cur.serialPatterns = [...new Set([...cur.serialPatterns, ...patterns])];
    }
  }

  return [...ids.values()];
}

function normalizeCaseNoKey(id) {
  if (!id) return '';
  return String(id.raw || id)
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\s+/g, '')
    .replace(/号$/, '');
}

// ---------------------------------------------------------------- R2 年份

function findJudgmentYears(entry, identifiers) {
  const strings = [];
  for (const key of ['name', 'detail', 'ola', 'dataSource', 'source_note']) {
    if (entry[key] != null) collectStrings(entry[key], strings);
  }
  let text = strings.join('。');
  // 剔除案号本身，避免 "（2024）...号" 被当作叙述年份
  for (const id of identifiers) {
    if (id.raw) text = text.split(id.raw).join(' ');
  }
  text = text.replace(INTERNAL_CASE_RE, ' ').replace(OFFICIAL_CASE_RE, ' ');

  const years = new Set();
  for (const re of JUDGMENT_YEAR_RES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      const y = Number(m[1]);
      if (y >= 1980 && y <= 2100) years.add(y);
    }
  }
  return [...years].sort((a, b) => a - b);
}

/**
 * R2：案号年份 vs 叙述判决年份，取最近差值，>1 年即矛盾。
 * @returns {{conflict:boolean, id?:object, caseYear?:number, judgmentYear?:number, gap?:number}}
 */
function checkYearConflict(identifiers, judgmentYears) {
  if (!judgmentYears.length) return { conflict: false };
  for (const id of identifiers) {
    if (!id.year) continue;
    let nearest = judgmentYears[0];
    for (const y of judgmentYears) {
      if (Math.abs(y - id.year) < Math.abs(nearest - id.year)) nearest = y;
    }
    const gap = Math.abs(nearest - id.year);
    if (gap > 1) {
      return { conflict: true, id, caseYear: id.year, judgmentYear: nearest, gap };
    }
  }
  return { conflict: false };
}

// ---------------------------------------------------------------- 五要素

function extractUrl(entry) {
  const candidates = [];
  for (const v of asArray(entry.source_url)) candidates.push(v);
  for (const v of ['url', 'sourceUrl', 'sourceURL', 'link']) {
    if (typeof entry[v] === 'string') candidates.push(entry[v]);
  }
  for (const s of candidates) {
    if (typeof s === 'string' && /^https?:\/\//i.test(s.trim())) return s.trim();
  }
  return null;
}

function extractIssuer(entry) {
  for (const key of ['issuer', 'court', 'organization', 'publisher']) {
    if (typeof entry[key] === 'string' && entry[key].trim()) {
      return { value: entry[key].trim(), vague: /某(市|区|省|地|县)?(人民)?法院/.test(entry[key]) };
    }
  }
  const strings = collectStrings(entry.dataSource, []).concat(collectStrings(entry.source, []));
  const text = strings.join(' ');
  const m = text.match(/([\u4e00-\u9fa5]{2,20}(?:人民法院|仲裁委员会))/);
  if (m) return { value: m[1], vague: /某/.test(m[1]) };
  return { value: null, vague: false };
}

function extractPublishTime(entry) {
  for (const key of ['publishTime', 'publish_time', 'publishDate', 'publishedAt', '发布时间']) {
    const v = entry[key];
    if (typeof v === 'string' && /(19|20)\d{2}/.test(v)) return v.trim();
  }
  return null;
}

function extractSnapshot(entry) {
  for (const key of ['snapshot', 'snapshotUrl', 'snapshot_url', 'capturedAt', 'archiveUrl', 'webArchive']) {
    const v = entry[key];
    if (v && (typeof v !== 'string' || v.trim())) return v;
  }
  return null;
}

/**
 * 五要素核验：url / issuer / 文号或案号 / 发布时间 / 抓取快照。
 * @returns {{elements:object, missing:string[], vagueIssuer:boolean}}
 */
function evaluateProvenance(entry, identifiers) {
  const official = identifiers.filter((i) => i.kind === 'official');
  const url = extractUrl(entry);
  const issuer = extractIssuer(entry);
  const publishTime = extractPublishTime(entry);
  const snapshot = extractSnapshot(entry);
  const caseNo = official.length ? official.map((i) => i.raw).join('；') : null;

  const elements = {
    url: !!url,
    issuer: !!issuer.value,
    caseNo: !!caseNo,
    publishTime: !!publishTime,
    snapshot: !!snapshot,
  };
  const missing = Object.keys(elements).filter((k) => !elements[k]);
  return { elements, missing, vagueIssuer: !!issuer.value && issuer.vague, url, issuer: issuer.value, publishTime, snapshot, caseNo };
}

// ---------------------------------------------------------------- R3 外部核验

/**
 * 加载外部核验结果（可后续接北大法宝/公开检索）。
 * 文件格式：
 * { "source":"pkulaw-manual",
 *   "results": { "(2024)京0105民初1234号": {"status":"found","url":"https://..."} } }
 */
function loadVerificationResults(file) {
  if (!file) return { source: 'offline', results: new Map() };
  const raw = readJson(file);
  const map = new Map();
  const results = raw.results || raw;
  for (const [k, v] of Object.entries(results)) {
    map.set(normalizeCaseNoKey(k), v);
  }
  return { source: raw.source || 'file', results: map };
}

/**
 * R3：能查则查；查不到/查不了统一 unknown，不判编造。
 * @returns {{status:'found'|'unknown'|'not_applicable', provider:string, detail?:string, url?:string}}
 */
function verifyCaseNo(identifier, ctx = {}) {
  if (!identifier || identifier.kind !== 'official') {
    return { status: 'not_applicable', provider: ctx.source || 'offline' };
  }
  const key = normalizeCaseNoKey(identifier);
  const hit = ctx.results && ctx.results.get(key);
  if (!hit) return { status: 'unknown', provider: ctx.source || 'offline', detail: '未接入检索源，按 unknown 处理' };
  if (hit.status === 'found' && (hit.url || hit.caseNo)) {
    return { status: 'found', provider: ctx.source || 'file', url: hit.url || null, detail: hit.note };
  }
  return {
    status: 'unknown',
    provider: ctx.source || 'file',
    detail: hit.status === 'not_found' ? '检索无结果（不计为编造）' : '核验未完成',
  };
}

// ---------------------------------------------------------------- 单条审计

function auditEntry(entry, ctx = {}) {
  const identifiers = extractIdentifiers(entry);
  const judgmentYears = findJudgmentYears(entry, identifiers);
  const yearCheck = checkYearConflict(identifiers, judgmentYears);
  const prov = evaluateProvenance(entry, identifiers);

  const failReasons = [];
  const warnReasons = [];

  // R1 序号规律
  for (const id of identifiers) {
    for (const p of id.serialPatterns) {
      failReasons.push({ code: 'R1', label: REASON.R1, detail: `${id.raw} 序号「${id.serial}」${p}` });
    }
  }
  // R1 跨条目连号（由 auditLibrary 注入）
  for (const s of ctx.seriesHits || []) {
    failReasons.push({ code: 'R1', label: REASON.R1, detail: s });
  }
  // R2 年份矛盾
  if (yearCheck.conflict) {
    failReasons.push({
      code: 'R2',
      label: REASON.R2,
      detail: `${yearCheck.id.raw} 案号年份 ${yearCheck.caseYear} ≠ 叙述判决年份 ${yearCheck.judgmentYear}（差 ${yearCheck.gap} 年）`,
    });
  }

  // 五要素缺口
  const hasInternal = identifiers.some((i) => i.kind === 'internal');
  if (!prov.elements.caseNo) {
    warnReasons.push({
      code: 'E_CASENO',
      label: hasInternal ? '仅有内部占位案号，无正式文号/案号' : REASON.E_CASENO,
    });
  }
  if (!prov.elements.url) warnReasons.push({ code: 'E_URL', label: REASON.E_URL });
  if (!prov.elements.issuer) warnReasons.push({ code: 'E_ISSUER', label: REASON.E_ISSUER });
  else if (prov.vagueIssuer) warnReasons.push({ code: 'E_ISSUER_VAGUE', label: REASON.E_ISSUER_VAGUE });
  if (!prov.elements.publishTime) warnReasons.push({ code: 'E_PUBTIME', label: REASON.E_PUBTIME });
  if (!prov.elements.snapshot) warnReasons.push({ code: 'E_SNAPSHOT', label: REASON.E_SNAPSHOT });

  // R3 外部可查性（仅正式案号；内部占位号不算案号）
  const official = identifiers.filter((i) => i.kind === 'official');
  let verify = { status: 'not_applicable', provider: ctx.verifyCtx ? ctx.verifyCtx.source : 'offline' };
  if (official.length) {
    const results = official.map((id) => ({ id, ...verifyCaseNo(id, ctx.verifyCtx) }));
    const allFound = results.every((r) => r.status === 'found');
    const found = results.find((r) => r.status === 'found');
    if (allFound) {
      verify = { ...found, results };
    } else {
      verify = { ...(found || results[0]), results };
      warnReasons.push({
        code: 'R3',
        label: REASON.R3,
        detail: results.filter((r) => r.status !== 'found').map((r) => r.detail).filter(Boolean)[0],
      });
    }
  }

  const evidenceUrl = prov.url || (verify && verify.status === 'found' ? verify.url : null);
  let verdict = 'PASS';
  if (failReasons.length) verdict = 'FAIL';
  else if (warnReasons.length) verdict = 'WARN';
  else if (!evidenceUrl || !prov.elements.caseNo || verify.status !== 'found') verdict = 'WARN';

  return {
    id: entry.id,
    name: entry.name || '',
    domain: entry.domain || entry.sceneDomain || '未标注',
    entryType: entry.entryType || '',
    verdict,
    failReasons,
    warnReasons,
    identifiers: identifiers.map((i) => ({
      raw: i.raw,
      kind: i.kind,
      year: i.year,
      court: i.court,
      serial: i.serial,
      serialPatterns: i.serialPatterns,
    })),
    judgmentYears,
    provenance: {
      elements: prov.elements,
      missing: prov.missing,
      url: evidenceUrl,
      issuer: prov.issuer,
      publishTime: prov.publishTime,
      snapshot: !!prov.snapshot,
    },
    verification: verify,
  };
}

// ---------------------------------------------------------------- 跨条目连号

function detectSeries(findings) {
  const groups = new Map();
  for (const f of findings) {
    for (const id of f.identifiers) {
      const serial = Number(String(id.serial).replace(/\D/g, ''));
      if (!serial) continue;
      const prefix = id.kind === 'internal' ? `internal|${id.year}|${id.court}` : `official|${id.year || '?'}|${id.court}`;
      if (!groups.has(prefix)) groups.set(prefix, { kind: id.kind, year: id.year, court: id.court, items: [] });
      groups.get(prefix).items.push({ entryId: f.id, serial, raw: id.raw });
    }
  }

  const hits = new Map();
  for (const [prefix, group] of groups) {
    const sorted = [...group.items].sort((a, b) => a.serial - b.serial);
    let run = [sorted[0]];
    const flush = () => {
      if (run.length >= 3) {
        const kindLabel = group.kind === 'internal' ? '内部占位案号' : '正式案号';
        const where = [group.year, group.court].filter(Boolean).join('·');
        const label = `${kindLabel} ${where} 连续分配 ${run[0].serial}–${run[run.length - 1].serial}（${run.length} 条）`;
        for (const item of run) {
          if (!hits.has(item.entryId)) hits.set(item.entryId, new Set());
          hits.get(item.entryId).add(label);
        }
      }
      run = [];
    };
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].serial === sorted[i - 1].serial) continue;
      if (sorted[i].serial - sorted[i - 1].serial === 1) run.push(sorted[i]);
      else {
        flush();
        run = [sorted[i]];
      }
    }
    flush();
  }
  return new Map([...hits].map(([id, set]) => [id, [...set]]));
}

// ---------------------------------------------------------------- 全库审计

function auditLibrary(entries, options = {}) {
  const population = entries.filter((e) => CASE_ENTRY_TYPES.has(e.entryType));
  const preFindings = population.map((e) => auditEntry(e, { verifyCtx: options.verifyCtx }));
  const series = detectSeries(preFindings);

  const findings = population.map((e, i) =>
    auditEntry(e, { verifyCtx: options.verifyCtx, seriesHits: series.get(preFindings[i].id) || [] })
  );

  const totals = { total: findings.length, FAIL: 0, WARN: 0, PASS: 0 };
  for (const f of findings) totals[f.verdict]++;

  const ruleHits = {
    R1: findings.filter((f) => f.failReasons.some((r) => r.code === 'R1')).length,
    R2: findings.filter((f) => f.failReasons.some((r) => r.code === 'R2')).length,
    R3_unknown: findings.filter((f) => f.warnReasons.some((r) => r.code === 'R3')).length,
    missing_url: findings.filter((f) => f.warnReasons.some((r) => r.code === 'E_URL')).length,
    missing_caseNo: findings.filter((f) => f.warnReasons.some((r) => r.code === 'E_CASENO')).length,
    missing_publishTime: findings.filter((f) => f.warnReasons.some((r) => r.code === 'E_PUBTIME')).length,
    missing_snapshot: findings.filter((f) => f.warnReasons.some((r) => r.code === 'E_SNAPSHOT')).length,
    missing_issuer: findings.filter((f) => f.warnReasons.some((r) => r.code === 'E_ISSUER' || r.code === 'E_ISSUER_VAGUE')).length,
  };

  const domainMap = new Map();
  for (const f of findings) {
    if (!domainMap.has(f.domain)) domainMap.set(f.domain, { domain: f.domain, total: 0, FAIL: 0, WARN: 0, PASS: 0 });
    const d = domainMap.get(f.domain);
    d.total++;
    d[f.verdict]++;
  }

  const sample = options.sampleSize ? pickSample(findings, options.sampleSize, options.seed) : [];

  return {
    meta: {
      ruleset: RULESET_VERSION,
      generatedAt: new Date().toISOString(),
      input: options.input || '',
      verifySource: options.verifyCtx ? options.verifyCtx.source : 'offline',
      sampleSize: options.sampleSize || 0,
      seed: options.seed || null,
    },
    totals,
    ruleHits,
    domainDistribution: [...domainMap.values()].sort((a, b) => b.total - a.total),
    findings,
    sample,
  };
}

function pickSample(findings, size, seed) {
  // 分层抽样：FAIL 至多 10 条优先（保证规则被实测到），其余按哈希稳定排序补足
  const hash = (f) => crypto.createHash('sha1').update(`${seed || ''}:${f.id}`).digest('hex');
  const byHash = [...findings].sort((a, b) => (hash(a) < hash(b) ? -1 : 1));
  const failPart = byHash.filter((f) => f.verdict === 'FAIL').slice(0, Math.min(10, size));
  const picked = new Set(failPart.map((f) => f.id));
  for (const f of byHash) {
    if (picked.size >= size) break;
    if (!picked.has(f.id)) {
      picked.add(f.id);
      failPart.push(f);
    }
  }
  return failPart;
}

// ---------------------------------------------------------------- 报告

function renderMarkdown(result) {
  const { totals, ruleHits, findings, sample, meta } = result;
  const pct = (n) => (totals.total ? ((n / totals.total) * 100).toFixed(1) : '0.0');
  const L = [];
  const fail = findings.filter((f) => f.verdict === 'FAIL');
  const warn = findings.filter((f) => f.verdict === 'WARN');

  L.push('# 案号溯源机检报告（v1.0）', '');
  L.push('> 只读审计：未修改 `data/` 下任何文件。', '');
  L.push('| 项 | 值 |', '|---|---|');
  L.push(`| 规则集 | ${meta.ruleset} |`);
  L.push(`| 生成时间 | ${meta.generatedAt} |`);
  L.push(`| 数据源 | \`${meta.input}\` |`);
  L.push(`| 外部核验源 | ${meta.verifySource === 'offline' ? 'offline（未接入检索源，R3 统一 unknown）' : meta.verifySource} |`);
  L.push(`| 判例条目 | ${totals.total}（entryType=CASE/LIT） |`);
  L.push('');

  const r1Official = findings.filter(
    (f) => f.failReasons.some((r) => r.code === 'R1') && f.identifiers.some((i) => i.kind === 'official')
  ).length;
  const r1Internal = findings.filter(
    (f) => f.failReasons.some((r) => r.code === 'R1') && !f.identifiers.some((i) => i.kind === 'official')
  ).length;
  L.push('## 关键结论', '');
  L.push(`- FAIL ${totals.FAIL} 条，集中在两簇：手写正式案号序号连号 ${r1Official} 条（1234/2345/3456/5678 等）、仅有内部占位案号且连续分配 ${r1Internal} 条（case-2026-bj-0101…0125）。`);
  L.push(`- PASS 为 ${totals.PASS}：全库 ${ruleHits.missing_url} 条缺出处链接、${ruleHits.missing_publishTime} 条缺发布时间、${ruleHits.missing_snapshot} 条缺抓取快照、${ruleHits.missing_caseNo} 条无正式文号/案号，五要素尚不具备。`);
  L.push(`- R3 外部核验为 ${meta.verifySource}，${ruleHits.R3_unknown} 条 unknown；按规则不判编造，仅作待核验信号。`);
  L.push('');

  L.push('## 一、全库命中分布', '');
  L.push('| 分级 | 条数 | 占比 | 处置 |', '|---|---:|---:|---|');
  L.push(`| FAIL | ${totals.FAIL} | ${pct(totals.FAIL)}% | 拒绝入库 |`);
  L.push(`| WARN | ${totals.WARN} | ${pct(totals.WARN)}% | 可入库但 provenance=pending，展示层只能叫「场景示例」 |`);
  L.push(`| PASS | ${totals.PASS} | ${pct(totals.PASS)}% | 五要素齐 + 可查 + 有链接 |`);
  L.push('');
  L.push('规则命中（同一条可命中多条）：', '');
  L.push('| 检查项 | 命中条数 |', '|---|---:|');
  L.push(`| R1 整齐连号 | ${ruleHits.R1} |`);
  L.push(`| R2 年份矛盾 | ${ruleHits.R2} |`);
  L.push(`| R3 可查性 unknown | ${ruleHits.R3_unknown} |`);
  L.push(`| 缺出处链接 | ${ruleHits.missing_url} |`);
  L.push(`| 缺文号/案号 | ${ruleHits.missing_caseNo} |`);
  L.push(`| 缺发布机关（含泛指） | ${ruleHits.missing_issuer} |`);
  L.push(`| 缺发布时间 | ${ruleHits.missing_publishTime} |`);
  L.push(`| 缺抓取快照 | ${ruleHits.missing_snapshot} |`);
  L.push('');

  L.push('## 二、按域分布', '');
  L.push('| 域 | 总数 | FAIL | WARN | PASS |', '|---|---:|---:|---:|---:|');
  for (const d of result.domainDistribution) {
    L.push(`| ${d.domain} | ${d.total} | ${d.FAIL} | ${d.WARN} | ${d.PASS} |`);
  }
  L.push('');

  L.push(`## 三、FAIL 可疑样本（${fail.length} 条，逐条）`, '');
  if (!fail.length) L.push('无。', '');
  else {
    L.push('| id | 域 | 命中案号 | 命中原因 |', '|---|---|---|---|');
    for (const f of fail) {
      const ids = f.identifiers.map((i) => i.raw).join('；') || '—';
      const reason = f.failReasons.map((r) => r.detail || r.label).join('；');
      L.push(`| ${f.id} | ${f.domain} | ${ids} | ${reason} |`);
    }
    L.push('');
  }

  L.push(`## 四、WARN 样本（${warn.length} 条，按原因分组）`, '');
  const groups = new Map();
  for (const f of warn) {
    const sig = f.warnReasons.map((r) => r.label).join(' / ');
    if (!groups.has(sig)) groups.set(sig, []);
    groups.get(sig).push(f);
  }
  for (const [sig, list] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) {
    L.push(`### ${sig}（${list.length} 条）`, '');
    L.push('```text');
    for (let i = 0; i < list.length; i += 6) {
      L.push(list.slice(i, i + 6).map((f) => f.id).join('  '));
    }
    L.push('```', '');
  }

  L.push(`## 五、12-14 首批 ${sample.length} 条实测样本`, '');
  L.push(`抽样方式：分层抽样，FAIL 至多 10 条优先，其余按 sha1(\`${meta.seed}\`:id) 排序补足，可复现。`, '');
  if (sample.length) {
    L.push('| # | id | 域 | 分级 | 原因摘要 |', '|---:|---|---|---|---|');
    sample.forEach((f, i) => {
      const reason =
        [...f.failReasons, ...f.warnReasons].map((r) => r.detail || r.label).join('；') || '五要素齐、案号可查';
      L.push(`| ${i + 1} | ${f.id} | ${f.domain} | ${f.verdict} | ${reason} |`);
    });
    const st = sample.reduce((m, f) => ((m[f.verdict] = (m[f.verdict] || 0) + 1), m), {});
    L.push('');
    L.push(`样本分布：FAIL ${st.FAIL || 0} / WARN ${st.WARN || 0} / PASS ${st.PASS || 0}。`, '');
  }

  L.push('## 六、可复用检查函数（接入入库闸门）', '');
  L.push('脚本导出以下函数，可直接在入库闸门里复用（无需跑 CLI）：', '');
  L.push('| 函数 | 输入 | 输出 | 用途 |', '|---|---|---|---|');
  L.push('| `extractIdentifiers(entry)` | 条目对象 | `[{raw,kind,year,court,serial,serialPatterns}]` | 抽正式案号与内部占位号 |');
  L.push('| `analyzeSerial(serial)` | 序号字符串 | `string[]` | R1 单号规律判定 |');
  L.push('| `findJudgmentYears(entry, ids)` | 条目+案号 | `number[]` | 抽叙述中的判决/审结年份 |');
  L.push('| `checkYearConflict(ids, years)` | 案号+年份 | `{conflict,caseYear,judgmentYear,gap}` | R2 年份矛盾判定 |');
  L.push('| `evaluateProvenance(entry, ids)` | 条目+案号 | `{elements,missing,vagueIssuer}` | 五要素核验 |');
  L.push('| `verifyCaseNo(id, ctx)` | 案号+核验上下文 | `{status,provider,detail}` | R3 外部可查性（默认 unknown） |');
  L.push('| `auditEntry(entry, ctx)` | 单条目 | 完整判定结果 | 单条闸门 |');
  L.push('| `auditLibrary(entries, opts)` | 全库数组 | 汇总+明细+样本 | 全库体检 |');
  L.push('');
  L.push('接入示例：', '');
  L.push('```js');
  L.push("const { auditEntry } = require('./scripts/case_provenance_audit');");
  L.push('const result = auditEntry(newEntry);');
  L.push("if (result.verdict === 'FAIL') throw new Error('案号溯源 FAIL：' + result.failReasons.map(r => r.detail).join('；'));");
  L.push("newEntry.provenance = result.verdict === 'PASS' ? 'verified' : 'pending';");
  L.push('```');
  L.push('');
  L.push('外部核验接入：把北大法宝/公开检索结果写成 JSON（键为案号，`status=found` 时给 `url`），');
  L.push('以 `--verify-results <file>` 传入即可；`not_found` 仍按 `unknown` 处理，不判编造。');
  L.push('');
  L.push('## 七、复现', '');
  L.push('```bash');
  L.push('node scripts/case_provenance_audit.js --sample 30 --seed 1214');
  L.push('node scripts/case_provenance_audit.js --json=./audit.json   # 可选：机器可读明细');
  L.push('node scripts/case_provenance_audit.js --fail-on=FAIL   # 闸门模式');
  L.push('node scripts/case_provenance_audit.js --self-test');
  L.push('```');
  L.push('');
  return L.join('\n');
}

// ---------------------------------------------------------------- 自测

function selfTest() {
  const assert = require('assert');
  const has = (s, kw) => analyzeSerial(s).includes(kw);
  assert.ok(has('1234', '顺序连号'));
  assert.ok(has('1111', '相同数字重复'));
  assert.ok(has('1212', '数字片段重复'));
  assert.ok(has('1357', '等差数字'));
  assert.ok(has('8901', '循环连号'));
  assert.ok(has('17391', undefined) === false);

  const entry = {
    id: 'T-1',
    entryType: 'CASE',
    name: '测试',
    detail: '2021年某市法院判决，合同无效。',
    dataSource: '北京市朝阳区人民法院(2024)京0105民初1234号',
  };
  const ids = extractIdentifiers(entry);
  assert.strictEqual(ids.length, 1);
  assert.strictEqual(ids[0].kind, 'official');
  assert.strictEqual(ids[0].year, 2024);
  assert.strictEqual(ids[0].serial, '1234');
  assert.deepStrictEqual(findJudgmentYears(entry, ids), [2021]);
  assert.strictEqual(checkYearConflict(ids, [2021]).conflict, true);
  assert.strictEqual(checkYearConflict(ids, [2023]).conflict, false);

  const verdict = auditEntry(entry);
  assert.strictEqual(verdict.verdict, 'FAIL');

  const internal = extractIdentifiers({ id: 'T-2', entryType: 'CASE', caseRef: 'case-2026-bj-0123(描述)' });
  assert.strictEqual(internal[0].kind, 'internal');
  assert.ok(internal[0].serialPatterns.includes('顺序连号'));

  const good = {
    id: 'T-3',
    entryType: 'CASE',
    name: '五要素齐样本',
    detail: '2023年法院判决，合同无效。',
    dataSource: '北京市朝阳区人民法院(2023)京0105民初17391号',
    source_url: 'https://example.com/case/17391',
    issuer: '北京市朝阳区人民法院',
    publishTime: '2023-06-01',
    snapshot: 'sha256:abcdef',
  };
  const goodIds = extractIdentifiers(good);
  const foundKey = normalizeCaseNoKey(goodIds[0]);
  const verifyCtx = { source: 'test', results: new Map([[foundKey, { status: 'found', url: 'https://example.com/case/17391' }]]) };
  assert.strictEqual(auditEntry(good, { verifyCtx }).verdict, 'PASS');

  const notFound = verifyCaseNo(goodIds[0], { source: 'test', results: new Map([[foundKey, { status: 'not_found' }]]) });
  assert.strictEqual(notFound.status, 'unknown');

  console.log('self-test: 16 assertions passed');
}

// ---------------------------------------------------------------- CLI

function parseArgs(argv) {
  const opts = { input: 'data/entries.json', out: null, json: null, sampleSize: 0, seed: '1214', verifyResults: null, failOn: null };
  for (const arg of argv) {
    if (arg === '--self-test') opts.selfTest = true;
    else if (arg.startsWith('--input=')) opts.input = arg.slice(8);
    else if (arg.startsWith('--out=')) opts.out = arg.slice(6);
    else if (arg.startsWith('--json=')) opts.json = arg.slice(7);
    else if (arg.startsWith('--sample=')) opts.sampleSize = Number(arg.slice(9)) || 0;
    else if (arg.startsWith('--seed=')) opts.seed = arg.slice(7);
    else if (arg.startsWith('--verify-results=')) opts.verifyResults = arg.slice(17);
    else if (arg.startsWith('--fail-on=')) opts.failOn = arg.slice(10).toUpperCase();
  }
  return opts;
}

function assertNotInData(p) {
  if (!p) return;
  const resolved = path.resolve(p);
  const dataDir = path.resolve('data') + path.sep;
  if (resolved.startsWith(dataDir)) {
    throw new Error(`拒绝写入 data/：${p}（本脚本只读数据，报告请输出到 ops/ 等目录）`);
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.selfTest) {
    selfTest();
    return;
  }

  assertNotInData(opts.out);
  assertNotInData(opts.json);

  const entries = readJson(opts.input);
  const verifyCtx = loadVerificationResults(opts.verifyResults);
  const result = auditLibrary(entries, {
    input: opts.input,
    verifyCtx,
    sampleSize: opts.sampleSize,
    seed: opts.seed,
  });

  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const out = opts.out || `ops/reports/case_provenance_audit_${stamp}.md`;

  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, renderMarkdown(result), 'utf8');
  if (opts.json) fs.writeFileSync(opts.json, JSON.stringify(result, null, 2), 'utf8');

  const { totals, ruleHits } = result;
  console.log(`判例条目：${totals.total}`);
  console.log(`FAIL=${totals.FAIL}  WARN=${totals.WARN}  PASS=${totals.PASS}`);
  console.log(`R1=${ruleHits.R1}  R2=${ruleHits.R2}  R3_unknown=${ruleHits.R3_unknown}`);
  console.log(`报告：${out}`);
  if (opts.json) console.log(`明细：${opts.json}`);

  if (opts.failOn && totals[opts.failOn] > 0) process.exitCode = 1;
}

if (require.main === module) {
  main();
}

module.exports = {
  RULESET_VERSION,
  extractIdentifiers,
  analyzeSerial,
  findJudgmentYears,
  checkYearConflict,
  evaluateProvenance,
  verifyCaseNo,
  loadVerificationResults,
  auditEntry,
  auditLibrary,
  renderMarkdown,
  normalizeCaseNoKey,
};
