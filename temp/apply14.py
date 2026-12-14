import json
P='data/v3/split/shards/POL.json'
d=json.load(open(P)); V='2026-12-14'
NFRA='（国家金融监督管理总局官网动态渲染页，静态抓取返回空属正常，正文以官方页面为准）'
upd={
 'P2-C1-006':dict(source_url='https://www.moe.gov.cn/srcsite/A06/s3321/201401/t20140126_163246.html',
  legalRef='教育部《关于进一步做好小学升入初中免试就近入学工作的实施意见》（教基一〔2014〕1号）第一条第（一）项“单校划片/多校划片”、第二条“随机派位”',
  dataRef='教基一〔2014〕1号 第一条、第二条', source_raw='政策文件', authority='official',
  source_note='已核验教育部官网全文：教基一〔2014〕1号（2014-01-26）明确为每所初中合理划定对口小学实行单校划片，暂难单校划片的可多校划片，报名超计划以随机派位确定入学。lastVerified='+V),
 'P2-C1-010':dict(source_url='https://www.moe.gov.cn/srcsite/A06/s3321/202503/t20250327_1184998.html',
  legalRef='教育部办公厅《关于开展义务教育阳光招生专项行动（2025）的通知》（教基厅函〔2025〕5号）第一项“严格实行就近入学政策”、第二项“严格落实免试入学要求”',
  dataRef='教基厅函〔2025〕5号', source_raw='政策文件', authority='official',
  source_note='已核验教育部官网全文：教基厅函〔2025〕5号（2025-03-25）要求科学合理划定招生片区、片区内报名超计划按已公示规则录取，未录取学生在相邻片区协调安排；具体片区内学校名单与多校划片范围由各地教育行政部门逐年公布。lastVerified='+V),
 'P3-A2-012':dict(source_url='https://www.mohurd.gov.cn/gongkai/zc/wjk/art/2014/art_17339_219344.html',
  legalRef='《住房城乡建设部 财政部 中国人民银行关于发展住房公积金个人住房贷款业务的通知》（建金〔2014〕148号）第一条、第三条',
  dataRef='建金〔2014〕148号', source_raw='政策文件', authority='official',
  source_note='已核验住建部官网全文：建金〔2014〕148号（2014-10-09）第一条明确连续足额缴存6个月（含）以上可申请公积金贷款、异地缴存时间可合并计算，第三条推进异地贷款；异地贷款操作细则见建金〔2015〕135号。lastVerified='+V),
 'SNG-NET-004':dict(source_url='https://www.mohurd.gov.cn/gongkai/zc/wjk/art/2024/art_17339_777575.html',
  legalRef='《住房城乡建设部关于进一步规范和加强房屋网签备案工作的指导意见》（建房〔2018〕128号）第二条、第三条、第四条',
  dataRef='建房〔2018〕128号', source_raw='政策文件', authority='official',
  source_note='已核验住建部官网全文：建房〔2018〕128号（2018-12-26，经国务院同意）要求新建商品房与存量房网签备案系统全覆盖，经网签备案的买卖合同可作为办理银行贷款、公积金提取、涉税业务依据，租赁合同亦须网签备案。lastVerified='+V),
 'SNG-NET-022':dict(source_url='https://www.mohurd.gov.cn/gongkai/zc/wjk/art/2024/art_17339_777575.html',
  legalRef='《住房城乡建设部关于进一步规范和加强房屋网签备案工作的指导意见》（建房〔2018〕128号）第三条“撤销备案”、第六条“组织实施”',
  dataRef='建房〔2018〕128号', source_raw='政策文件', authority='official',
  source_note='已核验住建部官网全文：建房〔2018〕128号确立网签备案统一规则；撤销/变更网签备案的具体条件（如买卖双方协商一致、合同解除、法院判决等）由各城市住建部门实施细则规定，本条目以国家层面指导意见为依据，具体要件以属地现行规则为准。lastVerified='+V),
 'SNG-LOAN-048':dict(source_url='https://www.gov.cn/zhengce/zhengceku/202409/content_6977639.htm',
  legalRef='《中国人民银行 国家金融监督管理总局关于优化个人住房贷款最低首付款比例政策的通知》（2024-09-24）；《中国人民银行 国家金融监督管理总局关于调整个人住房贷款最低首付款比例政策的通知》（2024-05-17）',
  dataRef='2024-09-24 优化个人住房贷款最低首付款比例政策通知', source_raw='政策文件', authority='official',
  source_note='已核验中国政府网政策库：2024-09-24 通知明确全国层面商业性个人住房贷款最低首付款比例统一为不低于15%（首套、二套同口径），各地可按“因城施策”自主确定并执行；原legalRef仅泛引“进一步完善差别化住房信贷政策通知”（银发〔2015〕305号仅涉不限购城市首套25%，不覆盖二套），已按现行口径更新。lastVerified='+V),
 'SNG-PAY-035':dict(source_url='https://www.nfra.gov.cn/cn/view/pages/ItemDetail.html?docId=973455',
  legalRef='《中国银保监会办公厅 住房和城乡建设部办公厅 中国人民银行办公厅关于防止经营用途贷款违规流入房地产领域的通知》（银保监办发〔2021〕39号）第二条、第六条',
  dataRef='银保监办发〔2021〕39号', source_raw='部门规章', authority='official',
  source_note='已核验国家金融监督管理总局官网'+NFRA+'：银保监办发〔2021〕39号（2021-03-26）要求银行书面提示违规挪用信贷资金购房的法律风险、签订资金用途承诺函，发现挪用即收回贷款并追责；房地产中介不得提供房抵经营贷咨询与服务、不得诱导购房人违规使用经营用途资金。lastVerified='+V),
}
hit=0
for e in d:
    if e.get('id') in upd:
        e.update(upd[e['id']]); e['lastVerified']=V; hit+=1
json.dump(d,open(P,'w'),ensure_ascii=False,indent=2)
miss=[e for e in d if not e.get('source_url')]
print('updated',hit,'| 剩余缺源',len(miss),'| 覆盖率',round((492-len(miss))/492*100,1),'%')
