from __future__ import annotations
import hashlib, json, re, math, sqlite3, uuid
from copy import deepcopy
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from contextlib import contextmanager
from . import timing
from . import writing
from .diagnostics import failure
from . import editorial
from . import evidence_quality
from .numeric_evidence import plain_text
from .market_share import share_evidence
from .quality import observe_finish

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data'
CHAPTERS={
 'scope':('范围与研究口径','研究主控','界定行业边界、地域和观察期，说明来源的覆盖范围。'),
 'market':('市场规模与供需','市场研究员','分析产量、销量、增长及结构，区分实物规模和货币规模。'),
 'chain':('产业链与价值分布','产业链研究员','分析上中下游依赖、价值传导与可验证的瓶颈。'),
 'competition':('竞争格局与企业','竞争研究员','比较企业和产品；仅在同口径数据齐全时计算份额。'),
 'policy':('政策与发展环境','政策研究员','区分政策目标、已实施规则和实际效果，核对时点。'),
 'regional':('区域布局与差异','区域研究员','比较地域条件、产业集群与需求差异，避免跨口径排序。'),
 'trends':('趋势与机会研判','趋势研究员','从证据推导驱动因素与条件，不编造未来市场规模。'),
 'risks':('风险与验证清单','风险研究员','分析需求、成本、政策、竞争风险及后续观察指标。'),
}
DEFAULT=['scope','market','chain','competition','policy','trends','risks']
def now():return datetime.now(timezone.utc).isoformat(timespec='seconds')
def sha(x):return hashlib.sha256((x if isinstance(x,bytes) else str(x).encode())).hexdigest()
def dumps(x):return json.dumps(x,ensure_ascii=False)

class Store:
 def __init__(self,path=None):
  DATA.mkdir(exist_ok=True);self.path=Path(path or DATA/'industry.db')
  with self.conn() as c:
   c.executescript('CREATE TABLE IF NOT EXISTS sources(id TEXT PRIMARY KEY,data TEXT NOT NULL);CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,data TEXT NOT NULL);CREATE TABLE IF NOT EXISTS commands(project_id TEXT,request_id TEXT,PRIMARY KEY(project_id,request_id));')
 @contextmanager
 def conn(self):
  c=sqlite3.connect(self.path,timeout=20)
  try:
   with c:yield c
  finally:c.close()
 def get(self,id):
  with self.conn() as c:r=c.execute('SELECT data FROM projects WHERE id=?',(id,)).fetchone()
  return json.loads(r[0]) if r else None
 def save(self,r,*,create_once=False):
  r['updated_at']=now()
  with self.conn() as c:
   if create_once:
    c.execute('INSERT OR IGNORE INTO projects VALUES(?,?)',(r['id'],dumps(r)))
    return json.loads(c.execute('SELECT data FROM projects WHERE id=?',(r['id'],)).fetchone()[0])
   c.execute('INSERT OR REPLACE INTO projects VALUES(?,?)',(r['id'],dumps(r)))
  return r
 def event(self,id,actor,kind,text,**extra):
  r=self.get(id);r['events'].append({'id':uuid.uuid4().hex,'at':now(),'actor':actor,'kind':kind,'text':text,**extra});self.save(r)
 def list(self):
  with self.conn() as c:rows=c.execute('SELECT data FROM projects ORDER BY rowid DESC LIMIT 80').fetchall()
  return [json.loads(r[0]) for r in rows]
 def source(self,id):
  with self.conn() as c:r=c.execute('SELECT data FROM sources WHERE id=?',(id,)).fetchone()
  return json.loads(r[0]) if r else None
 def sources(self):
  with self.conn() as c:return [json.loads(r[0]) for r in c.execute('SELECT data FROM sources ORDER BY rowid DESC')]
 def add_source(self,s):
  s={**s,'id':'S-'+sha(dumps({k:v for k,v in s.items() if k not in ('id','ingested_at')}))[:12],'ingested_at':now()}
  with self.conn() as c:c.execute('INSERT OR IGNORE INTO sources VALUES(?,?)',(s['id'],dumps(s)))
  return self.source(s['id'])
 def command(self,id,rid):
  with self.conn() as c:
   try:c.execute('INSERT INTO commands VALUES(?,?)',(id,rid));return True
   except sqlite3.IntegrityError:return False
 def recover(self):
  for r in self.list():
   # The last persisted update is the last known execution point. Do not count
   # server downtime as research time or lose it when recovery itself saves.
   if r.get('runtime',{}).get('running_since'):
    timing.stop(r,r.get('updated_at'));r['runtime']['estimated']=True;self.save(r)
   changed=False
   for rewrite in r.get('chapter_rewrites',{}).values():
    if rewrite.get('status')=='running':
     rewrite.update(status='interrupted',reason='服务中断，已保留原章。',finished_at=now());changed=True
   for p in r.get('plan_proposals',[]):
    if p.get('status')=='pending':p['status']='unconfirmed';changed=True
   if changed:self.save(r)
   if r.get('source_collection',{}).get('status')=='running':
    r['source_collection']['status']='uncertain';self.save(r)
   if r['status'] in ('running','queued','paused','pausing'):
    r['status']='interrupted'
    for n in r['nodes'].values():
     if n['status']=='running':n['status']='uncertain'
    self.save(r)
   if 'first_delivery' in r and 'finished_at' not in r['first_delivery'] and r['status'] in ('completed','needs_attention','failed','interrupted'):
    observe_finish(r,publication(r),r.get('updated_at') or now());self.save(r)

