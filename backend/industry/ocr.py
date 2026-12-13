"""Explicit, scan-only DeepSeek OCR. Keep the order of physical PDF pages."""
import asyncio
import re
from urllib.parse import urlsplit

import httpx

MAX_PAGES = 30
ENDPOINT = 'https://api.deepseek.com/v1/tools/ocr'
LAYOUT_BOX = re.compile(r'<｜box｜>.*?<｜/box｜>', re.S)


def available(settings):
    return (not settings.offline_mode and bool(settings.llm_api_key)
            and settings.llm_provider == 'deepseek'
            and urlsplit(settings.llm_base_url).hostname == 'api.deepseek.com')


def parse(payload, count):
    error = 'OCR 没有完整返回所有物理页，未导入；请拆分 PDF 或本地识别后再上传。'
    if not isinstance(payload, dict) or payload.get('error') or payload.get('page_count') != count:
        raise ValueError(error)
    data = payload.get('pages')
    if not isinstance(data, list) or len(data) != count:
        raise ValueError(error)
    pages = [None] * count
    for page in data:
        if not isinstance(page, dict):
            raise ValueError(error)
        index, body = page.get('index'), page.get('text')
        if (type(index) is not int or not 0 <= index < count or pages[index] is not None
                or page.get('finish_reason') != 'stop' or not isinstance(body, str)):
            raise ValueError(error)
        body = LAYOUT_BOX.sub('', body).replace('<｜ref｜>', '').replace('<｜/ref｜>', '').strip()
        if '<｜' in body or len(body) > 60000:
            raise ValueError(error)
        pages[index] = body
    if sum(len(page) for page in pages) < 60:
        raise ValueError('OCR 未识别出足够的可核查文字，未导入。')
    if sum(len(page) for page in pages) > 1500000:
        raise ValueError('文档文字过多，请拆分后导入。')
    return {'pages': pages, 'text': '\n'.join(pages), 'extraction_method': 'deepseek_ocr'}


async def recognize(raw, count, settings):
    if not 1 <= count <= MAX_PAGES:
        raise ValueError(f'扫描件在线识别最多支持 {MAX_PAGES} 页，请拆分后导入。')
    if not available(settings):
        raise ValueError('DeepSeek OCR 未配置，文件未发往外部服务。')
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(170, connect=8), follow_redirects=False) as client:
            response = await asyncio.wait_for(client.post(ENDPOINT,
                headers={'Authorization': 'Bearer ' + settings.llm_api_key},
                data={'purpose': 'text_recognition'},
                files={'file': ('document.pdf', raw, 'application/pdf')}), timeout=180)
            response.raise_for_status()
            payload = response.json()
    except httpx.HTTPStatusError as exc:
        message = {401:'OCR 鉴权失败', 402:'OCR 余额不足', 429:'OCR 服务繁忙'}.get(
            exc.response.status_code, 'OCR 服务未完成识别')
        raise ValueError(message + '，未导入。') from None
    except (httpx.RequestError, TimeoutError, ValueError):
        raise ValueError('未确认 OCR 结果，未导入；重新发送可能再次计费。') from None
    return parse(payload, count)
