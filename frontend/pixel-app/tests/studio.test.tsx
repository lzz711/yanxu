import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import {
  parseRoute,
  destination,
  blankBrief,
  stages,
  chooseGoal,
  submittedBrief,
  allChapterKeys,
} from "../src/domain";
import { Home, ProjectList } from "../src/Home";
import { officeStatus } from "../src/PixelOfficeHome";
import { campusFloor, onMap } from "../src/campusMap";
import { campusRoles, campusRooms } from "../src/campusRegistry";
import { commissionSteps, liveWork } from "../src/campusWorkflow";
import { followOfficeWalk, moveOfficePlayer, officeDistance, officeSpawn, officeSpots, planOfficeWalk } from "../src/officeWorld";
import { actualActor, officeReportAvailable } from "../src/ResearchOffice";
import { BriefPage, PlanContent } from "../src/Brief";
import { Report } from "../src/Report";
import { createSlides } from "../src/ReportSlides";
import {
  SourceModal,
  MetricText,
  EvidencePane,
  SectionEvidence,
} from "../src/Evidence";
import { PlanDiscussion } from "../src/PlanDiscussion";
import {
  AssistantProvider,
  AssistantPanel,
  ChatMessages,
  SafeChatText,
  FloatingAssistant,
  clampPosition,
} from "../src/Assistant";
import {
  LengthOptions,
  reportTarget,
  reportCompletion,
  chapterBudgets,
  reportReady,
} from "../src/writing";
import {
  executionTime,
  stepTime,
  duration,
  RuntimeLabel,
  SyncStatus,
} from "../src/runtime";

const chapters = {
  market: {
    title: "市场规模与供需",
    actor: "市场研究员",
    task: "区分销量与市场金额",
  },
  risks: { title: "风险与验证清单", actor: "风险研究员", task: "检验风险" },
};

test("office controls stop at walls and furniture and permit equal diagonal speed", () => {
  const spawned = moveOfficePlayer(officeSpawn, 0, 1, 40);
  assert.equal(moveOfficePlayer(spawned, 0, 1, 40), spawned);
  const byArchives = [30, 49] as const;
  assert.ok(moveOfficePlayer(byArchives, 0, -1, 40)[1] >= 48);
  const right = moveOfficePlayer(officeSpawn, 1, 0, 20);
  const diagonal = moveOfficePlayer(officeSpawn, 1, -1, 20);
  assert.ok(Math.abs(officeDistance(officeSpawn, right) - officeDistance(officeSpawn, diagonal)) < 0.001);
  assert.ok(officeDistance(officeSpawn, officeSpots.board.entrance) > 7);
});

test("clicking the office floor walks around furniture and stops at the target", () => {
  const target = [24, 56] as const;
  const path = planOfficeWalk(officeSpawn, target);
  assert.ok(path.length > 1);
  assert.deepEqual(path.at(-1), target);
  assert.deepEqual(planOfficeWalk(officeSpawn, [50, 61]), [[50, 61]]);
  const blocked = [25, 76] as const;
  assert.notDeepEqual(planOfficeWalk(officeSpawn, blocked).at(-1), blocked);
  let position = officeSpawn;
  for (const waypoint of path) {
    for (let step = 0; position !== waypoint && step < 150; step++) {
      position = followOfficeWalk(position, waypoint, 16);
      assert.ok(!(position[0] < 35 && position[1] > 60));
    }
    assert.equal(position, waypoint);
  }
});

test("every riverside station and resident is reachable over dry ground", () => {
  const spawn = campusRooms.reception.arrival;
  const destinations = [
    ...Object.values(campusRooms).flatMap(room => [
      { name: room.name, point: room.arrival },
      ...room.stations.map(station => ({ name: station.name, point: station.entrance })),
    ]),
    ...Object.values(campusRoles).map(role => ({ name: role.name, point: role.position })),
  ];
  for (const { name, point } of destinations) {
    assert.ok(campusFloor.walkable(point), name + " is off the path");
    if (point === spawn) continue;
    const path = planOfficeWalk(spawn, point, campusFloor);
    assert.deepEqual(path.at(-1), point, name + " is unreachable");
    let position = spawn;
    for (const waypoint of path) {
      while (position !== waypoint) {
        position = followOfficeWalk(position, waypoint, 5);
        assert.ok(campusFloor.walkable(position), name + " route leaves the path");
      }
    }
  }
  assert.equal(campusFloor.walkable(onMap(650, 772)), false);
  assert.equal(campusFloor.walkable(onMap(275, 800)), false);
  assert.equal(campusFloor.walkable(onMap(1190, 367)), false);
});

