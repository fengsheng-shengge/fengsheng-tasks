// 泛化闸自测：mini 正例 + 负例（越界素养门/清空题锚点/一档改99）+ 三包真实断言
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validatePack } from '../academy/pack-config-validator.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ds = JSON.parse(fs.readFileSync(path.join(root,'data/academy-v1.4.3.json'),'utf8'));
const fails=[]; const t=(name,cond,detail='')=>{ console.log((cond?'✓':'✗')+' '+name+(detail?' — '+detail:'')); if(!cond) fails.push(name); };

// —— 三包真实断言（CI 三行断言）——
const packs=[
  ['PK-BK-DIM2','20261220-BK-DIM2-demand-insight-v1.1'],
  ['PK-BK-03','20261221-BK-03-listing-verification-v0.1'],
  ['PK-BK-04','20261221-BK-04-matching-disclosure-v0.1'],
  ['PK-BK-07','20261222-BK-07-contract-risks-v0.1'],
  ['PK-BK-09','20261222-BK-09-aftercare-v0.1'],
];
for(const [pid,stem] of packs){
  const cp=path.join(root,'docs/academy-content',stem+'.content.json');
  if(!fs.existsSync(cp)){ console.log('- '+pid+': 包文件不在检出内（CI 合并后可跑），跳过'); continue; }
  const pack=JSON.parse(fs.readFileSync(cp,'utf8'));
  const pp=stem+'.practice-extension.json';
  const practice=fs.existsSync(path.join(root,'docs/academy-content',pp))?JSON.parse(fs.readFileSync(path.join(root,'docs/academy-content',pp),'utf8')):undefined;
  const errs=validatePack({pack,practice,dataset:ds});
  t(`断言 ${pid} → []`, errs.length===0, errs.length?('实际: '+errs.join(' | ')):'通过');
  if(pid==='PK-BK-03'){
    // 修复后包的三层一致附加断言
    t('BK-03 literacyIds=2=gates=字典挂载', pack.literacyIds.length===2&&pack.literacyGate.length===2);
  }
}

// —— 负例（底包优先用真实 BK-03，缺失时用内联 mini pack；3 类缺陷，预期抓出 5 条）——
const bk03path=path.join(root,'docs/academy-content','20261221-BK-03-listing-verification-v0.1.content.json');
let base;
if(fs.existsSync(bk03path)){ base=JSON.parse(fs.readFileSync(bk03path,'utf8')); }
else {
  base={packId:'PK-MINI',packName:'自测包',dimensionCode:'DIM-2',positionCode:'BK',domainCode:'TRANSACTION',
    courseIds:['BK-01'],competencyIds:['BK-S1-1'],literacyIds:['BK-S1-L1'],
    objectives:[{id:'G1',competencyId:'BK-S1-1',text:'x'}],
    duration:{lessons:8,quiz:10,total:18},microLessons:[{minutes:8}],
    items:[{id:'I1',competencyId:'BK-S1-1',objectiveId:'G1',prompt:'x',assessmentType:'判断题',options:['对','错'],answer:1,feedback:'x',source:'x'}],
    literacyGate:[{id:'G-S1-L1',literacyId:'BK-S1-L1',assessmentType:'判断题',prompt:'x',options:['对','错'],answer:1,feedback:'x',source:'x'}],
    scoring:{passSuggested:80,tiers:[{full:100,mid:60,goal:'G1'}]}};
  t('mini 正例底包 → []', validatePack({pack:base,dataset:ds}).length===0,'内联自检');
}
const neg=JSON.parse(JSON.stringify(base));
neg.literacyGate.push({id:'S2-L9',literacyId:'BK-S2-L9',assessmentType:'判断题',prompt:'x',options:['对','错'],answer:1,feedback:'x',source:'x'});
neg.items[0].competencyId='';
neg.scoring.tiers[0].full=99;
const negErrs=validatePack({pack:neg,dataset:ds});
console.log('负例抓出 '+negErrs.length+' 条:'); negErrs.forEach(e=>console.log('  · '+e));
t('负例被全部抓出(≥5)', negErrs.length>=5);
t('越界素养门被抓', negErrs.some(e=>e.startsWith('R8 越界')));
t('清空题锚点被抓', negErrs.some(e=>e.startsWith('R7 题锚点')));
t('一档改99被抓', negErrs.some(e=>e.startsWith('R9')));

if(fails.length){ console.error('FAIL: '+fails.length+' 项未过'); process.exit(1); }
console.log('PASS — 泛化闸自测全部通过');
