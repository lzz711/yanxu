"""DeepSeek audio tools for the report assistant."""
from urllib.parse import urlsplit
from io import BytesIO
import wave

import httpx
from fastapi import HTTPException
from fastapi.responses import Response

LIMIT = 8 * 1024 * 1024
BASE = 'https://api.deepseek.com/v1/tools/'


def available(settings):
    return (bool(settings.llm_api_key) and not settings.offline_mode
            and urlsplit(settings.llm_base_url).hostname == 'api.deepseek.com')


def validate_wav(audio):
    try:
        with wave.open(BytesIO(audio)) as wav:
            if (wav.getsampwidth() != 2 or wav.getnchannels() not in (1, 2)
                    or wav.getframerate() not in (8000, 16000, 22050, 24000, 32000, 44100, 48000)
                    or not 0 < wav.getnframes() <= 120 * wav.getframerate()
                    or len(wav.readframes(wav.getnframes())) != wav.getnframes() * wav.getnchannels() * 2):
                raise ValueError
    except (ValueError, wave.Error, EOFError):
        raise HTTPException(422, '请录制两分钟以内的有效 WAV 音频。') from None


async def request(settings, name, **payload):
    if not available(settings):
        raise HTTPException(503, 'DeepSeek 语音未启用。')
    try:
        async with httpx.AsyncClient(timeout=45) as client:
            response = await client.post(BASE + name, headers={
                'Authorization': 'Bearer ' + settings.llm_api_key,
            }, **payload)
            response.raise_for_status()
            return response
    except httpx.HTTPStatusError as exc:
        code = exc.response.status_code
        message = {401: '语音鉴权失败，请检查 DeepSeek 配置。', 402: 'DeepSeek 余额不足。',
                   429: '语音请求较多，请稍后再试。'}.get(code, 'DeepSeek 语音暂不可用。')
        raise HTTPException(code if code in (402, 429) else 502, message) from None
    except httpx.RequestError:
        raise HTTPException(502, '语音请求结果未确认，请检查网络后再试。') from None


async def transcribe(settings, audio):
    validate_wav(audio)
    response = await request(settings, 'asr', files={'file': ('recording.wav', audio, 'audio/wav')})
    try:
        text = response.json()['text'].strip()
    except (ValueError, TypeError, KeyError, AttributeError):
        raise HTTPException(502, '语音识别返回了异常结果。') from None
    if not text:
        raise HTTPException(422, '没有识别到文字，请再录一次。')
    return {'text': text[:2000]}


async def speak(settings, text):
    response = await request(settings, 'tts', json={'text': text, 'format': 'wav', 'filter_markdown': True})
    if not response.content.startswith(b'RIFF'):
        raise HTTPException(502, '语音合成返回了异常音频。')
    return Response(response.content, media_type='audio/wav', headers={'Cache-Control': 'no-store'})
