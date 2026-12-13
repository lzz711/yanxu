from __future__ import annotations
import asyncio,uuid,re,json
from contextlib import asynccontextmanager
from html import escape
from typing import Literal,Annotated
from fastapi import FastAPI,HTTPException,Request
from fastapi.responses import FileResponse,Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel,Field,ConfigDict
from app.config import Settings
from .core import ROOT,CHAPTERS,DEFAULT,Store,sha,dumps,now,render_numbers,publication,TOKEN,literal_checks
from .bibliography import bibliography, entry
from .engine import Runner,freeze
from .completion import unresolved_request
from .seed import seed
from .numeric_evidence import plain_text
from . import editorial,ingest,ocr,model_config
from . import timing
from .evidence_quality import source_state
from .assistant import Assistant
from .acquisition import community_url
from .planning import PRESETS,build_plan,validate_brief,chapter_keys,metadata,plan_changes
from .quality import dashboard as quality_dashboard, observe_start, observe_finish

class Strict(BaseModel):model_config=ConfigDict(extra='forbid')
class Brief(Strict):
 industry:str=Field(min_length=2,max_length=100)
 region:str=Field(default='中国',min_length=1,max_length=60)
 period:str=Field(default='2020—2030',min_length=4,max_length=40)
 purpose:str=Field(default='行业全景',max_length=80)
 questions:list[str]=Field(default_factory=list,max_length=6)
 chapters:list[str]=Field(default_factory=lambda:DEFAULT.copy(),max_length=8)
 section_questions:dict[str,str]=Field(default_factory=dict)
 chapter_words:dict[str,Annotated[int,Field(strict=True,ge=100,le=30000)]]=Field(default_factory=dict)
 custom_sections:list[str]=Field(default_factory=list)
 source_ids:list[str]=Field(default_factory=list,max_length=20)
 collect_public:bool=False
 community_links:list[str]=Field(default_factory=list,max_length=8)
 report_length:Literal['brief','standard','detailed','custom']='standard'
 report_words:int|None=Field(default=None,ge=1000,le=30000,strict=True)
 mode:Literal['ai','compiled']='compiled'
class Metric(Strict):
 name:str=Field(min_length=1,max_length=120)
 value:float=Field(allow_inf_nan=False,strict=True)
 unit:str=Field(min_length=1,max_length=30)
 period:str=Field(min_length=1,max_length=60)
 scope:str=Field(min_length=1,max_length=150)
class Source(Strict):
 title:str=Field(default='',max_length=180)
 industry:str=Field(min_length=2,max_length=100)
 region:str=Field(default='中国',max_length=60)
 period:str=Field(default='',max_length=60)
 publisher:str=Field(default='用户登记，未独立确认',max_length=100)
 published_at:str=Field(default='',max_length=40)
 text:str=Field(default='',max_length=250000)
 url:str=Field(default='',max_length=2000)
 metrics:list[Metric]=Field(default_factory=list,max_length=20)
class Command(Strict):
 request_id:str=Field(min_length=8,max_length=100)
 allow_uncertain:bool=False

class RewriteChapter(Strict):
 request_id:uuid.UUID

class Discuss(Strict):
 request_id:str=Field(min_length=8,max_length=100)
 message:str=Field(min_length=2,max_length=1500)
class ApplyPlan(Strict):
 base_sha256:str=Field(min_length=64,max_length=64)

@asynccontextmanager
async def lifespan(app):
 app.state.store=Store();app.state.store.recover();app.state.settings=Settings(llm_max_retries=1,llm_timeout_s=80,db_path=ROOT/'data/industry.db',auto_evaluate_interval_h=0)
 app.state.settings=model_config.from_disk(app.state.settings,app.state.store.path.parent/'model.env')
 app.state.seed=seed(app.state.store);app.state.runner=Runner(app.state.store,app.state.settings);app.state.jobs={};app.state.assistant=Assistant(app.state.store,app.state.settings)
 yield
 for job in list(app.state.jobs.values()):job.cancel()
 await asyncio.gather(*list(app.state.jobs.values()),return_exceptions=True)
 await app.state.assistant.close()

