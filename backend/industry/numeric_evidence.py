"""Conservative sentence-level registration, preserving qualifications and basis.

No LLM invents values or table associations. Every record contains its exact
source quote. Ambiguous periods, ranges and unitless table cells stay in text.
"""
import re
from datetime import datetime, timezone

NAMES = ('核心产业规模', '产业规模', '市场规模', '市场销售额', '销售总额', '销售收入', '营业收入', '销售额', '销售', '出口总额', '出口规模', '出口额', '出口量', '进口额', '进口量', '需求量', '产量', '销量', '产能', '渗透率', '全球市场份额', '国内市场份额', '市场份额', '市场占有率', '市占率', '集中度', '份额', '占比', '企业数量', '企业的数量', '企业数', '数量', '同比增长', '同比下降', '同比下滑', '同比增速', '同比增幅', '增长率', '增速')
UNITS = r'万亿美元|万亿元|亿美元|亿欧元|亿元|万元|万美元|万辆|万台|万套|万吨|亿辆|亿台|亿套|亿吨|亿颗|亿块|万颗|万家|千家|家|台|辆|套|吨|颗|块|%|％'
CONNECTOR = r'(?:的预测|目标|规划|力争|预计|预测|有望|不超过|不少于|将达到|将达|达到|实现|合计|约为|约达|超过|突破|不足|低于|高于|上调至|下调至|升至|降至|总计|约|近|为|达|：|:)'
PATTERN = re.compile(r'(?P<name>'+ '|'.join(NAMES) + r')(?P<connector>'+CONNECTOR+r'{0,5})(?P<value>-?\d[\d,，]*(?:\.\d+)?)\s*(?P<unit>'+UNITS+r')')


def plain_text(text):
    """Only remove presentation escapes, never change a digit or its unit."""
    text=re.sub(r'\\(?:mathrm|text)\{([A-Za-z%]+)\}',r'\1',text)
    for old,new in [('\\(','') ,('\\)',''),('\\[',''),('\\]',''),('\\%','%'),('\\,',' ')]:text=text.replace(old,new)
    return text


def registered_numbers(text, brief):
    compact = re.sub(r'\s+', '', plain_text(text))
    out, seen = [], set()
    for match in PATTERN.finditer(compact):
        raw = match.group()
        # Ranges are not scalar points, including "9%-11%" and "12至15万台".
        if re.search(r'\d\s*[至—~～-]\s*\d', match['connector']) or re.match(r'[—~～至-]', compact[match.end():]): continue
        before = compact[max(0, match.start()-160):match.start()]
        sentence_start = max(before.rfind('。'), before.rfind('；'), before.rfind('！'), before.rfind('？'))
        local = before[sentence_start+1:]
        years = re.findall(r'((?:19|20)\d{2})年', local)
        # Never infer the date of the next sentence from a preceding forecast
        # or annual headline. Narrow publisher schemas below handle that case.
        if not years:continue
        if re.search(r'(?:19|20)\d{2}[—~～至-](?:19|20)\d{2}', local): continue
        year = years[-1]
        dated=list(re.finditer(r'(?<!\d)'+year+r'年(?:上半年|下半年|前三季度|[一二三四]季度|\d{1,2}(?:[—至-]\d{1,2})?月)',local))
        period=dated[-1][0] if dated else year
        context = local + raw
        basis = 'target' if re.search(r'目标|规划|计划|力争|愿景', context) else 'forecast' if re.search(r'预测|预计|预期|有望|将达到|将达', context) else 'reported'
        published = re.match(r'(?:19|20)\d{2}', str(brief.get('_source_published_at','')))
        known_year = min(datetime.now(timezone.utc).year, int(published[0])) if published else datetime.now(timezone.utc).year
        if basis=='reported' and int(year)>known_year:basis='forecast'
        conn = match['connector']
        qualifier = 'lower_bound' if re.search(r'超过|超|突破|不少于|以上', conn) else 'upper_bound' if re.search(r'不超过|低于|不足|以下', conn) else 'approx' if re.search(r'约|近|左右', conn) else 'exact'
        if re.search(r'不超过', conn): qualifier = 'upper_bound'
        suffix=compact[match.end():match.end()+2]
        if re.search(r'余|多|以上',suffix):continue
        if suffix=='左右':qualifier='approx';context+=suffix
        value = float(match['value'].replace(',', '').replace('，', ''))
        name, unit = match['name'], match['unit']
        if name in ('进口额','出口额','产量','销售额'):
            subject=re.search(r'(集成电路|半导体|原油|电子元器件|手机)(?:的)?$',before)
            if subject:name=subject[1]+name
        if re.search(r'份额|占有率|市占率|集中度|渗透率',name) and unit not in ('%','％'):continue
        # Generic "数量" is accepted only when the counted object is visible.
        if name == '数量' and not re.search(r'企业|公司|机构', local[-30:]): continue
        geos = set('全球' if g in ('全球','世界') else '中国' for g in re.findall(r'全球|世界|中国|我国|全国|国内', local))
        geography = next(iter(geos)) if len(geos)==1 else '混合地域（见原句）' if geos else '未明确'
        # Preserve qualifiers in the displayed token, including a decline sign.
        prefix = {'lower_bound': '超过', 'upper_bound': '低于', 'approx': '约', 'exact': ''}[qualifier]
        if qualifier == 'upper_bound' and '不超过' in conn: prefix = '不超过'
        if qualifier == 'lower_bound' and '不少于' in conn: prefix = '不少于'
        literal = match['value']+unit
        display = prefix + literal + '（'+period+('年' if period==year else '')+{'reported': '披露值', 'forecast': '预测', 'target': '目标'}[basis]+'）'
        identity = (name, period, value, unit, basis, qualifier, geography, context[-100:])
        if identity in seen: continue
        seen.add(identity)
        out.append({'name': name, 'value': value, 'unit': unit, 'period': period, 'region': geography,
            'basis': basis, 'qualifier': qualifier, 'display': display,
            'quote': context, 'literal': literal, 'scope': context[-160:], 'registration_version': 2})
        if len(out) >= 80: break
    return out + english_annual_sales(text) + annual_ic_output(text,out) + paired_shares(text)


