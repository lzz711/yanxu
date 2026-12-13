"""Direct DeepSeek Search/Fetch. No model-generated summaries are evidence."""
import asyncio
import ipaddress
from datetime import datetime, timezone
from urllib.parse import urlsplit
import httpx
from app.web_search import SearchResult, WebSearchError, web_provider, search_web as legacy_search

BASE = 'https://api.deepseek.com/v1/tools/'


def public_url(value):
    if not isinstance(value, str): return False
    try:
        p = urlsplit(value)
        if p.scheme not in ('http', 'https') or not p.hostname or p.username or p.password or p.port not in (None, 80, 443): return False
        host = p.hostname.lower().rstrip('.')
        if host == 'localhost' or host.endswith(('.local', '.localhost', '.internal')): return False
        try: return ipaddress.ip_address(host).is_global
        except ValueError: return True
    except ValueError: return False


async def request(tool, body, settings):
    if web_provider(settings) != 'deepseek':
        raise WebSearchError('disabled', 'DeepSeek 官方检索未启用，本次没有发送请求')
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(45, connect=8), follow_redirects=False) as client:
            for attempt in range(2):
                try:
                    response = await client.post(BASE+tool, headers={'Authorization': 'Bearer '+settings.llm_api_key}, json=body)
                    break
                except (httpx.ConnectError, httpx.ConnectTimeout):
                    if attempt: raise
                    await asyncio.sleep(.2)
            response.raise_for_status()
            payload = response.json()
            if not isinstance(payload, dict): raise ValueError('object required')
            return payload
    except httpx.HTTPStatusError as exc:
        code = exc.response.status_code
        message = {401: '检索鉴权失败，请检查 DeepSeek 配置', 402: 'DeepSeek 检索余额不足', 429: '检索服务繁忙，请稍后恢复'}.get(code, '公开资料检索暂不可用')
        raise WebSearchError('http_'+str(code), message) from None
    except (httpx.RequestError, ValueError):
        # A submitted timeout is not automatically replayed or switched to a
        # different paid endpoint. The caller persists an uncertain receipt.
        raise WebSearchError('connection_failed', '检索响应未确认，请检查连接后显式恢复') from None


def parse_search(payload):
    results = payload.get('results')
    if not isinstance(results, list): raise WebSearchError('invalid_response', '搜索结果格式异常')
    evidence, sources, seen = [], [], set()
    stamp = datetime.now(timezone.utc).isoformat()
    for item in results[:50]:
        if not isinstance(item, dict) or not public_url(item.get('url')) or item['url'] in seen: continue
        seen.add(item['url'])
        text = item.get('content') if isinstance(item.get('content'), str) else ''
        meta = {k: item.get(k) for k in ('url', 'title', 'date', 'site_name', 'rerank_score', 'authority')}
        sources.append({**meta, 'has_excerpt': bool(text.strip())})
        if text.strip():
            evidence.append({'id': 'W'+str(len(evidence)+1), 'url': item['url'], 'title': str(item.get('title') or '公开网页')[:200],
                'kind': '新增网页原文', 'content': text[:100000], 'published_at': item.get('date'), 'as_of': stamp,
                'provider': 'deepseek', 'excerpt_origin': 'deepseek_page_content',
                'search_signals': {'authority': item.get('authority'), 'rerank_score': item.get('rerank_score')}})
        # snippet and summary may be generated. They are discovery metadata,
        # never a substitute for returned page content in the evidence store.
    return SearchResult(evidence, {'provider': 'deepseek', 'api': 'search_fetch', 'executed': True,
        'status': 'completed' if evidence else 'no_excerpt' if sources else 'empty', 'searched_at': stamp, 'sources': sources})


async def search_web(question, settings):
    if web_provider(settings) != 'deepseek': return await legacy_search(question, settings)
    query = str(question).strip()[:128]
    if not query: raise WebSearchError('invalid_query', '搜索问题不能为空')
    return parse_search(await request('search', {'query': query, 'count': 10, 'need_content': True}, settings))


async def fetch_page(url, settings):
    if not public_url(url): raise WebSearchError('invalid_url', '不支持此资料地址')
    page = await request('fetch', {'url': url}, settings)
    if not isinstance(page.get('content'), str): raise WebSearchError('invalid_response', '网页正文格式异常')
    return {'url': url, 'title': str(page.get('title') or '公开网页')[:200], 'content': page['content'][:100000],
        'provider': 'deepseek', 'excerpt_origin': 'deepseek_page_content', 'as_of': datetime.now(timezone.utc).isoformat()}