def terms(text):
 out=[]
 for x in re.findall(r'[\u3400-\u9fff]+|[a-zA-Z]{2,}',text.lower()):
  out.extend([x[i:i+2] for i in range(len(x)-1)] if '\u3400'<=x[0]<='\u9fff' else [x])
 return Counter(out)

def passages(sources):
 out=[]
 for s in sources:
  for pi,page in enumerate(s.get('pages') or [s['text']],1):
   for start in range(0,len(page),700):
    text=page[start:start+1000].strip()
    if len(text)<20:continue
    out.append({'id':'P-'+sha(s['id']+str(pi)+str(start))[:12],'source_id':s['id'],'title':s['title'],'page':pi if s.get('pages') else None,'text':text,'industry':s['industry'],'period':s.get('period',''),'region':s.get('region','')})
  # Keep each registered figure's full sentence available to retrieval, even
  # when a long page's regular windows split the year/name from the value.
  original=re.sub(r'\s+','',plain_text(s['text']))
  for n in s.get('metrics',[]):
   quote=n.get('quote','')
   if n.get('registration_version')!=2 or not quote or re.sub(r'\s+','',quote) not in original:continue
   out.append({'id':'P-'+sha(s['id']+'quote'+quote)[:12],'source_id':s['id'],'title':s['title'],'page':None,'text':quote,'industry':s['industry'],'period':n['period'],'region':n.get('region',''),'metric_quote':True})
 return out

def retrieve(query,items,limit=5):
 q=terms(query);scored=[]
 for p in items:
  t=terms(p['text']+' '+p['title']);score=sum(min(n,t[k]) for k,n in q.items())/(1+len(p['text'])/2000)
  if score>0:scored.append((score,p))
 return [p for _,p in sorted(scored,key=lambda v:-v[0])[:limit]]

def chapter_passages(query,items,limit=10):
 """Reserve space for distinct sources instead of one page filling context."""
 ranked=retrieve(query,items,len(items));out=[];counts=Counter()
 for cap in (1,2):
  for p in ranked:
   if p in out or counts[p['source_id']]>=cap:continue
   out.append(p);counts[p['source_id']]+=1
   if len(out)==limit:return out
 return out

def metrics(sources):
 out=[]
 for s in sources:
  for m in s.get('metrics',[]):
   if not isinstance(m.get('value'),(int,float)) or isinstance(m['value'],bool) or not math.isfinite(m['value']):continue
   literal=str(m['value'])
   if '.' in literal:literal=literal.rstrip('0').rstrip('.')
   original=re.sub(r'\s+','',plain_text(s['text'])).replace(',','').replace('，','')
   if m.get('registration_version')==2:
    exact=m.get('literal','');raw=exact.removesuffix(m.get('unit','')).replace(',','').replace('，','')
    try:
     if float(raw)!=m['value'] or exact.replace(',','').replace('，','') not in original:continue
    except ValueError:continue
   elif not re.search(r'(?<![\d.])'+re.escape(literal)+re.escape(m.get('unit','')) ,original):continue
   if m.get('registration_version')==2:
    if not m.get('quote') or re.sub(r'\s+','',m['quote']).replace(',','').replace('，','') not in original:continue
   out.append({**m,'source_id':s['id'],'id':'N-'+sha(s['id']+dumps(m))[:12]})
 return out

TOKEN=re.compile(r'\[\[(N-[a-f0-9]{12})\]\]')
def normalize_citations(section,items):
 """Move exact known passage labels to references; never erase factual numbers."""
 out=deepcopy(section);allowed={p['id'] for p in items};refs=list(out.get('evidence_ids',[]))
 for k in ('conclusion','analysis','implication'):
  text=out.get(k,'')
  if not isinstance(text,str):continue
  for pid in re.findall(r'P-[a-f0-9]{12}',text):
   if pid not in allowed:continue
   if pid not in refs:refs.append(pid)
   text=text.replace('[['+pid+']]','').replace(pid,'')
  out[k]=re.sub(r'[（(\[]\s*[）)\]]','',text)
 out['evidence_ids']=refs
 return out

def bind_registered_literals(section,items,nums):
 """Repair format only when one cited, registered value is unambiguous.
 The raw model response remains in nodes.output; unknown figures stay blocked."""
 out=deepcopy(section);refs=set(out.get('evidence_ids',[]))
 sids={p['source_id'] for p in items if p['id'] in refs}
 grouped={}
 for n in nums:
  if n['source_id'] in sids and n.get('literal'):
   grouped.setdefault(n['literal'],[]).append(n)
 for field in ('conclusion','analysis','implication'):
  text=out.get(field,'')
  if not isinstance(text,str):continue
  text=dedupe_metric_units(text,nums)
  for literal,entries in sorted(grouped.items(),key=lambda kv:-len(kv[0])):
   identities={(n['source_id'],n['name'],n['period'],n.get('basis'),n.get('qualifier')) for n in entries}
   if len(identities)!=1:continue
   text=re.sub(literal_pattern(literal),'[['+entries[-1]['id']+']]',text)
  out[field]=text
 return out

