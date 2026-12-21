// 验证两块 BK-DIM2 P0 补充 JSON：diagnostic（测）与 practice-extension（练轮次）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const ds=JSON.parse(fs.readFileSync(path.join(root,'data/academy-v1.4.2.json'),'utf8'));
const dir=path.join(root,'docs/academy-content/');
const d=JSON.parse(fs.readFileSync(dir+'20261220-BK-DIM2-demand-insight-v1.1.diagnostic.json','utf8'));
const p=JSON.parse(fs.readFileSync(dir+'20261220-BK-DIM2-demand-insight-v1.1.practice-extension.json','utf8'));
const errs=[]; const ok=(x,m)=>{if(!x)errs.push(m)};
const bk=ds.positions.find(x=>x.code==='BK');
const comps=new Set(bk.stages.flatMap(s=>(s.competencies||[]).map(x=>x.id)));
const types=new Set(ds.assessmentTypes.map(x=>x.code));
ok(d.questions.length===5,'diag 5 questions');
for(const q of d.questions){ ok(types.has(q.assessmentType),'diag type '+q.id); ok(comps.has(q.competencyId),'diag comp '+q.id); ok(Array.isArray(q.options)&&q.answer>=0&&q.answer<q.options.length,'diag answer '+q.id); ok(q.feedback&&q.source,'diag fb '+q.id); }
ok(new Set(d.questions.map(q=>q.objectiveId)).size===3,'diag covers G1-G3');
ok(p.main.rounds.length===4,'practice 4 rounds');
ok(p.main.hiddenInfo.length===5,'practice hidden info 5');
for(const r of p.main.rounds){ if(r.options) { ok(r.options.length===4,'round options '+r.id); ok(r.options.some(o=>o.key===r.correct),'round correct '+r.id); } }
ok(p.variants.length===2,'2 variants');
const tx=JSON.stringify([d,p]); for(const w of ['权重','内容量','赋能','抓手','闭环','生态','壁垒','助力']) if(tx.includes(w)) errs.push('banned '+w);
console.log('BK-DIM2 supplements: '+(errs.length?'FAIL':'PASS')+' (diagnostic 5, practice rounds 4, variants 2)');
if(errs.length){console.error(errs.join('\n'));process.exit(1);}
