"""Local model settings for the campus server."""
import json
import os
import re
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit

from dotenv import dotenv_values
from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.llm.client import LLMClient, LLMError


class ModelForm(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    base_url: str = Field(min_length=8, max_length=300)
    model: str = Field(pattern=r'^[A-Za-z0-9._:/-]{1,150}$')
    api_key: str = Field(default='', max_length=512, pattern=r'^[!-~]*$', repr=False)
    enabled: bool = True


def activate(settings, form):
    url = form.base_url.rstrip('/')
    try:
        address = urlsplit(url)
        if (not address.hostname or address.username or address.password or address.query or address.fragment
                or not address.netloc or any(char.isspace() for char in url)
                or address.scheme != 'https' and not (
                    address.scheme == 'http' and address.hostname in ('127.0.0.1', 'localhost', '::1'))
                or '\\' in url or address.path.endswith('/chat/completions')):
            raise ValueError
        if address.port == 0:
            raise ValueError
    except ValueError:
        raise HTTPException(422, '请输入模型 API 根地址，例如 https://api.deepseek.com。') from None
    key = form.api_key or (settings.llm_api_key if url == settings.llm_base_url.rstrip('/') else '')
    if form.enabled and not key:
        raise HTTPException(422, '请输入这个 API 地址对应的密钥。')
    return settings.model_copy(update={
        'llm_api_key': key, 'llm_base_url': url, 'llm_quick_model': form.model,
        'llm_provider': 'deepseek' if address.hostname == 'api.deepseek.com' else 'openai_compatible',
        'offline_mode': not form.enabled,
    })


def from_disk(settings, path):
    if not path.is_file():
        if not settings.llm_api_key and settings.llm_base_url.rstrip('/') == 'https://api.deepseek.com/v1':
            return settings.model_copy(update={'llm_base_url': 'https://api.deepseek.com', 'llm_quick_model': 'deepseek-flash'})
        return settings
    saved = dotenv_values(path, interpolate=False)
    return activate(settings, ModelForm(
        base_url=saved.get('LLM_BASE_URL'), model=saved.get('LLM_QUICK_MODEL'),
        api_key=saved.get('LLM_API_KEY', ''), enabled=saved.get('OFFLINE_MODE') == 'false',
    ))


def save_env(settings, path):
    values = {
        'LLM_BASE_URL': settings.llm_base_url,
        'LLM_QUICK_MODEL': settings.llm_quick_model,
        'LLM_API_KEY': settings.llm_api_key,
        'OFFLINE_MODE': 'true' if settings.offline_mode else 'false',
    }
    with NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False) as temp:
        temporary = temp.name
        try:
            for name, value in values.items():
                temp.write(f'{name}={json.dumps(value)}\n')
        except OSError:
            temp.close()
            os.unlink(temporary)
            raise
    try:
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def local_only(request):
    if (not request.client or request.client.host not in ('127.0.0.1', '::1')
            or request.url.hostname not in ('127.0.0.1', 'localhost', '::1')
            or request.headers.get('origin', str(request.base_url).rstrip('/')) != str(request.base_url).rstrip('/')):
        raise HTTPException(403, '请在本机研序页面配置模型。')


def public_settings(settings):
    return {'base_url': settings.llm_base_url, 'model': settings.llm_quick_model,
            'key_configured': bool(settings.llm_api_key), 'enabled': not settings.offline_mode}


def install(app):
    async def submitted(request):
        local_only(request)
        if request.headers.get('content-type', '').split(';', 1)[0] != 'application/json':
            raise HTTPException(415, '请从模型设置页提交。')
        try:
            form = ModelForm.model_validate(await request.json())
        except (ValidationError, ValueError):
            raise HTTPException(422, '请核对 API 地址、模型 ID 和密钥格式。') from None
        return form

    @app.get('/api/model-settings')
    async def read_settings(request: Request):
        local_only(request)
        return public_settings(app.state.settings)

    @app.post('/api/model-settings')
    async def update_settings(request: Request):
        form = await submitted(request)
        if app.state.jobs or app.state.assistant.jobs:
            raise HTTPException(409, '当前仍有研究任务或问答在执行，请结束后再修改配置。')
        settings = activate(app.state.settings, form)
        try:
            save_env(settings, app.state.store.path.parent / 'model.env')
        except OSError:
            raise HTTPException(500, '无法保存本地模型配置。') from None
        app.state.settings = settings
        app.state.runner.settings = settings
        app.state.assistant.settings = settings
        return public_settings(settings)

    @app.post('/api/model-settings/test')
    async def test_settings(request: Request):
        form = await submitted(request)
        settings = activate(app.state.settings, form.model_copy(update={'enabled': True}))
        settings = settings.model_copy(update={'llm_timeout_s': 12, 'llm_max_retries': 1})
        try:
            async with LLMClient(settings) as client:
                await client.chat_full(
                    [{'role': 'user', 'content': 'Reply with OK.'}],
                    max_tokens=24, purpose='industry:model-test',
                    thinking=False if settings.llm_provider == 'deepseek' else None,
                )
        except LLMError as exc:
            code = re.search(r'HTTP (\d{3})', str(exc))
            detail = {
                '401': 'API 密钥鉴权失败。', '402': '模型服务余额不足或需要开通计费。',
                '403': 'API 密钥没有调用权限。', '404': 'API 地址或模型 ID 不存在。',
                '429': '调用达到限额，请检查余额或稍后再试。',
            }.get(code[1] if code else '', '模型连接失败，请检查地址、模型 ID 和网络。')
            raise HTTPException(502, detail) from None
        return {'ok': True, 'model': settings.llm_quick_model}