test("office uses real actor activity, report availability and safe project role routes", () => {
  const node = { actor: "市场研究员", status: "running" };
  const result = { status: "completed", sources: [{}], sections: { market: {} }, report_ready: false };
  assert.equal(actualActor({ status: "paused", nodes: { market: node } }), "");
  assert.equal(actualActor({ status: "running", nodes: { market: node } }), "市场研究员");
  assert.equal(officeReportAvailable({ ...result, status: "paused" }), false);
  assert.equal(officeReportAvailable(result), true);
  assert.equal(officeStatus(result), "阶段成果已保存");
  assert.equal(officeStatus({ ...result, report_state: "evidence" }), "待核实资料版");
  assert.equal(officeStatus({ ...result, report_ready: true }), "完整报告已就绪");
  const id = "1".repeat(32);
  assert.deepEqual(parseRoute("#/assistant/digital/" + id + "/market"), {
    page: "assistant", id: "digital", officeProjectId: id, officeRole: "market",
  });
});

test("commission handoffs and report delivery follow saved events and accepted sections", () => {
  const events = [
    { id: "confirm", kind: "confirmed" },
    { id: "assign", kind: "assignment", chapter: "market", recipient: "市场研究员" },
    { id: "return", kind: "result", chapter: "market", actor: "市场研究员" },
  ];
  const r = { events, status: "running", report_ready: false, published_chapter_keys: [],
    report_completion: { total: 1, accepted: 0 }, nodes: { market: { status: "running", actor: "市场研究员" } } };
  assert.deepEqual(commissionSteps(r).map(step => step.kind), ["dispatch"]);
  assert.equal(liveWork(r).get("市场研究员"), "正在调研");
  assert.equal(liveWork({ ...r, status: "paused" }).size, 0);
  assert.deepEqual(commissionSteps({ ...r, status: "failed" }).map(step => step.kind), ["dispatch"]);
  const partial = { ...r, status: "needs_attention", published_chapter_keys: ["market"],
    report_completion: { total: 2, accepted: 1 } };
  assert.deepEqual(commissionSteps(partial).map(step => step.kind), ["dispatch", "collect", "assemble", "deliver"]);
  assert.equal(commissionSteps(partial).at(-1)?.label, "送回阶段成果");
  assert.equal(commissionSteps({ ...partial, status: "completed", report_ready: true }).at(-1)?.label, "送回完整报告");
});
const brief = {
  industry: "新能源汽车",
  region: "中国",
  period: "2023—2024",
  purpose: "行业全景",
  chapters: ["market", "risks"],
  questions: ["增长来自哪里？"],
  source_ids: ["source-1"],
  mode: "ai",
};
const caps = { chapters, ai_available: true, sample: brief };
const source = {
  id: "source-1",
  title: "官方历史数据",
  publisher: "公开资料",
  industry: brief.industry,
  region: "中国",
  period: "2023—2024",
  text: "销量记录，需区分统计口径。",
  verification: "已保存历史原文",
};
const project = {
  id: "test-round",
  brief,
  sources: [source],
  metrics: [
    {
      id: "N-abcdef123456",
      source_id: "source-1",
      name: "销量",
      value: 1286.6,
      unit: "万辆",
      period: "2024",
      scope: "全国整车销量",
    },
  ],
  passages: [
    {
      id: "P-1",
      source_id: "source-1",
      title: source.title,
      text: source.text,
    },
  ],
  sections: {
    market: {
      status: "analyzed",
      conclusion: "增长需要进一步分析。",
      analysis: "同期产业数据支持需求扩张。",
      implication: "关注供需变化。",
      gaps: [],
      review: {supported: true},
      evidence_ids: ["P-1"],
    },
    risks: {
      status: "challenged",
      conclusion: "不应发布的断言",
      analysis: "不应发布的分析",
      review: { reason: "缺少支持这一解释的资料" },
    },
  },
  nodes: { market: { status: "completed" }, risks: { status: "completed" } },
  events: [],
  status: "completed",
  review_status: "model_reviewed",
  calculations: [],
  source_sha256: "abcdef1234567890",
};
const noop = () => {};

