"""Bounded public evidence collection after a user starts research, never on GET/plan."""
import asyncio,re,ipaddress
from copy import deepcopy
from urllib.parse import urlsplit
from app.web_search import SearchResult,WebSearchError
from .search import search_web,web_provider,fetch_page,public_url
from .numeric_evidence import registered_numbers
from .evidence_coverage import coverage,tasks,query_for,anchor_queries,refresh_numbers,supplement_priority,SUPPLEMENT_RESERVE,MAX_SEARCHES,MAX_FETCHES,MAX_SOURCES
from .evidence_quality import source_state
from .core import now,sha,dumps,passages,metrics,computed,terms
from . import ingest
from .bibliography import entry as bibliographic_entry
from .community import primary_links, zhihu_leads

class CollectionError(Exception):pass

def community_url(url):
 if not public_url(url):return False
 host=(urlsplit(url).hostname or '').lower().rstrip('.')
 return any(host==site or host.endswith('.'+site) for site in ('zhihu.com','bilibili.com','b23.tv','xiaohongshu.com','xhslink.com'))

def community_search_leads(receipts):
 leads={}
 for receipt in receipts.values():
  if receipt.get('status')!='completed':continue
  for hit in receipt.get('evidence',[])+receipt.get('metadata',{}).get('sources',[]):
   url=hit.get('url')
   if not community_url(url) or url in leads:continue
   host=urlsplit(url).hostname or ''
   platform='知乎' if host.endswith('zhihu.com') else 'B 站' if host.endswith(('bilibili.com','b23.tv')) else '小红书'
   leads[url]={'url':url,'title':str(hit.get('title') or platform+'公开内容')[:160],'platform':platform}
   if len(leads)>=8:return list(leads.values())
 return list(leads.values())

def compatible(source,brief):
 if source.get('industry')!=brief['industry'] or source.get('region','中国')!=brief['region']:return False
 years=[int(y) for y in re.findall(r'(?:19|20)\d{2}',brief['period'])]
 observed=[int(y) for y in re.findall(r'(?:19|20)\d{2}',source.get('period',''))]
 return not years or not observed or not (min(observed)>max(years) or max(observed)<min(years))

def source_from_hit(hit,brief):
 text=str(hit.get('content','')).strip();title=str(hit.get('title','公开网页资料'))[:180];url=hit.get('url','')
 # Official statistics often use a narrower statistical category than the
 # user's industry name. Keep the matched term visible; these are not assumed
 # to be identical market-size denominators.
 aliases={'半导体':['集成电路','芯片','semiconductor'],'人工智能':['AI产业','智能计算'],'光伏':['光伏组件','太阳能电池']}
 matched=next((term for term in [brief['industry']]+aliases.get(brief['industry'],[]) if term.casefold() in (title+text).casefold()),None)
 if len(text)<60 or not matched:return None
 if not public_url(url) or re.search(r'更多相关内容|相关搜索|搜索结果|报告分享下载平台',title) or re.search(r'环境异常|访问验证|该内容已被发布者删除',text[:200]):return None
 p=urlsplit(url)
 if p.scheme not in ('http','https') or not p.hostname or p.username or p.password:return None
 if community_url(url):return None
 try:
  if p.port not in (None,80,443):return None
 except ValueError:return None
 try:
  address=ipaddress.ip_address(p.hostname)
  if not address.is_global:return None
 except ValueError:
  if p.hostname.lower().rstrip('.').endswith(('.local','.localhost')) or p.hostname.lower().rstrip('.')=='localhost':return None
 # Provider citation text can be used as a labelled excerpt; generated answer
 # prose and encrypted search payloads never enter the evidence store.
 if hit.get('excerpt_origin') not in ('search_citation','public_page_fetch','deepseek_page_content') and hit.get('provider')!='tavily':return None
 text_years=sorted(set(re.findall(r'(?<!\d)(?:19|20)\d{2}(?!\d)',text)))
 wanted=[int(y) for y in re.findall(r'(?:19|20)\d{2}',brief['period'])]
 if wanted and text_years and (int(text_years[0])>max(wanted) or int(text_years[-1])<min(wanted)):return None
 period='—'.join([text_years[0],text_years[-1]]) if len(text_years)>1 else (text_years[0] if text_years else '')
 citation=bibliographic_entry({'id':'','title':title,'text':text,'url':url,'publisher':hit.get('publisher') or p.hostname})
 return {'industry':brief['industry'],'region':brief['region'],'title':citation['title'],'text':text,'url':url,'publisher':hit.get('publisher') or p.hostname,'published_at':hit.get('published_at') or '', 'period':period,'kind':'web_search','metrics':registered_numbers(text,{**brief,'_source_published_at':hit.get('published_at','')}),'registration_version':2,'search_signals':hit.get('search_signals',{}),'topic_match':matched,'searched_at':hit.get('as_of') or now(),'excerpt_origin':hit.get('excerpt_origin','search_excerpt'),'verification':'自动检索取得的网页原文摘录；按行业与观察期初筛，地域和指标口径仍需核对，非独立认证。'}

