"""全局配置。

设计约定:
- 所有可调参数集中在此,禁止散落在业务代码里。
- API Key 只从环境变量 / .env 读取,永不写入数据库或日志。
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

# backend/app/config.py -> backend/app -> backend -> ashare-agents
PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = PROJECT_ROOT / "backend"
DATA_DIR = PROJECT_ROOT / "data"
FRONTEND_DIR = PROJECT_ROOT / "frontend"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_ROOT / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        # 显式声明优先级:真实环境变量 > .env 文件
        env_prefix="",
    )

    # ---------- LLM ----------
    llm_provider: str = Field(default="deepseek", description="deepseek | openai_compatible")
    llm_api_key: str = Field(default="", description="从 .env 读,禁止硬编码")
    llm_base_url: str = Field(default="https://api.deepseek.com/v1")
    llm_deep_model: str = Field(
        default="deepseek-chat",
        description="复杂推理用(研究员辩论/组合经理终审)",
    )
    llm_quick_model: str = Field(
        default="deepseek-chat",
        description="快速任务用(分析师报告/数据摘要)",
    )
    llm_temperature: float = 0.3
    llm_timeout_s: float = 180.0
    llm_max_retries: int = 3
    industry_evidence_first: bool = False
    industry_attachment_writer: bool = False
    industry_final_editor: bool = False
    industry_merged_review: bool = True
    industry_direct_final: bool = True
    industry_langgraph: bool = True

    # 离线干跑:不调用真实 LLM,用确定性桩替换。用于流水线自检与无 key 环境。
    offline_mode: bool = Field(default=False)

    # ---------- 数据源 ----------
    data_cache_ttl_s: int = Field(default=3600, description="行情类缓存 TTL")
    data_cache_ttl_fundamental_s: int = Field(default=86400, description="财报类缓存 TTL")
    data_fetch_timeout_s: float = 60.0
    data_max_retries: int = 3

    # 可选联网检索；默认关闭，只在助手用户显式开启本轮检索时调用。
    tavily_api_key: str = Field(default="", repr=False)
    assistant_web_provider: Literal["deepseek", "tavily", "disabled"] = "deepseek"
    zhihu_access_secret: str = Field(default="", repr=False)

    # 独立Jev参考评级；不复用DeepSeek密钥，不默认触发调用。
    typesafe_api_key: str = Field(default="", repr=False)
    jev_model: str = "jev-1.13.0"

    # ---------- 存储 ----------
    db_path: Path = Field(default=DATA_DIR / "app.db")
    report_dir: Path = Field(default=DATA_DIR / "reports")
    memory_path: Path = Field(default=DATA_DIR / "memory" / "decision_log.md")

    # ---------- 编排 ----------
    max_debate_rounds: int = Field(default=2, ge=1, le=5)
    max_risk_rounds: int = Field(default=1, ge=1, le=3)
    analyst_concurrency: int = Field(default=4, ge=1, le=8)

    # ---------- 记忆闭环:回填与胜率 ----------
    # 评估窗口,单位**自然日**,逗号分隔。系统会在每个窗口到达时各回填一次收益。
    #
    # 为什么要多档而不是单一窗口:
    #   本系统的报告自己定义了"复盘触发器"(如"三季报披露""站上 MA20 并站稳 3 个交易日"),
    #   这些是**数周到数月**的视角。而单一 5 天窗口 ≈ 3 个交易日,比大多数触发器都短,
    #   测出来的只是噪声,不是判断力。
    #   多档评估同时回答两个不同问题:短期有没有立刻兑现(5 日)、中期逻辑是否成立(20/60 日)。
    evaluate_horizons: str = Field(default="5,20,60", description="自然日,逗号分隔")

    # 头条胜率用哪一档。20 个自然日 ≈ 14 个交易日,约三周 ——
    # 短到能较快得到反馈,长到足以让一个中期判断显形。
    evaluate_primary_horizon: int = Field(default=20, ge=1, le=250)

    # 后台自动回填的间隔(小时)。设为 0 关闭自动回填,退回手动点按钮。
    auto_evaluate_interval_h: float = Field(default=6.0, ge=0.0, le=168.0)
    # 每轮回填的条数上限,避免首次启动时一次打太多网络请求 + LLM 调用
    auto_evaluate_batch: int = Field(default=20, ge=1, le=200)
    # 是否让 LLM 为每条已回填的决策写一段复盘反思。
    # 反思会被注入下一次同标的分析的历史记忆里 —— 这是"记忆闭环"真正闭环的地方。
    evaluate_write_reflection: bool = True

    def horizons(self) -> list[int]:
        """解析 evaluate_horizons,升序去重,非法值丢弃。"""
        out: set[int] = set()
        for part in str(self.evaluate_horizons).split(","):
            part = part.strip()
            if not part:
                continue
            try:
                v = int(part)
            except ValueError:
                continue
            if 1 <= v <= 250:
                out.add(v)
        return sorted(out) or [5, 20, 60]

    # ---------- 服务 ----------
    host: str = "127.0.0.1"
    port: int = 8848


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    s = Settings()
    s.db_path.parent.mkdir(parents=True, exist_ok=True)
    s.report_dir.mkdir(parents=True, exist_ok=True)
    s.memory_path.parent.mkdir(parents=True, exist_ok=True)
    return s
