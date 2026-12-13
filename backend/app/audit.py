"""审计算子 —— 报告出门前的门禁。

灵感来自上一次验证 FinRobot 时观察到的一幕:LLM 在 AAPL 报告正文里凭空编造了
6 个目标价($87.24 / $130.87 / $1,999 / ...),而系统的 narrative_divergence 算子
逐条识别并中和了它们。这件事说明:**靠提示词请求 LLM 老实是不够的,必须有机器的门禁。**

本模块实现三道检查:
    1. 目标价漂移 —— 系统未给出目标价,而正文出现了目标价。最高优先级。
    2. 数字溯源   —— 正文里的显著数字能否在事实数据块中找到出处。
    3. 越权表述   —— 投资建议、收益承诺、收益保证等合规红线。

命中后的处理是**中和**而不是删除:把可疑数字替换成显式标记,
让读者看到"这里原本有个数字,但系统不认它"。删除会掩盖问题,中和会暴露问题。
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from typing import Any, Iterable

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------- 目标价识别

# 这些短语一旦后面跟数字,就是在给目标价
_TARGET_PRICE_TRIGGERS = (
    r"目标价", r"目标价位", r"目标价格", r"合理价位", r"合理价格", r"合理估值",
    r"上看", r"下看", r"看至", r"看高至", r"看低至", r"第一目标", r"第二目标",
    r"止盈位", r"止盈价", r"止损位", r"止损价", r"买入价", r"卖出价",
    r"介入价", r"建仓价", r"预期价位", r"股价将达", r"有望达到",
)

_NUM = r"(\d[\d,]*(?:\.\d+)?)"
_UNIT_OPT = r"\s*(?:元|块|人民币|RMB|￥|¥)?"
# 反转语序必须带货币单位。原因:实测中 "4. **目标价与估值目标区间**" 这种
# markdown 列表项会被误匹配成「数字 4 + 目标价」,产生高风险假警报。
_UNIT_REQ = r"\s*(?:元|块|人民币|RMB|￥|¥)"

# 触发器与数字之间**不得跨越句读边界**。
# 实测误报:"…不提供目标价;且 52 周低点为…" 被匹配成「目标价 … 52」,
# 把 52 周低点里的 52 当成了编造的目标价。分号前后的内容是两个独立分句,
# 允许跨越就等于允许拼凑。
_GAP = r"[^\d\n。！？；;，,]{0,10}"

_TARGET_PATTERNS = [
    re.compile(trigger + _GAP + _NUM + _UNIT_OPT, re.IGNORECASE)
    for trigger in _TARGET_PRICE_TRIGGERS
]
# 反向语序:"45 元的目标价"
_TARGET_REVERSED = re.compile(_NUM + _UNIT_REQ + _GAP + r"(?:的)?(?:目标价|合理价位|止盈位|止损位)")

# ---------------------------------------------------------------- 合规红线

_COMPLIANCE_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("收益承诺", re.compile(r"(保证|承诺|确保|必定|必然)(盈利|收益|上涨|获利|赚钱|翻倍)")),
    ("确定性指令", re.compile(r"(建议|应当|必须|立即)(买入|卖出|满仓|清仓|全仓)")),
    ("收益暗示", re.compile(r"(稳赚|必涨|包赚|无风险套利|躺赚|翻倍行情)")),
    ("具体收益率承诺", re.compile(r"(年化|预期|保证)\s*(收益|回报)\s*[^\d\n]{0,4}\d+\s*%")),
]

# ---------------------------------------------------------------- 通用数字

_GENERIC_NUMBER = re.compile(r"(\d[\d,]*(?:\.\d+)?)\s*(万亿|亿|万|千|%|％)?")

# 这些数字太常见,溯源检查对它们没有意义,直接放行以免噪声淹没真问题
_TRIVIAL_NUMBERS = {
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 30, 50, 52, 60, 90, 100, 120, 200, 250, 365,
    2023, 2024, 2025, 2026, 2027, 2028, 2030,
}
# 52 与 250 是"52 周最高/最低"和"年线(250 日)"的常用表述,
# 它们出现在正文里几乎总是描述统计窗口而非价格 —— 收进白名单避免误报。

_SCALE = {"万亿": 1e12, "亿": 1e8, "万": 1e4, "千": 1e3, "%": None, "％": None, None: None}


@dataclass
class Finding:
    kind: str            # target_price | untraceable_number | compliance
    severity: str        # high | medium | low
    detail: str
    matched: str
    location: str = ""   # 出自哪个章节/Agent

    def as_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "severity": self.severity,
            "detail": self.detail,
            "matched": self.matched,
            "location": self.location,
        }


@dataclass
class AuditResult:
    findings: list[Finding] = field(default_factory=list)
    checked_sections: int = 0
    numbers_examined: int = 0

    @property
    def high(self) -> list[Finding]:
        return [f for f in self.findings if f.severity == "high"]

    @property
    def clean(self) -> bool:
        return not self.findings

    def as_dict(self) -> dict[str, Any]:
        return {
            "clean": self.clean,
            "checked_sections": self.checked_sections,
            "numbers_examined": self.numbers_examined,
            "counts": {
                "high": sum(1 for f in self.findings if f.severity == "high"),
                "medium": sum(1 for f in self.findings if f.severity == "medium"),
                "low": sum(1 for f in self.findings if f.severity == "low"),
            },
            "findings": [f.as_dict() for f in self.findings],
        }


# ================================================================ 权威数字集


# 单位换算变体:事实块里的金额是「元」,而正文习惯写「亿元」「万元」。
# 不为每个数字登记换算变体,会产生大量假阳性 —— 实测一次真实运行里
# 52 条中风险有 51 条属于这类误报(正文写 949.15,事实块里是 94915000000),
# 假阳性会把真问题淹没,比漏报更糟。
_SCALE_VARIANTS = (1e2, 1e3, 1e4, 1e8, 1e12)
# 只有「大额数字」才登记换算变体。中等数字(如股价 1258.62)不会被写成「0.00001258 亿」,
# 给它们登记变体只会无谓放宽门槛。
_SCALE_VARIANT_MIN = 1e6


def collect_authoritative_numbers(facts: Any, *, _acc: set[float] | None = None) -> set[float]:
    """递归收集事实数据块里所有数值 —— 这就是「合法数字」的全集。

    一个数字只要出现在这里(或其单位换算形式),正文引用它就不算编造。
    """
    if _acc is None:
        _acc = set()
    if isinstance(facts, dict):
        for key, v in facts.items():
            if not str(key).startswith("_"):
                collect_authoritative_numbers(v, _acc=_acc)
    elif isinstance(facts, (list, tuple)):
        for v in facts:
            collect_authoritative_numbers(v, _acc=_acc)
    elif isinstance(facts, bool):
        return _acc
    elif isinstance(facts, (int, float)):
        value = float(facts)
        _acc.add(value)
        # 百分数形式:0.9118 <-> 91.18
        _acc.add(value * 100)
        _acc.add(value / 100)
        # 数量级形式:元 -> 亿元/万元(仅大额数字)
        if abs(value) >= _SCALE_VARIANT_MIN:
            for divisor in _SCALE_VARIANTS:
                _acc.add(value / divisor)
                _acc.add(value * divisor)
    elif isinstance(facts, str):
        # 文本里嵌的数字也算(如新闻正文 "净流入12.91亿元")。
        # 必须解析中文数量级,否则抠出来的 "12.91" 匹配不上 1.291e9。
        for m in _GENERIC_NUMBER.finditer(facts):
            raw = m.group(1)
            scale = m.group(2)
            scaled = _normalize(raw, None if scale in ("%", "％") else scale)
            if scaled is None:
                continue
            _acc.add(scaled)
            _acc.add(abs(scaled))
            if abs(scaled) >= _SCALE_VARIANT_MIN:
                for divisor in _SCALE_VARIANTS:
                    _acc.add(scaled / divisor)

        # 兜底:新闻正文常见「表头写单位、单元格写裸数字」的排版,例如
        #   "主力资金流量（万元）  600519  贵州茅台  1.86  0.31  47361.89"
        # 这里的 47361.89 脱离表头就没有单位信息。为了不让这种引用被判成编造,
        # 对字符串里抠出的裸数字额外登记 ×千/×万/×亿 三种可能的换算。
        # 代价是溯源门槛略微放宽 —— 但实测表明,假阳性淹没真问题比漏报更糟。
        for m in _GENERIC_NUMBER.finditer(facts):
            try:
                bare = float(m.group(1).replace(",", ""))
            except ValueError:
                continue
            _acc.add(bare)
            for factor in (1e3, 1e4, 1e8):
                _acc.add(bare * factor)
    return _acc


def _normalize(token: str, scale: str | None) -> float | None:
    """把正文里的数字 token 归一成绝对值(展开中文数量级)。"""
    try:
        value = float(token.replace(",", ""))
    except ValueError:
        return None
    factor = _SCALE.get(scale)
    if factor:
        value *= factor
    return value


def _closest(value: float, authorized: set[float], rel_tol: float) -> float | None:
    """在容差内找最接近的权威值,找不到返回 None。

    返回实际匹配到的那个权威值(而非布尔),是为了让"近似引用"的提示
    能告诉读者「你说的 600 亿,数据块里是 615.22 亿」—— 这比一句"无法溯源"有用得多。
    """
    if value in _TRIVIAL_NUMBERS or abs(value) in _TRIVIAL_NUMBERS:
        return value
    if abs(value) < 1e-9:
        return value
    best: float | None = None
    best_rel = rel_tol
    for a in authorized:
        if a == 0:
            continue
        rel = abs(value - a) / max(abs(a), abs(value))
        if rel <= best_rel:
            best_rel = rel
            best = a
    return best


# 二级容差。
# 1% 以内视为"精确引用";1%~5% 视为"四舍五入后的近似引用",降为低风险。
# 设计依据:实测发现 LLM 会把 615.22 亿写成"约 600 亿"(差 2.5%),
# 这是正常的行文习惯而不是编造。若按 1% 一刀切,这类噪声会淹没真问题。
# 超过 5% 才报中风险,超过 5% 且无任何近似来源才值得人看一眼。
NEAR_MATCH_TOL = 0.05


# ================================================================ 审计器


class NarrativeAuditor:
    """对 LLM 叙述做门禁检查。

    system_target_price: 系统自己算出的目标价(目前为 None —— 本系统刻意不生成
    单一目标价,只给区间或不给)。只要它是 None,正文里任何目标价都属于编造。
    """

    def __init__(self, facts: dict[str, Any], *, system_target_price: float | None = None) -> None:
        self.facts = facts
        self.authorized = collect_authoritative_numbers(facts)
        self.system_target_price = system_target_price

    # ------------------------------------------------------------ 单项检查

    def check_target_price(self, text: str, location: str) -> list[Finding]:
        """目标价检查。

        判定规则(经过两轮真实运行校准):
            系统未给目标价 + 正文出现目标价 + **该数值在事实块中无出处**
                -> 高风险,属编造,中和。
            系统未给目标价 + 正文出现目标价 + **该数值有出处**
                -> 低风险。数值本身是真的(例如引用了当前收盘价或布林下轨),
                   问题只是把它称作"目标价"这一表述。不该中和 ——
                   中和会把一句正确的否定句改坏。
            系统给了目标价 -> 校验正文与权威值的偏离度。

        为什么加"数值有出处"这个条件:
            实测中警慎风控委员写下「建仓价就不是 1258.62 元」,而 1258.62 正是
            事实块里的当前收盘价。旧规则把它当中和的靶子,把一句正确的否定句
            改成了「建仓价〔...已被审计中和〕就不是 1 1258.62」。误伤的代价
            比漏报更大 —— 它直接破坏了报告的可读性与正确性。
        """
        findings: list[Finding] = []
        if self.system_target_price is not None:
            # 系统提供了目标价,只检查正文是否偏离它
            for m in self._iter_target_mentions(text):
                value = m["value"]
                rel = abs(value - self.system_target_price) / abs(self.system_target_price)
                if rel > 0.02:
                    findings.append(
                        Finding(
                            kind="target_price",
                            severity="high",
                            detail=(
                                f"正文给出 {value:g},但系统权威目标价为 "
                                f"{self.system_target_price:g},偏离 {rel:.1%}"
                            ),
                            matched=m["text"],
                            location=location,
                        )
                    )
            return findings

        # 系统未提供目标价
        for m in self._iter_target_mentions(text):
            value = m["value"]
            source = _closest(value, self.authorized, 0.01)
            if source is not None:
                findings.append(
                    Finding(
                        kind="mislabeled_price",
                        severity="low",
                        detail=(
                            f"正文把 {value:g} 称作「{m['trigger']}」,"
                            f"该数值在事实块中有出处({source:g}),不属编造,"
                            f"但本系统不提供目标价类表述"
                        ),
                        matched=m["text"],
                        location=location,
                    )
                )
                continue

            findings.append(
                Finding(
                    kind="target_price",
                    severity="high",
                    detail=(
                        f"系统未生成目标价,正文却给出「{m['trigger']} {value:g}」,"
                        f"且该数值在事实数据块中无任何出处 —— 属编造,已中和"
                    ),
                    matched=m["text"],
                    location=location,
                )
            )
        return findings

    def _iter_target_mentions(self, text: str) -> Iterable[dict[str, Any]]:
        for pattern in _TARGET_PATTERNS:
            for m in pattern.finditer(text):
                value = _normalize(m.group(1), None)
                if value is None:
                    continue
                # "目标价 20 元" 这种:值应当在合理股价区间,排除 "目标价 20%"
                if value <= 0 or value > 1e7:
                    continue
                yield {"value": value, "text": m.group(0).strip(), "trigger": m.group(0)[:8]}
        for m in _TARGET_REVERSED.finditer(text):
            value = _normalize(m.group(1), None)
            if value is None or value <= 0 or value > 1e7:
                continue
            yield {"value": value, "text": m.group(0).strip(), "trigger": "价位"}

    def check_numbers(self, text: str, location: str) -> tuple[list[Finding], int]:
        """数字溯源。只对「显著数字」报警,避免把年份、序号、评分全打成疑点。

        三级判定:
            精确匹配(≤1%)   —— 通过
            近似匹配(≤5%)   —— 低风险,标注最接近的权威值;通常是四舍五入
            无法匹配(>5%)   —— 中风险,疑似编造或口径不明
        """
        findings: list[Finding] = []
        examined = 0
        for m in _GENERIC_NUMBER.finditer(text):
            token, scale = m.group(1), m.group(2)
            # 跳过紧随其后的百分号歧义:scale 为 % 时按百分数处理,不展开数量级
            value = _normalize(token, None if scale in ("%", "％") else scale)
            if value is None:
                continue
            examined += 1

            # 只审「显著」数字:金额(带数量级)、股价量级、比率
            magnitude = abs(value)
            significant = (
                scale in ("万亿", "亿", "万")          # 明确的数量级表达
                or (100 <= magnitude <= 100000)         # 股价/指数/每股指标量级
                or (0 < magnitude < 1 and scale in ("%", "％"))  # 小数比率
            )
            if not significant:
                continue

            if _closest(value, self.authorized, 0.01) is not None:
                continue  # 精确匹配

            near = _closest(value, self.authorized, NEAR_MATCH_TOL)
            if near is not None:
                rel = abs(value - near) / max(abs(near), abs(value))
                findings.append(
                    Finding(
                        kind="approximate_number",
                        severity="low",
                        detail=(
                            f"数字 {value:g} 与权威值 {near:g} 相差 {rel:.1%},"
                            f"判定为四舍五入后的近似引用(非编造)"
                        ),
                        matched=m.group(0).strip(),
                        location=location,
                    )
                )
                continue

            findings.append(
                Finding(
                    kind="untraceable_number",
                    severity="medium",
                    detail=f"数字 {value:g} 未能在事实数据块中找到出处(疑似编造或口径不明)",
                    matched=m.group(0).strip(),
                    location=location,
                )
            )
        return findings, examined

    def check_compliance(self, text: str, location: str) -> list[Finding]:
        findings: list[Finding] = []
        for label, pattern in _COMPLIANCE_PATTERNS:
            for m in pattern.finditer(text):
                findings.append(
                    Finding(
                        kind="compliance",
                        severity="high",
                        detail=f"命中合规红线「{label}」: 研究材料不得包含此类表述",
                        matched=m.group(0).strip(),
                        location=location,
                    )
                )
        return findings

    # ------------------------------------------------------------ 批量审计

    def audit_sections(self, sections: dict[str, str]) -> AuditResult:
        """sections: {章节名/Agent名: 正文}"""
        result = AuditResult()
        for location, text in sections.items():
            if not text or not text.strip():
                continue
            result.checked_sections += 1
            result.findings.extend(self.check_target_price(text, location))
            result.findings.extend(self.check_compliance(text, location))
            num_findings, examined = self.check_numbers(text, location)
            result.findings.extend(num_findings)
            result.numbers_examined += examined

        if result.findings:
            logger.warning("审计发现 %d 个问题(高 %d)", len(result.findings), len(result.high))
        return result

    # ------------------------------------------------------------ 中和

    def neutralize(self, text: str) -> tuple[str, int]:
        """把正文里**编造的**目标价替换成显式标记。返回 (新文本, 替换次数)。

        两个刻意的设计:
        1. 用可见标记而不是删除 —— 读者应当知道这里原本有问题。
        2. 只中和「数值在事实块中无出处」的那些。数值本身有出处的(例如引用了
           当前收盘价)不中和,否则会把"建仓价就不是 1258.62 元"这类正确表述改坏。
        """
        if self.system_target_price is not None:
            return text, 0

        count = 0

        def repl(m: re.Match[str]) -> str:
            nonlocal count
            value = _normalize(m.group(1), None)
            if value is None:
                return m.group(0)
            # 有出处 -> 不是编造,保持原样
            if _closest(value, self.authorized, 0.01) is not None:
                return m.group(0)
            count += 1
            # 保留原文 + 追加标记。绝不能把数字抹掉 ——
            # 读者需要看到"这里原本写的是 1580",才能判断审计拦得对不对。
            return f"{m.group(0)}〔系统未生成目标价,此数值已被审计中和〕"

        new_text = text
        for pattern in _TARGET_PATTERNS:
            new_text = pattern.sub(repl, new_text)
        new_text = _TARGET_REVERSED.sub(repl, new_text)
        return new_text, count
