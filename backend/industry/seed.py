"""Manually checked historical public-source pack; never used for other industries."""
from .core import DEFAULT
INDUSTRY='新能源汽车'

def metric(name,value,unit,period,scope):return {'name':name,'value':value,'unit':unit,'period':period,'region':'中国','scope':scope}

def seed(store):
 sources=[
 {'title':'汽车工业年度运行统计 · 2024','publisher':'工业和信息化部（数据来自中国汽车工业协会）','url':'https://www.miit.gov.cn/jgsj/zbys/gzdt/art/2025/art_e4f577dfac694724a108cbdca9a612d3.html','published_at':'2025-01','period':'2024','text':'1-12月，新能源汽车产销分别完成1288.8万辆和1286.6万辆，同比分别增长34.4%和35.5%；新能源汽车新车销量达到汽车新车总销量的40.9%。\n1-12月，汽车整车出口585.9万辆，同比增长19.3%。新能源汽车出口128.4万辆，同比增长6.7%。\n（注：上述数据来自中国汽车工业协会。）','metrics':[
 metric('新能源汽车产量',1288.8,'万辆','2024','全国整车产量'),metric('新能源汽车销量',1286.6,'万辆','2024','全国整车销量'),metric('新能源汽车销量同比',35.5,'%','2024','全国整车销量同比'),metric('新能源汽车新车销量占比',40.9,'%','2024','新能源汽车销量/汽车新车总销量'),metric('新能源汽车出口量',128.4,'万辆','2024','全国整车出口量')]},
 {'title':'汽车工业年度运行统计 · 2023','publisher':'工业和信息化部（数据来自中国汽车工业协会）','url':'https://www.miit.gov.cn/jgsj/zbys/gzdt/art/2024/art_c07af594e813497fa3ea0959146010a2.html','published_at':'2024-01','period':'2023','text':'1-12月，新能源汽车产销分别完成958.7万辆和949.5万辆，同比分别增长35.8%和37.9%；新能源汽车新车销量达到汽车新车总销量的31.6%。\n1-12月，汽车整车出口491万辆，同比增长57.9%。新能源汽车出口120.3万辆，同比增长77.6%。\n（注：上述数据来自中国汽车工业协会。）','metrics':[
 metric('新能源汽车产量',958.7,'万辆','2023','全国整车产量'),metric('新能源汽车销量',949.5,'万辆','2023','全国整车销量'),metric('新能源汽车新车销量占比',31.6,'%','2023','新能源汽车销量/汽车新车总销量'),metric('新能源汽车出口量',120.3,'万辆','2023','全国整车出口量')]},
 {'title':'新能源汽车购置税减免政策 · 公告摘要','publisher':'财政部、税务总局、工业和信息化部','url':'https://fgk.chinatax.gov.cn/zcfgk/c102416/c5207352/content.html','published_at':'2023-06-19','period':'2024—2027','text':'对购置日期在2024年1月1日至2025年12月31日期间的新能源汽车免征车辆购置税，其中，每辆新能源乘用车免税额不超过3万元；对购置日期在2026年1月1日至2027年12月31日期间的新能源汽车减半征收车辆购置税，其中，每辆新能源乘用车减税额不超过1.5万元。\n享受车辆购置税减免政策的新能源汽车，是指符合新能源汽车产品技术要求的纯电动汽车、插电式混合动力（含增程式）汽车、燃料电池汽车。','metrics':[]},
 {'title':'新能源汽车产业发展规划 · 产业链与技术框架','publisher':'国务院办公厅；国家发展改革委网站公开转载','url':'https://www.ndrc.gov.cn/fggz/fzzlgh/gjjzxgh/202111/t20211101_1302487_ext.html','published_at':'2021-11-01','period':'2021—2035','text':'以动力电池与管理系统、驱动电机与电力电子、网联化与智能化技术为“三横”，构建关键零部件技术供给体系。开展先进模块化动力电池与燃料电池系统技术攻关，探索新一代车用电机驱动系统解决方案，加强智能网联汽车关键零部件及系统开发，突破计算和控制基础平台技术、氢燃料电池汽车应用支撑技术等瓶颈。\n引导汽车、能源、交通、信息通信等跨领域合作，建立面向未来出行的新能源汽车与智慧能源、智能交通融合创新平台，联合攻关基础交叉关键技术，提升新能源汽车及关联产业融合创新能力。','metrics':[]}
 ]
 ids=[]
 for s in sources:
  ids.append(store.add_source({**s,'industry':INDUSTRY,'region':'中国','kind':'public_excerpt','verification':'公开网页人工核对的历史节选，原始全文以链接为准，非实时更新','sample':True})['id'])
 return {'industry':INDUSTRY,'region':'中国','period':'2023—2024','purpose':'行业全景','questions':['需求扩张与竞争盈利能否同步？'],'chapters':DEFAULT,'source_ids':ids,'mode':'compiled'}