SOURCE_LITERAL=re.compile(r'(?<![\d.])[-+−]?\d[\d,，]*(?:\.\d+)?\s*(?:万亿美元|万亿元|亿美元|亿元|万元|万美元|亿块|亿个|亿颗|亿人次|万人次|万架次|万台|万辆|万家|万吨|万枚|万颗|万次|万件|亿吨|亿次|亿件|架次|公里|千米|千克|公斤|家|位|个|台|块|颗|架|枚|发|次|吨|元|%|％|percent|billion)(?![A-Za-z\d.])')
SOURCE_LITERAL=re.compile(SOURCE_LITERAL.pattern+r'|(?<![\d.])\d+(?:\.\d+)?\s*(?:GWh|MWh|kWh)(?![A-Za-z\d.])|(?<![\d.])\d+(?:\.\d+)?(?:多|余)(?:万辆|亿元|家|吨)|(?<![\d一二三四五六七八九十百千万亿])[一二三四五六七八九十百千万亿]+(?:亿元|万元|万辆|万台)')
CHINESE_RATIO=r'[一二三四五六七八九十两]+(?:成(?:以上|以下|左右)?|分之[一二三四五六七八九十]+)'
SOURCE_LITERAL=re.compile(
 r'(?<![\d.])\d[\d,，]*(?:\.\d+)?\s*(?:万亿\s*(?:Token|次)|万亿(?![美元次欧港英日]|\s*Token)|万张|张|项|倍)(?![A-Za-z\d.])|'
 r'(?<![A-Za-z\d.])PUE(?:值)?\s*\d+(?:\.\d+)?(?:\s*[-—–至~]\s*\d+(?:\.\d+)?)?(?![A-Za-z\d.])|'
 r'(?<![\d.])[-+−]?\d[\d,，]*(?:\.\d+)?(?:\s*[-—–至~]\s*\d+(?:\.\d+)?)?\s*'
 r'(?:万?\s*(?:[GMk]?W(?:[·.]?h|/cm[²2])?|kV|kg|V)|(?:万千瓦|千瓦|兆瓦|吉瓦)(?!时)|米|m|℃|°C|小时|分钟|天|d|省|号文)(?![A-Za-z\d.])|'
 +SOURCE_LITERAL.pattern+'|'+CHINESE_RATIO,re.I)

# Product identifiers and period/version labels are not economic measurements.
# They are accepted only as complete atoms found in a cited paragraph.
SOURCE_METADATA=re.compile(r'《[^\d《》]{1,60}[（(](?:19|20)\d{2}[)）](?:年版|版)?》|(?<![\d.])(?:19|20)\d{2}年\d{1,2}(?:[-—–至~]\d{1,2})?月(?:\d{1,2}日)?|(?<![\d.])(?:19|20)\d{2}[-—–至~](?:19|20)\d{2}年|(?<![A-Za-z\d_-])[A-Za-z]{1,8}[-]?\d[A-Za-z\d]*(?:-[A-Za-z\d]+)*(?![A-Za-z\d_-])')

def metadata_text(text):
 return re.sub(r'[-—–至~]','-',re.sub(r'\s+','',plain_text(text))).replace('，',',')

DATED_TITLE=re.compile(r'《[^《》\d]{2,60}(?:[（(]?(?:19|20)\d{2}(?:H[12]|Q[1-4])?[)）]?)(?:年版|版)?》',re.I)
DATED_EVENT=re.compile(r'(?<![\d.])(?:19|20)\d{2}年?[\u3400-\u9fff]{2,24}?(?:博览会|展览会|大会|论坛)')

POWER_NOTATION={'万千瓦':r'万(?:千瓦|kW)','万kw':r'万(?:千瓦|kW)',
                '千瓦':r'(?:千瓦|kW)','kw':r'(?:千瓦|kW)',
                '兆瓦':r'(?:兆瓦|MW)','mw':r'(?:兆瓦|MW)',
                '吉瓦':r'(?:吉瓦|GW)','gw':r'(?:吉瓦|GW)'}

def literal_pattern(literal):
 # A bare scale and a currency/count with the same digits are distinct.
 tail=r'(?![美元次欧港英日]|Token)' if literal.endswith('万亿') else ''
 if literal.upper().startswith('PUE'):tail+=r'(?![-—–至~]\d)'
 pattern=re.escape(literal)
 if power:=re.fullmatch(r'([-+−]?[\d,，]+(?:\.\d+)?)(万千瓦|万kW|千瓦|kW|兆瓦|MW|吉瓦|GW)',literal,re.I):
  pattern=re.escape(power[1])+r'\s*'+POWER_NOTATION[power[2].lower()]+r'(?![A-Za-z时])'
 elif literal.endswith(('%','％')):
  pattern=re.escape(literal[:-1])+r'(?:\\)?[%％]'
 return r'(?<![\d.+\-−])'+pattern+r'(?![\d.])'+tail

