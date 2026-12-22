// pack-config-validator.mjs — 学习包内容泛化闸（按包配置，不写死单包硬指标）
// 规则编号对应上一版规格（scripts/verify_bk_dim2_content.mjs 十条），泛化为 dataset 驱动：
//   白名单按 positionCode+courseIds 从字典推导，题量/课时改自洽校验，任何包通用。
// 接口：validatePack({ pack, practice?, dataset }) → string[]（空数组=通过）
// 用法：node scripts/test_pack_config_validator.mjs
const FORBIDDEN_TERMS = ['权重','内容量','权重占比','重要度排序','赋能','抓手','闭环','生态','壁垒','助力'];

function isStr(v){ return typeof v==='string' && v.trim().length>0; }
function uniqIds(list,key='id'){ const ids=(list||[]).map(x=>x&&x[key]).filter(Boolean); return new Set(ids).size===ids.length; }

export function validatePack({ pack, practice, dataset }){
  const errs=[]; const ok=(cond,msg)=>{ if(!cond) errs.push(msg); };
  if(!pack||!dataset){ errs.push('R0 pack/dataset 缺失'); return errs; }

  // R1 身份与范围：四码齐备
  ok(isStr(pack.packId)&&/^PK-/.test(pack.packId),'R1 packId 非法: '+pack.packId);
  ok(isStr(pack.packName),'R1 packName 缺失');
  ok(isStr(pack.dimensionCode)&&isStr(pack.positionCode)&&isStr(pack.domainCode),'R1 dimension/position/domain 码缺失');

  // 字典白名单（按 position 推导）
  const pos=(dataset.positions||[]).find(p=>p.code===pack.positionCode);
  ok(pos,'R2 字典无该 position: '+pack.positionCode); if(!pos) return errs;
  const compIds=new Set((pos.stages||[]).flatMap(s=>s.competencies||[]).map(x=>x.id));
  const litIds=new Set((pos.stages||[]).flatMap(s=>s.literacy||[]).map(x=>x.id));
  const litOfCourse=new Set((pos.stages||[]).flatMap(s=>s.literacy||[]).filter(l=>pack.courseIds&&pack.courseIds.includes(l.courseId)).map(l=>l.id));
  const courseIds=new Set((dataset.courses||[]).map(c=>c.id));
  const types=new Set((dataset.assessmentTypes||[]).map(x=>x.code));

  // R2 白名单存在性（越界即错）
  ok(Array.isArray(pack.courseIds)&&pack.courseIds.length>0&&pack.courseIds.every(c=>courseIds.has(c)),'R2 courseIds 越界或缺: '+JSON.stringify(pack.courseIds));
  ok(Array.isArray(pack.competencyIds)&&pack.competencyIds.length>0&&pack.competencyIds.every(x=>compIds.has(x)),'R2 competencyIds 越界或缺');
  ok(Array.isArray(pack.literacyIds)&&pack.literacyIds.every(x=>litIds.has(x)),'R2 literacyIds 越界: '+JSON.stringify(pack.literacyIds));

  // R2 逐字判据（#541，生哥 2026-12-22 定）：包的 literacyIds 必须逐字等于
  //   { 字典 stages[].literacy[].courseId === 本包某 courseId 的素养 id } 这个集合。
  // 只做原样字符串比较：不折叠大小写、不去首尾空格、不按红线 id 前缀（S0/S2/S3/S6…）推断归属。
  const packCourseList=Array.isArray(pack.courseIds)?pack.courseIds:[];
  const mounted=new Map();  // 素养 id → 字典里挂载它的本包课程（courseId 逐字命中）
  for(const st of (pos.stages||[])){
    for(const l of (st.literacy||[])){
      if(!l||typeof l.id!=='string'||!packCourseList.includes(l.courseId)) continue;
      if(!mounted.has(l.id)) mounted.set(l.id,[]);
      if(!mounted.get(l.id).includes(l.courseId)) mounted.get(l.id).push(l.courseId);
    }
  }
  const litSource=(id)=>{   // 该素养 id 在字典里实际挂在哪几门课（给「多出」定位用）
    const hit=[];
    for(const st of (pos.stages||[])) for(const l of (st.literacy||[])) if(l&&l.id===id&&l.courseId&&!hit.includes(l.courseId)) hit.push(l.courseId);
    return hit;
  };
  const declaredLits=[...new Set(Array.isArray(pack.literacyIds)?pack.literacyIds:[])];
  const extraLits=declaredLits.filter(x=>!mounted.has(x));
  const missingLits=[...mounted.keys()].filter(x=>!declaredLits.includes(x));
  const litMismatch=extraLits.length>0||missingLits.length>0;
  ok(!litMismatch,'R2 逐字判据(#541) literacyIds 与字典挂载不等 — 多出: '+
    (extraLits.length?extraLits.map(x=>JSON.stringify(x)+'（包内声明；'+(litSource(x).length?'字典挂在 '+litSource(x).join('/'):'字典无此素养 id')+'）').join('、'):'无')+
    ' ; 缺少: '+
    (missingLits.length?missingLits.map(x=>JSON.stringify(x)+'（字典挂在 '+mounted.get(x).join('/')+'）').join('、'):'无'));

  // R3 课程挂载一致：声明素养 = 该课名下挂载全量（R2 已逐字判过时不再重复报同一处）
  if(!litMismatch&&pack.literacyIds&&pack.courseIds){
    const declared=[...new Set(pack.literacyIds)].sort();
    const expected=[...litOfCourse].sort();
    ok(JSON.stringify(declared)===JSON.stringify(expected),'R3 literacyIds('+declared+') != 字典挂载全量('+expected+')');
  }

  // R4 目标对齐：每条能力恰 1 目标、字段齐
  const objs=pack.objectives||[];
  ok(objs.length===(pack.competencyIds||[]).length,'R4 objectives 数('+objs.length+') != competencyIds 数('+((pack.competencyIds||[]).length)+')');
  ok(new Set(objs.map(o=>o.competencyId)).size===objs.length,'R4 objectives 能力重复');
  ok(objs.every(o=>isStr(o.id)&&isStr(o.text)&&o.competencyId),'R4 objectives 字段缺失');

  // R5 课时自洽
  const d=pack.duration||{};
  const ms=pack.microLessons||[];
  ok(ms.length>0&&ms.every(m=>m.minutes===8),'R5 microLessons 每节应为 8 分钟');
  ok(d.lessons===ms.reduce((n,m)=>n+(m.minutes||0),0),'R5 duration.lessons != microLessons 合计');
  ok(d.total===d.lessons+d.quiz,'R5 duration.total != lessons+quiz');

  // R6 题量与题型：字段齐、题型合法、id 唯一
  const items=pack.items||[];
  ok(items.length>0,'R6 items 为空');
  ok(uniqIds(items),'R6 items id 重复');
  for(const it of items){
    ok(isStr(it.id)&&isStr(it.prompt)&&isStr(it.assessmentType),'R6 item 字段缺失: '+(it.id||'?'));
    ok(types.has(it.assessmentType),'R6 assessmentType 不在字典: '+(it.id||'?')+' '+(it.assessmentType||''));
    ok(Array.isArray(it.options)&&it.options.length>=2,'R6 options 不足: '+(it.id||'?'));
    ok(Number.isInteger(it.answer)&&it.answer>=0&&it.answer<(it.options||[]).length,'R6 answer 值域: '+(it.id||'?'));
    ok(isStr(it.feedback)&&isStr(it.source),'R6 feedback/source 缺失: '+(it.id||'?'));
    // R6 评分锚点：0/1/2 三档必须齐（清空任一档即错）
    const anc=it.anchors||{};
    ok(['zero','one','two'].every(k=>isStr(anc[k])),'R6 item anchors 三档不全: '+(it.id||'?'));
  }

  // R7 题锚点：每题能力挂载非空且在白名单（清空即错），每目标至少 1 题
  for(const it of items) ok(it.competencyId&&compIds.has(it.competencyId),'R7 题锚点缺失/越界: '+(it.id||'?'));
  for(const o of objs) ok(items.some(x=>x.objectiveId===o.id),'R7 目标无题: '+o.id);

  // R8 素养门：数=声明数、id 唯一、素养不越界（加白名单外素养门即错）、题型/字段齐
  const gates=pack.literacyGate||[];
  ok(gates.length===(pack.literacyIds||[]).length,'R8 素养门数('+gates.length+') != literacyIds 数('+((pack.literacyIds||[]).length)+')');
  ok(uniqIds(gates),'R8 素养门 id 重复');
  for(const g of gates){
    ok(pack.literacyIds&&pack.literacyIds.includes(g.literacyId),'R8 越界素养门: '+g.id+' '+(g.literacyId||''));
    ok(types.has(g.assessmentType),'R8 素养门题型不合法: '+g.id);
    ok(isStr(g.feedback)&&isStr(g.source),'R8 素养门 feedback/source 缺失: '+g.id);
  }

  // R9 计分三档：full 合计 100、mid=60%、goal 引用目标
  const tiers=(pack.scoring&&pack.scoring.tiers)||[];
  ok(tiers.length>0&&tiers.reduce((n,t)=>n+(t.full||0),0)===100,'R9 三档 full 合计 != 100');
  ok(tiers.every(t=>t.mid===Math.round((t.full||0)*0.6)),'R9 mid != round(full*0.6)');
  ok(tiers.every(t=>t.goal&&objs.some(o=>o.id===t.goal)),'R9 tier goal 引用失败');
  ok(pack.scoring&&pack.scoring.passSuggested===80,'R9 passSuggested 应为 80');

  // R10 禁词
  const txt=JSON.stringify(pack);
  for(const w of FORBIDDEN_TERMS) if(txt.includes(w)) errs.push('R10 禁词: '+w);

  // practice（可选）：包 id 一致、id 唯一、rounds 非空
  if(practice){
    ok(practice.packId===pack.packId,'P practice.packId 与 pack 不一致');
    ok(practice.main&&isStr(practice.main.id),'P practice.main.id 缺失');
    ok(Array.isArray(practice.main&&practice.main.rounds)&&practice.main.rounds.length>0,'P practice rounds 为空');
    ok(uniqIds(practice.main&&practice.main.rounds),'P rounds id 重复');
    ok(uniqIds(practice.variants),'P variants id 重复');
  }
  return errs;
}
export default validatePack;