app=FastAPI(title='研序 · AI产业研究',lifespan=lifespan)
from .assistant_routes import install as install_assistant
install_assistant(app)
model_config.install(app)
def record(id):
 r=app.state.store.get(id)
 if not r:raise HTTPException(404,'研究不存在')
 return r

@app.get('/api/capabilities')
def caps(request: Request):
 s=app.state.settings
 office_sample={**app.state.seed,'chapters':['scope','market','chain','policy','trends','risks'],
                'questions':['中国新能源汽车行业需求在观察期如何变化？']}
 return {'version':'industry-0.3-optional-sources','execution_timing':'active_time_v1','public_search':'deepseek_search_fetch_v1','evidence_states':'evidence_states_v1','ai_available':bool(s.llm_api_key) and not s.offline_mode,'model':s.llm_quick_model,'port':request.url.port,'chapters':{k:{'title':v[0],'actor':v[1],'task':v[2]} for k,v in CHAPTERS.items()},'presets':PRESETS,'sample':app.state.seed,'office_sample':office_sample,'isolation':'独立数据与运行端口'}
@app.get('/api/projects')
def projects():return [{'id':r['id'],'brief':r['brief'],'status':r['status'],'outcome':r.get('outcome'),'report_ready':r['report_ready'],'report_state':r['report_state'],'report_completion':r['report_completion'],'updated_at':r['updated_at'],'source_count':len(r['sources']),'chapter_count':len(r['sections']),'chapter_rewrite_running':any(v.get('status')=='running' for v in r.get('chapter_rewrites',{}).values())} for r in map(publication,app.state.store.list())]
@app.get('/api/research-quality')
def research_quality():
 result=quality_dashboard(app.state.store.list(),publication)
 path=app.state.store.path.parent/'quality-benchmark.json'
 try:
  benchmark=json.loads(path.read_text(encoding='utf-8'))
 except (OSError,ValueError):
  benchmark=None
 if isinstance(benchmark,dict) and benchmark.get('schema_version')==1:
  result['benchmark']=benchmark
  result['north_star']['measured']=True
  measured=benchmark['arms']['assistant']
  result['guardrails']={'serious_fact_errors_measured':measured['serious_error_rate'] is not None,
                        'cost_per_usable_report_measured':measured['cost_per_ready_cny'] is not None}
 return result
@app.get('/api/sources')
def sources():return [{**s,'assessment':source_state(s)} for s in app.state.store.sources()]
@app.post('/api/sources')
async def add_source(s:Source):
 d=s.model_dump()
 if s.url:
  try:fetched=await ingest.fetch(s.url)
  except Exception:raise HTTPException(422,'链接读取失败、地址不支持或来源过大；可下载PDF上传，或粘贴原文。') from None
  d.update(fetched);d['title']=s.title or fetched.get('title') or '网页来源'
 if len(d['text'].strip())<60:raise HTTPException(422,'请提供至少六十字可核查原文')
 if not d['title']:d['title']='用户导入资料'
 for m in d['metrics']:
  if not {'name','value','unit','period','scope'}<=set(m) or any(not isinstance(m[k],str) or not m[k] or len(m[k])>150 for k in ('name','unit','period','scope')):
   raise HTTPException(422,'指标需登记名称、数值、单位、期间和统计口径')
  m['region']=s.region
 from .core import metrics as registered_metrics
 if len(registered_metrics([{**d,'id':'validation-source'}]))!=len(d['metrics']):raise HTTPException(422,'登记指标的数值和单位需一起出现在来源正文中；表格需先核对单元格及单位，不支持无来源数字或换单位')
 d.update(kind='imported',verification='用户登记信息；来源文字可核对，不代表已认证')
 return app.state.store.add_source(d)
