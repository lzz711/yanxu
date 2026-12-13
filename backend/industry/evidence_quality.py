"""Explainable evidence states. No probabilistic confidence or external calls.

Domain labels identify locations, not truth. A shared publisher, upstream issuer
or identical text is conservatively treated as one source chain. Numeric checks
require a matching statistical scope and never certify a whole model conclusion.
"""
import hashlib
import math
import re
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode

VERSION = 'evidence_states_v1'
ISSUERS = {'stats.gov.cn': '国家统计局', 'miit.gov.cn': '工业和信息化部',
           'chinatax.gov.cn': '国家税务总局', 'mof.gov.cn': '财政部',
           'caam.org.cn': '中国汽车工业协会', 'csia.net.cn': '中国半导体行业协会',
           'semiconductors.org': 'SIA', 'wsts.org': 'WSTS'}
KNOWN = ['国家统计局', '中国汽车工业协会', '中国半导体行业协会', '中国海关总署',
         '工业和信息化部', '国家税务总局', '财政部', 'WSTS', 'SEMI', 'SIA']


def compact(text): return re.sub(r'\s+', '', str(text or ''))


def canonical_url(url):
    try:
        p = urlsplit(url or '')
        query = sorted((k, v) for k, v in parse_qsl(p.query) if not k.lower().startswith('utm_') and k.lower() not in ('spm', 'gclid', 'fbclid'))
        return urlunsplit((p.scheme.lower(), p.netloc.lower(), p.path.rstrip('/'), urlencode(query), ''))
    except ValueError: return ''


def host_of(s):
    try: return (urlsplit(s.get('url', '')).hostname or '').lower().rstrip('.')
    except ValueError: return ''


def publisher_group(host):
    bits = host.split('.')
    n = 3 if host.endswith(('.com.cn', '.org.cn', '.gov.cn', '.net.cn')) else 2
    return '.'.join(bits[-n:]) if host else ''


def lineage(s):
    host = host_of(s)
    own = next((name for domain, name in ISSUERS.items() if host == domain or host.endswith('.'+domain)), '')
    text = str(s.get('publisher', ''))+'\n'+str(s.get('text', ''))
    upstream = set(); unknown_attribution = False
    # Restrict extraction to explicit attribution clauses; merely mentioning
    # a regulator in a risk paragraph is not proof it supplied the statistics.
    for m in re.finditer(r'(?:数据来自|来源[：:]|转引自?|转载自?|据|援引)([^。；\n]{2,90})', text):
        found = {n for n in KNOWN if n in m[1]}
        upstream.update(found)
        if not found and re.match(r'数据来自|来源[：:]|转引|转载|援引', m[0]): unknown_attribution = True
    for name in KNOWN:
        if re.search(re.escape(name)+r'.{0,8}(?:数据显示|统计显示|发布的统计)', text): upstream.add(name)
    for m in re.finditer(r'(?:compiled|provided|published|reported)\s+by\s+(?:the\s+)?([^\n.]{2,140})',text,re.I):
        upstream.update(n for n in ('WSTS','SIA','SEMI') if re.search(r'\b'+n+r'\b',m[1]))
    transfer = unknown_attribution or bool(upstream - {own}) or bool(re.search(r'转载|转引|援引|数据来自', str(s.get('publisher', ''))))
    return own, sorted(upstream), transfer


def chain_groups(sources):
    parent = {s['id']: s['id'] for s in sources}
    def find(x):
        while parent[x] != x: parent[x] = parent[parent[x]]; x = parent[x]
        return x
    buckets = {}
    for s in sources:
        host = host_of(s); own, upstream, _ = lineage(s)
        keys = []
        if s.get('url'): keys.append('url:'+canonical_url(s['url']))
        if host: keys.append('publisher:'+publisher_group(host))
        body = compact(s.get('text', ''))
        if len(body) >= 60: keys.append('body:'+hashlib.sha256(body.encode()).hexdigest())
        keys.extend('issuer:'+n for n in ([own] if own else [])+upstream)
        for key in keys:
            if key in buckets: parent[find(s['id'])] = find(buckets[key])
            else: buckets[key] = s['id']
    # Stable identifiers derived from members, independent of input order.
    members = {}
    for sid in parent: members.setdefault(find(sid), []).append(sid)
    result = {}
    for group in members.values():
        identity = 'C-'+hashlib.sha256('|'.join(sorted(group)).encode()).hexdigest()[:12]
        for sid in group: result[sid] = identity
    return result