def focus_page(text,brief):
 """Keep exact contiguous topic windows; avoid treating page-wide copyright,
 menus and related-news dates as the observation period of this industry."""
 industry=brief['industry'];years=re.findall(r'(?:19|20)\d{2}',brief['period']);candidates=[]
 for m in re.finditer(re.escape(industry),text):
  start=max(0,text.rfind('\n',0,max(0,m.start()-120)))
  end=text.find('\n',m.end()+450)
  if end<0:end=min(len(text),m.end()+750)
  end=min(end,m.end()+1000);piece=text[start:end].strip()
  score=sum(6 for y in years if y in piece)+sum(piece.count(k) for k in ('产量','销量','市场','产业','统计','政策','企业','需求'))
  candidates.append((score,start,end,piece))
 if not candidates:return text[:12000]
 selected=[]
 for score,start,end,piece in sorted(candidates,key=lambda v:-v[0]):
  if any(start<other[2] and end>other[1] for other in selected):continue
  selected.append((score,start,end,piece))
  if len(selected)>=3:break
 return '\n'.join(v[3] for v in sorted(selected,key=lambda v:v[1]))[:6000]

def candidate_order(source,brief):
 """An annual result must not lose its slot to a monthly commentary merely
 because the annual bulletin also attributes some statistics to Customs."""
 years=re.findall(r'(?<!\d)(?:19|20)\d{2}(?!\d)',brief['period'])
 title=source['title'];end=max(years) if years else ''
 annual=bool(end and end in title and re.search(r'年电子信息制造业运行情况|国民经济.*统计公报|Annual.*Sales|Market grows',title,re.I))
 finalized=any(n.get('finalized_annual') for n in source.get('metrics',[]))
 return (not annual,not finalized,not source_state(source,brief)['traceable_publisher_page'],not bool(source.get('metrics')))

def revise_completed(r,store):
 """Explicit resume after a failed run: reselect already-paid receipts.
 No search/fetch call, no original source edits, and retain previous lineage."""
 state=deepcopy(r['source_collection']);selected=list(r['sources']);urls={s.get('url') for s in selected}
 if state.get('strategy')=='chapter_evidence_v4' or not any(n.get('status')=='failed' for n in r.get('nodes',{}).values()):return selected,state
 candidates=[]
 for receipt in state.get('receipts',{}).values():
  if receipt.get('status')!='completed':continue
  for hit in receipt.get('evidence',[]):
   s=source_from_hit({**hit,'content':hit.get('content','')[:60000]},r['brief'])
   if s:candidates.append(s)
 for s in sorted(candidates,key=lambda s:candidate_order(s,r['brief'])):
  if len(selected)>=MAX_SOURCES:break
  if s.get('url') in urls:continue
  selected.append(store.add_source(s));urls.add(s.get('url'))
 state.setdefault('revisions',[]).append({'at':now(),'prior_source_sha256':r['source_sha256'],'prior_source_count':len(r['sources']),'new_source_count':len(selected),'reason':'显式恢复时重新筛选已保存的检索回执；没有重发搜索或抓取。'})
 state.update(strategy='chapter_evidence_v4',acquired_ids=[s['id'] for s in selected],count=len(selected),metric_count=sum(len(s.get('metrics',[])) for s in selected))
 return selected,state

async def readable_hits(result,brief):
 """A search URL is not evidence. If citations lack text, read the public page
 through the same DNS/redirect/size guards as user imports before accepting it."""
 hits=list(result.evidence);have={h.get('url') for h in hits}
 missing=[s for s in result.metadata.get('sources',[]) if s.get('url') and s['url'] not in have][:3]
 async def read(s):
  try:
   fetched=await asyncio.wait_for(ingest.fetch(s['url']),timeout=15)
   text=focus_page(fetched.get('text','')[:250000],brief)
   if len(text)<60:return None
   return {'title':fetched.get('title') or s.get('title','公开资料'),'url':fetched.get('url',s['url']),'content':text,'provider':result.metadata.get('provider'),'excerpt_origin':'public_page_fetch','as_of':now()}
  except (Exception,asyncio.TimeoutError):return None
 if missing:hits.extend(h for h in await asyncio.gather(*(read(s) for s in missing)) if h)
 return hits