def grounded_metadata(text,items,refs):
 cited=[metadata_text(p.get('text','')) for p in items if p['id'] in refs]
 def matched(m):
  edge=r'[A-Za-z\d_-]' if re.match(r'[A-Za-z]',m[0]) else r'\d'
  return '' if any(re.search(r'(?<!'+edge+')'+re.escape(metadata_text(m[0]))+r'(?!'+edge+')',body) for body in cited) else m[0]
 text=DATED_TITLE.sub(matched,text)
 text=DATED_EVENT.sub(matched,text)
 text=SOURCE_METADATA.sub(matched,text)
 return re.sub(r'(?<![年月\d.])(?:1[0-2]|[1-9])月',lambda m:'' if any(re.search(r'(?<![\d.])'+re.escape(m[0]),body) for body in cited) else m[0],text)

def literal_checks(section,items):
 """Exact source-text matches for figures not yet in the typed registry.
 This verifies literal presence with equivalent notation; subject, dates and
 interpretation still require semantic review. Missing values are never rounded."""
 refs=set(section.get('evidence_ids',[]));cited=[(p,re.sub(r'\s+','',plain_text(p.get('text','')))) for p in items if p['id'] in refs]
 out=[]
 for field in ('conclusion','analysis','implication'):
  value=section.get(field,'')
  if not isinstance(value,str):continue
  for m in SOURCE_LITERAL.finditer(TOKEN.sub('',value)):
   literal=re.sub(r'\s+','',m[0]);matches=[p for p,body in cited if re.search(literal_pattern(literal),body,re.I)]
   if matches:out.append({'field':field,'literal':literal,'evidence_ids':[p['id'] for p in matches],'source_ids':sorted({p['source_id'] for p in matches if p.get('source_id')}),'check':'原文数值及单位相符，统计口径与解释须另行核对'})
 return out

def complete_literal_references(section,items):
 """Locate an omitted paragraph ONLY inside an already cited source. Retain
 raw responses separately; an exact number match is not semantic approval."""
 out=deepcopy(section);refs=list(out.get('evidence_ids',[]))
 sids={p['source_id'] for p in items if p['id'] in refs and p.get('source_id')}
 for field in ('conclusion','analysis','implication'):
  value=out.get(field,'')
  if not isinstance(value,str):continue
  for m in SOURCE_LITERAL.finditer(TOKEN.sub('',value)):
   literal=re.sub(r'\s+','',m[0]);pattern=literal_pattern(literal)
   candidates=[p for p in items if p.get('source_id') in sids and re.search(pattern,re.sub(r'\s+','',plain_text(p.get('text',''))),re.I)]
   if any(p['id'] in refs for p in candidates):continue
   query=terms(value[max(0,m.start()-45):m.end()+20]);ranked=sorted(candidates,key=lambda p:-sum((query&terms(p['text'])).values()))
   if ranked and sum((query&terms(ranked[0]['text'])).values())>=2:refs.append(ranked[0]['id'])
 out['evidence_ids']=list(dict.fromkeys(refs));return out

NUMBER_WRAPPER=re.compile(r'\[\[N-([^\[\]\r\n]{1,40})\]\]')

def normalize_number_wrappers(section, items):
 """Remove a malformed wrapper only when the exact labeled value is cited."""
 refs=set(section.get('evidence_ids',[]))
 cited=[re.sub(r'\s+','',plain_text(p.get('text',''))) for p in items if p['id'] in refs]
 out={**section}
 for field in ('conclusion','analysis','implication'):
  value=section.get(field)
  if not isinstance(value,str):continue
  def replace(m):
   literal=m[1].strip()
   if not re.match(r'[-+−]?\d',literal) or not SOURCE_LITERAL.fullmatch(literal):
    return m[0]
   pattern=literal_pattern(re.sub(r'\s+','',literal))
   return literal if any(re.search(pattern,body,re.I) for body in cited) else m[0]
  out[field]=NUMBER_WRAPPER.sub(replace,value)
 return out

def prepare_draft(section, items, nums):
 refs=section.get('evidence_ids') if isinstance(section,dict) else None
 if isinstance(refs,list) and all(isinstance(ref,str) for ref in refs) and any(ref.startswith('N-') for ref in refs):
  by_quote={(p['source_id'],p['text']):p['id'] for p in items}
  matches={n['id']:by_quote[(n['source_id'],n['quote'])] for n in nums
           if n.get('quote') and (n['source_id'],n['quote']) in by_quote}
  section={**section,'evidence_ids':list(dict.fromkeys(matches.get(ref,ref) for ref in refs))}
 normalized=normalize_number_wrappers(normalize_citations(section,items),items)
 return editorial.prepare(bind_registered_literals(complete_literal_references(normalized,items),items,nums))

