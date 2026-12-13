"""Acquisition coverage is a relevance heuristic, never a truth score."""
import re
from datetime import datetime, timezone
from urllib.parse import urlsplit
from .numeric_evidence import registered_numbers
from .evidence_quality import assess,host_of
from .market_share import share_evidence

TOPICS = {
    'scope': ['行业定义', '统计口径', '产业分类', '核心产业', '产业链'],
    'market': ['市场规模', '销售额', '销售收入', '产量', '销量', '需求', '供给'],
    'chain': ['产业链', '上游', '中游', '下游', '供应链', '价值链'],
    'competition': ['市场份额', '竞争格局', '集中度', '龙头', '排名', '主要企业'],
    'policy': ['条例', '办法', '规划', '标准', '通知', '实施细则'],
    'regional': ['区域', '地区', '城市', '省', '集群', '布局'],
    'trends': ['趋势', '增长', '需求', '应用', '技术', '预测'],
    'risks': ['风险', '成本', '约束', '价格', '竞争', '制裁'],
}
SEARCH_TERMS = {
    'scope': '行业定义 统计口径 分类', 'market': '产业规模 销售额 产量 需求 统计',
    'chain': '产业链 上下游 价值分布 技术 成本', 'competition': '竞争格局 企业 销售额 市场份额',
    'policy': '产业政策 规划 标准 通知 生效', 'regional': '区域 城市 产业集群 规模',
    'trends': '需求增长 技术 应用 趋势 预测', 'risks': '行业风险 成本 价格 供应链 约束',
}
PRIMARY_DOMAINS = {
    'market': 'site:stats.gov.cn OR site:miit.gov.cn OR site:customs.gov.cn OR site:mofcom.gov.cn',
    'chain': 'site:miit.gov.cn OR site:sse.com.cn OR site:cninfo.com.cn',
    'competition': 'site:sse.com.cn OR site:szse.cn OR site:cninfo.com.cn OR site:hkexnews.hk',
    'policy': 'site:gov.cn',
    'risks': 'site:customs.gov.cn OR site:miit.gov.cn OR site:cninfo.com.cn',
    'regional': 'site:gov.cn OR site:stats.gov.cn',
}
NUMERIC = {'market', 'competition', 'regional', 'trends'}
MAX_SEARCHES, MAX_FETCHES, MAX_SOURCES = 12, 6, 24
SUPPLEMENT_RESERVE = 2

POLICY_DOCUMENT = re.compile(r'通知|公告|条例|规定|办法|实施细则|工作方案|行动方案|发展规划|指导意见')
POLICY_EXPLANATION = re.compile(r'解读|图解|问答|答记者问|发布会|吹风会|征求意见|意见稿|草案|统计数据|统计结果|运行情况')
POLICY_BODY = re.compile(
    r'现将[^。\n]{0,100}(?:印发|下发)|'
    r'自[^。；\n]{1,40}(?:施行|执行|生效)|第[一二三四五六七八九十百0-9]+条|'
    r'〔(?:19|20)\d{2}〕\s*\d+\s*号|请(?:结合实际|认真|抓好|遵照)[^。\n]{0,12}(?:贯彻|执行|落实)|'
    r'(?:对|自|从)[^。？！\n]{0,28}(?:19|20)\d{2}年[^。？！\n]{0,58}(?:免[征徵]|减半[征徵]收|不予受理|暂停办理)'
)


def policy_document_candidate(source):
    """Identify a plausible policy text for retrieval, without approving a claim."""
    title = source.get('title', '')
    host = host_of(source)
    if not (host == 'gov.cn' or host.endswith('.gov.cn') or source.get('kind') in ('pdf', 'imported')):
        return False
    return (
        bool(POLICY_DOCUMENT.search(title)) and not POLICY_EXPLANATION.search(title)
        and bool(POLICY_BODY.search(source.get('text', '')))
    )


def tasks(r):
    planned = r.get('research_plan', {}).get('tasks')
    if planned: return planned
    b = r['brief']
    keys = b.get('chapters', []) + ['custom_'+str(i+1) for i in range(len(b.get('custom_sections', [])))]
    from .core import CHAPTERS
    return [{'key': k, 'title': b.get('custom_sections', [])[int(k[7:])-1] if k.startswith('custom_') else CHAPTERS[k][0],
             'focus': b.get('section_questions', {}).get(k, '')} for k in keys]