def source_state(s, brief=None, chain=None, peers=1):
    host = host_of(s); own, upstream, transfer = lineage(s)
    government = host == 'gov.cn' or host.endswith('.gov.cn')
    disclosure = any(host == d or host.endswith('.'+d) for d in ('cninfo.com.cn', 'sse.com.cn', 'szse.cn')) and bool(re.search('年度报告|招股说明书|募集说明书|年报', s.get('title', '')+s.get('text', '')[:300]))
    if transfer: code, label = 'attributed', '含转引数据'
    elif government: code, label = 'government_site', '政府网站'
    elif disclosure: code, label = 'disclosure', '公开披露资料'
    elif s.get('kind') == 'pdf': code, label = 'uploaded', '上传资料'
    else: code, label = 'unverified', '发布方待核验'
    origin = s.get('excerpt_origin', '')
    form = '网页正文摘取' if origin == 'deepseek_page_content' else '网页摘录' if origin in ('search_citation', 'public_page_fetch') else 'PDF文字提取' if s.get('kind') == 'pdf' else '历史节选' if s.get('kind') == 'public_excerpt' else '导入文本'
    if s.get('extraction_method') == 'deepseek_ocr': form = 'PDF OCR 识别'
    nums = s.get('metrics', [])
    periods = sorted({str(n.get('period')) for n in nums if re.fullmatch(r'(?:19|20)\d{2}', str(n.get('period', '')))})
    kinds={n.get('basis','reported') for n in nums}
    period_kind='年预测' if kinds=={'forecast'} else '年目标' if kinds=={'target'} else '年指标' if len(kinds)>1 else '年数据'
    period_label = (periods[0] if len(periods)==1 else periods[0]+'—'+periods[-1])+period_kind if periods else '数据期间待核对'
    regions = sorted({n.get('region') for n in nums if n.get('region') and n.get('region') != '未明确'})
    issues = []
    if transfer: issues.append('包含转引线索，需追溯原始发布及统计口径。')
    if not s.get('published_at'): issues.append('尚未确认网页或文档的发布日期。')
    if not periods: issues.append('未登记明确年份的数值；资料出现的年份不等于数据期间。')
    if code == 'unverified': issues.append('未确认网页与原始发布机构的对应关系。')
    if nums and not any(n.get('basis', 'reported') == 'reported' for n in nums): issues.append('当前登记数字均为预测或目标，不能用于证明已经实现的绩效。')
    if brief:
        if s.get('topic_match') and s['topic_match'] != brief.get('industry'): issues.append('通过“'+s['topic_match']+'”匹配到细分资料，不能直接替代全行业口径。')
        if regions and brief.get('region') not in regions: issues.append('登记数字含其他或未明确地域的口径，引用时需对照研究范围。')
    if peers > 1: issues.append('与其他资料存在共同发布方、上游机构或重复原文，不能按网页数量计算独立印证。')
    return {'code': code, 'label': label, 'period_label': period_label, 'data_periods': periods,
            'published_at': s.get('published_at') or '', 'material': form, 'upstream': upstream,
            'source_chain': chain, 'chain_size': peers, 'regions': regions, 'issues': issues,
            'traceable_publisher_page': (government or bool(own) or disclosure) and not transfer,
            'note': '本地规则标注资料形态和追溯线索，不是事实正确率，也不等于人工认证。'}


def comparable_key(n):
    if n.get('basis', 'reported') != 'reported' or n.get('qualifier', 'exact') != 'exact': return None
    if n.get('region') in (None, '', '未明确', '混合地域（见原句）'): return None
    if not isinstance(n.get('value'), (int, float)) or isinstance(n['value'], bool) or not math.isfinite(n['value']): return None
    scope = compact(n.get('scope', ''))
    if len(scope)<4 or scope in ('用户登记','未明确','待核对','未说明','自动登记'): return None
    if not re.fullmatch(r'(?:19|20)\d{2}',str(n.get('period',''))): return None
    if n.get('registration_version') == 2:
        # Preserve the subject and all other facts in the scope. Only this
        # exact value+unit is masked; different scope wording stays unmatched.
        if not n.get('literal') or compact(n['literal']) not in scope: return None
        scope = scope.replace(compact(n['literal']), '{value}')
    return (n.get('name'), n.get('unit'), str(n.get('period')), n['region'], scope)