@app.post('/api/sources/pdf')
async def add_pdf(request:Request,industry:str,region:str='中国',title:str='PDF来源',period:str='',use_ocr:bool=False):
 if int(request.headers.get('content-length','0'))>15*1024*1024:raise HTTPException(413,'PDF需小于15MB')
 raw=b''
 async for part in request.stream():
  raw+=part
  if len(raw)>15*1024*1024:raise HTTPException(413,'PDF需小于15MB')
 try:parsed=await asyncio.to_thread(ingest.pdf,raw)
 except ingest.ScannedPDF as e:
  if not use_ocr:raise HTTPException(422,str(e)) from None
  try:parsed=await ocr.recognize(raw,e.page_count,app.state.settings)
  except ValueError as exc:raise HTTPException(422,str(exc)) from None
 except Exception as e:raise HTTPException(422,str(e) if isinstance(e,ValueError) else 'PDF无法解析') from None
 file_hash=sha(raw);folder=app.state.store.path.parent/'source-files';folder.mkdir(exist_ok=True)
 path=folder/(file_hash+'.pdf')
 if not path.exists():path.write_bytes(raw)
 verification='OCR 识别，按 PDF 物理页定位；请回原页核对数值、单位和表格列' if parsed.get('extraction_method')=='deepseek_ocr' else '按PDF物理页提取；表格单位和列关系仍需原页核对'
 return app.state.store.add_source({**parsed,'title':title[:180],'industry':industry[:100],'region':region[:60],'period':period[:60],'publisher':'用户上传，发布者待核对','published_at':'','url':'','kind':'pdf','file_sha256':file_hash,'verification':verification})
