// pack-config-validator.mjs — 学习包内容泛化闸（按包配置，不写死单包硬指标）
// 规则编号对应上一版规格（scripts/verify_bk_dim2_content.mjs 十条），泛化为 dataset 驱动：
//   白名单按 positionCode+courseIds 从字典推导，题量/课时改自洽校验，任何包通用。
// 接口：validatePack({ pack, practice?, dataset, onR11Findings? }) → string[]（空数组=通过）
//   onR11Findings(findings, { packId, exempt }) 可选：豁免包也能读到 R11 findings，但不影响 errs。
// 用法：node scripts/test_pack_config_validator.mjs
//
// R11（#541 评论 7940126304 · 生哥 R5，2026-12-22）：来源外部可核。
//   默认对全部包硬闸；仅 R11_EXEMPT_PACKS 内五个在产包豁免——findings 仍可由 auditPackSources / onR11Findings 读取，不并入 errs。
//   存量债 93 处见 #672（生哥 2026-12-24 拍板，各包下一轮复审时随包清）。
//   独立体检模式：node academy/pack-config-validator.mjs --r5 <pack.json...>
// 注意：本文件同时被浏览器（academy/pack/index.html ← content-pack.mjs）静态导入，
//       node 内置模块只能在 Node 运行分支里动态加载，禁止顶层 import 'node:*'。

const FORBIDDEN_TERMS = ['权重','内容量','权重占比','重要度排序','赋能','抓手','闭环','生态','壁垒','助力'];

// 生哥 2026-12-24 拍板：R11 默认硬闸，仅以下在产包豁免；93 处存量债见 #672，各包下一轮复审时随包清。
// 清完一个包就从此名单移除；名单清空后 R11 对全部包统一硬闸。
export const R11_EXEMPT_PACKS = new Set([
  'PK-BK-DIM2',
  'PK-BK-03',
  'PK-BK-04',
  'PK-BK-07',
  'PK-BK-09',
]);

function isStr(v){ return typeof v==='string' && v.trim().length>0; }
function uniqIds(list,key='id'){ const ids=(list||[]).map(x=>x&&x[key]).filter(Boolean); return new Set(ids).size===ids.length; }

