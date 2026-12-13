"""Chapter-local evidence routing. Relevance rules are not truth assessments."""
import re
from collections import Counter
from .core import chapter_passages
from .evidence_quality import source_state,host_of,ISSUERS
from .evidence_coverage import POLICY_BODY,policy_document_candidate

CUES={
 'market':r'销售|规模|产量|销量|出口|进口|需求|sales|billion',
 'chain':r'设计|制造|封装|设备|材料|代工|供应|价值|成本',
 'competition':r'企业|品牌|集团|竞争|份额|占有率|市占率|集中度|排名|营收|营业收入|中芯|华虹|长电|通富|华天|台积电|英伟达|三星|高通',
 'policy':r'税|补贴|优惠|资金|减免|免征|加计|申报',
 'regional':r'北京|上海|江苏|广东|浙江|安徽|合肥|深圳|武汉|成都|无锡|南京|苏州|省|城市|地区|集群',
 'trends':r'人工智能|AI|算力|汽车|数据中心|先进封装|第三代|预测|预计|有望',
 'risks':r'成本|价格|负债|利润|进口|出口|制裁|亏损|资本开支|依赖|库存',
}

def context(key,query,items,nums,sources,brief):
    # Ordinary passages give narrative context; quote passages are then added
    # only for figures that match this chapter instead of first-in-store order.
    hits=chapter_passages(query,[p for p in items if not p.get('metric_quote')],10)
    if key=='scope':return hits,[]
    if key=='policy':
        document_ids={s['id'] for s in sources if policy_document_candidate(s)}
        provisions=chapter_passages(query,[p for p in items
            if p['source_id'] in document_ids and not p.get('metric_quote') and POLICY_BODY.search(p['text'])],2)
        hits=list({p['id']:p for p in provisions+hits}.values())[:10]
    by={s['id']:s for s in sources};years=[int(y) for y in re.findall(r'(?<!\d)(?:19|20)\d{2}(?!\d)',brief['period'])]
    candidates=[]
    final_years={n['period'] for n in nums if n.get('finalized_annual')}
    for n in nums:
        if n.get('deprecated'):continue
        macro=bool(re.search(r'(?:全球|世界)半导体(?:行业|产业)?(?:市场规模|销售额|销售收入)',n['name']+' '+n.get('quote','')))
        if macro and n['period'] in final_years and not n.get('finalized_annual'):continue
        period=str(n.get('period',''))
        metric_year=re.match(r'(?:19|20)\d{2}',period)
        if years and metric_year and n.get('basis','reported')=='reported' and not min(years)<=int(metric_year[0])<=max(years):continue
        quote=n.get('quote') or n.get('scope','');body=n['name']+' '+quote
        if key=='market' and n.get('basis','reported')!='reported':continue
        if brief['industry']=='半导体' and key=='market' and not re.search(r'半导体|集成电路|芯片|semiconductor',body,re.I):continue
        if brief['industry']=='半导体' and re.search(r'电子信息制造业|手机产量|PC.{0,20}出货',body) and '集成电路产量' not in n['name']:continue
        # Macro sales are useful in market size, not a substitute for evidence
        # about policy, regions, company shares or value-chain economics.
        if key not in ('market','trends') and macro:continue
        if key!='market' and n['name'].startswith('集成电路产量'):continue
        cues=CUES.get(key)
        if cues and not re.search(cues,body,re.I):continue
        if not cues and n['source_id'] not in {p['source_id'] for p in hits}:continue
        supporting=next((p for p in items if p['source_id']==n['source_id'] and p.get('metric_quote') and p['text']==quote),None)
        if n.get('registration_version')==2 and not supporting:continue
        s=by[n['source_id']];quality=source_state(s,brief)
        issuer=any(host_of(s)==host or host_of(s).endswith('.'+host) for host in ISSUERS)
        # Lower-traceability excerpts remain attributed evidence, rather than
        # disappearing while their naked figures remain in the prose context.
        # Keep their source limitation explicit; do not promote to certification.
        if key=='market' and not (quality['traceable_publisher_page'] or issuer):
            n={**n,'source_note':'所选来源中的转引或摘录，发布者链路待核对；只能归属于该来源，不代表已独立认证。'}
        if re.search(r'原油进口额(?:达到|为)?'+re.escape(n.get('literal','__missing__')),quote):continue
        score=40*int(quality['traceable_publisher_page'])
        score+=20*int(n.get('finalized_annual',False))
        score+=10*int(n.get('basis','reported')=='reported')
        if key=='market' and brief['industry'] in body:score+=30
        if period.isdigit() and years:score+=max(-10,5*(int(period)-max(years)))
        score+=min(12,len(re.findall(cues or re.escape(query),body,re.I)))
        candidates.append((score,n,supporting))
    selected=[];counts=Counter()
    # Reserve slots for distinct publishers before accepting extra figures.
    for cap in (2,4):
        for _,n,supporting in sorted(candidates,key=lambda v:-v[0]):
            if any(m['id']==n['id'] for m in selected) or counts[n['source_id']]>=cap:continue
            if supporting and supporting not in hits:hits.append(supporting)
            selected.append({**n,'token':'[['+n['id']+']]'});counts[n['source_id']]+=1
            if len(selected)>=16:return hits,selected
    return hits,selected