def numeric_checks(sources, groups, nums=None):
    numbers = nums if nums is not None else [{**n, 'source_id': s['id']} for s in sources for n in s.get('metrics', [])]
    buckets = {}
    for n in numbers:
        key = comparable_key(n)
        if key: buckets.setdefault(key, []).append(n)
    out = []
    for key, items in buckets.items():
        ids = sorted({n['source_id'] for n in items})
        if len(ids) < 2: continue
        chains = {groups.get(sid, sid) for sid in ids}
        values = sorted({n['value'] for n in items})
        conflict = len(values) > 1
        if not conflict and len(chains) < 2: continue
        out.append({'code': 'different_values' if conflict else 'matching_values', 'name': key[0], 'unit': key[1],
                    'period': key[2], 'region': key[3], 'values': values, 'source_ids': ids,
                    'metric_ids': [n['id'] for n in items if n.get('id')], 'source_chains': len(chains),
                    'reason': '相同指标、期间、地域、单位和登记范围下的披露值不一致，需要核对原始口径。' if conflict else '不同来源链中有同口径数字同值，仅说明这些数字一致，不认证整段推论。'})
    return out[:80]


def assess(sources, brief=None, nums=None):
    groups = chain_groups(sources); sizes = {}
    for g in groups.values(): sizes[g] = sizes.get(g, 0)+1
    return {'version': VERSION, 'sources': {s['id']: source_state(s, brief, groups[s['id']], sizes[groups[s['id']]]) for s in sources},
            'source_chains': len(sizes), 'numeric_checks': numeric_checks(sources, groups, nums)}


def used_metrics(section):
    text = ' '.join(str(section.get(k, '')) for k in ('conclusion', 'analysis', 'implication'))
    return set(re.findall(r'\[\[(N-[a-f0-9]{12})\]\]', text))


def cross_chapter_conflicts(sections, accepted_keys, nums, assessment):
    """Compare conflicting, single-value choices among reviewed chapters."""
    by_id = {n['id']: n for n in nums
             if not n.get('deprecated') and n.get('source_id') in assessment['sources']}
    chapter_refs = {key: used_metrics(sections[key]) for key in accepted_keys}
    conflicts = []
    for finding in assessment['numeric_checks']:
        if finding['code'] != 'different_values':
            continue
        scope_ids = set(finding['metric_ids']) & by_id.keys()
        claims = []
        for key, used in chapter_refs.items():
            chosen = sorted(used & scope_ids)
            values = {by_id[mid]['value'] for mid in chosen}
            # A chapter already comparing two figures is not a single-value claim.
            if len(values) != 1:
                continue
            claims.append({'chapter': key, 'value': values.pop(), 'metric_ids': chosen})
        if len({claim['value'] for claim in claims}) > 1:
            conflicts.append({**finding, 'claims': claims})
    return conflicts


def section_state(section, passages, assessment):
    refs = set(section.get('evidence_ids', []))
    sids = {p['source_id'] for p in passages if p.get('id') in refs and p.get('source_id')}
    states = [assessment['sources'][sid] for sid in sids if sid in assessment['sources']]
    used = used_metrics(section)
    checks = [f for f in assessment['numeric_checks'] if used.intersection(f['metric_ids'])]
    conflict = any(f['code']=='different_values' for f in checks)
    reviewed = section.get('review', {}).get('supported')
    if conflict: code, label = 'numbers_pending', '关键数字待核对'
    elif section.get('status') in ('failed','insufficient','challenged') or section.get('editorial',{}).get('method_dominant') or reviewed is False: code, label = 'pending', '解释待复核'
    elif not sids: code, label = 'unlinked', '依据待关联'
    elif reviewed is True: code, label = 'model_supported', '模型复核支持'
    else: code, label = 'linked', '引用已关联' if sids else '依据待关联'
    return {'code': code, 'label': label, 'source_count': len(sids),
            'traceable_sources': sum(s['traceable_publisher_page'] for s in states),
            'dated_sources': sum(bool(s['data_periods']) for s in states),
            'source_chains': len({s['source_chain'] for s in states}), 'checks': checks,
            'matching_numbers': len({mid for f in checks if f['code']=='matching_values' for mid in f['metric_ids']} & used),
            'review_note': '模型对照所引原文返回支持，尚未经人工独立核实。' if reviewed is True else '尚未获得完整的模型语义复核支持，引用关联本身不证明结论成立。',
            'note': '来源链为保守归并线索；多源同值只适用于列示数字，不代表整个结论被独立认证。'}