export function validatePack({ pack, practice, dataset, onR11Findings }){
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

  // R11 来源外部可核（#541 R5）：默认硬闸。
  // 豁免包仍产出 findings（通过 onR11Findings 回调 / auditPackSources 读取），但不并入 errs。
  // 存量债 93 处见 #672（生哥 2026-12-24 拍板，各包下一轮复审时随包清）。
  const r11Findings=auditPackSources(pack);
  const r11Exempt=R11_EXEMPT_PACKS.has(pack.packId);
  if(typeof onR11Findings==='function') onR11Findings(r11Findings,{packId:pack.packId,exempt:r11Exempt});
  if(!r11Exempt) errs.push(...r11Findings);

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

// ===== R11：来源外部可核（#541 评论 7940126304 · 生哥 R5，2026-12-22）=====
// R5 原文：source 必须是外部可核文件；禁止把能力项/素养 ID 当来源（ID 归 competencyId 字段）；
//          一题一源，不得用单条泛条文给整包兜底；流程类内容必须标属地与访问日期。
// 输出可读 findings（字符串）；结构化版本见 auditPackSourceFindings。
const INTERNAL_ID_RE = /(?:^|[^A-Za-z0-9])((?:BK|ABIL|CAP|DIM|SOFT)-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)/;
const INTERNAL_REF_RE = /本课|本包|本课程|课件|课程\s*§|§\s*\d/;
const INTERNAL_HOST_RE = /(^|\.)(fengsheng\.tech|pages\.dev|workers\.dev|localhost|127\.0\.0\.1|0\.0\.0\.0)$/i;
const PROCESS_TYPES = new Set(['流程题','排序题','计划题','实操题','清单题','方案题']);
const PROCESS_WORDS = ['流程','过户','缴税','契税','网签','贷款','审批','公积金','不动产登记','交房','交割','水电','燃气','办理','材料清单'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$|^\d{4}年\d{1,2}月\d{1,2}日$/;

function txt(v){ return typeof v==='string' ? v.trim() : ''; }
function textList(v){ if(Array.isArray(v)) return v.map(txt).filter(Boolean); return txt(v) ? [txt(v)] : []; }
function cleanLink(s){ return String(s).replace(/[.,;:，。；：）)】\]>"'`]+$/,''); }
function internalIdsIn(text){
  const re=new RegExp(INTERNAL_ID_RE.source,'gi'); const out=[]; let m;
  while((m=re.exec(text))){ if(m[1]) out.push(m[1]); if(m.index===re.lastIndex) re.lastIndex++; }
  return [...new Set(out)];
}
function linksOf(it){
  const out=[];
  for(const raw of [...textList(it.source), ...textList(it.sourceUrl)]){
    for(const f of raw.match(/https?:\/\/[^\s"'<>，；;|｜）)]+/gi)||[]) out.push(cleanLink(f));
  }
  // sourceUrl 里的相对路径 / 非 http 值，也要进「非 http(s)」检查
  for(const raw of textList(it.sourceUrl)) if(!/^https?:\/\//i.test(raw)) out.push(cleanLink(raw));
  // source 里显式写的 ftp:// file:// 等 scheme
  for(const raw of textList(it.source)){
    for(const f of raw.match(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>，；;|｜）)]+/gi)||[]) if(!/^https?:\/\//i.test(f)) out.push(cleanLink(f));
  }
  return [...new Set(out)];
}
function linkProblem(link){
  if(!/^https?:\/\//i.test(link)) return 'non-http';
  try{
    const u=new URL(link);
    if(!/^https?:$/.test(u.protocol)) return 'non-http';
    if(INTERNAL_HOST_RE.test(u.hostname)) return 'internal-host';
  }catch{ return 'non-http'; }
  return 'ok';
}
function regionOf(pack,it){
  return txt(it.region)||txt(it.locality)||txt(it.area)||txt(it.sourceRegion)||txt(pack.region)||txt(pack.locality);
}
function rawAccessDateOf(pack,it){
  return txt(it.accessDate)||txt(it.sourceAccessDate)||txt(it.sourceAccessedAt)||txt(it.accessedAt)||txt(pack.accessDate)||txt(pack.sourceAccessDate);
}
function isProcessItem(it){
  const hay=txt(it.prompt)+' '+txt(it.assessmentType)+' '+txt(it.source);
  return PROCESS_TYPES.has(txt(it.assessmentType))||PROCESS_WORDS.some(w=>hay.includes(w));
}

// 结构化 findings：{ rule, itemId, code, message }
export function auditPackSourceFindings(pack){
  const out=[];
  if(!pack||typeof pack!=='object') return [{rule:'R11',itemId:'-',code:'NO_PACK',message:'R11 包数据缺失'}];
  const targets=[
    ...(pack.items||[]).map(it=>({kind:'ITEM',id:txt(it.id)||'ITEM-?',it})),
    ...(pack.literacyGate||[]).map(g=>({kind:'GATE',id:txt(g.id)||'GATE-?',it:g})),
  ];
  for(const {kind,id,it} of targets){
    const label=kind==='GATE' ? '素养门 '+id : id;
    const push=(code,reason)=>out.push({rule:'R11',itemId:id,code,message:`R11 ${label} ${reason}`});
    const source=txt(it.source);
    if(!source){
      push('ZERO_SOURCE','零源：source 为空，须补外部可核文件（sourceUrl 不能替代 source 字段）');
    }else{
      const ids=internalIdsIn(source);
      if(ids.length) push('INTERNAL_ID',`自引：source 含内部标识 ${ids.join('、')}；能力项/素养 ID 应放 competencyId/literacyId，source 只填外部可核文件`);
      if(INTERNAL_REF_RE.test(source)) push('INTERNAL_REF','自引：source 含站内课程引用（本课/本包/§），课程内引用不算外部来源');
    }

    const links=linksOf(it);
    const nonHttp=links.filter(l=>linkProblem(l)==='non-http');
    const site=links.filter(l=>linkProblem(l)==='internal-host');
    if(nonHttp.length) push('NON_HTTP',`非 http(s) 来源：${nonHttp.map(x=>JSON.stringify(x)).join('、')}；来源须为 http(s) 外链`);
    else if(!links.length) push('NON_HTTP','非 http(s) 来源：source 与 sourceUrl 均无 http(s) 链接');
    if(site.length) push('SITE_URL',`站内链接：${site.map(x=>JSON.stringify(x)).join('、')}；来源须外部可核`);

    if(source){
      const uniqueLinks=[...new Set(links.filter(l=>linkProblem(l)==='ok'))];
      const titles=[...new Set((source.match(/《[^》]{1,60}》/g)||[]).map(x=>x.replace(/^《|》$/g,'')))];
      const segments=source.split(/[；;｜|]/).map(s=>s.trim()).filter(s=>s&&!/^https?:\/\//i.test(s));
      const independent=Math.max(uniqueLinks.length,titles.length,segments.length);
      if(independent>1) push('MULTI_SOURCE',`同题多源：检出 ${independent} 个独立来源${titles.length?'（'+titles.slice(0,4).map(t=>'《'+t+'》').join('、')+'）':''}；一题一源，保留能直接支撑题面的那一条`);
    }

    if(isProcessItem(it)){
      if(!regionOf(pack,it)) push('MISSING_REGION',`缺属地：流程类题（${txt(it.assessmentType)||'未标题型'}）需标 region/locality，注明适用城市或具体属地口径`);
      const rawDate=rawAccessDateOf(pack,it);
      if(!rawDate) push('MISSING_DATE','缺访问日期：流程类题需标 accessDate（YYYY-MM-DD）');
      else if(!DATE_RE.test(rawDate)) push('MISSING_DATE',`访问日期格式非法：${JSON.stringify(rawDate)}，应为 YYYY-MM-DD`);
    }
  }
  return out;
}

export function auditPackSources(pack){
  return auditPackSourceFindings(pack).map(f=>f.message);
}

// 独立体检模式（仅 Node）：node academy/pack-config-validator.mjs --r5 <pack.content.json ...>
// 浏览器侧只取 validatePack 等纯函数，不触发下面的 Node 分支，也不加载任何 node 内置模块。
const isNodeRuntime = typeof process !== 'undefined' && !!(process.versions && process.versions.node);
if (isNodeRuntime) {
  void (async () => {
    const [{ default: fs }, { default: path }, { pathToFileURL }] = await Promise.all([
      import('node:fs'),
      import('node:path'),
      import('node:url'),
    ]);
    const runR11Cli = (files) => {
      if (!files.length) {
        console.error('用法: node academy/pack-config-validator.mjs --r5 <pack.content.json ...>');
        process.exit(2);
      }
      let total = 0; const byCode = {};
      for (const f of files) {
        const pack = JSON.parse(fs.readFileSync(path.resolve(f), 'utf8'));
        const findings = auditPackSourceFindings(pack);
        console.log(`\n== ${pack.packId || path.basename(f)} (${f}) R11 命中 ${findings.length}`);
        for (const x of findings) { console.log('  · ' + x.message); byCode[x.code] = (byCode[x.code] || 0) + 1; }
        total += findings.length;
      }
      console.log(`\n合计 ${files.length} 包 / R11 命中 ${total}` + (total ? ' / 分类 ' + JSON.stringify(byCode) : ''));
      process.exit(total ? 1 : 0);
    };
    const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
    if (isMain) {
      const args = process.argv.slice(2);
      if (args.includes('--r5')) runR11Cli(args.filter(a => a !== '--r5'));
      else console.error('用法: node academy/pack-config-validator.mjs --r5 <pack.content.json ...>');
    }
  })();
}
export default validatePack;
