#!/usr/bin/env node
/**
 * 课时预估计算脚本（唯一口径）
 * 只读：academy/core-courses/learn/index.html · COURSES
 * 产物：course-duration.json
 *
 * ===== 配置（公式注释）=====
 * 预估分钟 = ceil(正文字数 / CHARS_PER_MIN)
 *          + 章节数 × MIN_PER_CHAPTER
 *          + 外链数 × MIN_PER_EXT
 *
 * 正文字数 = Σ(章节 title + summary + points + ext.title + ext.why)
 * CHARS_PER_MIN=400：中文技术阅读保守速度
 * MIN_PER_CHAPTER=1：每章勾选完成/思考要点
 * MIN_PER_EXT=3：每条站外延伸资源的最小观看/阅读时间
 * LABEL='预估'：对外只能标“预估”，不得标“实际课时”
 */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const CONFIG = Object.freeze({
  CHARS_PER_MIN: 400,
  MIN_PER_CHAPTER: 1,
  MIN_PER_EXT: 3,
  LABEL: '预估',
});

const here = path.dirname(new URL(import.meta.url).pathname);
const source = path.resolve(here, '../../academy/core-courses/learn/index.html');
const html = fs.readFileSync(source, 'utf8');
const match = html.match(/var COURSES = (\{[\s\S]*?\n\});/);
if (!match) throw new Error('COURSES not found: ' + source);
const COURSES = vm.runInNewContext('(' + match[1] + ')');

let totals = { courses: 0, chapters: 0, chars: 0, points: 0, ext_links: 0 };
const courses = [];
for (const [id, c] of Object.entries(COURSES)) {
  let chars = 0, points = 0, ext = 0;
  for (const ch of c.chapters) {
    chars += (ch.title || '').length + (ch.summary || '').length;
    for (const p of (ch.points || [])) chars += p.length;
    points += (ch.points || []).length;
    for (const e of (ch.ext || [])) {
      ext += 1;
      chars += (e.title || '').length + (e.why || '').length;
    }
  }
  const chapters = c.chapters.length;
  const estimated_min = Math.ceil(chars / CONFIG.CHARS_PER_MIN)
    + chapters * CONFIG.MIN_PER_CHAPTER
    + ext * CONFIG.MIN_PER_EXT;
  courses.push({
    id: Number(id), dim: c.dim, name: c.name,
    chapters, points, ext_links: ext, chars,
    estimated_min, label: CONFIG.LABEL,
    basis: `ceil(${chars}/${CONFIG.CHARS_PER_MIN}) + ${chapters}×${CONFIG.MIN_PER_CHAPTER} + ${ext}×${CONFIG.MIN_PER_EXT} = ${estimated_min}`,
  });
  totals.courses += 1; totals.chapters += chapters; totals.chars += chars;
  totals.points += points; totals.ext_links += ext;
}
const out = {
  generated_at: new Date().toISOString().slice(0, 10),
  label: CONFIG.LABEL,
  config: CONFIG,
  formula: 'ceil(chars/CHARS_PER_MIN) + chapters*MIN_PER_CHAPTER + ext_links*MIN_PER_EXT',
  source: 'academy/core-courses/learn/index.html · COURSES',
  totals,
  courses,
};
const target = path.join(here, 'course-duration.json');
fs.writeFileSync(target, JSON.stringify(out, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ target, totals }, null, 2));