def check_section(v,items,nums,brief=None):
 allowed={p['id'] for p in items};number_map={n['id']:n for n in nums}
 if not isinstance(v,dict) or set(v)-{'conclusion','analysis','implication','gaps','evidence_ids','status'}:raise ValueError('章节结构不正确')
 if not isinstance(v.get('gaps',[]),list) or any(not isinstance(g,str) or len(g)>500 for g in v.get('gaps',[])):raise ValueError('待补事项格式不正确')
 refs=v.get('evidence_ids',[])
 if v.get('status')=='insufficient' and v.get('gaps') and all(v.get(k)=='' for k in ('conclusion','analysis','implication')):
  if not isinstance(refs,list) or any(not isinstance(ref,str) or ref not in allowed for ref in refs):raise ValueError('章节引用不正确')
  return v
 if not refs or not set(refs)<=allowed:raise ValueError('章节没有引用本次检索到的原文')
 for key in ['conclusion','analysis','implication']:
  text=v.get(key)
  if not isinstance(text,str) or (not 4<=len(text)<=36000 and not (key=='implication' and text=='')):
   raise ValueError('分析段落缺失或过长')
  ids=TOKEN.findall(text)
  if any(n not in number_map for n in ids):raise ValueError('数值没有登记来源')
  if any(not any(p['id'] in refs and p['source_id']==number_map[n]['source_id'] for p in items) for n in ids):raise ValueError('数字与本段引用来源不一致')
  unbound=grounded_metadata(TOKEN.sub('',text),items,refs)
  cited=re.sub(r'\s+','',plain_text(' '.join(p.get('text','') for p in items if p['id'] in refs)))
  # Preserve fully stated policy dates instead of rejecting month/day digits.
  unbound=re.sub(r'(?<!\d)(?:19|20)\d{2}年\d{1,2}月(?:\d{1,2}日)?',lambda m:'' if m[0] in cited else m[0],unbound)
  years=[int(y) for y in re.findall(r'(?<!\d)(?:19|20)\d{2}(?!\d)',(brief or {}).get('period',''))]
  if years:
   # Observation metadata is known input, not an economic figure. Require 年
   # so a price, percentage or identifier cannot evade the numeric registry.
   def year_metadata(m):
    values=[int(y) for y in re.findall(r'(?:19|20)\d{2}',m[0])]
    return '' if all(min(years)<=y<=max(years) or str(y)+'年' in cited for y in values) else m[0]
   unbound=re.sub(r'(?<![\d.])(?:19|20)\d{2}(?:[—–至~-](?:19|20)\d{2})?年',year_metadata,unbound)
  # A process node or packaging designation is metadata, not a market
  # estimate. It must still occur exactly in one of the cited passages.
  unbound=re.sub(r'(?<![A-Za-z\d.])\d+(?:\.\d+)?\s*(?:nm|纳米|微米|mm|毫米|英寸|D)(?![A-Za-z\d])',lambda m:'' if re.sub(r'\s+','',m[0]) in cited else m[0],unbound)
  # Typed tokens provide the strongest metadata binding. A source-literal
  # fallback also permits exact policy parameters, rankings and raw figures
  # that conservative extraction omitted. Unknown figures remain visible to
  # the rejection check; this never strips or changes the number in the prose.
  matched={c['literal'] for c in literal_checks({**v,key:text},items) if c['field']==key}
  unbound=SOURCE_LITERAL.sub(lambda m:'' if re.sub(r'\s+','',m[0]) in matched else m[0],unbound)
  if re.search(r'\d|百分之|'+CHINESE_RATIO+r'|[一二三四五六七八九十百千万亿]+(?:亿元|万元|万辆|万台)|[<>]|https?://',unbound):
   exc=ValueError('出现未绑定指标的数字或非法标记')
   exc.details=[{'field':key,'text':unbound[max(0,m.start()-18):m.end()+18]} for m in list(re.finditer(r'\d[\w.,%％]*|百分之[一二三四五六七八九十百千万亿点]+|'+CHINESE_RATIO,unbound))[:8]]
   raise exc
 if v.get('status') not in ('analyzed','insufficient'):raise ValueError('章节状态不正确')
 return v

def render_numbers(text,nums):
 by={n['id']:n for n in nums}
 text=dedupe_metric_units(text,nums)
 return TOKEN.sub(lambda m:by[m[1]].get('display') or f"{by[m[1]]['value']:g}{by[m[1]]['unit']}" if m[1] in by else '[数值待核对]',text)

def dedupe_metric_units(text,nums):
 """Remove an exact duplicate unit only at a token's punctuation boundary."""
 for n in nums:
  if n.get('literal'):
   text=re.sub(literal_pattern(n['literal'])+r'\s*'+re.escape('[['+n['id']+']]'),'[['+n['id']+']]',text)
  unit=n.get('unit','')
  if n.get('qualifier')=='approx' and n.get('display','').startswith('约'):
   text=text.replace('约[['+n['id']+']]','[['+n['id']+']]')
  if not unit:continue
  pattern=re.escape('[['+n['id']+']]')+r'\s*'+re.escape(unit)+r'(?=[\s，。；、：！？,.!;?）)\]】]|$)'
  text=re.sub(pattern,'[['+n['id']+']]',text)
 return text

def computed(nums):
 sales=sorted([n for n in nums if n['name']=='新能源汽车销量' and n['unit']=='万辆' and n.get('scope')=='全国整车销量' and n.get('basis','reported')=='reported' and n.get('qualifier','exact')=='exact'],key=lambda n:n['period'])
 if len(sales)<2 or sales[-2]['value']<=0:return []
 a,b=sales[-2:]
 if a.get('region')!=b.get('region') or int(b['period'])-int(a['period'])!=1:return []
 return [{'name':'按公布销量计算的同比变化','value':round((b['value']/a['value']-1)*100,2),'unit':'%','formula':'(本期销量 ÷ 上期销量 − 1) × 100','inputs':[a['id'],b['id']],'period':b['period'],'note':'基于已发布且四舍五入的销量计算，可能与来源公布增速有尾差。'}]

