"""Find community leads through the authorized Zhihu search endpoint."""
import re
import time
from urllib.parse import urlsplit

import httpx

PRIMARY_SITES = ('gov.cn', 'sse.com.cn', 'szse.cn', 'cninfo.com.cn', 'wsts.org', 'semiconductors.org')


def primary_links(text):
    if not isinstance(text, str):
        return []
    links = []
    for url in re.findall(r'https://[^\s<>"\x27)\]，。；）]+', text[:24000]):
        try:
            parsed = urlsplit(url)
            host = parsed.hostname or ''
            if (not parsed.username and not parsed.password and parsed.port in (None, 443)
                    and parsed.path.strip('/') and any(host == site or host.endswith('.' + site)
                                                         for site in PRIMARY_SITES)):
                links.append(url[:2000])
        except ValueError:
            continue
    return list(dict.fromkeys(links))[:2]


async def zhihu_leads(query, settings):
    async with httpx.AsyncClient(timeout=12, follow_redirects=False) as client:
        response = await client.get(
            'https://developer.zhihu.com/api/v1/content/zhihu_search',
            params={'Query': query[:120], 'Count': 5},
            headers={'Authorization': 'Bearer ' + settings.zhihu_access_secret,
                     'X-Request-Timestamp': str(int(time.time())),
                     'Content-Type': 'application/json'},
        )
        response.raise_for_status()
        payload = response.json()
    if not isinstance(payload, dict):
        raise ValueError('知乎响应结构异常')
    error = payload.get('Code', payload.get('code', 0))
    if error not in (0, '0', None):
        raise ValueError('知乎未返回搜索结果')
    data = payload.get('Data', payload.get('data'))
    if not isinstance(data, dict):
        raise ValueError('知乎未返回搜索结果')
    rows = data.get('Items', data.get('items'))
    if not isinstance(rows, list):
        raise ValueError('知乎搜索列表缺失')
    found = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        url = row.get('Url') or row.get('URL') or row.get('url')
        title = row.get('Title') or row.get('title')
        if not isinstance(url, str) or not isinstance(title, str):
            continue
        try:
            parsed = urlsplit(url)
            host = parsed.hostname or ''
            if (parsed.scheme != 'https' or parsed.username or parsed.password or
                    not (host == 'zhihu.com' or host.endswith('.zhihu.com'))):
                continue
        except ValueError:
            continue
        found[url] = {'url': url, 'title': title.strip()[:180] or '知乎讨论',
                      'primary_links': primary_links(row.get('ContentText') or row.get('content_text'))}
    return list(found.values())[:5]