test("AI问答页与悬浮入口使用同一会话容器，入口和管理操作完整", () => {
  assert.deepEqual(parseRoute("#/assistant"), { page: "assistant" });
  const html = renderToStaticMarkup(
    <AssistantProvider projects={[]} page="assistant">
      <AssistantPanel />
      <FloatingAssistant />
    </AssistantProvider>,
  );
  for (const text of [
    "新建对话",
    "对话历史",
    "删除当前对话",
    "关联报告",
    "本次联网",
    "可拖动位置",
  ])
    assert.ok(html.includes(text), text);
  assert.match(html, /aria-expanded="false"/);
});
test("回答区分原文摘录与报告观点，并保留部分请求状态", () => {
  const session = {
    busy: true,
    pending: { question: "比较报告" },
    messages: [
      {
        id: 1,
        role: "assistant",
        content: "已有依据[S1]",
        metadata: {
          citations: [
            {
              id: "S1",
              kind: "原文摘录",
              title: "公开统计",
              industry: "新能源汽车",
              period: "2024",
            },
            {
              id: "S2",
              kind: "报告分析观点",
              title: "市场判断",
              industry: "新能源汽车",
              period: "2024",
            },
          ],
        },
      },
    ],
  };
  const html = renderToStaticMarkup(
    <ChatMessages session={session} busy={false} onSource={noop} />,
  );
  for (const text of ["原文摘录", "报告分析观点", "比较报告", "不会自动重发"])
    assert.ok(html.includes(text), text);
});
test("助手文本与来源中的HTML不执行，拖动位置保持在屏幕范围内", () => {
  const html = renderToStaticMarkup(
    <SafeChatText
      text={'<img src=x onerror="alert(1)"><script>bad()</script>'}
    />,
  );
  assert.doesNotMatch(html, /<img|<script/);
  assert.ok(html.includes("&lt;"));
  assert.deepEqual(clampPosition(-200, 9000, 390, 844), { x: 8, y: 782 });
  assert.deepEqual(clampPosition(9000, -5, 390, 844), { x: 328, y: 8 });
});
test("资料审查长段落收进编制说明，不冒充行业正文；旧实体编码可读", () => {
  const r = {
    ...project,
    sections: {
      ...project.sections,
      market: {
        ...project.sections.market,
        editorial: { method_dominant: true },
        gaps: ["缺少生效政策条文与执行成效。"],
      },
    },
  };
  const html = renderToStaticMarkup(
    <Report r={r} caps={caps} numberText={(s: string) => s} onSelect={noop} />,
  );
  assert.match(html, /研究限制与注意事项/);
  assert.match(html, /缺少生效政策条文与执行成效/);
  assert.doesNotMatch(html, /id="chapter-market"/);
  assert.doesNotMatch(html, /研究含义：/);
  const text = renderToStaticMarkup(
    <MetricText text="&#x5BF9;经营的影响" r={project} onSelect={noop} />,
  );
  assert.ok(text.includes("对经营的影响"));
});

test("报告和汇报稿只采用发布清单，待复核章节保留定位和状态", () => {
  const r = {
    ...project,
    report_ready: false,
    published_chapter_keys: ["market"],
    report_summary: {
      findings: [{ key: "market", text: "已采纳的摘要。" }, { key: "risks", text: "独特待复核标记" }],
      pending: ["risks"],
    },
    sections: {
      market: { ...project.sections.market, review: { supported: true }, conclusion: "已采纳的市场结论。" },
      risks: { ...project.sections.market, conclusion: "独特待复核标记" },
    },
  };
  const html = renderToStaticMarkup(
    <Report r={r} caps={caps} numberText={(s: string) => s} onSelect={noop} />,
  );
  assert.match(html, /已采纳的市场结论/);
  assert.doesNotMatch(html, /id="chapter-risks"/);
  assert.match(html, /研究限制与注意事项/);
  assert.doesNotMatch(html, /独特待复核标记/);
  const slides = createSlides(r, caps);
  assert.doesNotMatch(JSON.stringify(slides), /独特待复核标记/);
  assert.ok(!slides.some((slide) => slide.title === chapters.risks.title));
});