EXPLICIT_METRIC_SCOPE = re.compile(
 r'(?:^|[。！？；\n])\s*(?:这项数据|该数据|该指标|本项指标)?'
 r'(?:仅统计|仅覆盖|统计范围仅限于?)\s*(中国|国内|我国|全球|全世界|美国)'
 r'(?:市场|地区|范围)?[，,：:]?\s*(?:其数值)?(?:为|达(?:到)?|约为)\s*'
 + TOKEN.pattern
)
METRIC_SCOPE_NAMES = {
 '国内':'中国','我国':'中国','全世界':'全球',
 '中国':'中国','全球':'全球','美国':'美国',
}

def metric_scope_issues(section, nums):
 """Check an explicit scope assertion immediately attached to a known metric."""
 by_id={n['id']:n for n in nums if n.get('region') in METRIC_SCOPE_NAMES}
 issues=[]
 for field in ('conclusion','analysis','implication'):
  for scope, mid in EXPLICIT_METRIC_SCOPE.findall(str(section.get(field,''))):
   metric=by_id.get(mid)
   if metric is None:continue
   registered=METRIC_SCOPE_NAMES[metric['region']]
   claimed=METRIC_SCOPE_NAMES[scope]
   if claimed!=registered:
    issues.append(f'指标统计地域与正文不一致。原始登记地域为{registered}，正文写为仅覆盖{claimed}。请对照引文修正。')
 return list(dict.fromkeys(issues))

MARKET_SHARE_CLAIM = re.compile(
 r'(?:市场份额|市场占有率|市占率)(?:约)?(?:为|达到|达|约|：|:)\s*(?:约)?'
 r'(?:(?:\[\[(N-[a-f0-9]{12})\]\])|([-+−]?[0-9]+(?:\.[0-9]+)?\s*[%％]))'
)

def unsupported_share_claim(text, cited, nums):
 """Accept explicit percentage claims only from disclosed shares in the citations."""
 disclosed = {
  re.sub(r'\s+','',literal).replace('％','%')
  for _,literal in MARKET_SHARE_CLAIM.findall(cited) if literal
 }
 by_id={n['id']:n for n in nums}
 for mid,literal in MARKET_SHARE_CLAIM.findall(text):
  if mid:
   metric=by_id.get(mid,{})
   if (metric.get('unit') not in ('%','％') or not re.search('市场份额|市场占有率|市占率',metric.get('name',''))
       or not 0<=metric.get('value',-1)<=100):
    return True
  else:
   normalized=re.sub(r'\s+','',literal).replace('％','%').replace('−','-')
   if not 0<=float(normalized[:-1])<=100 or normalized not in disclosed:return True
 return False

