// 验证 BK-DIM2 内容支持包是否符合 v1.4.2 口径 + 稳定版硬约束。
// 用法：node scripts/verify_bk_dim2_content.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ds = JSON.parse(fs.readFileSync(path.join(root, 'data/academy-v1.4.2.json'), 'utf8'));
const cp = path.join(root, 'docs/academy-content/20261220-BK-DIM2-demand-insight-v1.1.content.json');
const c = JSON.parse(fs.readFileSync(cp, 'utf8'));
const errs = []; const ok = (cond, msg) => { if (!cond) errs.push(msg); };

const bk = ds.positions.find(p => p.code === 'BK');
const s1 = bk.stages.find(s => s.id === 'S1');
const compIds = new Set(bk.stages.flatMap(s => s.competencies || []).map(x => x.id));
const litIds = new Set(bk.stages.flatMap(s => s.literacy || []).map(x => x.id));
const types = new Set(ds.assessmentTypes.map(x => x.code));

ok(c.packId === 'PK-BK-DIM2', 'packId');
ok(c.packName === 'DIM-2 需求洞察·学习包', 'packName');
ok(c.dimensionCode === 'DIM-2' && c.positionCode === 'BK' && c.domainCode === 'TRANSACTION', 'scope');
ok(Array.isArray(c.courseIds) && c.courseIds.length === 2 && c.courseIds.includes('BK-01') && c.courseIds.includes('BK-02'), 'courseIds');
ok(JSON.stringify([...c.competencyIds].sort()) === JSON.stringify(['BK-S1-1','BK-S1-2','BK-S1-3']), 'competencyIds');
ok(c.competencyIds.every(x => compIds.has(x)), 'unknown competency');
ok(c.literacyIds && c.literacyIds.length === 3 && c.literacyIds.every(x => litIds.has(x)), 'literacyIds');
ok(c.duration.lessons === 24 && c.duration.quiz === 10 && c.duration.total === 34, 'duration');
ok(c.duration.lessons === c.duration.total - c.duration.quiz, 'duration sums');

ok(c.objectives.length === 3, 'objective count != 3');
ok(new Set(c.objectives.map(o => o.competencyId)).size === 3, 'one objective per competency');
ok(c.objectives.every(o => o.id && o.text && o.competencyId), 'objective fields');

ok(c.microLessons.length === 3 && c.microLessons.every(m => m.minutes === 8), 'microLessons');
ok(c.microLessons.reduce((n,m) => n + m.minutes, 0) === c.duration.lessons, 'lesson minutes sum');

ok(c.items.length === 10, '10 items required');
for (const it of c.items) {
  ok(it.id && it.prompt && it.assessmentType, 'item fields ' + it.id);
  ok(types.has(it.assessmentType), 'assessmentType unknown: ' + it.id + ' ' + it.assessmentType);
  ok(it.competencyId && compIds.has(it.competencyId), 'competencyId: ' + it.id);
  ok(Array.isArray(it.options) && it.options.length >= 2, 'options: ' + it.id);
  ok(Number.isInteger(it.answer) && it.answer >= 0 && it.answer < it.options.length, 'answer index: ' + it.id);
  ok(it.feedback && it.source, 'feedback/source: ' + it.id);
}
ok(new Set(c.items.map(x => x.id)).size === c.items.length, 'duplicate item ids');
for (const gid of ['G1','G2','G3']) ok(c.items.some(x => x.objectiveId === gid), 'no item for ' + gid);

ok(c.literacyGate.length === 3, '3 literacy gates');
ok(new Set(c.literacyGate.map(g => g.literacyId)).size === 3, 'gates must cover 3 unique literacy ids');
for (const g of c.literacyGate) {
  ok(litIds.has(g.literacyId), 'literacyId unknown: ' + g.id);
  ok(types.has(g.assessmentType), 'gate type: ' + g.id);
  ok(g.feedback && g.source, 'gate feedback/source');
}

const tiers = c.scoring.tiers;
ok(tiers.reduce((n,t) => n + t.full, 0) === 100, 'scoring full != 100');
ok(tiers.reduce((n,t) => n + t.mid, 0) === 60, 'scoring mid != 60');
ok(tiers.every(t => t.mid === Math.round(t.full * 0.6)), 'scoring 60% rounding');
ok(tiers.every(t => t.goal && c.objectives.some(o => o.id === t.goal)), 'tier goal refs');
ok(c.scoring.passSuggested === 80, 'pass line');

const txt = JSON.stringify(c);
for (const w of ['权重','内容量','权重占比','重要度排序','赋能','抓手','闭环','生态','壁垒','助力']) {
  if (txt.includes(w)) errs.push('forbidden term: ' + w);
}

console.log('BK-DIM2 content JSON checks: ' + (errs.length ? 'FAIL' : 'PASS') + ' (' + c.items.length + ' items, ' + c.literacyGate.length + ' gates, ' + c.objectives.length + ' objectives)');
if (errs.length) { console.error(errs.join('\n')); process.exit(1); }
