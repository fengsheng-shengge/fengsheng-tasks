import json
P='data/v3/split/shards/POL.json'; V='2026-12-14'
d=json.load(open(P))
upd={
 'P3-A1-042':dict(source_url='https://www.mohurd.gov.cn/tsgb/gzk/art/2022/art_1864794263.html',
  legalRef='《房地产经纪管理办法》（住房和城乡建设部、国家发展改革委、人力资源社会保障部令第8号，2011年发布，2016年令第29号修正）第三十七条至第三十九条“违规行为处罚”、第五条“监管职责分工”、第六条“行业自律”',
  dataRef='房地产经纪管理办法（部令第8号）', source_raw='部门规章', authority='official',
  source_note='已核验住建部官网规章全文：部令第8号确立县级以上建设（房地产）、价格、人社部门按职责分工监管，第三十七条至第三十九条对违规行为设定警示约谈、记入信用档案、责令停业整顿、罚款等处罚梯级；行业自律与“不受欢迎名单”等机制由深圳市房地产中介协会等地方行业组织规则规定，属自律措施而非行政处罚，本条目已区分表述。lastVerified='+V),
 'SNG-TAX-073':dict(source_url='https://fgk.chinatax.gov.cn/zcfgk/c100009/c5193053/content.html',
  legalRef='《中华人民共和国契税法》（中华人民共和国主席令第五十二号）第九条“纳税义务发生时间”、第十条“申报缴纳时点”；《财政部 税务总局关于促进房地产市场平稳健康发展有关税收政策的公告》（财政部 税务总局公告2024年第16号）关于政策衔接的规定',
  dataRef='契税法 第九条、第十条；财政部 税务总局公告2024年第16号', source_raw='法律', authority='official',
  source_note='已核验国家税务总局法规库：契税法（2021-09-01施行）第九条规定纳税义务发生时间为签订权属转移合同当日，第十条要求办理权属登记手续前申报缴纳；税率及优惠的实际适用以申报缴纳时点有效的政策为准，2024年第16号公告明确“2024年12月1日前尚未申报缴纳、符合规定的可按本公告执行”。原legalRef误引《立法法》第一百零四条（与税费政策适用时点无关），已订正为上述税法依据。lastVerified='+V),
 'SNG-TAX-081':dict(source_url='https://www.beijing.gov.cn/zhengce/gfxwj/201905/t20190522_60585.html',
  legalRef='《北京市共有产权住房管理暂行办法》（京建法〔2017〕16号）第二十条“购房份额与契税按份额计征”、第二十五条“产权份额转让与政府优先购买”；《契税法》第一条、第九条',
  dataRef='京建法〔2017〕16号 第二十条、第二十五条；契税法 第一条、第九条', source_raw='地方规章', authority='official',
  source_note='已核验北京市政府官网全文：京建法〔2017〕16号确立购房人按产权份额与政府共有产权、契税按所购份额计征、转让须转让给符合条件家庭且政府有优先购买权；首次申购免增值税、个税属国家层面共有产权房税收支持政策口径，各地（北京、上海等）另有专项规定，具体以属地现行税务公告为准。lastVerified='+V),
}
hit=0
for e in d:
    if e.get('id') in upd: e.update(upd[e['id']]); e['lastVerified']=V; hit+=1
json.dump(d,open(P,'w'),ensure_ascii=False,indent=2)
miss=[e for e in d if not e.get('source_url')]
print('updated',hit,'| 剩余缺源',len(miss),'| 覆盖率',round((492-len(miss))/492*100,1),'%')