def paired_shares(text):
    compact=re.sub(r'\s+','',plain_text(text));out=[]
    # Both endpoints have explicit dates and the same percentage denominator.
    pattern=r'(?P<a>20\d{2})年至(?P<b>20\d{2})年，[^。；]{0,65}?市场份额从(?P<x>[\d.]+)%(?:提升|上升|下降|降)至(?P<y>[\d.]+)%'
    for m in re.finditer(pattern,compact):
        for year,value in [(m['a'],m['x']),(m['b'],m['y'])]:
            out.append({'name':'合计市场份额','value':float(value),'unit':'%','literal':value+'%','period':year,'region':'未明确','basis':'reported','qualifier':'exact','display':value+'%（'+year+'年披露值）','quote':m[0],'scope':m[0],'registration_version':2,'paired_quote':True})
    return out


def annual_ic_output(text,existing):
    """Explicit annual-run bulletin schema. Only IC output and its adjacent
    rate; never promote electronics-industry revenue to semiconductor revenue.
    The exact contiguous quote includes the annual headline and product row."""
    compact=re.sub(r'\s+','',plain_text(text))
    header=re.search(r'(?<!\d)(20\d{2})年电子信息制造业运行情况',compact[:600])
    if not header:return []
    m=re.search(r'集成电路产量(?P<v>[\d,.]+)亿块(?:，同比增长(?P<rate>[\d.]+)%)?',compact[header.end():])
    if not m:return []
    end=header.end()+m.end();quote=compact[header.start():end];year=header[1];out=[]
    for name,raw,unit in [('集成电路产量',m['v'],'亿块'),('集成电路产量同比增长',m['rate'],'%')]:
        if not raw or any(n['literal']==raw+unit and n['period']==year and '集成电路' in n['quote'] for n in existing):continue
        out.append({'name':name,'value':float(raw.replace(',','')),'unit':unit,'literal':raw+unit,'period':year,'region':'中国','basis':'reported','qualifier':'exact','display':raw+unit+'（'+year+'年披露值）','quote':quote,'scope':'中国集成电路工业产品产量；非行业销售额','registration_version':2})
    return out


def english_annual_sales(text):
    """Narrow annual USD sales schema; no translation or currency conversion."""
    if not re.search(r'global semiconductor',text,re.I):return []
    out=[];seen=set()
    patterns=[r'(?:global semiconductor (?:industry )?sales|global semiconductor industry sales|Worldwide industry sales)\s+(?:hit|totaled|were|reached)\s+(?:\$|USD\s+)(?P<v>[\d,.]+)\s+billion\s+in\s+(?P<y>20\d{2})',
              r'(?P<y>20\d{2})\s+(?:year-end sales to a total of|total of)\s+\$(?P<v>[\d,.]+)\s+billion']
    revised_years=set(re.findall(r'updated\s+(20\d{2})\s+year-end',text,re.I))
    for pi,pattern in enumerate(patterns):
        for m in re.finditer(pattern,text,re.I):
            value=float(m['v'].replace(',',''));year=m['y'];literal=m['v']+'billion'
            if (year,value) in seen:continue
            seen.add((year,value));quote=text[max(0,m.start()-35):m.end()+1].strip()
            initial=pi==0 and year in revised_years
            finalized=bool(re.search(r'finalized fourth-quarter data',text,re.I))
            out.append({'name':'全球半导体销售额（美元）','value':value,'unit':'billion','literal':literal,'period':year,'region':'全球','basis':'reported','qualifier':'exact','display':'$'+m['v']+' billion（'+year+'年'+('初值，后已修订' if initial else '完整四季度披露值' if finalized else '披露值')+'）','quote':quote,'scope':quote,'registration_version':2,'deprecated':initial,'revision':'initial' if initial else 'current','finalized_annual':finalized})
            if pi==0:
                rate=re.search(r'(?:an? )?(?P<direction>increase|decrease) of (?P<v>[\d.]+)(?:%| percent)',text[m.end():m.end()+100],re.I)
                if rate:
                    end=m.end()+rate.end();quote=text[m.start():end]
                    unit='percent' if rate[0].endswith('percent') else '%'
                    out.append({'name':'全球半导体销售额同比'+('下降' if rate['direction'].lower()=='decrease' else '增长'),'value':float(rate['v']),'unit':unit,'literal':rate['v']+unit,'period':year,'region':'全球','basis':'reported','qualifier':'exact','display':rate['v']+'%（'+year+'年'+('完整四季度披露值' if finalized else '披露值')+'）','quote':quote,'scope':quote,'registration_version':2,'deprecated':initial,'finalized_annual':finalized})
    return out
