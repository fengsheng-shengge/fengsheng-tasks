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
    items:[{id:'I1',competencyId:'BK-S1-1',objectiveId:'G1',prompt:'x',assessmentType:'判断题',options:['对','错'],answer:1,feedback:'x',source:'《房地产经纪管理办法》第25条',sourceUrl:'https://www.gov.cn/zhengce/2022-01/25/content_5711966.htm',anchors:{zero:'0 档',one:'1 档',two:'2 档'}}],
    literacyGate:[{id:'G-S1-L1',literacyId:'BK-S1-L1',assessmentType:'判断题',prompt:'x',options:['对','错'],answer:1,feedback:'x',source:'《房地产经纪管理办法》第25条',sourceUrl:'https://www.gov.cn/zhengce/2022-01/25/content_5711966.htm'}],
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

// —— A3 负例必须报规则号（#541 A3 验收：清空 anchors / 一档改 99 / 删素养门）——
const pure=(pack)=>validatePack({pack,dataset:ds});
const rulesOf=(errs)=>[...new Set(errs.map(e=>String(e).split(' ')[0]))];

const negAnchors=JSON.parse(JSON.stringify(base));
delete negAnchors.items[0].anchors.two;
const errAnchors=pure(negAnchors);
t('A3 负例1 清空某题 anchors → 报 R6 且点名题号',
  errAnchors.some(e=>new RegExp('^R6 item anchors 三档不全: '+base.items[0].id).test(e)), '规则号: '+rulesOf(errAnchors).join(','));

const negTier=JSON.parse(JSON.stringify(base));
negTier.scoring.tiers[0].full=99;
const errTier=pure(negTier);
t('A3 负例2 一档改 99 → 报 R9（full 合计≠100 / mid≠60%）',
  errTier.some(e=>e.startsWith('R9')), '规则号: '+rulesOf(errTier).join(','));

const negGate=JSON.parse(JSON.stringify(base));
negGate.literacyGate.pop();
const errGate=pure(negGate);
t('A3 负例3 删一条素养门 → 报 R8（素养门数≠literacyIds 数）',
  errGate.some(e=>e.startsWith('R8')), '规则号: '+rulesOf(errGate).join(','));

t('A3 每条负例都带规则号（无裸「不通过」文案）',
  [errAnchors,errTier,errGate].every(errs=>errs.length>0&&errs.every(e=>/^R\d+ /.test(e))),
  [errAnchors,errTier,errGate].map(rulesOf).map(r=>r.join('/')).join(' | '));

// —— R2 逐字判据（#541）：正例 + 反例（多一个 / 缺一个 / 前缀相近 / 大小写 / 空格）——
const R2TAG='R2 逐字判据(#541)';
const bkPos=(ds.positions||[]).find(p=>p.code==='BK');
const litOf=(courses)=>[...new Set((bkPos.stages||[]).flatMap(s=>s.literacy||[]).filter(l=>courses.includes(l.courseId)).map(l=>l.id))];
const mkR2Pack=(courseIds,literacyIds)=>({
  packId:'PK-R2-SELFTEST',packName:'R2 逐字判据自测包',dimensionCode:'DIM-2',positionCode:'BK',domainCode:'TRANSACTION',
  courseIds,competencyIds:['BK-S1-1'],literacyIds,
  objectives:[{id:'G1',competencyId:'BK-S1-1',text:'x'}],
  duration:{lessons:8,quiz:10,total:18},microLessons:[{minutes:8}],
  items:[{id:'I1',competencyId:'BK-S1-1',objectiveId:'G1',prompt:'x',assessmentType:'判断题',options:['对','错'],answer:1,feedback:'x',source:'《房地产经纪管理办法》第25条',sourceUrl:'https://www.gov.cn/zhengce/2022-01/25/content_5711966.htm',anchors:{zero:'0 档',one:'1 档',two:'2 档'}}],
  literacyGate:literacyIds.map((lid,i)=>({id:'GATE-'+i,literacyId:lid,assessmentType:'判断题',prompt:'x',options:['对','错'],answer:1,feedback:'x',source:'《房地产经纪管理办法》第25条',sourceUrl:'https://www.gov.cn/zhengce/2022-01/25/content_5711966.htm'})),
  scoring:{passSuggested:80,tiers:[{full:100,mid:60,goal:'G1'}]},
});
const r2of=(pack)=>validatePack({pack,dataset:ds}).filter(e=>e.startsWith(R2TAG));
const onlyR2=(pack)=>r2of(pack)[0]||'';

// 跨阶段是 R2 存在的理由：BK-03 名下素养来自 S2 与 S3 两个阶段，按前缀找必漏
t('字典事实：BK-03 素养 = BK-S2-L2 + BK-S3-L1（跨阶段）',
  JSON.stringify(litOf(['BK-03']).sort())===JSON.stringify(['BK-S2-L2','BK-S3-L1']));

// 正例 1：双课包（DIM-2 口径）逐字相等
t('正例 双课 literacyIds 完全相等 → 无 R2 错误', r2of(mkR2Pack(['BK-01','BK-02'],litOf(['BK-01','BK-02']))).length===0);
// 正例 2：跨阶段两课素养逐字相等，且整包零错
t('正例 BK-03 跨阶段 literacyIds 完全相等 → 整包 []',
  validatePack({pack:mkR2Pack(['BK-03'],['BK-S2-L2','BK-S3-L1']),dataset:ds}).length===0);

// 反例 1：多一个（BK-S2-L3 实际挂 BK-04，不在本包）
const r2extra=onlyR2(mkR2Pack(['BK-03'],['BK-S2-L2','BK-S3-L1','BK-S2-L3']));
t('反例 多一个 → 拒绝并标「多出」+ 来源课程', r2extra.includes('多出: "BK-S2-L3"')&&r2extra.includes('字典挂在 BK-04'), r2extra);
t('反例 多一个 → 不误报「缺少」', r2extra.includes('缺少: 无'), r2extra);

// 反例 2：缺一个
const r2miss=onlyR2(mkR2Pack(['BK-03'],['BK-S2-L2']));
t('反例 缺一个 → 拒绝并标「缺少」+ 来源课程', r2miss.includes('缺少: "BK-S3-L1"（字典挂在 BK-03）'), r2miss);

// 反例 3：前缀相近但不同——BK-S6-L1 看起来像「S6 阶段」，但字典挂在 BK-08，不得按前缀放行
const r2prefix=onlyR2(mkR2Pack(['BK-03'],['BK-S2-L2','BK-S3-L1','BK-S6-L1']));
t('反例 前缀相近(BK-S6-*) → 拒绝，不按前缀放行', r2prefix.includes('多出: "BK-S6-L1"')&&r2prefix.includes('BK-08'), r2prefix);

// 反例 4：大小写差异（不做大小写折叠）
const r2case=onlyR2(mkR2Pack(['BK-03'],['bk-s2-l2','BK-S3-L1']));
t('反例 大小写差异 → 拒绝（多出小写 / 缺少标准写法）',
  r2case.includes('多出: "bk-s2-l2"')&&r2case.includes('缺少: "BK-S2-L2"'), r2case);

// 反例 5：首尾空格（不做去空格）
const r2space=onlyR2(mkR2Pack(['BK-03'],[' BK-S2-L2','BK-S3-L1']));
t('反例 首尾空格 → 拒绝', r2space.includes('多出: " BK-S2-L2"'), r2space);

if(fails.length){ console.error('FAIL: '+fails.length+' 项未过'); process.exit(1); }
console.log('PASS — 泛化闸自测全部通过');