test("报告篇幅提供预设和自定义范围，输入保留到提交与计划", () => {
  const b = { ...brief, report_length: "custom", report_words: 4273 };
  const html = renderToStaticMarkup(<LengthOptions b={b} onChange={noop} />);
  assert.match(html, /精简 · 约1500字/);
  assert.match(html, /详细 · 约6000字/);
  assert.match(html, /min="1000" max="30000"/);
  assert.match(html, /资料不足时不凑字/);
  assert.equal(reportTarget(submittedBrief(b)), 4273);
  assert.equal(
    reportTarget(submittedBrief({ ...b, report_words: 30000 })),
    30000,
  );
  assert.equal(reportTarget({ ...b, report_length: "standard" }), 3000);
  assert.equal(
    submittedBrief({ ...b, mode: "compiled", report_words: "" }).report_words,
    null,
  );
  const plan = renderToStaticMarkup(
    <PlanContent r={{ ...project, brief: b }} caps={caps} />,
  );
  assert.match(plan, /正文目标约4273字/);
});
test("部分报告明确区分检查失败、资料待补与解释待复核", () => {
  const r = {
    ...project,
    brief: { ...brief, chapters: ["market", "chain", "competition", "risks"] },
    sections: {
      market: { status: "analyzed" },
      chain: { status: "failed" },
      competition: { status: "insufficient" },
      risks: { status: "challenged" },
    },
  };
  assert.equal(reportCompletion(r).analyzed, 1);
  const state = reportCompletion(r);
  assert.equal(state.failed, 1);
  assert.equal(state.insufficient, 1);
  assert.equal(state.challenged, 1);
});
test("研究员字数按章独立设置并合计，未选章节的旧设置不提交", () => {
  const b = {
    ...brief,
    report_length: "standard",
    chapter_words: { market: 2200, risks: 600, chain: 9000 },
  };
  assert.deepEqual(chapterBudgets(b), { market: 2200, risks: 600 });
  assert.equal(reportTarget(b), 2800);
  assert.deepEqual(submittedBrief(b).chapter_words, {
    market: 2200,
    risks: 600,
  });
  assert.deepEqual(
    submittedBrief({ ...b, mode: "compiled" }).chapter_words,
    {},
  );
  const html = renderToStaticMarkup(
    <LengthOptions b={b} caps={caps} onChange={noop} />,
  );
  for (const text of [
    "按研究员调整字数",
    "市场研究员",
    "市场规模与供需目标字数",
    'value="2200"',
    "合计约2800字",
    "恢复自动分配",
  ])
    assert.ok(html.includes(text), text);
});
test("阶段成果保留导出预览入口，未返回章节进清单，完整报告使用正式名称", () => {
  const incomplete = {
    ...project,
    report_ready: false,
    sections: { market: project.sections.market },
  };
  assert.equal(reportReady(incomplete), false);
  assert.equal(destination(incomplete), "workspace/test-round");
  const html = renderToStaticMarkup(
    <Report
      r={incomplete}
      caps={caps}
      numberText={(s: string) => s}
      onSelect={noop}
    />,
  );
  assert.match(html, /阶段成果预览/);
  assert.match(html, /导出预览/);
  assert.doesNotMatch(html, /id="chapter-risks"/);
  assert.match(html, /研究限制与注意事项/);
  const complete = {
    ...project,
    report_ready: true,
    sections: {
      market: project.sections.market,
      risks: project.sections.market,
    },
  };
  const report = renderToStaticMarkup(
    <Report
      r={complete}
      caps={caps}
      numberText={(s: string) => s}
      onSelect={noop}
    />,
  );
  assert.match(report, /行业研究报告/);
  assert.match(report, /导出预览/);
});
test("章节未通过时审核和编排不能提前打勾，返修轮次有明确状态", () => {
  const partial = stages({ ...project, report_ready: false });
  assert.equal(partial[1].done, false);
  assert.equal(partial[2].done, false);
  assert.equal(partial[3].done, false);
  const revising = stages({
    ...project,
    report_ready: false,
    status: "running",
    completion_control: { phase: "revising", round: 1 },
  });
  assert.equal(revising[1].detail, "第1轮修改中");
  assert.equal(revising[2].detail, "审核退回，正在修改");
  const ready = stages({
    ...project,
    report_ready: true,
    sections: {
      market: project.sections.market,
      risks: project.sections.market,
    },
  });
  assert.equal(ready[2].done, true);
  assert.equal(ready[3].detail, "完整报告已就绪");
});
test("报告呈现可操作的失败原因，失败草稿不会进入正文", () => {
  const r = {
    ...project,
    outcome: "partial",
    sections: {
      ...project.sections,
      market: {
        status: "failed",
        failure: {
          code: "number_binding",
          reason: "本章含未绑定来源的数字或无效引用标记，草稿未采用。",
        },
        conclusion: "不应发布的失败段落",
      },
    },
    writing: { actual_words: 150, target_words: 3000, applies: true },
  };
  const html = renderToStaticMarkup(
    <Report r={r} caps={caps} numberText={(s: string) => s} onSelect={noop} />,
  );
  assert.match(html, /研究限制与注意事项/);
  assert.doesNotMatch(html, /id="chapter-market"/);
  assert.match(html, /已采用正文约150字/);
  assert.doesNotMatch(html, /不应发布的失败段落/);
});

