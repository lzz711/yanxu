"""Normalize reporting terminology for local report evidence retrieval."""
import re
import unicodedata

from app.qa import retrieve


YEAR = re.compile(r'(?<![0-9])(?:19[0-9]{2}|20[0-9]{2})(?=\s*年)')
CHINESE_YEAR = re.compile(r'[一二][〇零一二三四五六七八九]{3}(?=\s*年)')
YEAR_DIGITS = str.maketrans('〇零一二三四五六七八九', '00123456789')
ALIASES = (
    (r'工信部|工业和信息化部', '工信部 工业和信息化部'),
    (r'国内|我国|中国|全国', '中国 我国'),
    (r'全球|世界范围', '全球 global'),
    (r'营收|营业收入', '营业收入 营收 revenue'),
    (r'市场金额|市场规模', '市场规模 market size'),
    (r'销售额|销售金额', '销售额 sales'),
    (r'销售.{0,3}(?:同比|增速)', 'sales'),
    (r'同比|增速', '同比 同比增长 growth increase year-over-year'),
    (r'全年|年度', '全年 年度 annual'),
    (r'半导体', 'semiconductor'),
    (r'四季度|第四季度', 'fourth quarter'),
)


def retrieve_evidence(question, sources, top_k=2):
    query = CHINESE_YEAR.sub(lambda m: m[0].translate(YEAR_DIGITS), unicodedata.normalize('NFKC', question))
    additions = [terms for pattern, terms in ALIASES if re.search(pattern, query)]
    years = YEAR.findall(query)
    query = ' '.join([query, *additions])
    ranked = retrieve(query, sources, top_k=len(sources))
    if not years or not ranked:
        return ranked[:top_k]
    year_marker = re.compile(r'(?<!\d)(?:' + '|'.join(years) + r')(?!\d)')
    ranked.sort(key=lambda item: item['score'] * (1.3 if year_marker.search(item['content']) else 1), reverse=True)
    return ranked[:top_k]
