"""LLM 客户端 —— OpenAI 兼容协议,直连 httpx,不引入厂商 SDK。

为什么不用 openai SDK / langchain:
    1. 依赖越少,审计面越小
    2. 我们要的只是 /chat/completions 一个端点,SDK 的抽象反而挡住重试与超时控制
    3. 离线干跑模式需要能整体替换掉这一层,薄封装更容易做到

安全约定:
    - API Key 只存在于内存,永不写日志、永不写数据库、永不进报告
    - 所有异常信息在抛出前经过 _scrub(),防止上游把 key 回显进错误消息
"""

from __future__ import annotations

import asyncio
import json
import logging
import random
import re
from dataclasses import dataclass, field
from typing import Any

import httpx

from app.config import Settings

logger = logging.getLogger(__name__)

# 这些状态码值得重试;其余(400/401/403/404)是请求本身的问题,重试无意义
RETRYABLE_STATUS = {408, 409, 425, 429, 500, 502, 503, 504}

# 被截断时的续写指令。
#
# 措辞是按踩过的坑定的:必须"接着写",绝不能让它"重写一遍" ——
# 一旦重写,前后两段会拼成两份不同文档的缝合体,那种错误比截断更难发现
# (截断至少还有 finish_reason 兜底)。
CONTINUE_PROMPT = (
    "上一条回复因为达到长度上限被中途截断了。请**紧接着被截断的位置继续输出**,"
    "从断点处往下写:不要重复任何已经写过的内容,不要重新开头,不要重写标题,"
    "不要写「以下是后续内容」之类的过渡语。"
    "如果你正在写一个代码块或 JSON,请从断点继续把它补完。"
)



class LLMError(RuntimeError):
    """LLM 调用失败。message 已做过 key 脱敏。"""


# 续写拼接时认定的最小重叠长度(字符)。
#
# 这个阈值是取舍出来的,两边都有代价:
#   取小了 —— 正文以 "…18.3" 结尾、片段以 "3.5%" 开头时,单字符重合会把片段的 "3"
#             吃掉,拼成 "18.3.5%"。那是**改数字**,比重复一段文字严重得多。
#   取大了 —— 消不掉重复的词组。实测最常出现的重复是"把断点前最后一个数字/小句
#             重念一遍"(如 "…毛利率 41.31" + "41.31%,净利率 8.55%"),长度 4~6 字。
# 4 能覆盖后者,又把 1~3 字的重合留给原文(宁可看到 "净利率净利率",也不要悄悄改数)。
_MIN_OVERLAP = 4


def _join_continuation(
    text: str, piece: str, *, max_overlap: int = 240, min_overlap: int = _MIN_OVERLAP
) -> str:
    """把续写片段接到正文末尾,并消掉重叠部分。

    模型续写时经常把断点前最后一两个词再写一遍(被截断的句子没有句号,
    它倾向于补一个完整的句子作为起点)。直接相加会出现重复段落,
    所以找出「正文末尾」与「片段开头」的最长重叠并只保留一份。

    为什么要设 min_overlap 而不是"只要有一字重合就消":
        正文以 "…18.3" 结尾、片段以 "3.5%" 开头时,单字符重合会把片段的 "3" 吃掉,
        变成 "18.3.5%" —— 这是**改数字**,比重复一段文字严重得多。
        阈值取一个词组尺度(6 字),低于它的重合一律不动。
    """
    if not text or not piece:
        return text + piece
    limit = min(len(text), len(piece), max_overlap)
    for n in range(limit, min_overlap - 1, -1):
        if text.endswith(piece[:n]):
            return text + piece[n:]
    return text + piece


def _looks_restarted(text: str, piece: str, *, head: int = 80) -> bool:
    """片段是不是"从头重写"而不是"接着写"。

    判据:去掉空白后,片段开头与正文开头高度重合。正常的续写片段开头是断点处的
    新内容,不可能和文章开头一样。
    """
    a = re.sub(r"\s+", "", text)[:head]
    b = re.sub(r"\s+", "", piece)[:head]
    if not a or not b:
        return False
    return b.startswith(a[:40])


@dataclass
class Usage:
    """累计用量。用于在报告里标注"本次分析消耗多少 token",也让成本可审计。"""

    calls: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    failures: int = 0
    truncations: int = 0
    continuations: int = 0
    model_calls: dict[str, int] = field(default_factory=dict)

    @property
    def total_tokens(self) -> int:
        return self.prompt_tokens + self.completion_tokens

    def as_dict(self) -> dict[str, Any]:
        return {
            "calls": self.calls,
            "prompt_tokens": self.prompt_tokens,
            "completion_tokens": self.completion_tokens,
            "total_tokens": self.total_tokens,
            "failures": self.failures,
            "truncations": self.truncations,
            "continuations": self.continuations,
            "model_calls": dict(self.model_calls),
        }