def anchor_queries(r):
    """Small domain vocabulary, never embedded figures. Fresh primary lookups
    precede cache-based coverage decisions; normal chapter queries still run."""
    b=r['brief'];keys={t['key'] for t in tasks(r)}
    years=re.findall(r'(?<!\d)(?:19|20)\d{2}(?!\d)',b['period'])
    end=max(years) if years else b['period']
    if b['industry'] in ('机器人','工业机器人','服务机器人','人形机器人'):
        specs=[
            ('market','机器人分类统计',f'{b["region"]} {b["industry"]} {b["period"]} 年度 新增安装量 产量 销量 site:ifr.org OR site:stats.gov.cn'),
            ('trends','分赛道出货与政策进度',f'{b["region"]} {b["industry"]} {b["period"]} 实际交付 订单 装机 存量 政策进度 site:miit.gov.cn OR site:cninfo.com.cn'),
        ]
    elif b['industry']=='半导体':
        specs=[('market','国内官方统计',f'{end} 年 集成电路 产量 同比 site:miit.gov.cn OR site:stats.gov.cn'),
           ('market','全球年度统计',f'global semiconductor annual sales {end} billion site:semiconductors.org OR site:wsts.org'),
           ('policy','政策原始文件',f'集成电路 {b["period"]} 企业 所得税 优惠 清单 通知 site:chinatax.gov.cn OR site:ndrc.gov.cn'),
           ('competition','企业年度披露',f'{end} 半导体 中芯国际 华虹 长电科技 营业收入 年报 site:sse.com.cn OR site:cninfo.com.cn'),
           ('risks','进出口与供给分母',f'{b["period"]} 集成电路 进口数量 国内产量 表观消费量 site:customs.gov.cn OR site:stats.gov.cn'),
           ('trends','年度实绩',f'{end} 半导体 全年 实际销售额 年度发布 site:wsts.org OR site:semiconductors.org')]
    else:return []
    return [{'key':'anchor:'+str(i),'chapter':k,'title':title,'query':q[:128],'required':True} for i,(k,title,q) in enumerate(specs) if k in keys]


def query_for(r, task, broad=False, sources=None):
    b = r['brief']
    focus = task.get('focus', '')[:30]
    action=''
    if broad and sources is not None:
        c=coverage(r,sources).get(task['key'],{})
        if c.get('numeric_conflicts'):action='原始统计 口径核对 '+c['numeric_conflicts'][0]['name']
        elif task['key']=='policy':action='政策正式文本 文号 生效 实施通报'
        elif task['key']=='competition' and c.get('share_data_missing'):action='企业销量 行业总销量 同地区 同年度 批发 零售 原始披露'
        elif task['key']=='risks':action='年报 募集说明书 订单交付 产能利用率'
        elif task['key']=='trends' and b['industry'] in ('机器人','工业机器人','服务机器人','人形机器人'):action='年报 分品类 实际出货 批量交付'
        elif task['key']=='trends':action='原始年度统计 连续年度 实际披露'
        elif c.get('observed_metrics',0)<2 and task['key'] in NUMERIC:action='实际披露 统计公报'
        elif task['key']=='market' and c.get('regional_money_metrics',0)==0:action='原始发布 产业销售收入 货币市场规模'
        elif c.get('traceable_sources',0)==0:action='原始发布 官方统计'
        elif c.get('source_chains',0)<2:action='独立统计 行业协会 年度报告'
    query = f"{b['region'][:20]} {b['industry'][:30]} {b['period'][:20]} {action} {focus} {SEARCH_TERMS.get(task['key'], task['title'])}"
    suffix = '' if broad else ' ' + PRIMARY_DOMAINS.get(task['key'], 'site:gov.cn OR site:org.cn')
    return query[:128-len(suffix)] + suffix


def supplement_priority(task, evidence):
    data = evidence[task['key']]
    targeted_share_gap = data.get('share_data_missing') and re.search('份额|市占率|占有率', task.get('focus', ''))
    return (data['status'] != 'missing', not data['numeric_conflicts'],
            not (task['key']=='policy' and not data.get('policy_document_ids')),
            not targeted_share_gap,
            task['key'] not in ('market','competition','policy','trends','risks'),
            data['traceable_sources'] > 0, data['sources'])