def interpretation_issues(section,brief,items,nums=None):
 text=' '.join(str(section.get(k,'')) for k in ('conclusion','analysis','implication'))
 cited=' '.join(p['text'] for p in items if p['id'] in section.get('evidence_ids',[]))
 issues=metric_scope_issues(section,nums or [])
 if unsupported_share_claim(text,cited,nums or []):
  issues.append('量化份额需要引用原文明确披露的份额，不能把同比、其他占比或不同口径的销量直接换写为市场份额。')
 if re.search(r'(?:货币|金额|市场规模)(?:同比)?增速(?:高于|快于|超过|低于|慢于|不及)(?:实物|算力规模|算力|出货量|销量)(?:同比)?增速[，,、 ]*(?:说明|意味着|表明|反映|显示)单位[^。；]{0,20}(?:价值|价格)',text):
  issues.append('不能直接用金额和实物规模的增速推断单位价值。请分别呈现两项增速，或提供同统计范围、同分母的价格依据。')
 if nums:
  currency_ids={n['id'] for n in nums if n.get('unit','').endswith(('元','美元','欧元','港币','日元'))}
  physical_scale=re.compile(r'(?:智能算力|通用算力|实物算力)规模(?:达(?:到)?|(?:约)?为|约|超过)\s*'+TOKEN.pattern)
  if any(nid in currency_ids for nid in physical_scale.findall(text)):
   issues.append('实物算力规模引用了金额指标。请核对单位，分别使用算力与市场金额对应的指标编号。')
 if brief.get('industry')=='新能源汽车' and re.search(r'(?:行业总收入|汽车行业收入|行业收入)增速.{0,12}(?:低于|不及).{0,12}销量增速',text) and re.search(r'1[至—–-]9月',cited):
  issues.append('汽车全行业前三季度收入增速与新能源汽车全年销量增速的期间和统计范围不同，不能直接比较高低或推断货币规模扩张幅度。')
 if re.search(r'(?:实际发生额|研发费用)的120%\s*(?:税前扣除|在税前扣除)',text) and re.search(r'120%.{0,15}加计扣除',re.sub(r'\s+','',plain_text(cited))) and not re.search(r'据实扣除.{0,8}基础上|额外加计|再按',text):
  issues.append('研发费用“额外加计扣除”不能写成总扣除比例，需区分据实扣除与额外扣除。')
 if re.search(r'(?:显示|说明|反映|表明)[^。；]{0,15}(?:高度依赖进口|自给不足)',text) and not re.search(r'自给率|进口依赖度|国内需求总额',cited):
  issues.append('进出口金额或贸易逆差不足以单独判断进口依赖度，需要同口径需求或供给分母。')
 if nums:
  used=set(TOKEN.findall(text));final_years={str(n['period']) for n in nums if n.get('finalized_annual')}
  stale=[n for n in nums if n['id'] in used and n.get('basis')=='forecast' and str(n.get('period')) in final_years and re.search(r'(?:全球|世界).*半导体|半导体.*(?:全球|世界)',n.get('quote',''))]
  if stale and re.search(r'说明外需总量仍在扩张|观察期内的增长由',text) and not re.search(r'早期预测|当时预测|历史预测|预测偏差|版本比较',text):
   issues.append('已经有同年度的完整披露结果，不能继续用早期预测证明观察期内已实现的增长。')
 if nums and re.search(r'数量与金额同步(?:扩张|增长|提升)',text):
  used=set(TOKEN.findall(text));imports=[n for n in nums if n['id'] in used and '进口' in n.get('quote','')]
  if len({n.get('period') for n in imports})>1:issues.append('进口数量与金额引用了不同期间，不能据此判断同期扩张。')
 if re.search(r'库存.{0,15}(?:不突出|不显著|不大|可控|基本稳定)',text) and not re.search(r'库存(?:量|金额|周转|同比)',cited):
  issues.append('产销差不能单独证明库存压力，需要库存和终端销售依据。')
 if re.search(r'国内替换|内需替代|主要来自.{0,10}替换',text) and not re.search(r'置换|替换|换购',cited):
  issues.append('现有来源未区分首购与替换需求，不能断言增长来自替换。')
 years=[int(y) for y in re.findall(r'(?:19|20)\d{2}',brief.get('period',''))]
 future=[int(y) for y in re.findall(r'对购置日期在((?:19|20)\d{2})年[^；。]*减半征收',cited)]
 if years and any(y>max(years) for y in future) and re.search(r'(?:政策|购置税|优惠).{0,25}(?:进入退坡|转向分阶段减征|已退坡)',text):
  issues.append('观察期之后的已公布政策安排不能写成观察期内已经发生的退坡。')
 return issues

def evidence_report_sections(r,keys,accepted):
 """Return excerpts and research questions for chapters without approved analysis."""
 if (r['brief'].get('mode')!='ai' or r.get('status')!='needs_attention'
     or r.get('completion_control',{}).get('phase')!='needs_attention'
     or not r.get('sources') or not r.get('passages')
     or any(n.get('status')=='uncertain' for k,n in r.get('nodes',{}).items() if ':rewrite:' not in k)):
  return {}
 tasks={t['key']:t for t in r.get('research_plan',{}).get('tasks',[])}
 sections={}
 for key in keys:
  section=r['sections'].get(key,{})
  if key in accepted and section.get('review',{}).get('supported') is True:continue
  task=tasks.get(key,{})
  fallback=CHAPTERS.get(key,('','',''))
  query=task.get('query') or task.get('title') or fallback[0]
  matches=chapter_passages(query,r['passages'],6)
  ranked=[]
  query_terms=terms(query)
  industry_terms=terms(r['brief']['industry'])
  for passage in matches:
   clean=plain_text(passage['text']).strip()
   sentences=re.split(r'(?<=[。！？])|\n+',clean)
   candidates=[s.strip() for s in sentences if 24<=len(s.strip())<=320
               and s.strip().endswith(('。','！','？')) and not re.search(r'[<>]|https?://',s)]
   for excerpt in candidates:
    excerpt_terms=terms(excerpt)
    relevance=sum((query_terms & excerpt_terms).values())
    if relevance<2:continue
    relevance+=2*sum((industry_terms & excerpt_terms).values())
    if re.search(r'预计|预测|有望|前所未有',excerpt):relevance-=3
    ranked.append((relevance,passage,excerpt))
  passages_by_source={}
  for _,passage,excerpt in sorted(ranked,key=lambda item:-item[0]):
   passages_by_source.setdefault(passage['source_id'],{'id':passage['id'],'text':excerpt})
   if len(passages_by_source)>=2:break
  sections[key]={
   'excerpts':list(passages_by_source.values()),
   'question':task.get('focus') or fallback[2],
  }
 return sections if any(section['excerpts'] for section in sections.values()) or any(
  r['sections'][key].get('review',{}).get('supported') is True for key in accepted
 ) else {}


def report_summary(r,keys,accepted):
 sections=r['sections']
 reviewed=[]
 for key in keys:
  section=sections.get(key,{})
  if key in accepted and section.get('conclusion','').strip():
   reviewed.append(key)
 priority=('market','competition','risks','trends','chain','policy','regional','scope')
 ranked=sorted(reviewed,key=lambda key:priority.index(key) if key in priority else len(priority))
 selected=set(ranked[:3])
 return {
  'findings':[{'key':key,'text':sections[key]['conclusion']} for key in keys if key in selected],
  'pending':[key for key in keys if key not in reviewed],
 }


