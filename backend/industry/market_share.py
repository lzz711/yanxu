"""Conservative, source-backed volume-share diagnostics."""
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
import re
import unicodedata

from .numeric_evidence import plain_text


REGIONS = {'中国': '中国', '全国': '中国', '国内': '中国', '我国': '中国', '全球': '全球', '世界': '全球'}
PERIOD = r'(?:19|20)\d{2}年(?:上半年|下半年|前三季度|[一二三四]季度|\d{1,2}(?:[—至-]\d{1,2})?月)?'
COMPANY = r'[\u3400-\u9fffA-Za-z0-9]{1,32}?(?:股份有限公司|有限责任公司|有限公司|集团|公司|品牌)'
CHANNELS = ('零售', '批发', '终端')
UNIT_SCALE = {prefix + unit: (unit, scale) for unit in ('台', '套', '辆')
              for prefix, scale in (('', 1), ('万', 10000), ('亿', 100000000))}


def quoted_volume(metric, industry):
    unit = metric.get('unit')
    if (metric.get('basis', 'reported') != 'reported' or metric.get('qualifier', 'exact') != 'exact'
            or metric.get('deprecated') or unit not in UNIT_SCALE or metric.get('name') != '销量'):
        return None
    shown = unicodedata.normalize('NFKC', plain_text(metric.get('quote', '')))
    shown = re.sub(r'\s+', '', shown)
    literal = unicodedata.normalize('NFKC', metric.get('literal', ''))
    where = '|'.join(REGIONS)
    product = re.escape(industry)
    pattern = (
        rf'(?P<period>{PERIOD})[,，]?(?:(?P<company>{COMPANY})在)?'
        rf'(?P<region>{where})(?:的)?{product}(?:市场|全行业)?'
        rf'(?P<channel>{"|".join(CHANNELS)})?(?:总|合计)?销量'
        rf'(?:总计|合计|达到|达|为|:)?{re.escape(literal)}[。.]?$'
    )
    match = re.fullmatch(pattern, shown) if literal else None
    if not match:
        return None
    data = match.groupdict()
    period = data['period'].removesuffix('年')
    region = REGIONS[data['region']]
    if period != str(metric.get('period', '')) or region != metric.get('region'):
        return None
    # Do not interpret a company adjective as the market geography.
    if data['company'] and not data['channel']:
        return None
    count_unit, scale = UNIT_SCALE[unit]
    count = Decimal(str(metric['value'])) * scale
    if not count.is_finite() or count < 0 or count != count.to_integral_value():
        return None
    return {**data, 'period': period, 'region': region, 'unit': count_unit,
            'count': count, 'metric_id': metric['id']}


def share_evidence(metrics, brief):
    """Calculate only explicitly matched counts, keeping both input IDs."""
    market, companies = defaultdict(list), defaultdict(list)
    observation = [int(y) for y in re.findall(r'(?:19|20)\d{2}', brief.get('period', ''))]
    def observed(period):
        year = re.match(r'(?:19|20)\d{2}', str(period))
        return not observation or bool(year and min(observation) <= int(year[0]) <= max(observation))

    for metric in metrics:
        volume = quoted_volume(metric, brief['industry'])
        if volume is None:
            continue
        if not observed(volume['period']):
            continue
        key = tuple(volume[f] for f in ('period', 'region', 'unit', 'channel'))
        if volume['company']:
            companies[(*key, volume['company'])].append(volume)
        else:
            market[key].append(volume)

    outcomes, seen = [], set()
    for (*scope, company), amounts in companies.items():
        key = tuple(scope)
        labels = {'period': scope[0], 'region': scope[1], 'unit': scope[2], 'channel': scope[3], 'company': company}
        if len({v['count'] for v in amounts}) != 1:
            reason = 'company_conflict'
        elif not market.get(key):
            reason = 'scope_mismatch' if market else 'missing_comparable_total'
        elif len({v['count'] for v in market[key]}) != 1:
            reason = 'market_conflict'
        elif not 0 < market[key][0]['count'] or amounts[0]['count'] > market[key][0]['count']:
            reason = 'invalid_total'
        else:
            numerator, denominator = amounts[0], market[key][0]
            share = (100 * numerator['count'] / denominator['count']).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
            outcomes.append({**labels, 'status': 'calculated', 'value': float(share),
                             'inputs': [numerator['metric_id'], denominator['metric_id']]})
            continue
        outcomes.append({**labels, 'status': reason, 'inputs': [amounts[0]['metric_id']]})
        seen.add(reason)
    return {
        'outcomes': outcomes,
        'needs_comparable_data': not any(
            item['status']=='calculated' and item['region']==brief.get('region') for item in outcomes
        ) or bool(seen),
        'reported_share_metrics': sum(
            m.get('basis', 'reported') == 'reported' and not m.get('deprecated')
            and m.get('unit') in ('%', '％') and m.get('region') == brief.get('region')
            and bool(re.search('市场份额|市场占有率|市占率', m.get('name', '')))
            and observed(m.get('period'))
            for m in metrics
        ),
    }