REPAIR_SEARCH_LIMIT = 2
REPAIR_TERMS = {
 'scope':'行业定义 统计分类 原始口径',
 'market':'市场规模 产量 销量 利用率 单价 统计口径',
 'competition':'行业总量 企业年报 同口径销售份额',
 'policy':'原文 适用范围 生效 实施评估',
 'regional':'区域 实际分布 省市 比较 需求 利用率',
 'trends':'年度实绩 原始统计 增长驱动',
 'risks':'价格 成本 供应 需求 分母',
}

async def collect_repair_evidence(record,issues,store,settings,checkpoint):
 """One bounded supplement for chapters rejected on substance or short on sources."""
 brief=record['brief']
 receipts=dict(record.get('repair_search',{}))
 additions=[]
 seen={source.get('url') for source in record['sources']}
 used={source['id'] for source in record['sources']}
 planned={task['key']:task for task in tasks(record)}
 if not brief.get('collect_public') or web_provider(settings)=='disabled':
  return additions
 for issue in issues:
  key=issue['key']
  if issue['status'] not in ('challenged','insufficient') or key in receipts:continue
  if len(receipts)>=REPAIR_SEARCH_LIMIT:break
  await checkpoint()
  task=planned.get(key,{})
  reason=issue.get('reason','')
  missing=next((keyword_text for pattern,keyword_text in (
   (r'算力.{0,12}单价|单位算力|利用率', '单位算力价格 上架率 利用率'),
   (r'机架|机柜', '在用标准机架 机柜 地区分布 统计口径'),
   (r'进口依赖|自给率', '进口依赖度 国内需求 供给 同口径'),
   (r'政策效果|实施效果', '政策实施评估 原文 执行数据'),
   (r'核准.{0,14}投产|并网.{0,10}实际', '项目核准 投产 并网 实际 逐年'),
   (r'出货.{0,12}销量|分母|不可比|口径冲突', '统计范围 年度 同口径 原始数据'),
  ) if re.search(pattern,reason)), '')
  focus=issue.get('evidence_query') or task.get('focus','')
  query=' '.join(filter(None,(brief['region'],brief['industry'],brief['period'],focus[:58],
                  missing or REPAIR_TERMS.get(key,task.get('title','')),'原始发布')))[:128]
  receipt={'status':'requested','query':query}
  receipts[key]=receipt
  # Persist before sending. A restart does not replay a submitted search.
  latest=store.get(record['id']);latest['repair_search']=deepcopy(receipts);store.save(latest)
  store.event(record['id'],'资料管理员','sources','正在查找同口径原始资料，供本章修订。',chapter=key)
  try:
   result=await asyncio.wait_for(search_web(query,settings),timeout=20)
   candidates=[source_from_hit({**hit,'content':hit.get('content','')[:60000]},brief) for hit in result.evidence]
   candidates=[source for source in candidates if source and source.get('url') not in seen]
   keywords=terms(focus+' '+missing)
   def repair_priority(source):
    matches=len(keywords.keys() & terms(source['title']+' '+source['text']).keys())
    return (not matches,*candidate_order(source,brief),-matches)
   candidates.sort(key=repair_priority)
   if candidates:
    source=store.add_source(candidates[0])
    if source['id'] not in used:
     additions.append(source);seen.add(source.get('url'));used.add(source['id'])
     receipt['source_id']=source['id']
   receipt['status']='completed'
  except (WebSearchError,TimeoutError,ValueError):
   receipt['status']='unavailable'
  latest=store.get(record['id'])
  if receipt.get('source_id'):
   source=additions[-1]
   latest['sources'].append(source)
   latest['source_sha256']=sha(dumps(latest['sources']))
   latest['passages'].extend(passages([source]))
   latest['metrics'].extend(metrics([source]))
   latest['calculations']=computed(latest['metrics'])
   collection=latest.setdefault('source_collection',{})
   collection.update(acquired_ids=[item['id'] for item in latest['sources']],
                       count=len(latest['sources']),metric_count=len(latest['metrics']),
                       coverage=coverage(latest,latest['sources']))
  latest['repair_search']=deepcopy(receipts)
  store.save(latest)
 return additions

