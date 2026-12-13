import asyncio
import re
from typing import Literal
from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from .assistant import report_ref, evidence_for, social_reply, clock
from .core import publication
from .search import public_url
from . import voice


class Strict(BaseModel): model_config = ConfigDict(extra='forbid')
class Reports(Strict):
    project_ids: list[str] = Field(default_factory=list)
    revision: str
class Message(Strict):
    question: str = Field(min_length=2, max_length=2000)
    revision: str
    request_id: str = Field(min_length=8, max_length=100)
    web: bool = False
    url: str = Field(default='', max_length=2000)
    allow_uncertain: bool = False
    research_role: Literal['guide', 'market', 'archive', 'chain', 'competition', 'policy', 'regional',
                           'trends', 'risks', 'custom', 'reviewer', 'editor'] | None = None
    report_id: str = Field(default='', max_length=32, pattern=r'^(?:[0-9a-f]{32})?$')
    report_ids: list[str] | None = None


def requested_url(question, separate=''):
    links = [m.rstrip('.,!?):') for m in re.findall(r'https?://[^\s<>"\x27`，。；、！？）】]+', question, re.I)]
    urls = list(dict.fromkeys(([separate.strip()] if separate.strip() else []) + links))
    if len(urls) > 1:
        raise HTTPException(422, '每轮可阅读一个网页，请先保留要查看的链接。')
    return urls[0] if urls else ''


def install(app):
    def service(): return app.state.assistant
    def session(sid):
        try: return service().view(sid)
        except KeyError: raise HTTPException(404, '对话不存在或已删除') from None

    @app.get('/api/assistant/capabilities')
    async def capabilities(): return service().capabilities()
    @app.post('/api/assistant/voice/transcribe')
    async def transcribe(request: Request):
        audio = bytearray()
        async for chunk in request.stream():
            if len(audio) + len(chunk) > voice.LIMIT:
                raise HTTPException(413, '录音超过 8 MiB。')
            audio.extend(chunk)
        return await voice.transcribe(service().settings, bytes(audio))
    @app.post('/api/assistant/sessions/{sid}/messages/{mid}/speech')
    async def speech(sid: str, mid: str):
        message = next((m for m in session(sid)['messages'] if str(m['id']) == mid and m['role'] == 'assistant'), None)
        if not message:
            raise HTTPException(404, '找不到这条助手回复。')
        return await voice.speak(service().settings, message['content'][:10000])
    @app.get('/api/assistant/sessions')
    async def sessions(): return {'items': service().store.list()}
    @app.post('/api/assistant/sessions', status_code=201)
    async def create(): return service().view(service().store.create()['id'])
    @app.get('/api/assistant/sessions/{sid}')
    async def get(sid: str): return session(sid)
    @app.delete('/api/assistant/sessions/{sid}')
    async def delete(sid: str):
        current = session(sid)
        if current['busy']: raise HTTPException(409, '正在回答，完成后再删除对话')
        service().store.delete(sid); return {'deleted': True}
    @app.post('/api/assistant/sessions/{sid}/reports')
    async def attach(sid: str, body: Reports):
        current = session(sid)
        if current['busy']: raise HTTPException(409, '正在回答，完成后再调整报告')
        if current['updated_at'] != body.revision: raise HTTPException(409, '会话已更新，请重新读取后再选择报告')
        ids = list(dict.fromkeys(body.project_ids))
        try: service().selected(ids)
        except ValueError as exc: raise HTTPException(422, str(exc)) from None
        service().store.set_reports(sid, ids); return session(sid)
    @app.post('/api/assistant/sessions/{sid}/messages', status_code=202)
    async def ask(sid: str, body: Message):
        current = session(sid); assistant = service()
        if any(r['request_id'] == body.request_id for r in assistant.store.requests(sid)): return current
        if current['busy']: raise HTTPException(409, '正在回答，请等待本轮完成')
        if current['pending'] and current['pending']['status'] == 'uncertain' and not body.allow_uncertain: raise HTTPException(409, '上次请求结果未确认，重新发送可能再次计费；请先查看历史并明确确认')
        if current['updated_at'] != body.revision: raise HTTPException(409, '会话或报告范围已更新，请重新读取后再发送')
        if not assistant.capabilities()['available']: raise HTTPException(503, 'AI助手暂不可用；可先管理会话与报告')
        question = body.question.strip()
        if len(question) < 2: raise HTTPException(422, '请输入至少两个字符的问题')
        url = requested_url(body.question, body.url)
        reply = social_reply(question) if not url else ''
        if body.web and not reply and not assistant.capabilities()['web_available']: raise HTTPException(503, '联网检索暂不可用，本次未发出请求')
        if url and not public_url(url): raise HTTPException(422, '请填写公开网页的 HTTP(S) 地址')
        if url and not assistant.capabilities()['link_available']: raise HTTPException(503, '公开链接阅读暂不可用，本次未发出请求')
        if len(assistant.jobs) >= 2: raise HTTPException(429, '已有两个问答请求正在执行，请稍后再发送')
        report_ids = (list(dict.fromkeys(body.report_ids)) if body.report_ids is not None
                      else [body.report_id] if body.report_id else current['run_ids'])
        try: projects = assistant.selected(report_ids)
        except ValueError as exc: raise HTTPException(422, str(exc)) from None
        refs = [report_ref(publication(p)) for p in projects]; ids = set(report_ids)
        history = [{'role': m['role'], 'content': m['content'][:2200]} for m in current['messages'][-10:] if
                   (m['role'] == 'user' and not body.report_id and body.report_ids is None) or
                   {r.get('project_id') for r in m['metadata'].get('reports', [])} == ids]
        previous = next((m['content'] for m in reversed(history) if m['role'] == 'user'), '')
        query = previous[-400:]+'\n'+question if len(question) < 35 and previous else question
        request = {'request_id': body.request_id, 'question': question, 'status': 'queued', 'created_at': clock(),
                   'web': body.web, 'url': url, 'reports': refs, 'history': history,
                   'evidence': [] if reply else evidence_for(query, projects, body.research_role),
                   'social_reply': reply, 'research_role': body.research_role}
        assistant.store.save_request(sid, request)
        assistant.jobs[sid] = asyncio.create_task(assistant.run(sid, request, projects, query))
        return session(sid)