test("运行计时沿服务端快照更新，暂停及完成后固定，刷新不从零开始", () => {
  const r = {
    status: "running",
    runtime_view: { elapsed_ms: 65000, running: true },
  };
  assert.equal(executionTime(r, 103000, 100000)?.ms, 68000);
  assert.equal(
    executionTime({ ...r, status: "paused" }, 903000, 100000)?.ms,
    65000,
  );
  assert.equal(
    executionTime({ ...r, status: "completed" }, 903000, 100000)?.ms,
    65000,
  );
  assert.equal(
    executionTime(
      { ...r, runtime_view: { elapsed_ms: 68000, running: true } },
      103000,
      103000,
    )?.ms,
    68000,
  );
  assert.equal(duration(3665000), "01:01:05");
});
test("旧报告按确认开始时间估算，需求编辑时间不计入，结束后不会继续增长", () => {
  const r = {
    status: "completed",
    created_at: "2026-11-10T01:00:00Z",
    events: [{ kind: "confirmed", at: "2026-11-10T03:00:00Z" }],
    finished_at: "2026-11-10T03:02:00Z",
  };
  assert.deepEqual(executionTime(r, Date.parse("2026-11-11T00:00:00Z"), 0), {
    ms: 120000,
    approximate: true,
  });
  assert.equal(executionTime({ status: "ready", events: [] }, 100000, 0), null);
  const html = renderToStaticMarkup(
    <RuntimeLabel value={executionTime(r, 0, 0)} status="completed" />,
  );
  assert.match(html, /累计用时约/);
  assert.match(html, /02:00/);
});
test("资料准备与下一分析节点分开计时，采用服务端时间兼容客户端时钟差", () => {
  const sampled_at = "2026-11-10T01:02:00Z";
  const r = {
    status: "running",
    runtime_view: { sampled_at },
    source_collection: {
      status: "running",
      started_at: "2026-11-10T01:00:00Z",
    },
    nodes: {},
  };
  assert.equal(stepTime(r, 105000, 100000), 125000);
  const next = {
    ...r,
    source_collection: { ...r.source_collection, status: "completed" },
    nodes: {
      market: { status: "running", started_at: "2026-11-10T01:01:50Z" },
    },
  };
  assert.equal(stepTime(next, 105000, 100000), 15000);
  assert.equal(stepTime({ ...next, status: "paused" }, 999999, 100000), null);
});
test("状态同步延迟或失败会提示，计时不会冒充后台心跳", () => {
  assert.match(
    renderToStaticMarkup(
      <SyncStatus now={103000} lastSyncAt={100000} failed={false} />,
    ),
    /状态已同步 · 3秒前/,
  );
  for (const failed of [true, false]) {
    const html = renderToStaticMarkup(
      <SyncStatus now={111000} lastSyncAt={100000} failed={failed} />,
    );
    assert.match(html, /状态待同步 · 用时仅供参考/);
  }
});
test("旧书签和当前研序式路由都能解析，未知页不会误进项目", () => {
  for (const [input, want] of [
    ["#work/abc", { page: "workspace", id: "abc" }],
    ["#/workspace/abc", { page: "workspace", id: "abc" }],
    ["#report/abc", { page: "report", id: "abc" }],
    ["#sources", { page: "documents" }],
    ["#/clarify/new", { page: "clarify", id: "new" }],
    ["", { page: "home" }],
    ["#/report", { page: "missing" }],
    ["#/bad/abc", { page: "missing" }],
  ] as const)
    assert.deepEqual(parseRoute(input), want);
});
test("研究记录按真实阶段回到需求确认、工作区或报告", () => {
  assert.equal(
    destination({ ...project, status: "ready" }),
    "clarify/test-round",
  );
  assert.equal(
    destination({ ...project, status: "paused" }),
    "workspace/test-round",
  );
  assert.equal(
    destination({ ...project, status: "interrupted" }),
    "workspace/test-round",
  );
  assert.equal(
    destination({ ...project, report_ready: false }),
    "workspace/test-round",
  );
  assert.equal(
    destination({ ...project, report_ready: true }),
    "report/test-round",
  );
});
test("新建需求不默认附带其他行业的样例来源，AI不可用则编排", () => {
  const b = blankBrief(
    { ...caps, ai_available: false },
    "工业机器人",
    "验证需求",
  );
  assert.deepEqual(b.source_ids, []);
  assert.equal(b.mode, "compiled");
  assert.deepEqual(b.questions, ["验证需求"]);
  b.chapters.push("policy");
  assert.equal(caps.sample.chapters.length, 2);
});
test("暂停研究不显示运行呼吸状态，已保存来源仍保留", () => {
  const values = stages({
    ...project,
    status: "paused",
    nodes: { market: { status: "running" } },
    review_status: "not_requested",
  });
  assert.equal(
    values.some((s) => s.running),
    false,
  );
  assert.equal(values[0].done, true);
  assert.equal(values[1].detail, "已暂停");
});
test("首页只有行业输入和下一步，研究目标在独立需求页", () => {
  const html = renderToStaticMarkup(
    <Home caps={caps} projects={[]} onDraft={noop} />,
  );
  assert.match(html, /今天，研究哪个行业/);
  assert.match(html, /下一步/);
  assert.doesNotMatch(html, /选择一个研究方向|purpose-options/);
  const requirements = renderToStaticMarkup(
    <BriefPage
      initial={brief}
      caps={{
        ...caps,
        chapters: new Proxy(chapters, {
          get: (v, k) => v[k as keyof typeof chapters] || { title: String(k) },
        }),
      }}
      sources={[source]}
      refresh={async () => {}}
      onImport={noop}
      onNew={noop}
      onCreated={noop}
    />,
  );
  assert.match(requirements, /clarify-layout/);
  assert.match(requirements, /05/);
  assert.match(requirements, /研究方式/);
  assert.doesNotMatch(requirements, /role="dialog"/);
});
test("报告保留来源入口和研究过程入口，隐藏未获支持的草稿", () => {
  const html = renderToStaticMarkup(
    <Report
      r={{ ...project, published_chapter_keys: ["market"] }}
      caps={caps}
      numberText={(s: string) => s}
      onSelect={noop}
    />,
  );
  assert.match(html, /report-toc/);
  assert.match(html, /查看依据/);
  assert.doesNotMatch(html, /class="report-right"/);
  assert.match(html, /查看研究过程/);
  assert.match(html, /导出预览/);
  assert.match(html, /显示标注/);
  assert.doesNotMatch(html, /隐藏标注|report-references/);
  assert.match(html, /chapter-rewrite-action[^>]*>AI 重写本章/);
  assert.match(html, /研究限制与注意事项/);
  assert.doesNotMatch(html, /不应发布的断言|不应发布的分析/);
});
test("来源内容以文本显示，不执行原文中的HTML", () => {
  const html = renderToStaticMarkup(
    <SourceModal
      selected={{
        source: { ...source, text: "<script>test()</script>" },
        metric: project.metrics[0],
      }}
      onClose={noop}
    />,
  );
  assert.match(html, /1,286.6/);
  assert.match(html, /2024/);
  assert.match(html, /全国整车销量/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});
test("正文数字直接可见，点击才展开依据；缺失指标不猜值", () => {
  const html = renderToStaticMarkup(
    <MetricText
      text="销量为[[N-abcdef123456]]；[[N-000000000000]]"
      r={project}
      onSelect={noop}
    />,
  );
  assert.match(html, /1,286.6万辆/);
  assert.match(html, /查看来源与统计口径/);
  assert.match(html, /该指标依据暂缺/);
  assert.doesNotMatch(html, /N-abcdef123456|N-000000000000/);
});
test("计划确认页明确展示资料和任务，不在渲染时调用模型", () => {
  let calls = 0;
  const before = globalThis.fetch;
  globalThis.fetch = async () => {
    calls++;
    throw new Error("should not request");
  };
  try {
    const html = renderToStaticMarkup(<PlanContent r={project} caps={caps} />);
    assert.match(html, /研究计划已就绪/);
    assert.match(html, /市场研究员/);
    assert.match(html, /官方历史数据/);
    assert.equal(calls, 0);
    renderToStaticMarkup(<ProjectList items={[project]} />);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = before;
  }
});

test("资料卡展示来源和数据期间，不将搜索排名显示成置信度", () => {
  const a = {
    label: "含转引数据",
    period_label: "2025年数据",
    note: "本地追溯线索，非正确率",
  };
  const r = { ...project, evidence_quality: { sources: { [source.id]: a } } };
  const html = renderToStaticMarkup(<EvidencePane r={r} onSelect={noop} />);
  assert.match(html, /含转引数据/);
  assert.match(html, /2025年数据/);
  assert.doesNotMatch(html, /置信度|高可信|正确率92/);
});

test("来源核验详情区分资料年份和数据期间，并安全展示转引线索", () => {
  const a = {
    label: "含转引数据",
    period_label: "数据期间待核对",
    material: "网页正文摘取",
    upstream: ["<script>test()</script>"],
    chain_size: 3,
    issues: ["需追溯原始发布"],
    note: "不等于人工认证",
  };
  const html = renderToStaticMarkup(
    <SourceModal selected={{ source, assessment: a }} onClose={noop} />,
  );
  assert.match(html, /核验详情/);
  assert.match(html, /资料标注期间/);
  assert.match(html, /不保证包含全部原文/);
  assert.match(html, /另外 2 份资料/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});

test("章节检查可展开，模型支持不会冒充人工核验", () => {
  const state = {
    code: "model_supported",
    label: "模型复核支持",
    source_count: 3,
    source_chains: 1,
    checks: [],
    matching_numbers: 0,
    review_note: "模型对照原文返回支持，尚未经人工独立核实。",
    note: "来源链为保守归并线索。",
  };
  const html = renderToStaticMarkup(<SectionEvidence state={state} />);
  assert.match(html, /<details/);
  assert.match(html, /<summary/);
  assert.match(html, /查看检查依据/);
  assert.match(html, /未经人工独立核实/);
  assert.match(html, /来源链/);
  assert.doesNotMatch(html, /多源印证|置信度/);
});

test("同口径数字差异在章节检查中明确列值，保持待核对状态", () => {
  const state = {
    code: "numbers_pending",
    label: "关键数字待核对",
    source_count: 2,
    source_chains: 2,
    checks: [
      {
        name: "销售额",
        period: "2025",
        region: "中国",
        unit: "亿元",
        values: [100, 110],
        reason: "需要核对原始口径",
      },
    ],
    matching_numbers: 0,
    review_note: "待核对",
    note: "并非正确率",
  };
  const html = renderToStaticMarkup(<SectionEvidence state={state} />);
  assert.match(html, /关键数字待核对/);
  assert.match(html, /100 \/ 110/);
  assert.match(html, /需要核对原始口径/);
});

test("登记数字保留约数、年份和预测属性，不降格成实际精确值", () => {
  const n = {
    ...project.metrics[0],
    display: "约1,500亿元（2025年预测）",
    basis: "forecast",
    qualifier: "approx",
    quote: "预计2025年市场规模约1500亿元。",
  };
  const r = { ...project, metrics: [n] };
  const html = renderToStaticMarkup(
    <MetricText text="[[N-abcdef123456]]" r={r} onSelect={noop} />,
  );
  assert.match(html, /约1,500亿元（2025年预测）/);
  const modal = renderToStaticMarkup(
    <SourceModal selected={{ source, metric: n }} onClose={noop} />,
  );
  assert.match(modal, /数字性质/);
  assert.match(modal, /预计2025年市场规模约1500亿元/);
});

test("取材中呈现来源数字和章节缺口，不把覆盖当事实认证", () => {
  const r = {
    ...project,
    source_collection: {
      strategy: "chapter_evidence_v2",
      status: "running",
      count: 8,
      metric_count: 16,
      budget: { search_requests: 3, search_limit: 12 },
      coverage: {
        policy: {
          title: "政策与发展环境",
          sources: 1,
          metrics: 0,
          gaps: ["缺少不同出处交叉参照"],
        },
      },
    },
  };
  const html = renderToStaticMarkup(<EvidencePane r={r} onSelect={noop} />);
  assert.match(html, /16/);
  assert.match(html, /政策与发展环境/);
  assert.match(html, /缺少不同出处交叉参照/);
  assert.match(html, /不代表事实已被验证/);
});
test("目标套用章节推荐后仍可修改，切换目标保留已填本章问题", () => {
  const b = {
    ...brief,
    section_questions: { chain: "技术瓶颈在哪里？" },
    custom_sections: ["回收商业模式"],
  };
  const chosen = chooseGoal(b, "产业链分析");
  assert.deepEqual(chosen.chapters, [
    "scope",
    "market",
    "chain",
    "competition",
    "risks",
  ]);
  chosen.chapters = chosen.chapters.filter((k: string) => k !== "market");
  chosen.chapters.push("policy");
  assert.deepEqual(submittedBrief(chosen).chapters, [
    "scope",
    "chain",
    "competition",
    "risks",
    "policy",
  ]);
  assert.equal(chosen.section_questions.chain, b.section_questions.chain);
  assert.equal(allChapterKeys(chosen).at(-1), "custom_1");
});
test("只提交已选章节的问题，保留多行输入而不丢换行", () => {
  const b = {
    ...brief,
    chapters: ["market"],
    section_questions: { market: "问题一\n问题二", chain: "暂未选择" },
    custom_sections: [],
  };
  const saved = submittedBrief(b);
  assert.equal(saved.section_questions.market, "问题一\n问题二");
  assert.equal(saved.section_questions.chain, undefined);
  assert.deepEqual(saved.questions, []);
});
test("补充专题在计划和报告都显示为独立章节，计划讨论明确需要采用", () => {
  const r = {
    ...project,
    brief: { ...brief, custom_sections: ["电池回收商业化条件"] },
    sections: { ...project.sections, custom_1: { ...project.sections.market } },
    status: "ready",
  };
  const html = renderToStaticMarkup(
    <Report r={r} caps={caps} numberText={(s: string) => s} onSelect={noop} />,
  );
  assert.match(html, /chapter-custom_1/);
  assert.match(html, /电池回收商业化条件/);
  const discussion = renderToStaticMarkup(
    <PlanDiscussion r={r} caps={caps} onReload={noop} onBusy={noop} />,
  );
  assert.match(discussion, /建议需你采用/);
  assert.match(discussion, /不会启动正式研究/);
  assert.match(discussion, /发送调整要求/);
});
test("无附件可进入计划，页面明确附件选填且不会自动打开上传弹层", () => {
  const b = { ...brief, source_ids: [], collect_public: true };
  const html = renderToStaticMarkup(
    <BriefPage
      initial={b}
      caps={caps}
      sources={[]}
      refresh={async () => {}}
      onImport={noop}
      onNew={noop}
      onCreated={noop}
    />,
  );
  assert.match(html, /选填，不影响生成计划/);
  assert.match(html, /自动检索公开资料/);
  assert.match(html, /资料将在执行时自动准备/);
  assert.doesNotMatch(html, /请先选择至少一份|role="dialog"/);
  const plan = renderToStaticMarkup(
    <PlanContent
      r={{ ...project, brief: b, sources: [], metrics: [] }}
      caps={caps}
    />,
  );
  assert.match(plan, /确认执行后自动准备/);
});
test("准备公开资料期间只点亮资料阶段，专项调研不会提前显示运行", () => {
  const flow = stages({
    ...project,
    sources: [],
    nodes: {},
    sections: {},
    status: "running",
    source_collection: { status: "running" },
  });
  assert.equal(flow[0].running, true);
  assert.equal(flow[0].done, false);
  assert.equal(flow[1].running, false);
});

import { comparisons } from "../../shared/reportSlides";
test("汇报图表只比较本章引用、来源可查且口径一致的指标", () => {
  const m = { name:"销量", unit:"万辆", period:"2023", region:"中国", scope:"整车", source_id:"S", value:10, id:"n1" };
  const n = {...m, period:"2024", value:15, id:"n2"};
  const raw = "[[n1]] [[n2]]";
  const sources = [{id:"S"}];
  assert.deepEqual(comparisons([n,m],raw,sources)[0].values,[10,15]);
  for (const patch of [{unit:"辆"},{region:"全球"},{scope:"出口"},{period:"2023"},{source_id:"X"},{display:"预测"},{id:"n3"}])
    assert.equal(comparisons([m,{...n,...patch}],raw,sources).length,0);
  assert.equal(comparisons([m,n,{...n,value:16}],raw,sources).length,0);
});


test("报告计划提供中文页名，避免能力接口尚未返回时显示英文代号", () => {
  const r={...project, published_chapter_keys:["market"], brief:{...project.brief,chapters:["market"]},research_plan:{tasks:[{key:"market",title:"需求变化"}]}};
  assert.ok(createSlides(r,null as any).some(s=>s.label.includes("需求变化")));
});
