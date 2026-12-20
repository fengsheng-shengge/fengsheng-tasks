// 验证 BK-DIM4-S3 带看内容 JSON（草稿，待小包子评审）。用法：node scripts/verify_bk_dim4_s3_content.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const ds=JSON.parse(fs.readFileSync(path.join(root,'data/academy-v1.4.2.json'),'utf8'));
const c=JSON.parse(fs.readFileSync(path.join(root,'docs/academy-content/20261220-BK-DIM4-S3-viewing-v0.1.content.json'),'utf8'));
const errs=[]; const ok=(x,m)=>{if(!x)errs.push(m)};
const bk=ds.positions.find(p=>p.code==='BK');
const comp=new Set(bk.stages.flatMap(s=>s.competencies||[]).map(x=>x.id));
const lit=new Set(bk.stages.flatMap(s=>s.literacy||[]).map(x=>x.id));
const types=new Set(ds.assessmentTypes.map(x=>x.code));
ok(c.packId==='PK-BK-DIM4-S3','packId');
ok(JSON.stringify(c.competencyIds)===JSON.stringify(['BK-S3-1','BK-S3-2']),'competencyIds');
ok(c.literacyIds.length===3 && c.literacyIds.every(x=>lit.has(x)),'literacyIds');
ok(c.objectives.length===2 && c.objectives.every(o=>comp.has(o.competencyId)),'objectives');
ok(c.duration.lessons===24 && c.duration.quiz===10 && c.duration.total===34,'duration');
ok(c.microLessons.length===3 && c.microLessons.every(x=>x.minutes===8),'microLessons');
ok(c.items.length===10,'10 items');
for(const it of c.items){ ok(types.has(it.assessmentType),'type '+it.id); ok(comp.has(it.competencyId),'comp '+it.id); ok(Number.isInteger(it.answer)&&it.answer>=0&&it.answer<it.options.length,'answer '+it.id); ok(it.feedback&&it.source,'fb/source '+it.id); }
ok(c.literacyGate.length===3 && new Set(c.literacyGate.map(x=>x.literacyId)).size===3,'gates');
for(const g of c.literacyGate) ok(lit.has(g.literacyId)&&types.has(g.assessmentType),'gate '+g.id);
const t=c.scoring.tiers; ok(t.reduce((a,x)=>a+x.full,0)===100,'full sum'); ok(t.reduce((a,x)=>a+x.mid,0)===60,'mid sum'); ok(t.every(x=>x.mid===Math.round(x.full*0.6)),'60%');
const tx=JSON.stringify(c); for(const w of ['权重','内容量','权重占比','重要度排序','赋能','抓手','闭环','生态','壁垒','助力']) if(tx.includes(w)) errs.push('banned '+w);
console.log('BK-DIM4-S3 content JSON: '+(errs.length?'FAIL':'PASS')+' ('+c.items.length+' items, '+c.literacyGate.length+' gates, '+c.objectives.length+' objectives)');
if(errs.length){console.error(errs.join('\n'));process.exit(1);}
