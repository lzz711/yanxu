"""Bounded revision workflow; a returned response is not an accepted chapter."""
from .core import publication
from .planning import chapter_keys

MAX_REPAIR_ROUNDS = 2

EVIDENCE_REQUIREMENTS = {
    'scope': '优先使用行业定义、分类或官方统计口径。展会讲话只说明发布者在该场合提到的对象或指标，不把它当正式的行业边界。',
    'market': '并列说明实物、金额、利用率等可核验指标。缺少同口径价格、销量或利用率时，分别说明观察到的变化，不推断单位价值、单价或增长原因。',
    'competition': '把各企业披露的营收、出货与产品结构分别列清。正文只引用原文直接披露的份额，并保留企业、地域、期间和口径。程序计算的销量份额在证据区单列；正文不要自行相除或把企业销量除以全行业产量、不同期间或不同渠道的销量。缺少份额依据时，仍可分别分析有证据的企业表现。',
    'policy': '区分已发布、已生效和效果。只有规定原文时，分析适用对象和实际合规要求，不写已产生政策效果或发生阶段转变。',
    'regional': '有机架、机柜或区域市场数据时，只描述该指标的地域分布和统计范围。需求、政策或网络条件能否解释分布，需要独立的比较材料。',
}

def pending(record):
    view = publication(record)
    out = []
    for key in chapter_keys(view['brief']):
        s = view['sections'].get(key, {})
        if s.get('status') == 'analyzed' and not s.get('editorial', {}).get('method_dominant'):
            if view['brief'].get('mode')!='ai' or s.get('review',{}).get('supported') is True:
                continue
            out.append({'key':key,'status':'review_pending','reason':'尚未收到有效的语义复核结果。'})
            continue
        reason = (s.get('failure', {}).get('reason') or s.get('review', {}).get('reason') or
                  '；'.join(s.get('gaps', [])) or '本章没有形成可采用的研究正文。')
        out.append({'key': key, 'status': s.get('status', 'pending'), 'reason': reason})
    return out

def unresolved_request(record):
    return any(n.get('status') == 'uncertain' for key, n in record.get('nodes', {}).items()
               if ':rewrite:' not in key)


class ModelBlocked(Exception):
    def __init__(self, code, reason, *, uncertain=False):
        self.uncertain = uncertain
        self.code = code
        super().__init__(reason)
