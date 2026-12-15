import json
P='data/v3/split/shards/POL.json'; V='2026-12-15'
d=json.load(open(P))
upd={
 'P3-A1-040':dict(source_url='https://aysrd.henanrd.gov.cn/2025/10-27/228405.html',
  legalRef='《安阳市城市更新条例》（安阳市人大常委会公告第9号，2025-06-26市十五届人大常委会第十九次会议通过，2025-09-29河南省十四届人大常委会第二十次会议批准，2026-01-01施行）第二条“城市更新范围”、第三条“原则”、第二章“规划和计划”、第三章“城市更新实施”',
  dataRef='安阳市城市更新条例（2026-01-01施行）第二条、第三条', source_raw='地方性法规', authority='official',
  source_note='已核验河南人大网／安阳人大信息网公告全文（抓取正文含“安阳市城市更新条例”“2026年1月1日起施行”“第四十一条”）：条例共五章四十一条，第二条列举九类城市更新活动（既有建筑安全隐患消除、老旧住区宜居改善、低效产业用地提质增效、市政与公共服务设施完善、公共设施安全韧性提升、生态空间修复、历史文化保护传承、数字化智慧化提升等），第三条确立“政府引导、规划引领、市场运作、多元参与、共建共享”与“以保留利用提升为主”。原legalRef并引《城市更新“十五五”规划》（2026-05-28国务院印发），该规划未见可核验全文页，仅保留文号与印发时间作为背景引用，不作为本条法源依据。lastVerified='+V),
}
hit=0
for e in d:
    if e.get('id') in upd: e.update(upd[e['id']]); e['lastVerified']=V; hit+=1
json.dump(d,open(P,'w'),ensure_ascii=False,indent=2)
miss=[e for e in d if not e.get('source_url')]
print('updated',hit,'| 剩余缺源',len(miss),'| 覆盖率',round((492-len(miss))/492*100,1),'%')