def coverage(r, sources):
    out = {};quality=assess(sources,r['brief'])
    planned = tasks(r)
    share = None
    if any(task['key']=='competition' for task in planned):
        from .core import metrics
        relevant = []
        for source in sources:
            candidates = [n for n in source.get('metrics', []) if n.get('name') == '销量'
                          or re.search('市场份额|市场占有率|市占率', n.get('name', ''))]
            if candidates:
                relevant.append({**source, 'metrics': candidates})
        share = share_evidence(metrics(relevant),r['brief'])
    for task in planned:
        key = task['key']
        words = TOPICS.get(key) or [x for x in re.split(r'[，、。；\s]+', task['title']) if len(x)>1]
        matching = [s for s in sources if any(w in s['text'] for w in words)]
        documents = [s for s in sources if policy_document_candidate(s)] if key == 'policy' else []
        if documents:
            matching = list({s['id']:s for s in [*matching,*documents]}.values())
        numeric = sum(len(s.get('metrics', [])) for s in matching)
        years=[int(y) for y in re.findall(r'(?:19|20)\d{2}',r['brief']['period'])]
        actual=sum(n.get('basis','reported')=='reported' and (not years or min(years)<=int(n['period'])<=max(years)) for s in matching for n in s.get('metrics',[]) if str(n.get('period','')).isdigit())
        actual_years=[int(n['period']) for s in matching for n in s.get('metrics',[]) if n.get('basis','reported')=='reported' and str(n.get('period','')).isdigit() and (not years or min(years)<=int(n['period'])<=max(years))]
        domains = {urlsplit(s.get('url', '')).hostname or s.get('publisher', '') for s in matching}
        ids={s['id'] for s in matching}
        chains={quality['sources'][sid]['source_chain'] for sid in ids}
        traceable=sum(quality['sources'][sid]['traceable_publisher_page'] for sid in ids)
        subjects=[re.escape(r['brief']['industry'])]+(['集成电路'] if r['brief']['industry']=='半导体' else [])
        money_subject=r'(?:'+'|'.join(subjects)+r')(?:行业|产业)?(?:市场规模|销售收入|销售额)|产业规模'
        regional_money=[n for s in matching if quality['sources'][s['id']]['traceable_publisher_page'] for n in s.get('metrics',[]) if n.get('basis','reported')=='reported' and n.get('region')==r['brief']['region'] and ('元' in n.get('unit','') or n.get('unit')=='billion') and re.search(money_subject,n.get('quote','')) and (not years or str(n.get('period','')).isdigit() and min(years)<=int(n['period'])<=max(years))]
        conflicts=[f for f in quality['numeric_checks'] if f['code']=='different_values' and ids.intersection(f['source_ids'])]
        gaps = []
        if len(matching) < 2: gaps.append('相关来源不足两份')
        if len(domains) < 2: gaps.append('缺少不同出处交叉参照')
        if len(chains)<2:gaps.append('去重后不足两条来源链，需追溯共同出处')
        if not traceable:gaps.append('原始发布方页面尚待追溯')
        if conflicts:gaps.append('发现同口径披露值不一致，需核对原始统计')
        if key in NUMERIC and numeric < 3: gaps.append('可登记的数字不足三项')
        if key in NUMERIC and actual < 2: gaps.append('观察期内的实际披露数字不足两项')
        if key=='market' and not regional_money:gaps.append('缺少目标地域的原始货币规模数据，不能用全球销售或实物产量替代')
        expected=min(max(years),datetime.now(timezone.utc).year-1) if years else None
        if key in NUMERIC and expected and (not actual_years or max(actual_years)<expected):gaps.append('缺少观察范围内最近完整年度的披露数字')
        if key=='policy' and not documents:gaps.append('未定位到可核对的政策条款或文号，解读和目标仅供背景')
        share_data_missing = key=='competition' and share and share['needs_comparable_data'] and not share['reported_share_metrics']
        if share_data_missing:gaps.append('未找到可按同市场、期间和渠道配对的企业与行业销量，也未登记直接披露的市场份额')
        out[key] = {'title': task['title'], 'sources': len(matching), 'metrics': numeric, 'observed_metrics':actual,'regional_money_metrics':len(regional_money), 'domains': len(domains), 'source_chains':len(chains),'traceable_sources':traceable,'numeric_conflicts':conflicts,
                    'source_ids': [s['id'] for s in matching], 'status': 'missing' if not matching else 'limited' if gaps else 'ready', 'gaps': gaps}
        if key == 'policy':
            out[key]['policy_document_ids'] = [s['id'] for s in documents]
        if key == 'competition':
            out[key]['share_data_missing'] = bool(share_data_missing)
    return out


def refresh_numbers(source, brief):
    """A new source snapshot, never an in-place rewrite of a historical run."""
    if source.get('kind') not in ('public_excerpt', 'web_search'): return source
    return {**source, 'metrics': registered_numbers(source['text'], {**brief,'_source_published_at':source.get('published_at','')}), 'registration_version': 2}
