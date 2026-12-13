![研序 · AI 行业研究工作台](assets/diagrams/cover.svg)

# 研序｜AI 行业研究工作台

研序面向投研、咨询、企业战略和产品团队，把行业初研中的资料搜集、分章写作与原文核对放在同一个工作台。用户确认研究计划后，可以跟踪任务进度，回查关键数字，围绕多份报告追问，并导出报告和汇报材料。

**个人项目**　产品设计、工作流实现与评测　｜　Next.js · TypeScript · FastAPI · Python · SQLite · LangGraph

[阅读绿色环保行业报告](examples/reports/green.md)　·　[下载新能源汽车汇报 PPTX](examples/presentations/nev.pptx)　·　[本地启动](docs/08-部署与使用指南.md)

## 一次初研如何完成

以新能源汽车为例，用户关注销量增长与盈利的关系。研序将需求、产业链和政策分成独立任务，保留各章使用的公开资料。阅读报告时，用户可以核对销量、占比和统计期间，再决定哪些判断写入汇报。

| 研究计划 | 任务与证据 |
| --- | --- |
| ![确认计划](assets/screenshots/02-plan.png) | ![研究工作区](assets/screenshots/03-workspace.png) |
| **报告阅读** | **汇报预览** |
| ![报告阅读](assets/screenshots/04-report.png) | ![汇报预览](assets/screenshots/07-slides.png) |

[工作台首页](assets/screenshots/01-home.png) · [示例计划](examples/research-plans/nev.json) · [原文核查](assets/screenshots/05-evidence.png) · [绿色环保报告 HTML 版](examples/reports/green.html)

汇报稿按章节提炼结论，将同一统计口径的年度数据转成可编辑图表，原文与来源保存在演讲者备注中。新能源汽车样例经过逐页编辑。 [查看十页缩略图](assets/screenshots/10-deck.png)

## Agent 如何协作

LangGraph 并行准备各章证据，写作环节根据篇幅选择统一起草或分章展开。终审编辑对照原文修改草稿，资料缺口触发定向补搜。报告问答从用户选定的资料中检索相关段落，回答附原文出处。

![工作流](assets/diagrams/architecture.svg)

## 评测结果

5 个行业共 100 项固定资料任务，其中选取 30 项各复跑两次。程序校验交付状态，匿名评审模型按完整性、事实正确性和可读性评分。

| 首轮可用率 · 项目负责人判定 | 三次均通过 · 自动评审 | 工具调用与参数 · 模拟接口 | 首轮平均生成耗时 | 每份可用报告模型费用估算 |
| --- | --- | --- | --- | --- |
| 95/100 | 25/30 | 50/50 | 58.73 秒 | 约 0.07 元 |

[评测方法与自动评分明细](docs/05-评测方案与结果.md) · [失败案例](evals/badcases/README.md) · [复算脚本](evals/scripts/score.py)

## 像素研究所

同一个研究项目也能在像素场景中查看。接待员负责接收委托，研究员提供专题交流，阅览室展示项目报告。

![像素研究所与报告](assets/screenshots/09-reading.png)

## 项目文档

| 产品与体验 | 实现与验证 |
| --- | --- |
| [01 产品需求](docs/01-产品需求文档.md) | [04 AI 技术架构](docs/04-AI技术架构.md) |
| [02 竞品分析](docs/02-竞品分析.md) | [05 评测方案与结果](docs/05-评测方案与结果.md) |
| [03 产品设计](docs/03-产品设计.md) | [06 项目复盘](docs/06-项目复盘.md) |
| [07 产品迭代](docs/07-产品迭代记录.md) | [08 部署与使用](docs/08-部署与使用指南.md) |

[前端](frontend/) · [后端](backend/industry/) · [评测](evals/) · [示例](examples/) · [素材与授权记录](NOTICE.md)