async def collect(r,store,settings,emit,allow_uncertain=False,checkpoint=None):
 state=deepcopy(r.get('source_collection',{}));b=r['brief']
 if state.get('status')=='completed':return revise_completed(r,store)
 if state.get('status') in ('running','uncertain') and not allow_uncertain:raise CollectionError('上次检索结果尚未确认，重新检索可能重复计费，请明确恢复后再继续。')
 state.update(status='running',strategy='chapter_evidence_v4',attempts=state.get('attempts',0)+1,started_at=state.get('started_at') or now())
 state.setdefault('receipts',{});state.setdefault('fetch_receipts',{});selected=[];seen=set();urls=set()
 def add(source):
  if len(selected)>=MAX_SOURCES:return
  identity=source.get('url') or sha(source['text'])
  if source['id'] in seen or identity in urls:return
  selected.append(source);seen.add(source['id']);urls.add(identity)
 for source in r['sources']:
  refreshed=refresh_numbers(source,b)
  if refreshed!=source:refreshed=store.add_source({k:v for k,v in refreshed.items() if k not in ('id','ingested_at')})
  add(refreshed)
 for sid in state.get('acquired_ids',[]):
  source=store.source(sid)
  if source:add(source)
 def save():
  state.update(count=len(selected),metric_count=sum(len(s.get('metrics',[])) for s in selected),coverage=coverage(r,selected),acquired_ids=[s['id'] for s in selected],budget={'search_limit':MAX_SEARCHES,'fetch_limit':MAX_FETCHES,'search_requests':sum(v.get('attempts',1) for v in state['receipts'].values()),'fetch_requests':sum(v.get('attempts',1) for v in state['fetch_receipts'].values())+state.get('community',{}).get('primary_fetch',{}).get('attempts',0)})
  fresh=store.get(r['id']);fresh['source_collection']=deepcopy(state);store.save(fresh)
 async def boundary():
  if checkpoint:await checkpoint()
 async def read_attached_leads():
  if web_provider(settings)!='deepseek':return
  attached=state.setdefault('attached_leads',{})
  fetches=state['fetch_receipts']
  for url in b.get('community_links',[])[:2]:
   await boundary()
   fid=sha(url)[:16]
   if url in attached or fid in fetches or state['budget']['fetch_requests']+2>MAX_FETCHES or len(selected)>=MAX_SOURCES:continue
   attached[url]={'status':'requested'};fetches[fid]={'status':'pending','attempts':1};save()
   try:
    hit=await asyncio.wait_for(fetch_page(url,settings),timeout=12)
    links=primary_links(hit.get('content',''))
    attached[url].update(status='read',title=hit.get('title'),primary_links=links)
    fetches[fid]['status']='completed';save()
    original=next((link for link in links if link not in urls and sha(link)[:16] not in fetches),None)
    if not original:continue
    await boundary()
    fid=sha(original)[:16];fetches[fid]={'status':'pending','attempts':1};save()
    hit=await asyncio.wait_for(fetch_page(original,settings),timeout=12)
    source=source_from_hit(hit,b)
    if source:
     add(store.add_source(source))
     attached[url]['original_adopted']=original
    fetches[fid]['status']='completed'
   except (WebSearchError,TimeoutError):
    fetches[fid]['status']='failed'
    attached[url]['status']='unavailable'
   finally:save()
 def finish(warning=''):
  if not selected:
   state.update(status='failed',error=warning or '未取得匹配行业与观察期的可读取原文，已保留检索记录。');save();raise CollectionError(state['error'])
  state.update(status='completed',completed_at=now(),method='chapter_public_search' if state['receipts'] else 'public_source_cache',warning=warning,
               community_search_leads=community_search_leads(state['receipts']))
  save();limited=sum(v['status']!='ready' for v in state['coverage'].values())
  emit(f"资料准备完成：{len(selected)} 份来源、{state['metric_count']} 项登记数字；{limited} 个章节仍有取材缺口，按已取得依据分析。")
  return selected,state
 async def fetch_community(target):
  query=f"{b['region']} {b['industry']} {b['period']} {target['title']} {target.get('focus','')}"[:120]
  try:
   items=await asyncio.wait_for(zhihu_leads(query,settings),timeout=12)
   return {'status':'completed' if items else 'empty','items':items}
  except Exception:
   return {'status':'unavailable'}

 def start_community(target, phase):
  if target is None or not getattr(settings,'zhihu_access_secret','') or settings.offline_mode or state.get('community'):
   return None
  state['community']={'status':'requested','chapter':target['key'],'phase':phase}
  save()
  return asyncio.create_task(fetch_community(target))

 async def finish_community(job, provider):
  if job is None:return
  outcome=await job
  state['community'].update(outcome)
  save()
  if outcome['status']=='unavailable':
   emit('知乎暂未响应，继续使用已取得的研究资料。')
  items=outcome.get('items',[])
  if not items:return
  emit(f"已保存 {len(items)} 条知乎社区线索。")
  chapter=state['community']['chapter']
  if provider!='deepseek' or state['coverage'][chapter]['status']=='ready':return
  if state['budget']['fetch_requests']>=MAX_FETCHES or len(selected)>=MAX_SOURCES:return
  url=next((link for item in items for link in item.get('primary_links',[])
            if link not in urls and sha(link)[:16] not in state['fetch_receipts']),None)
  if not url:return
  await boundary()
  receipt={'status':'pending','url':url,'attempts':1,'discovered_via':'zhihu'}
  state['community']['primary_fetch']=receipt
  save()
  try:
   hit=await asyncio.wait_for(fetch_page(url,settings),timeout=8)
   source=source_from_hit(hit,b)
   if source:add(store.add_source(source))
   receipt.update(status='completed',accepted=bool(source))
  except asyncio.CancelledError:
   receipt['status']='uncertain'
   raise
  except Exception:
   receipt['status']='failed'
  finally:
   save()
 save();emit('按所选章节准备资料，先检查缓存覆盖，再检索缺口；资料与数字数量会持续更新。')
 cached=sorted(store.sources(),key=lambda s:(not source_state(s,b)['traceable_publisher_page'],not bool(s.get('metrics'))))
 for source in cached:
  if len(selected)>=4:break # cache must not crowd out primary/chapter sources
  if source.get('kind') not in ('public_excerpt','web_search') or not compatible(source,b) or not source.get('period') or community_url(source.get('url','')):continue
  if source['id'] in seen or source.get('url') in urls:continue
  refreshed=refresh_numbers(source,b)
  if refreshed!=source:refreshed=store.add_source({k:v for k,v in refreshed.items() if k not in ('id','ingested_at')})
  add(refreshed)
 save()
 anchors=anchor_queries(r)
 if not anchors and all(v['status']=='ready' for v in state['coverage'].values()):
  await read_attached_leads()
  return finish()
 provider=web_provider(settings)
 async def collect_primary():
  if provider=='disabled':return '公开原文检索未配置，使用当前已有来源。'
  if not state.get('queries'):
   state['queries']=anchors+[{'key':'chapter:'+t['key'],'chapter':t['key'],'title':t['title'],'query':query_for(r,t)} for t in tasks(r)]
   save()
  index=0
  while True:
   if index==len(state['queries']):
    if state.get('supplements_planned'):break
    cov=coverage(r,selected);pending=[t for t in tasks(r) if cov[t['key']]['status']!='ready']
    pending.sort(key=lambda t:supplement_priority(t,cov))
    remaining=max(0,MAX_SEARCHES-state['budget']['search_requests'])
    state['queries'].extend({'key':'supplement:'+t['key'],'chapter':t['key'],'title':t['title'],'query':query_for(r,t,True,selected)} for t in pending[:remaining])
    state['supplements_planned']=True;save()
    if index==len(state['queries']):break
   await boundary()
   spec=state['queries'][index];index+=1;key=spec['key'];receipt=state['receipts'].get(key,{})
   # A covered cache can avoid a new search, but a completed receipt is always
   # processed on recovery, including page reads not yet checkpointed.
   if not receipt and not spec.get('required') and coverage(r,selected).get(spec['chapter'],{}).get('status')=='ready':continue
   if (not receipt and key.startswith('chapter:') and not state.get('supplements_planned')
       and state['budget']['search_requests']>=MAX_SEARCHES-SUPPLEMENT_RESERVE):continue
   if state['budget']['search_requests']>=MAX_SEARCHES and receipt.get('status')!='completed':
    state['budget_exhausted']=True;break
   if receipt.get('status') in ('pending','uncertain') and not allow_uncertain:
    state.update(status='uncertain',error='上次搜索响应未确认，需要明确恢复后再检索。');save();raise CollectionError(state['error'])
   if receipt.get('status')!='completed':
    state['receipts'][key]={'status':'pending','query':spec['query'],'provider':provider,'attempts':receipt.get('attempts',1 if receipt else 0)+1};save()
    emit(f"正在查找{spec.get('title',spec['chapter'])}章节依据：已保存 {len(selected)} 份来源、{state['metric_count']} 项数字。")
    try:result=await search_web(spec['query'],settings)
    except asyncio.CancelledError:
     state['receipts'][key]['status']='uncertain';state['status']='uncertain';save();raise
    except WebSearchError as exc:
     uncertain=exc.code in ('connection_failed','invalid_response')
     state['receipts'][key].update(status='uncertain' if uncertain else 'failed',code=exc.code)
     if uncertain:
      state.update(status='uncertain',error=str(exc));save();raise CollectionError(str(exc)) from None
     save()
     if exc.code in ('http_401','http_402','disabled'):return str(exc)
     continue
    state['receipts'][key].update(status='completed',evidence=result.evidence,metadata=result.metadata,pages_read=False);save()
   receipt=state['receipts'][key]
   added=0;candidates=[]
   for hit in receipt.get('evidence',[]):
    # Full Search content is kept beyond the tiny citation windows used by the
    # legacy tool, with exact text and a bounded per-page storage size.
    source=source_from_hit({**hit,'content':hit.get('content','')[:60000]},b)
    if source:candidates.append(source)
   candidates.sort(key=lambda s:candidate_order(s,b))
   for source in candidates:
    if source.get('url') not in urls and len(selected)<MAX_SOURCES:
     add(store.add_source(source));added+=1
    if added>=2:break
   save()
   if not receipt.get('pages_read',True):
    have={h.get('url') for h in receipt.get('evidence',[]) if len(h.get('content',''))>=60}
    candidates=[s for s in receipt.get('metadata',{}).get('sources',[]) if s.get('url') not in have and public_url(s.get('url')) and not community_url(s['url'])]
    for candidate in candidates:
     await boundary()
     url=candidate['url'];fid=sha(url)[:16];fr=state['fetch_receipts'].get(fid,{})
     if url in urls:continue
     if state['budget']['fetch_requests']>=MAX_FETCHES and fr.get('status')!='completed':break
     if fr.get('status') in ('pending','uncertain') and not allow_uncertain:
      state.update(status='uncertain',error='上次网页抓取响应未确认，请显式恢复。');save();raise CollectionError(state['error'])
     if fr.get('status')=='failed':continue
     if fr.get('status')!='completed':
      fr={'status':'pending','url':url,'attempts':fr.get('attempts',1 if fr else 0)+1};state['fetch_receipts'][fid]=fr;save()
      try:
       if provider=='deepseek':hit=await fetch_page(url,settings)
       else:
        fetched=await asyncio.wait_for(ingest.fetch(url),timeout=15)
        hit={'title':fetched.get('title') or candidate.get('title','公开资料'),'url':url,'content':fetched.get('text',''),'provider':provider,'excerpt_origin':'public_page_fetch','as_of':now()}
      except asyncio.CancelledError:
       fr['status']='uncertain';state['status']='uncertain';save();raise
      except Exception as exc:
       uncertain=isinstance(exc,WebSearchError) and exc.code in ('connection_failed','invalid_response')
       fr.update(status='uncertain' if uncertain else 'failed');save()
       if uncertain:
        state.update(status='uncertain',error=str(exc));save();raise CollectionError(str(exc)) from None
       continue
      fr.update(status='completed',evidence=hit);save()
     hit=fr.get('evidence',{});source=source_from_hit(hit,b)
     if source:add(store.add_source(source))
     save()
    receipt['pages_read']=True;save()
  return ''

 # Start at most one community request. Prefer an experience-oriented chapter
 # with a known evidence gap, while leaving the primary search budget intact.
 primary_tasks=tasks(r)
 early=next((t for t in primary_tasks if t['key'] in ('chain','trends','risks')
             and state['coverage'][t['key']]['status']!='ready'),None)
 await boundary()
 community_job=start_community(early,'initial')
 try:
  warning=await collect_primary()
  await read_attached_leads()
  await boundary()
  if community_job is None:
   gap=next((t for t in primary_tasks if state['coverage'][t['key']]['status']!='ready'),None)
   community_job=start_community(gap,'supplement')
  await finish_community(community_job,provider)
  return finish(warning)
 finally:
  if community_job is not None:
   if not community_job.done():community_job.cancel()
   await asyncio.gather(community_job,return_exceptions=True)
   if state['community']['status']=='requested':
    state['community']['status']='interrupted'
    save()

