"""Research goals are chapter presets; final chapter choices are authoritative."""
import re
from .core import CHAPTERS,sha,dumps
from . import writing

PRESETS={
 '行业全景':['scope','market','chain','competition','policy','regional','trends','risks'],
 '市场进入':['scope','market','chain','competition','policy','regional','risks'],
 '产业链分析':['scope','market','chain','competition','risks'],
 '竞争研究':['scope','market','chain','competition','risks'],
 '专题研究':['scope','risks'],
}
QUERIES={'market':'产量 销量 市场规模 供需 同比 出口','chain':'产业链 上游 中游 下游 技术 供应链 价值分布','competition':'企业 竞争 市场份额 排名 集中度','policy':'政策 税收 规划 标准 生效 条件','regional':'地区 区域 城市 集群','trends':'趋势 增长 需求 技术 机会','risks':'风险 成本 政策 约束 竞争','scope':'行业 口径 定义 统计'}

def chapter_keys(b):return list(b.get('chapters',[]))+['custom_'+str(i+1) for i in range(len(b.get('custom_sections',[])))]
def metadata(b,key):
 if key in CHAPTERS:return CHAPTERS[key]
 if key.startswith('custom_'):
  title=b.get('custom_sections',[])[int(key.split('_')[1])-1]
  return title,'专题研究员','直接研究“'+title+'”，给出结论、机制和研究含义；只使用本轮原文。'
 raise KeyError(key)

def build_plan(b):
 tasks=[]
 lengths=writing.budgets(b,chapter_keys(b))
 for key in chapter_keys(b):
  title,actor,base=metadata(b,key)
  focus=b.get('section_questions',{}).get(key,'').strip()
  if key.startswith('custom_'):focus=title+('；'+focus if focus else '')
  task=base+(' 本章重点问题：'+focus+'。请在结论中直接回应该问题，并在分析中解释依据和机制。' if focus else '')
  query=' '.join([QUERIES.get(key,title)]*3+[focus])
  tasks.append({'key':key,'title':title,'actor':actor,'task':task,'focus':focus,'query':query,'target_words':lengths[key],'writing_parts':len(writing.chunks(lengths[key]))})
 plan={'version':4,'tasks':tasks,'purpose':b['purpose'],'mode':b['mode'],'writing':{'target_words':writing.target_words(b),'mode':b.get('report_length','standard'),'applies':b['mode']=='ai'},'summary':'按最终选择的章节与本章问题研究；目标名称仅用于推荐板块。','legacy_questions':b.get('questions',[])}
 plan['sha256']=sha(dumps(plan));return plan

def validate_brief(b):
 period=re.fullmatch(r'\s*((?:19|20)\d{2})年?(?:\s*[—–至~～-]\s*((?:19|20)\d{2})年?)?\s*',b['period'])
 if not period:raise ValueError('请填写四位起始年和终止年')
 first,last=period[1],period[2] or period[1]
 if first>last:raise ValueError('终止年不能早于起始年')
 b['period']=first if first==last else first+'—'+last
 mode=b.get('report_length','standard')
 if mode not in (*writing.PRESETS,'custom'):raise ValueError('请选择有效报告篇幅')
 if mode=='custom' and (type(b.get('report_words')) is not int or not writing.MIN_WORDS<=b['report_words']<=writing.MAX_WORDS):raise ValueError('自定义目标字数需在1000至30000之间')
 b['report_length']=mode
 if mode!='custom':b['report_words']=None
 if b['purpose'] not in PRESETS:raise ValueError('请选择有效研究目标')
 keys=b.get('chapters',[])
 if len(set(keys))!=len(keys) or any(k not in CHAPTERS for k in keys):raise ValueError('请选择有效且不重复的研究章节')
 b['chapters']=list(keys)
 custom=[v.strip() for v in b.get('custom_sections',[])]
 if not keys and not custom:raise ValueError('请至少选择一个常规章节或补充专题')
 if any(not v or len(v)>80 for v in custom) or len(set(custom))!=len(custom):raise ValueError('专题名称需为不重复的文本，且不超过八十字')
 allkeys=set(keys)|{'custom_'+str(i+1) for i in range(len(custom))}
 lengths=b.get('chapter_words',{})
 if not isinstance(lengths,dict) or any(k not in allkeys or type(v) is not int or not writing.MIN_CHAPTER_WORDS<=v<=writing.MAX_CHAPTER_WORDS for k,v in lengths.items()):raise ValueError('章节字数需属于已选章节，且为100至30000之间的整数')
 if sum(writing.budgets(b,chapter_keys(b)).values())>writing.MAX_WORDS:raise ValueError('各章节目标合计不能超过30000字，请减少单章字数或章节')
 notes=b.get('section_questions',{})
 if not isinstance(notes,dict) or any(k not in allkeys or not isinstance(v,str) or len(v)>600 for k,v in notes.items()):raise ValueError('本章问题需属于已选章节，且每章不超过六百字')
 if any(not isinstance(q,str) or len(q)>500 for q in b.get('questions',[])):raise ValueError('研究问题过长')
 b['custom_sections']=custom
 return b

def plan_changes(before,after):
 old=set(chapter_keys(before));new=set(chapter_keys(after));out=[]
 for key in chapter_keys(after):
  if key not in old:out.append('新增章节：'+metadata(after,key)[0])
 for key in chapter_keys(before):
  if key not in new:out.append('移除章节：'+metadata(before,key)[0])
 for key in chapter_keys(after):
  if key not in old:continue
  if metadata(before,key)[0]!=metadata(after,key)[0]:out.append('调整专题：'+metadata(after,key)[0])
  if before.get('section_questions',{}).get(key,'')!=after.get('section_questions',{}).get(key,''):out.append('调整本章问题：'+metadata(after,key)[0])
  if writing.budgets(before,chapter_keys(before)).get(key)!=writing.budgets(after,chapter_keys(after)).get(key):out.append('调整目标字数：'+metadata(after,key)[0])
 return out or ['章节范围未改变，仅补充了计划说明。']