@dataclass
class ChatResult:
    """一次调用的完整结果。

    为什么要带 finish_reason:
        实测踩过一次 —— 给基本面分析师加了「股权结构」一节(含 10 行表格)却没提高
        max_tokens,输出在"这是外资态"处被硬截断,后面的「估值水平 / 系统质量提示 /
        基本面结论」三节整段消失。报告看起来完全正常,只是内容少了一截,
        靠人眼极难发现。API 其实在 finish_reason 里明确告诉了我们是 "length",
        但客户端当时没读这个字段 —— 于是把截断当成了正常完成。
    """

    content: str
    finish_reason: str = ""
    usage: dict[str, Any] = field(default_factory=dict)

    @property
    def truncated(self) -> bool:
        """是否因达到 max_tokens 而被截断。"""
        return self.finish_reason == "length"


class LLMClient:
    """异步 LLM 客户端。

    offline=True 时不发任何网络请求,返回确定性的桩文本 —— 用于:
        - 无 API Key 的环境做流水线自检
        - 验证编排逻辑与审计算子本身是否正确
    """

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.offline = settings.offline_mode or not settings.llm_api_key
        self.usage = Usage()
        self._client: httpx.AsyncClient | None = None

    # ------------------------------------------------------------ 生命周期

    async def __aenter__(self) -> LLMClient:
        self._client = httpx.AsyncClient(
            base_url=self.settings.llm_base_url.rstrip("/"),
            timeout=httpx.Timeout(self.settings.llm_timeout_s, connect=20.0),
            headers={
                "Authorization": f"Bearer {self.settings.llm_api_key}",
                "Content-Type": "application/json",
            },
            limits=httpx.Limits(max_connections=16, max_keepalive_connections=8),
        )
        return self

    async def __aexit__(self, *exc: object) -> None:
        if self._client is not None:
            await self._client.aclose()
            self._client = None

    # ------------------------------------------------------------ 脱敏

    def _scrub(self, text: str) -> str:
        """把可能出现的 API Key 抹掉。宁可过度替换,也不能泄漏。"""
        key = self.settings.llm_api_key
        if key and len(key) > 8:
            text = text.replace(key, "sk-***REDACTED***")
        # 兜底:任何形如 sk-xxxxx 的串
        return re.sub(r"sk-[A-Za-z0-9_\-]{8,}", "sk-***REDACTED***", text)

    # ------------------------------------------------------------ 核心调用

    async def chat(
        self,
        messages: list[dict[str, str]],
        *,
        model: str | None = None,
        temperature: float | None = None,
        max_tokens: int = 2400,
        purpose: str = "",
    ) -> str:
        """单轮对话,只返回文本。需要 finish_reason 时用 chat_full()。"""
        return (await self.chat_full(
            messages, model=model, temperature=temperature, max_tokens=max_tokens, purpose=purpose
        )).content

    async def chat_full(
        self,
        messages: list[dict[str, str]],
        *,
        model: str | None = None,
        temperature: float | None = None,
        max_tokens: int = 2400,
        purpose: str = "",
        thinking: bool | None = None,
    ) -> ChatResult:
        """单轮对话,返回文本 + finish_reason。失败时抛 LLMError(已重试过)。"""
        if self.offline:
            return ChatResult(content=self._offline_response(messages, purpose), finish_reason="stop")

        if self._client is None:
            raise LLMError("LLMClient 必须作为 async context manager 使用")

        model = model or self.settings.llm_quick_model
        payload: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": self.settings.llm_temperature if temperature is None else temperature,
            "max_tokens": max_tokens,
            "stream": False,
        }
        # Opt-in per request. Existing research calls keep their prior provider defaults.
        if thinking is not None:
            payload['thinking'] = {'type': 'enabled' if thinking else 'disabled'}

        last_error: str = "未知错误"
        for attempt in range(1, self.settings.llm_max_retries + 1):
            try:
                resp = await self._client.post("/chat/completions", json=payload)

                if resp.status_code in RETRYABLE_STATUS:
                    last_error = f"HTTP {resp.status_code}: {resp.text[:200]}"
                    raise _Retryable(last_error)
                if resp.status_code >= 400:
                    # 不可重试 —— 立刻抛出,避免浪费配额
                    raise LLMError(self._scrub(f"HTTP {resp.status_code}: {resp.text[:400]}"))

                data = resp.json()
                self._record_usage(data, model)
                choices = data.get("choices") or []
                if not choices:
                    raise _Retryable("响应中没有 choices")
                choice = choices[0]
                content = (choice.get("message") or {}).get("content") or ""
                if not content.strip():
                    raise _Retryable("响应内容为空")

                finish_reason = str(choice.get("finish_reason") or "")
                if finish_reason == "length":
                    self.usage.truncations += 1
                    logger.warning(
                        "LLM 输出被 max_tokens=%d 截断(purpose=%s),后续章节可能缺失",
                        max_tokens, purpose or "-",
                    )
                usage=data.get('usage') or {}
                input_tokens=int(usage.get('prompt_tokens') or usage.get('input_tokens') or 0)
                output_tokens=int(usage.get('completion_tokens') or usage.get('output_tokens') or 0)
                request_usage={'calls':1,'prompt_tokens':input_tokens,'completion_tokens':output_tokens,
                    'total_tokens':input_tokens+output_tokens,'model_calls':{model:1}}
                return ChatResult(content=content, finish_reason=finish_reason,usage=request_usage)

            except _Retryable as exc:
                last_error = str(exc)
                if attempt < self.settings.llm_max_retries:
                    # 指数退避 + 抖动,避免多路并发同时重试打爆上游
                    delay = min(2 ** (attempt - 1) * 1.5, 20.0) + random.uniform(0, 1.0)
                    logger.warning(
                        "LLM 调用失败(第 %d/%d 次,purpose=%s),%.1fs 后重试: %s",
                        attempt, self.settings.llm_max_retries, purpose or "-", delay, last_error,
                    )
                    await asyncio.sleep(delay)
            except httpx.TimeoutException:
                last_error = f"超时(>{self.settings.llm_timeout_s}s)"
                if attempt < self.settings.llm_max_retries:
                    await asyncio.sleep(min(2 ** (attempt - 1) * 1.5, 20.0))
            except httpx.HTTPError as exc:
                last_error = f"网络错误: {type(exc).__name__}"
                if attempt < self.settings.llm_max_retries:
                    await asyncio.sleep(min(2 ** (attempt - 1) * 1.5, 20.0))

        self.usage.failures += 1
        raise LLMError(self._scrub(f"重试 {self.settings.llm_max_retries} 次仍失败: {last_error}"))

    # ------------------------------------------------------------ 自动续写

    async def chat_complete(
        self,
        messages: list[dict[str, str]],
        *,
        model: str | None = None,
        temperature: float | None = None,
        max_tokens: int = 2400,
        purpose: str = "",
        max_continuations: int = 2,
    ) -> tuple[str, str, int]:
        """调用 + 被截断时自动续写。返回 (完整文本, 最终 finish_reason, 续写次数)。

        为什么需要它:max_tokens 是**猜**出来的,而同一节内容在不同标的上长度能差一倍
        (实测基本面一节 5,400~7,200 字)。猜小了,末尾整节会静默消失 ——
        报告看起来完全正常,只是少了一截,人眼几乎发现不了。

        把预算一路加高只能把边界推远,并没有消除它;而 API 已经在 finish_reason
        里明确说了 "length"。既然知道被截断了,正确的动作是**接着写**,
        让输出长度由内容决定,而不是由一个我们猜的数字决定。

        终止条件(三重,避免无限烧钱):
            1. finish_reason 不再是 length —— 写完了;
            2. 续写次数用尽(默认 2 次,即最多 3 倍预算);
            3. 模型改成了"从头重写"(见下)—— 直接采用重写版本,不拼接。
        """
        convo = list(messages)
        text = ""
        finish = ""
        used = 0
        while True:
            result = await self.chat_full(
                convo, model=model, temperature=temperature,
                max_tokens=max_tokens, purpose=purpose,
            )
            piece = result.content
            finish = result.finish_reason

            if not text:
                text = piece
            elif _looks_restarted(text, piece):
                # 模型没接着写,而是从头重写了一遍(常发生在断点落在 JSON 块里时)。
                # 拼接会得到两份文档的缝合体 —— 那比截断更难发现,所以整个换成重写版本,
                # 并在日志里说清楚:拿到手的是第二遍,不是第一遍的续写。
                logger.warning(
                    "续写返回的是「从头重写」而非「接续」(purpose=%s):已用重写版本替换 "
                    "原 %d 字,改为 %d 字",
                    purpose or "-", len(text), len(piece),
                )
                text = piece
            else:
                text = _join_continuation(text, piece)

            if finish != "length" or used >= max_continuations:
                break
            used += 1
            self.usage.continuations += 1
            logger.info(
                "输出被截断,自动续写第 %d/%d 次(purpose=%s,已有 %d 字)",
                used, max_continuations, purpose or "-", len(text),
            )
            convo = convo + [
                {"role": "assistant", "content": text},
                {"role": "user", "content": CONTINUE_PROMPT},
            ]
        return text, finish, used

    def _record_usage(self, data: dict[str, Any], model: str) -> None:
        self.usage.calls += 1
        self.usage.model_calls[model] = self.usage.model_calls.get(model, 0) + 1
        usage = data.get("usage") or {}
        # 不同厂商字段名略有差异,逐个兜底
        self.usage.prompt_tokens += int(usage.get("prompt_tokens") or usage.get("input_tokens") or 0)
        self.usage.completion_tokens += int(usage.get("completion_tokens") or usage.get("output_tokens") or 0)

    # ------------------------------------------------------------ 结构化输出

    async def chat_json(
        self,
        messages: list[dict[str, str]],
        *,
        model: str | None = None,
        max_tokens: int = 1600,
        purpose: str = "",
    ) -> dict[str, Any]:
        """要求模型返回 JSON,并容错解析。

        刻意不依赖厂商的 response_format —— DeepSeek 对 json_object 的支持随版本变化,
        而"提示词要求 + 宽松解析 + 失败降级"在实测里更稳。解析失败返回 {} 而不是抛异常,
        调用方据此走降级路径。
        """
        text = await self.chat(messages, model=model, temperature=0.0, max_tokens=max_tokens, purpose=purpose)
        return extract_json(text)

    # ------------------------------------------------------------ 离线桩

    def _offline_response(self, messages: list[dict[str, str]], purpose: str) -> str:
        """离线干跑:返回确定性文本,内容明确指出这是离线桩。

        关键:桩文本里**不含任何编造的数字**,这样审计算子不会把它当成
        "叙述漂移"而误报 —— 离线模式验证的是流水线,不是内容质量。
        """
        user = ""
        for msg in reversed(messages):
            if msg.get("role") == "user":
                user = msg.get("content", "")
                break
        head = user.strip().splitlines()[0][:80] if user.strip() else "(无输入)"
        return (
            f"[离线干跑桩 · purpose={purpose or '-'}]\n"
            f"输入摘要:{head}\n\n"
            "本次运行未配置 LLM API Key,因此以上内容由确定性桩生成,不含任何分析观点。\n"
            "该模式用于验证多智能体编排、数据流、审计算子与界面链路是否正常;\n"
            "要获得真实研究报告,请在 backend/.env 中配置 LLM_API_KEY 后重新运行。"
        )