@app.get('/api/sources/{id}/file')
def original_pdf(id:str):
 s=app.state.store.source(id)
 if not s or s.get('kind')!='pdf':raise HTTPException(404,'PDF来源不存在')
 path=app.state.store.path.parent/'source-files'/(s['file_sha256']+'.pdf')
 if not path.exists() or sha(path.read_bytes())!=s['file_sha256']:raise HTTPException(409,'原始PDF缺失或内容变化')
 return FileResponse(path,media_type='application/pdf',headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
def prepare_brief(b:Brief):
 try:brief=validate_brief(b.model_dump())
 except ValueError as e:raise HTTPException(422,str(e)) from None
 if any(len(link)>2000 or not community_url(link) for link in b.community_links):
  raise HTTPException(422,'社区线索请填写知乎、B 站或小红书的公开链接。')
 brief['community_links']=list(dict.fromkeys(b.community_links))
 selected=[app.state.store.source(id) for id in dict.fromkeys(b.source_ids)]
 if any(s is None for s in selected):raise HTTPException(422,'部分来源不存在')
 if any(s['industry']!=b.industry or s.get('region','中国')!=b.region for s in selected):raise HTTPException(422,'来源行业或地域与本轮不一致，请重新选择，不能借用其他行业数据')
 years=[int(y) for y in re.findall(r'(?:19|20)\d{2}',b.period)]
 if years:
  for s in selected:
   periods=[int(y) for y in re.findall(r'(?:19|20)\d{2}',s.get('period',''))]
   if periods and (min(periods)>max(years) or max(periods)<min(years)):raise HTTPException(422,'来源覆盖期与本轮观察期不相交，请调整观察期或来源')
 return brief,selected

def save_plan(r,brief,selected,*,create_once=False):
 r.update(brief=brief,research_plan=build_plan(brief))
 freeze(r,selected)
 r['source_collection']={'status':'pending' if brief['collect_public'] and brief['mode']=='ai' else 'not_requested','receipts':{}}
 return app.state.store.save(r,create_once=create_once)

@app.post('/api/projects',status_code=201)
def create(b:Brief, request_id:uuid.UUID|None=None):
 brief,selected=prepare_brief(b)
 id=sha('industry-project:'+request_id.hex)[:32] if request_id else uuid.uuid4().hex
 r=save_plan({'id':id,'status':'ready','created_at':now(),'events':[],'nodes':{},'sections':{},'review_status':'not_requested'},brief,selected,create_once=request_id is not None)
 if r['brief']!=brief:raise HTTPException(409,'这张委托单已提交。请在项目柜查看，或重新填写一张。')
 return r

@app.post('/api/projects/{id}/requirements')
async def edit_requirements(id:str,b:Brief):
 r=record(id)
 if r['status']!='ready' or r['nodes'] or r['sections'] or id in app.state.jobs:
  raise HTTPException(409,'研究已开始，请复制需求发起新一轮。')
 if any(p.get('status')=='pending' for p in r.get('plan_proposals',[])):
  raise HTTPException(409,'请等当前计划讨论结束后再修改。')
 brief,selected=prepare_brief(b)
 if brief==r['brief']:return r
 r.setdefault('plan_history',[]).append({'brief':r['brief'],'research_plan':r['research_plan'],'at':now()})
 return save_plan(r,brief,selected)
@app.get('/api/projects/{id}')
def get(id:str):
 r=publication(record(id))
 r['body_citations']=body_citations(r)
 r['bibliography']=referenced_sources(r,r['body_citations'])[0]
 r['reference_order']=[source['id'] for source in r['bibliography']]
 return r
from .plan_routes import install as install_plan_routes
install_plan_routes(app,record,Discuss,ApplyPlan,Brief)

@app.post('/api/projects/{id}/start',status_code=202)
async def start(id:str,c:Command):
 r=record(id)
 # Duplicate submission is read-only, even after its first result was lost.
 with app.state.store.conn() as conn:prior=conn.execute('SELECT 1 FROM commands WHERE project_id=? AND request_id=?',(id,c.request_id)).fetchone()
 if prior:return r
 if id in app.state.jobs:raise HTTPException(409,'该研究还有任务正在执行')
 if any(p.get('status')=='pending' for p in r.get('plan_proposals',[])):raise HTTPException(409,'计划讨论正在生成，请等待结果后再确认执行')
 if r['status'] not in ('ready','failed','interrupted','completed','needs_attention'):raise HTTPException(409,'这项研究已经在执行')
 if publication(r)['report_ready'] and r['brief']['mode']=='ai':raise HTTPException(409,'完整报告已就绪；如需改变研究需求或资料，请新建一轮')
 if r['status'] in ('completed','needs_attention') and r['brief']['mode']=='compiled':raise HTTPException(409,'资料编排版已结束，AI分析请新建一轮并确认模式')
 if unresolved_request(r) and not c.allow_uncertain:raise HTTPException(409,'存在结果未确认的模型请求，重发可能重复计费，需要明确确认')
 if r.get('source_collection',{}).get('status') in ('running','uncertain') and not c.allow_uncertain:raise HTTPException(409,'上次联网检索结果未确认，重发可能重复计费，需要明确恢复')
 if r['source_sha256']!=sha(dumps(r['sources'])):raise HTTPException(409,'来源快照已变化，停止恢复')
 if r.get('model_at_start') and r['model_at_start']!=app.state.settings.llm_quick_model:raise HTTPException(409,'模型配置已变化，请新建一轮，避免混用不同模型结果')
 if r.get('model_base_at_start') and r['model_base_at_start']!=app.state.settings.llm_base_url:raise HTTPException(409,'模型 API 地址已变化，请新建一轮')
 if r['brief']['mode']=='ai' and (not app.state.settings.llm_api_key or app.state.settings.offline_mode):raise HTTPException(503,'模型未配置，可选择明确标注的资料编排版')
 if sum(not j.done() for j in app.state.jobs.values())>=2:raise HTTPException(429,'已有两轮研究执行，请稍后再开始')
 if not app.state.store.command(id,c.request_id):return record(id)
 observe_start(r,c.request_id,now())
 r['status']='queued'
 timing.begin(r)
 if r['brief']['mode']=='ai':
  r['model_at_start']=app.state.settings.llm_quick_model
  r['model_base_at_start']=app.state.settings.llm_base_url
 app.state.store.save(r);app.state.store.event(id,'你','confirmed','已确认研究范围、来源与模式，开始本轮。')
 job=asyncio.create_task(app.state.runner.run(id,c.allow_uncertain));app.state.jobs[id]=job
 job.add_done_callback(lambda done: app.state.jobs.pop(id,None) if app.state.jobs.get(id) is done else None)
 return record(id)
@app.post('/api/projects/{id}/chapters/{key}/rewrite',status_code=202)
async def rewrite_chapter(id:str,key:str,body:RewriteChapter):
 r=record(id)
 request_id=body.request_id.hex
 if key not in chapter_keys(r['brief']):raise HTTPException(404,'不属于本轮研究的章节')
 rewrites=r.setdefault('chapter_rewrites',{})
 if rewrites.get(key,{}).get('request_id')==request_id:return publication(r)
 if id in app.state.jobs or r['status'] not in ('completed','needs_attention','failed','interrupted'):
  raise HTTPException(409,'请等当前研究任务结束后再重写')
 if r['brief']['mode']!='ai' or not r['passages']:raise HTTPException(422,'需要有已保存原文的 AI 研究')
 settings=app.state.settings
 if not settings.llm_api_key or settings.offline_mode:raise HTTPException(503,'AI 模型暂不可用')
 if sum(not j.done() for j in app.state.jobs.values())>=2:raise HTTPException(429,'已有两轮研究任务正在执行')
 if not app.state.store.command(id,request_id):return publication(r)
 rewrites[key]={'status':'running','request_id':request_id,'started_at':now(),'model':settings.llm_quick_model}
 app.state.store.save(r)
 job=asyncio.create_task(app.state.runner.rewrite(id,key,request_id))
 app.state.jobs[id]=job
 job.add_done_callback(lambda done: app.state.jobs.pop(id,None) if app.state.jobs.get(id) is done else None)
 return publication(r)
@app.post('/api/projects/{id}/{action}')
async def control(id:str,action:Literal['pause','resume','stop']):
 r=record(id);job=app.state.jobs.get(id)
 if any(v.get('status')=='running' for v in r.get('chapter_rewrites',{}).values()):raise HTTPException(409,'单章重写正在执行')
 if not job:raise HTTPException(409,'执行进程已不在，可通过恢复操作继续保存的任务')
 if action=='stop':
  job.cancel();await asyncio.gather(job,return_exceptions=True)
  latest=record(id)
  if latest['status']=='queued':
   latest['status']='interrupted';timing.stop(latest)
   observe_finish(latest,publication(latest),now());app.state.store.save(latest)
 elif action=='pause':
  r['status']='pausing';app.state.store.save(r);app.state.store.event(id,'你','pause','等待当前请求返回后暂停，已完成结果保留。')
 else:
  r['status']='running';timing.begin(r);app.state.store.save(r);app.state.store.event(id,'你','resume','继续本轮研究，已完成结果保留。');app.state.runner.control(id).set()
 return record(id)

def reference_title(source):
 return source['title'] if source.get('reference_label') else entry(source)['title']

def referenced_sources(r,body=None):
 used={pid for key in r['published_chapter_keys'] for pid in r['sections'][key].get('evidence_ids',[])}
 metric_sources={n['id']:n['source_id'] for n in r['metrics']}
 calculated=[]
 if 'competition' in r['published_chapter_keys']:
  calculated=[metric_sources[mid] for share in r.get('market_share_evidence',{}).get('outcomes',[])
              if share['status']=='calculated' for mid in share['inputs'] if mid in metric_sources]
 conflicts=[metric_sources[mid] for item in r.get('evidence_quality',{}).get('cross_chapter_conflicts',[])
            for mid in item['metric_ids'] if mid in metric_sources]
 cited={p['source_id'] for p in r['passages'] if p['id'] in used}|set(calculated)|set(conflicts)
 if body is None:body=body_citations(r)
 ordered=list(conflicts)
 for key,paragraphs in body.items():
  ordered.extend(sid for paragraph in paragraphs for part in paragraph for sid in part['source_ids'])
  if key=='competition':ordered.extend(calculated)
 by_id={s['id']:s for s in r['sources'] if s['id'] in cited}
 return bibliography(by_id[sid] for sid in dict.fromkeys([*ordered,*by_id]) if sid in by_id),used

def body_citations(report):
 """Plan inline references at verified claims and preserve paragraph attribution."""
 passages={p['id']:p for p in report['passages']}
 metric_sources={n['id']:n['source_id'] for n in report['metrics']}
 chapters={}
 for key in report['published_chapter_keys']:
  section=report['sections'][key]
  paragraphs=dict.fromkeys(paragraph.strip() for field in editorial.body_fields(section)
                           for paragraph in re.split(r'\n\s*\n',section.get(field,'') or '') if paragraph.strip())
  refs={pid:passages[pid] for pid in section.get('evidence_ids',[]) if pid in passages}
  chapter=[]
  seen_sources=set()
  for paragraph in paragraphs:
   explicit=[refs[pid] for pid in section.get('paragraph_evidence',{}).get(paragraph,[]) if pid in refs]
   candidates=explicit or list(refs.values())
   candidate_ids=[p['id'] for p in candidates]
   candidate_sources={p['source_id'] for p in candidates}
   placed=set()
   parts=[]
   for sentence in filter(None,re.split(r'(?<=[。！？])',paragraph)):
    sources={metric_sources[n] for n in TOKEN.findall(sentence) if n in metric_sources}
    sources &= candidate_sources
    for item in literal_checks({'evidence_ids':candidate_ids,'analysis':sentence},candidates):
     if len(item['source_ids'])==1:
      sources.update(item['source_ids'])
    parts.append({'text':sentence,'source_ids':sorted(sources-placed)})
    placed.update(sources)
   if parts and explicit:
    parts[-1]['source_ids'].extend(sorted(candidate_sources-placed))
    placed.update(candidate_sources)
   seen_sources.update(placed)
   chapter.append(parts)
  if chapter and not any(section.get('paragraph_evidence',{}).get(p) for p in paragraphs):
   chapter[-1][-1]['source_ids'].extend(sorted({p['source_id'] for p in refs.values()}-seen_sources))
  chapters[key]=chapter
 return chapters

def markdown(r,annotations=False):
 b=r['brief']
 mode='资料编排版' if b['mode']!='ai' else ('AI 辅助研究 · 已复核' if r['report_ready'] else 'AI 辅助研究')
 keys=chapter_keys(b)
 published=set(r['published_chapter_keys'])
 chapters=[(i,key) for i,key in enumerate(keys,1) if key in published]
 body=body_citations(r)
 sources,used=referenced_sources(r,body)
 source_numbers={sid:i for i,s in enumerate(sources,1) for sid in s['aliases']}
 passages={p['id']:p for p in r['passages']}
 out=[f"# {b['region']}{b['industry']}行业研究",f"观察期：{b['period']}｜研究目标：{b['purpose']}｜{mode}"]
 if not r['report_ready']:
  out[0]+=' · 阶段成果'
  out+=[f"已采用 {len(published)}/{len(keys)} 章。"]
 def citations(ids):
  numbers={source_numbers.get(passages.get(pid,{}).get('source_id')) for pid in ids}
  return ''.join(f'[{i}]' for i in sorted(n for n in numbers if n is not None))
 findings=r['report_summary']['findings']
 if findings:
  out+=['## 报告摘要']
  for item in findings:
   out+=[f"**{metadata(b,item['key'])[0]}**  "+render_numbers(item['text'],r['metrics'])]
 for item in r.get('evidence_quality',{}).get('cross_chapter_conflicts',[]):
  index_by_metric={n['id']:source_numbers.get(n['source_id']) for n in r['metrics']}
  claims=[]
  for claim in item['claims']:
   refs=''.join(f'[{i}]' for i in sorted({index_by_metric.get(mid) for mid in claim['metric_ids']} - {None}))
   claims.append(f"{metadata(b,claim['chapter'])[0]}：{claim['value']:g}{item['unit']}"+(' '+refs if refs else ''))
  out+=[f"{item['name']}（{item['period']}，{item['region']}）存在披露差异。"+'，'.join(claims)+'。']
 if chapters:
  entries=[f'{index:02d}　{metadata(b,key)[0]}' for index,key in chapters]
  if annotations and used:entries.append('附录：引用原文')
  if sources:entries.append('参考文献')
  out+=['## 目录', '\n'.join(f'- {entry}' for entry in entries)]
 for index,key in chapters:
  out+=[f"## {index:02d}　{metadata(b,key)[0]}"]
  for paragraph in body[key]:
   text=[]
   for part in paragraph:
    sentence=render_numbers(part['text'],r['metrics'])
    marks=''.join(f'[{number}]' for number in sorted({source_numbers[sid] for sid in part['source_ids'] if sid in source_numbers}))
    text.append(re.sub(r'([。！？]?)$',lambda m:marks+m[0],sentence,count=1) if marks else sentence)
   out.append(''.join(text))
  if key=='competition':
   by_metric={n['id']:n for n in r['metrics']}
   for share in r.get('market_share_evidence',{}).get('outcomes',[]):
    if share['status']!='calculated':continue
    numerator,denominator=[by_metric[mid] for mid in share['inputs']]
    inputs=' ÷ '.join(f"{render_numbers('[['+n['id']+']]',r['metrics'])} [{source_numbers[n['source_id']]}]"
                      for n in (numerator,denominator))
    out+=[f"**销量份额（程序核算）**  {share['company']} · {share['period']} · {share['region']} · {share['channel']} · {inputs} = {share['value']:g}%。"]
 if annotations and used:
  out+=['## 附录：引用原文']
  for p in r['passages']:
   if p['id'] in used:
    s=sources[source_numbers[p['source_id']]-1]
    out += [f"{citations([p['id']])} {reference_title(s)}"+(f" · PDF物理页{p['page']}" if p.get('page') else ''),
            plain_text(p['text'])]
 if sources:out+=['## 参考文献']
 for i,source in enumerate(sources,1):
  label=source['reference_label']
  url=source['url']
  if url:
   label=label.replace('[',r'\[').replace(']',r'\]')
   label=f'[{label}](<{url}>)'
  out.append(f'[{i}] {label}')
 return '\n\n'.join(out)
@app.get('/api/projects/{id}/export')
def export(id:str,format:Literal['md','json','html']='md',partial:bool=False,annotations:bool=False,preview:bool=False):
 r=publication(record(id))
 if format=='json':return Response(dumps(r),media_type='application/json',headers={'Content-Disposition':f'attachment; filename="industry-{id}.json"'})
 if not r['sources'] or (not r['sections'] and r.get('report_state')!='evidence'):raise HTTPException(409,'尚未形成有来源的章节结果，请先完成资料准备和调研；可导出JSON查看计划记录')
 if not r['report_ready'] and r.get('report_state')!='evidence' and not partial:raise HTTPException(409,'所选章节或整体验证尚未完成，不能导出完整研报。可返回工作区恢复，或明确选择导出阶段成果。')
 text=markdown(r,annotations)
 if format=='md':return Response(text,media_type='text/markdown',headers={'Content-Disposition':f'attachment; filename="industry-{id}.md"'})
 style='''@import url("/pixel/assets/fonts/source-han-serif.css");
 body{max-width:820px;margin:20px auto;color:#20252b;font:16px/1.9 "Source Han Serif CN",SimSun,serif;padding:0 14px;overflow-wrap:anywhere}
 h1,h2,h3{line-height:1.45}h1{font-size:2.25em;margin:1em 0 .45em;text-align:center}
 .cover p{text-align:center;color:#4b5560}
 h2{font-size:1.42em;margin:0 0 .9em}h3{margin:1.2em 0 .3em}
 :is(.abstract,.contents,.bibliography)>h2{text-align:center}
 .contents ul{list-style:none;padding:0;margin:1.6em 0}.contents li{margin:.55em 0}
 .contents a{color:inherit;text-decoration:none}.contents a:hover{text-decoration:underline}
 p{white-space:pre-wrap;text-align:justify}p,li{orphans:3;widows:3}h2~p:not(.reference-entry){text-indent:2em}
 .reference-entry{display:grid;grid-template-columns:2.6em 1fr;text-align:left;line-height:1.7;margin:.75em 0;overflow-wrap:anywhere}.reference-entry a{color:inherit;text-decoration:none}.reference-entry a:hover{text-decoration:underline}button{padding:8px 12px;background:#f7f2e9;border:1px solid #ddceae;border-radius:6px;cursor:pointer}
 @media screen{body{background:#f1f2f4}.paper-part{background:white;padding:clamp(22px,6vw,64px);margin:16px 0;box-shadow:0 1px 4px #20252b25}.cover{padding-block:clamp(48px,12vw,140px)}}
 @page{size:A4;margin:22mm 21mm 23mm;@bottom-center{content:counter(page);font-size:9pt}}
 @media print{body{margin:0;padding:0;font-size:11pt}button{display:none}.paper-part+.paper-part{break-before:page}.cover{padding-top:55mm}h1,h2,h3{break-after:avoid}li,.reference-entry{break-inside:avoid}}
 '''
 toolbar='' if preview else '<button onclick="window.print()">打印 / 另存 PDF</button>'
 # Each block stays escaped, even when a source contains markup.
 def block(p,part):
  for level in (1,2,3):
   prefix='#'*level+' '
   if p.startswith(prefix) and '\n' not in p:return f'<h{level}>'+escape(p[len(prefix):])+f'</h{level}>'
  if part=='bibliography' and (label:=re.match(r'^\[(\d+)\] ',p)):
   index=int(label[1])-1
   if 0<=index<len(sources):
    source=sources[index]
    url=source['url']
    label=escape(source['reference_label'])
    if url:label='<a href="'+escape(url,quote=True)+'" target="_blank" rel="noopener noreferrer">'+label+'</a>'
    return f'<p class="reference-entry"><span>[{index+1}]</span><span>{label}</span></p>'
  if p.startswith('**') and '**  ' in p:
   label,body=p[2:].split('**  ',1)
   return '<p><strong>'+escape(label)+'</strong>　'+escape(body)+'</p>'
  if p and all(line.startswith('- ') for line in p.splitlines()):
   if part=='contents':
    return '<ul>'+''.join(f'<li><a href="#{section_anchor(line[2:])}">{escape(line[2:])}</a></li>' for line in p.splitlines())+'</ul>'
   return '<ul>'+''.join('<li>'+escape(line[2:])+'</li>' for line in p.splitlines())+'</ul>'
  numbered=[re.fullmatch(r'(\d+)\. (.+)', line) for line in p.splitlines()]
  if numbered and all(numbered) and all(int(item[1])==index for index,item in enumerate(numbered,1)):
   return '<ol>'+''.join('<li>'+escape(item[2])+'</li>' for item in numbered)+'</ol>'
  return ('<p class="reference-entry">' if part=='bibliography' else '<p>')+escape(p)+'</p>'
 sources,_=referenced_sources(r)
 named_parts={'报告摘要':'abstract','目录':'contents','参考文献':'bibliography','附录：引用原文':'appendix'}
 def section_anchor(title):
  if title in named_parts:return named_parts[title]
  match=re.match(r'^(\d+)　',title)
  return 'chapter-'+match[1] if match else 'body'
 contents=['<section class="paper-part cover">']
 part='cover'
 for paragraph in (p.strip() for p in text.split('\n\n') if p.strip()):
  if paragraph.startswith('## ') and '\n' not in paragraph:
   title=paragraph[3:]
   next_part=section_anchor(title)
   if title in named_parts or next_part.startswith('chapter-'):
    part=named_parts.get(title,'chapter')
    contents.append(f'</section><section class="paper-part {part}" id="{next_part}">')
  contents.append(block(paragraph,part))
 contents.append('</section>')
 html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>行业研究</title><style>'+style+'</style></head><body>'+toolbar+''.join(contents)+'</body></html>'
 return Response(html,media_type='text/html',headers={'X-Content-Type-Options':'nosniff'})

BUILD=ROOT/'frontend/industry-app/dist'
PIXEL_BUILD=ROOT/'frontend/pixel-app/dist'
if BUILD.exists():app.mount('/assets',StaticFiles(directory=BUILD/'assets'),name='assets')
if PIXEL_BUILD.exists():app.mount('/pixel/assets',StaticFiles(directory=PIXEL_BUILD/'assets'),name='pixel-assets')
@app.get('/')
def home():return FileResponse(BUILD/'index.html',headers={'Cache-Control':'no-cache'})
@app.get('/pixel/')
def pixel_home():return FileResponse(PIXEL_BUILD/'index.html',headers={'Cache-Control':'no-cache'})
