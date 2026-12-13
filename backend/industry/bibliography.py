"""Bibliographic display metadata. Keep evidence text and snapshot hashes intact."""
from datetime import datetime, timezone, timedelta
from urllib.parse import urlsplit, unquote
from html import unescape
import re
from .evidence_quality import canonical_url

# Verified document covers and published bylines, keyed by document, never by project.
ARTICLE = ('李乐成','加快中国制造绿色低碳转型 促进全球可持续发展','EB/OL','工业和信息化部','2025-12-01')
CATALOG = {
 'www.amac.org.cn/hyyj/esgtz/esgyj/202406/P020240605589770865359.pdf':
 ('博时基金管理有限公司','绿色资产识别与估值','R/OL','绿色与可持续投资委员会研究成果汇编（2023）','2024-04'),
 'www.miit.gov.cn/xwfb/mtbd/wzbd/art/2025/art_f0c5476c44da4bfeb7729d7fdd78b02e.html': ARTICLE,
 'www.miit.gov.cn/jgsj/jns/gzdt/art/2025/art_8b29c4f408324d8aa620a1b7466558b3.html': ARTICLE,
 'disc.static.szse.cn/disc/disk03/finalpage/2026-05-15/318cc00e-9956-463f-8f96-98ca00241d82.PDF':
 ('安徽中赋源创科技集团股份有限公司','向特定对象发行股票募集说明书（申报稿）','R/OL','深圳证券交易所','2026-05'),
 'static.cninfo.com.cn/finalpage/2023-09-12/1217834304.PDF':
 ('株洲飞鹿高新材料技术股份有限公司','向特定对象发行股票募集说明书（申报稿）','R/OL','巨潮资讯网','2023-09'),
 'sthjj.km.gov.cn/upload/resources/file/2023/03/23/3813496.pdf':
 ('','云南友天新能源科技有限公司年产50万吨磷酸铁锂项目环境影响报告书','R/OL','昆明市生态环境局',''),
 'minyi.zjzwfw.gov.cn/dczjnewls/upload/attachment/68c5344292b34273802e86a510d72d05.pdf':
 ('标准编制组','化学工业主要水污染物排放标准编制说明（征求意见稿）','R/OL','浙江政务服务网','2025-07'),
 'jf2.hep.com.cn/613ee0c524294b1ba789b760d0ef69ec.pdf':
 ('张婷婷，周萧超，齐硕，等','绿色贸易壁垒下我国绿色环保产业安全研究','J/OL','中国工程科学，2026，28（4）. DOI 10.15302/J-SSCAE-2026.06.030',''),
 'www.sgpjbg.com/searchtag/25813661.html': ('三个皮匠报告','环保产业前景分析（资料汇总页）','EB/OL','',''),
}
HOSTS={'miit.gov.cn':'工业和信息化部','stats.gov.cn':'国家统计局','ndrc.gov.cn':'国家发展改革委',
       'www.gov.cn':'中国政府网','mee.gov.cn':'生态环境部','szse.cn':'深圳证券交易所','cninfo.com.cn':'巨潮资讯网'}

def date_label(raw):
    value=str(raw or '').strip()
    if re.fullmatch(r'\d{4}(-(?:0[1-9]|1[012]))?',value):
        return value
    try:
        dt=datetime.fromisoformat(value.replace('Z','+00:00'))
        if dt.tzinfo:
            dt=dt.astimezone(timezone(timedelta(hours=8)))
        return dt.date().isoformat()
    except ValueError:
        return ''

def clean(value):
    return ' '.join(re.sub(r'<[^>]*>', ' ', unescape(str(value or ''))).split())

def entry(source):
    url=str(source.get('url') or '').strip()
    try:
        u=urlsplit(url)
        if not u.hostname or u.scheme not in ('http','https') or u.username or u.password or re.search(r'[\s<>\\"]',url):
            url=''
    except ValueError:
        url=''
    if not url:
        u=urlsplit('')
    host=u.hostname or ''
    doc=host+u.path
    if doc in CATALOG or re.fullmatch(r'(?:\d+#)*\d+',u.fragment):
        url=url.split('#')[0]
    if doc in CATALOG:
        author,title,kind,publisher,date=CATALOG[doc]
    else:
        author=clean(source.get('author'))
        publisher=clean(source.get('publisher'))
        if not publisher or publisher==host:
            publisher=next((name for suffix,name in HOSTS.items() if host==suffix or host=='www.'+suffix),host.removeprefix('www.'))
        if publisher.startswith('用户上传'):
            publisher=''
        date=date_label(source.get('published_at'))
        pdf=u.path.lower().endswith('.pdf') or source.get('kind')=='pdf'
        kind='Z/OL' if pdf and url else 'EB/OL' if url else 'Z'
        title=clean(source.get('title'))
        heading=re.search(r'(?m)^#\s+([^\n]+)',str(source.get('text',''))[:500])
        filename=re.search(r'filename\*?=(?:UTF-8\'\')?"?([^";/]+)\.pdf',unquote(u.query),re.I)
        candidates=[title,clean(heading[1]) if heading else '', clean(filename[1]) if filename else '']
        def usable(t):
            return (2<=len(t)<=120 and t not in ('公开网页资料','PDF来源','Untitled')
                    and not re.search(r'^(?:序号|政策\s*类型|主要目标是|List\.|表格)|[。；|]|…|\.\.\.|，$|(?:\d{4}年\d+月，)',t))
        title=next((t for t in candidates if usable(t)),None)
        if not title:
            title=('PDF 文档' if pdf else '网页资料' if url else '研究资料')+'（题名待核）'
    label=(author+'. ' if author else '')+title+' ['+kind+'].'
    tail='，'.join(x for x in [publisher if publisher!=author else '',date] if x)
    if tail:label+=' '+tail+'.'
    return dict(id=source['id'],title=title,author=author,publisher=publisher,published_at=date,
                url=url,reference_label=label,aliases=[source['id']])

def bibliography(sources):
    groups={}
    for source in sources:
        item=entry(source)
        # Tracking parameters may vary across search hits. Preserve hash-routed pages.
        fragment = urlsplit(item['url']).fragment
        key = (canonical_url(item['url']),fragment) if item['url'] else source.get('file_sha256') or ('id',source['id'])
        if CATALOG.get(item['url'].split('://')[-1]) == ARTICLE:
            key=('article',ARTICLE)
        if key not in groups:
            groups[key]=item
        else:
            old=groups[key]
            if key==('article',ARTICLE) and '/xwfb/' in item['url']:
                groups[key]={**item,'aliases':old['aliases']+[item['id']]}
            else:
                old['aliases'].append(item['id'])
    return list(groups.values())