class _Retryable(Exception):
    """内部标记:该错误值得重试。"""


# ---------------------------------------------------------------- JSON 容错解析


def extract_json(text: str) -> dict[str, Any]:
    """从可能带 markdown 围栏或前后缀说明的文本里抠出第一个 JSON 对象。

    逐级降级:直接解析 -> 去围栏 -> 括号配对扫描。全失败返回 {}。
    """
    if not text:
        return {}

    candidates: list[str] = []

    stripped = text.strip()
    candidates.append(stripped)

    # ```json ... ``` 或 ``` ... ```
    fence = re.search(r"```(?:json)?\s*(.+?)```", stripped, re.DOTALL)
    if fence:
        candidates.append(fence.group(1).strip())

    # 第一个 { 到最后一个 } 之间
    first, last = stripped.find("{"), stripped.rfind("}")
    if first != -1 and last > first:
        candidates.append(stripped[first : last + 1])

    # 括号配对扫描:处理"JSON 后面还跟着解释文字"的情况
    depth, start = 0, -1
    for i, ch in enumerate(stripped):
        if ch == "{":
            if depth == 0:
                start = i
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0 and start != -1:
                candidates.append(stripped[start : i + 1])
                start = -1

    for cand in candidates:
        if not cand:
            continue
        try:
            parsed = json.loads(cand)
            if isinstance(parsed, dict):
                return parsed
        except (json.JSONDecodeError, ValueError):
            continue

    logger.warning("JSON 解析失败,原文前 200 字: %s", text[:200])
    return {}
