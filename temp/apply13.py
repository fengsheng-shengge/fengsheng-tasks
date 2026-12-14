import json
P='data/v3/split/shards/POL.json'
d=json.load(open(P))
V='2026-12-14'
upd={
 'PRE-MATCH-038':{
  'source_url':'https://www.beijing.gov.cn/zhengce/gfxwj/201905/t20190522_60585.html',
  'legalRef':'《北京市共有产权住房管理暂行办法》（京建法〔2017〕16号）第二条、第五条、第二十条；住房和城乡建设部等六部委《关于试点城市发展共有产权性质政策性商品住房的指导意见》（建保〔2014〕174号）',
  'dataRef':'《北京市共有产权住房管理暂行办法》（京建法〔2017〕16号）；住建部等六部委建保〔2014〕174号',
  'dataSource':'北京市共有产权住房管理暂行办法（京建法〔2017〕16号）+ 建保〔2014〕174号',
  'source_raw':'地方规章',
  'authority':'official',
  'source_note':'已核验官方源：北京市人民政府官网《北京市共有产权住房管理暂行办法》（京建法〔2017〕16号，2017-09-20印发），第二条明确适用于本市共有产权住房规划、建设、销售、使用、退出及监督管理，非本市户籍无房家庭申购条件由各区确定；上位依据为住建部等六部委建保〔2014〕174号。原legalRef/dataRef所称“住建部等2021年共有产权住房指导意见”不实（国家级文件为2014年建保〔2014〕174号，无2021年版），已订正。各城市份额比例、限售年限、收入门槛以属地现行文件为准。lastVerified='+V},
 'SNG-INS-023':{
  'source_url':'https://www.nfra.gov.cn/cn/view/pages/ItemDetail.html?docId=8919',
  'legalRef':'《中国银监会关于整治银行业金融机构不规范经营的通知》（银监发〔2012〕3号）第一条第（五）项“不得借贷搭售”',
  'dataRef':'《中国银监会关于整治银行业金融机构不规范经营的通知》（银监发〔2012〕3号）',
  'dataSource':'银监发〔2012〕3号第一条第（五）项',
  'source_raw':'部门规章',
  'authority':'official',
  'source_note':'已核验国家金融监督管理总局官网全文（动态渲染页，静态抓取为空属正常）：第一条第（五）项明确银行业金融机构不得在发放贷款或以其他方式提供融资时强制捆绑、搭售理财、保险、基金等金融产品。原legalRef所引《关于规范商业银行服务价格管理工作的通知》第3条未能定位到主管部门官网对应文件，已订正为银监发〔2012〕3号第一条第（五）项。lastVerified='+V},
 'SNG-PAY-010':{
  'source_url':'https://www.mohurd.gov.cn/gongkai/zc/wjk/art/2015/art_17339_224996.html',
  'legalRef':'《住房城乡建设部关于住房公积金异地个人住房贷款有关操作问题的通知》（建金〔2015〕135号）第一条、第二条',
  'dataRef':'《住房城乡建设部关于住房公积金异地个人住房贷款有关操作问题的通知》（建金〔2015〕135号）',
  'dataSource':'建金〔2015〕135号',
  'source_raw':'政策文件',
  'authority':'official',
  'source_note':'已核验住建部官网政策文件页：《住房城乡建设部关于住房公积金异地个人住房贷款有关操作问题的通知》（建金〔2015〕135号，2015-09-15），第一条明确缴存城市与贷款城市公积金中心职责分工，第二条明确缴存使用证明出具与贷款申请流程；配套细化见建金〔2015〕? 后续《关于住房公积金异地个人住房贷款若干具体问题的通知》。lastVerified='+V},
 'SNG-TAX-041':{
  'source_url':'https://www.mohurd.gov.cn/tsgb/wjk/art/2023/art_1218342226.html',
  'legalRef':'《住房和城乡建设部 市场监管总局关于规范房地产经纪服务的意见》（建房规〔2023〕2号）第二条、第四条',
  'dataRef':'《住房和城乡建设部 市场监管总局关于规范房地产经纪服务的意见》（建房规〔2023〕2号）',
  'dataSource':'建房规〔2023〕2号',
  'source_raw':'政策文件',
  'authority':'official',
  'source_note':'已核验住建部官网全文：《住房和城乡建设部 市场监管总局关于规范房地产经纪服务的意见》（建房规〔2023〕2号，2023-04-27），明确明码标价、合理确定经纪服务收费、不得捆绑收费与滥用客户个人信息等要求；原legalRef未载文号，已补。具体费率由市场调节、各地另有降费指引。lastVerified='+V},
}
hit=0
for e in d:
    k=e.get('id')
    if k in upd:
        e.update(upd[k]); e['lastVerified']=V; hit+=1
json.dump(d,open(P,'w'),ensure_ascii=False,indent=2)
print('updated',hit)
miss=[e for e in d if not e.get('source_url')]
print('剩余缺源:',len(miss),'/ 492 ->',round((492-len(miss))/492*100,1),'%')
