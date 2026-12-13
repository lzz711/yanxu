"""Measure search orchestration with real clients connected to mock HTTP transports."""
import argparse
import asyncio
from collections import Counter
from copy import deepcopy
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

import httpx

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))

from app.config import Settings
from industry import acquisition
from industry.core import Store
from industry.engine import Runner


INDUSTRIES = ('数据中心制冷', '储能', '新能源汽车', '光伏', '工业软件')
PERIODS = (('中国', '2023—2024', '2024'), ('中国', '2024—2025', '2025'))
SCENARIOS = ('initial', 'zhihu_leads', 'fetch_original', 'cached_source', 'targeted_supplement')
OUTPUT = ROOT / 'evals/results/tool-replay.json'


async def scenario(folder, index, kind, industry, region, period, year, direct_final=False):
    key = 'chain' if kind == 'zhihu_leads' else 'market'
    focus = '设备供应结构' if key == 'chain' else '实际销售规模'
    brief = {'industry':industry, 'region':region, 'period':period, 'mode':'ai', 'collect_public':True,
             'chapters':[key], 'custom_sections':[], 'section_questions':{key:focus}}
    settings = Settings(offline_mode=False, llm_api_key='fixture-only', llm_provider='deepseek',
                        llm_base_url='https://api.deepseek.com/v1', assistant_web_provider='deepseek',
                        zhihu_access_secret='fixture-only' if kind == 'zhihu_leads' else '',
                        industry_direct_final=direct_final)
    record = {'id':f'tool-case-{index}', 'brief':brief, 'sources':[], 'events':[], 'status':'running'}
    store = Store(Path(folder) / f'tool-case-{index}.db')
    url = f'https://www.stats.gov.cn/fixture/{index}'
    content = (f'{year}年{region}{industry}公开统计。{year}年{industry}销售收入为112亿元，同比增长13%。'
               f'{industry}企业交付包括存量改造和新设备供应，行业统计采用境内经营主体的披露口径。') * 2
    title = f'{year}年{industry}行业统计'
    trace = []

    def handler(request):
        path = request.url.path
        body = json.loads(request.content) if request.content else dict(request.url.params)
        trace.append({'host':request.url.host, 'path':path, 'method':request.method, 'params':body,
                      'timestamp_present':'x-request-timestamp' in request.headers})
        if path == '/v1/tools/search':
            return httpx.Response(200, json={'results':[{'title':title, 'url':url,
                **({} if kind == 'fetch_original' else {'content':content})}]})
        if path == '/v1/tools/fetch':
            return httpx.Response(200, json={'title':title, 'content':content})
        if path == '/api/v1/content/zhihu_search':
            return httpx.Response(200, json={'Code':0, 'Data':{'Items':[
                {'Title':f'{industry}行业讨论', 'Url':'https://www.zhihu.com/question/1/answer/2'}
            ]}})
        raise AssertionError(f'Unexpected outbound endpoint: {path}')

    if kind == 'cached_source':
        record['sources'] = [store.add_source({**brief,'title':title,'url':url,'text':content,'kind':'imported'})]
        record['source_collection'] = {'status':'completed', 'strategy':'chapter_evidence_v4'}
    if kind == 'targeted_supplement':
        record.update(completion_control={}, nodes={}, metrics=[], passages=[
            {'id':'P-fixture','source_id':'S-fixture','text':f'{industry}的业务活动涉及设备交付。','title':'行业说明'}
        ], sections={key:{'status':'analyzed','analysis':f'{industry}供应覆盖多个环节。',
                          'body_in_analysis':True,'evidence_ids':['P-fixture']}})
    store.save(record)
    original_client = httpx.AsyncClient

    async def mock_review(_id, node, _client, messages, _actor, _allow, _budget):
        if direct_final:
            if node.endswith(':supplement'):
                payload = json.loads(messages[-1]['content'])
                return {'findings':[{'key':key,'action':'publish','reason':'已取得官方统计',
                    'paragraphs':[{'text':f'{year}年{industry}销售收入为112亿元。',
                                   'evidence_ids':[p['id'] for p in payload['sources'] if '112亿元' in p['text']]}]}]}
            return {'findings':[{'key':key,'action':'pending','reason':'缺少同口径市场规模的官方原始统计。'}],
                    'search_request':{'key':key,'question':focus+'同口径官方统计原文'}}
        return {'findings':[{'key':key,'supported':False,'reason':'缺少同口径市场规模的官方原始统计。',
                            'changes':[]}]}

    selected = []
    failure = ''
    try:
        with patch.object(httpx, 'AsyncClient', side_effect=lambda **kw:
                          original_client(transport=httpx.MockTransport(handler), **kw)):
            if kind == 'targeted_supplement':
                runner = Runner(store, settings)
                with patch.object(runner, 'call', mock_review):
                    await runner.terminal_review(record['id'], None, False, [key], None)
            else:
                selected, _ = await acquisition.collect(deepcopy(record), store, settings, lambda _:None)
    except (ValueError, acquisition.CollectionError, AssertionError) as exc:
        failure = str(exc)

    search = [item for item in trace if item['path'] == '/v1/tools/search']
    fetch = [item for item in trace if item['path'] == '/v1/tools/fetch']
    zhihu = [item for item in trace if item['path'] == '/api/v1/content/zhihu_search']
    ok_search = bool(search) and all(
        item['host'] == 'api.deepseek.com' and item['method'] == 'POST'
        and item['params'].get('count') == 10 and item['params'].get('need_content') is True
        and all(term in item['params'].get('query', '') for term in (industry, region, period))
        and len(item['params']['query']) <= 128 for item in search)
    has_focus = any(focus in item['params'].get('query', '') for item in search)
    expected = {
        'initial': 'DeepSeek 搜索携带地区、行业、观察期和章节重点，采用返回的原文',
        'zhihu_leads': 'DeepSeek 搜索并有一次知乎线索查询，知乎参数包含同一范围和章节重点',
        'fetch_original': '搜索返回无正文链接时，调用 DeepSeek Fetch 读取该链接',
        'cached_source': '使用已保存原文，不重复发起检索或抓取',
        'targeted_supplement': '终审明确指出缺少核心原始统计后，按本章口径触发一次定向补搜',
    }[kind]
    if kind == 'cached_source':
        passed = not trace and any(s.get('url') == url for s in selected)
    elif kind == 'targeted_supplement':
        passed = ok_search and len(search) == 1 and has_focus and not zhihu
    else:
        passed = ok_search and has_focus and any(s.get('url') == url for s in selected)
        if kind == 'zhihu_leads':
            passed = passed and len(zhihu) == 1 and all(
                item['host'] == 'developer.zhihu.com' and item['method'] == 'GET'
                and item['params'].get('Count') == '5' and item['timestamp_present']
                and all(term in item['params'].get('Query', '') for term in (region, industry, period, focus))
                for item in zhihu)
        elif kind == 'fetch_original':
            passed = passed and len(fetch) == 1 and fetch[0]['host'] == 'api.deepseek.com' and (
                fetch[0]['method'] == 'POST' and fetch[0]['params'] == {'url':url}) and not zhihu
        else:
            passed = passed and not zhihu and not fetch
    return {'id':f'T{index:02d}', 'kind':kind, 'industry':industry, 'period':period,
            'expected':expected, 'passed':bool(passed and not failure), 'requests':trace,
            'failure':failure or ('未发出定向搜索请求' if kind == 'targeted_supplement' and not search else '')}


async def run(direct_final=False):
    cases = [(kind,industry,*period) for kind in SCENARIOS for industry in INDUSTRIES for period in PERIODS]
    with TemporaryDirectory() as folder:
        rows = [await scenario(folder, i, *case, direct_final=direct_final) for i, case in enumerate(cases, 1)]
    passed = Counter(r['kind'] for r in rows if r['passed'])
    summary = {'total':len(rows), 'passed':sum(passed.values()), 'rate':sum(passed.values()) / len(rows),
               'by_kind':{kind:{'passed':passed[kind],'total':sum(r['kind']==kind for r in rows)} for kind in SCENARIOS}}
    output = OUTPUT
    output.write_text(json.dumps({'summary':summary,'cases':rows}, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(summary, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--direct-final',action='store_true')
    asyncio.run(run(parser.parse_args().direct_final))