def recoverable_draft(record, key):
 """Return a locally validated saved draft for a fresh semantic review."""
 if record['sections'].get(key,{}).get('status')!='failed':
  return None
 node=record['nodes'].get(key,{})
 raw=node.get('output')
 if node.get('status')!='failed' or not isinstance(raw,dict) or raw.get('status')!='analyzed':
  return None
 items=record['passages'];nums=record['metrics'];brief=record['brief']
 draft=prepare_draft(raw,items,nums)
 try:check_section(draft,items,nums,brief)
 except ValueError:return None
 if editorial.has_prohibited_prose(draft) or editorial.inspect(draft,key)['method_dominant'] or interpretation_issues(draft,brief,items,nums):
  return None
 return draft

def publication(record):
 """Derived read view; never alters the original model responses or frozen run."""
 r=deepcopy(record)
 r.setdefault('metrics',[])
 if r.get('runtime'):r['runtime_view']=timing.snapshot(r)
 r['brief_sha256']=sha(dumps(r['brief']))
 for key,section in r['sections'].items():
  for field in ('conclusion','analysis','implication'):
   if isinstance(section.get(field),str):section[field]=dedupe_metric_units(section[field],r.get('metrics',[]))
  section['editorial']=editorial.inspect(section,key)
  section['source_literal_checks']=literal_checks(section,r.get('passages',[]))
  if section.get('status')=='failed' and not section.get('failure'):
   node=r['nodes'].get(key,{})
   try:
    if isinstance(node.get('output'),dict):check_section(normalize_citations(node['output'],r['passages']),r['passages'],r['metrics'],r['brief'])
   except ValueError as exc:section['failure']=failure(exc,node)
   if not section.get('failure'):section['failure']=failure(node=node)
  if section.get('status')=='failed' and recoverable_draft(r,key):
   section['recovery']={'cached_numeric_check_passed':True,'requires_semantic_review':True}
  issues=[] if section.get('review',{}).get('origin')=='whole_editor' else interpretation_issues(
   section,r['brief'],r['passages'],r.get('metrics'))
  if issues and section.get('status')=='analyzed':
   section.update(status='challenged',review={'supported':False,'reason':'；'.join(issues),'origin':'local_interpretation_guard'})
 if any(s['status'] in ('failed','challenged') for s in r['sections'].values()):r['outcome']='partial'
 keys=list(r['brief'].get('chapters',[]))+['custom_'+str(i+1) for i in range(len(r['brief'].get('custom_sections',[])))]
 counts={state:sum(r['sections'].get(k,{}).get('status')==state for k in keys) for state in ('analyzed','failed','insufficient','challenged')}
 r['report_completion']={**counts,'total':len(keys),'pending':sum(k not in r['sections'] for k in keys)}
 accepted=[k for k in keys if r['sections'].get(k,{}).get('status')=='analyzed'
           and (r['sections'][k].get('review',{}).get('origin')=='whole_editor'
                or not r['sections'][k].get('editorial',{}).get('method_dominant'))
           and (r['brief'].get('mode')!='ai' or r['sections'][k].get('review',{}).get('supported') is True)]
 r['report_completion']['accepted']=len(accepted)
 r['report_completion']['shortened_accepted']=sum(r['sections'][k].get('shortened_delivery') is True for k in accepted)
 r['published_chapter_keys']=accepted
 for key in accepted:
  editorial.move_followup_to_notes(r['sections'][key])
 if 'competition' in keys:
  source_ids={s['id'] for s in r['sources']}
  r['market_share_evidence']=share_evidence([n for n in r['metrics'] if n['source_id'] in source_ids],r['brief'])
 r['report_ready']=bool(keys) and len(accepted)==len(keys) and r.get('status')=='completed' and (r['brief'].get('mode')!='ai' or r.get('review_status')=='model_reviewed')
 evidence_sections=evidence_report_sections(r,keys,accepted)
 r['evidence_report_sections']=evidence_sections
 r['report_state']='ready' if r['report_ready'] else 'evidence' if evidence_sections else 'running' if r.get('status') in ('queued','running','pausing','paused') else 'partial' if r['sections'] else 'not_started'
 if r['sections'] and not r['report_ready'] and r.get('status')=='completed':r['outcome']='partial'
 text=''.join(render_numbers(r['sections'][k].get(field,''),r['metrics']) for k in accepted for field in editorial.body_fields(r['sections'][k]))
 r['writing']={'target_words':writing.target_words(r['brief']) if 'report_length' in r['brief'] else None,'actual_words':writing.word_count(text),'scope':'已采用正文，不含引用和来源附录','applies':r['brief'].get('mode')=='ai' and 'report_length' in r['brief']}
 r['evidence_quality']=evidence_quality.assess(r.get('sources',[]),r['brief'],r.get('metrics',[]))
 r['evidence_quality']['cross_chapter_conflicts']=evidence_quality.cross_chapter_conflicts(
  r['sections'],accepted,r['metrics'],r['evidence_quality'])
 r['evidence_quality']['sections']={k:evidence_quality.section_state(v,r.get('passages',[]),r['evidence_quality']) for k,v in r['sections'].items()}
 r['report_summary']=report_summary(r,keys,accepted)
 return r