def compiled(key,hits,nums):
 def n(name,period):return next(('[[%s]]'%n['id'] for n in nums if n['name']==name and n['period']==period),'')
 if not hits:return None
 v={'evidence_ids':[p['id'] for p in hits],'status':'insufficient','conclusion':'目前来源不足以对这一专题形成完整判断。','analysis':'现有公开资料可用于建立研究线索，但不能代替本专题所需的同口径数据。','implication':'应补充对应企业、区域或细分产品资料后，再判断竞争优势与投资回报。','gaps':['补充本专题的直接来源和可比较指标。']}
 sample=bool(nums) and n('新能源汽车销量','2024') and n('新能源汽车销量','2023')
 # These are explicitly authored reference notes, not disguised model generations.
 if key=='market' and sample:
  v.update(status='analyzed',conclusion='整车需求规模扩大，但不能从销量增长直接推断行业利润同步增长。',analysis='年度新能源汽车销量从'+n('新能源汽车销量','2023')+'增加至'+n('新能源汽车销量','2024')+'；新车销量占比从'+n('新能源汽车新车销量占比','2023')+'升至'+n('新能源汽车新车销量占比','2024')+'。这些是整车实物销量与结构指标，不是货币市场规模。',implication='行业研究应进一步核查平均售价、车型结构和利润率：需求扩张提供量的基础，价值能否留在整车企业仍取决于竞争和成本传导。',gaps=['尚无按金额统计的市场规模、终端零售和企业盈利可比数据。'])
 elif key=='scope':v.update(status='analyzed',conclusion='先明确研究对象和口径，再讨论行业增长与机会。',analysis='本轮只依据用户选择的地域、观察期与公开来源展开。产量、整车销量、出口量、政策目标分别登记，不能用某一项替代整个产业价值。',implication='历史资料的结论只适用于相应时期；新增公告或统计修订需要新建版本复核。',gaps=[])
 elif sample and key=='chain':v.update(status='analyzed',conclusion='产业链研究应同时观察核心零部件、整车集成和配套基础设施。',analysis='规划把电池与管理系统、电机与电力电子、网联化与智能化纳入技术供给体系，并涉及能源交通协同。整车交付规模的扩大取决于各环节的配套能力，环节盈利还受到各自成本结构与议价能力影响。',implication='后续应分别采集材料价格、关键零部件成本、整车盈利和基础设施利用情况，识别瓶颈与价值转移。',gaps=['缺少各环节利润率及成本曲线，不能直接排序投资价值。'])
 elif sample and key=='policy':v.update(status='analyzed',conclusion='购置税减免和产业规划分别通过购车成本和研发、配套设施安排影响产业发展条件。',analysis='购置税减免公告规定不同购置阶段的优惠方式及适用条件；产业规划则提出技术、基础设施与协同方向。税收优惠直接作用于符合条件的购置交易，技术方向主要涉及生产和配套体系的长期调整。',implication='应记录政策的生效期与观察期，并用价格、购车需求和配套设施数据验证传导，不能把规划目标当成已经实现的结果。',gaps=['尚未识别政策对销量增长的独立因果贡献。'])
 elif sample and key=='trends':v.update(status='analyzed',conclusion='销量规模与渗透率的变化共同构成评估需求扩张的基础，价值分配取决于产品结构、价格与成本的演变。',analysis='销量和新车销量占比提升体现新能源汽车在新增购置需求中的渗透。盈利表现取决于终端价格、单车成本与固定投入的共同变化。',implication='优先观察产品结构、价格与利润率是否同步改善，以及配套能力能否跟上需求。未来规模预测需单列假设和情景，不将历史增速机械外推。',gaps=['未生成未来市场规模预测；缺少可验证的价格和成本假设。'])
 elif sample and key=='risks':v.update(status='analyzed',conclusion='价格竞争、成本传导与政策切换是新能源汽车企业经营风险的主要观察维度。',analysis='产销量统计能验证需求数量，不能直接验证单车利润和资本回报；规划方向及税收安排也不能证明全部项目具备商业可行性。',implication='建立价格、利润率、库存、供应链约束与政策执行的观察清单；只有获得后续证据后，才能上调或下调具体判断。',gaps=['需要企业和终端销售资料进一步验证风险程度。'])
 return v
