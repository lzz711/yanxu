import { isCampusRoom, isOfficeRole, type OfficeRole } from "./campusRegistry";

export type D = Record<string, any>;
export type Route = { page: string; id?: string; officeProjectId?: string; officeRole?: OfficeRole; reportView?: "export" };
export const chapterKeys = [
  "scope",
  "market",
  "chain",
  "competition",
  "policy",
  "regional",
  "trends",
  "risks",
];
export const goalPresets: D = {
  行业全景: [
    "scope",
    "market",
    "chain",
    "competition",
    "policy",
    "regional",
    "trends",
    "risks",
  ],
  市场进入: [
    "scope",
    "market",
    "chain",
    "competition",
    "policy",
    "regional",
    "risks",
  ],
  产业链分析: ["scope", "market", "chain", "competition", "risks"],
  竞争研究: ["scope", "market", "chain", "competition", "risks"],
  专题研究: ["scope", "risks"],
};
export function allChapterKeys(b: D): string[] {
  return [
    ...b.chapters,
    ...(b.custom_sections || []).map(
      (_: string, i: number) => "custom_" + (i + 1),
    ),
  ];
}
export function chapterMeta(b: D, caps: D | null, key: string): D {
  if (key.startsWith("custom_")) {
    const title = (b.custom_sections || [])[Number(key.split("_")[1]) - 1];
    return {
      title,
      actor: "专题研究员",
      task: "围绕“" + title + "”进行专题分析。",
    };
  }
  return caps?.chapters?.[key] || { title: key, actor: "研究员", task: "" };
}
export function chooseGoal(b: D, purpose: string, presets: D = goalPresets): D {
  return {
    ...b,
    purpose,
    chapters: [...(presets[purpose] || goalPresets[purpose] || [])],
    section_questions: { ...(b.section_questions || {}) },
  };
}
export function submittedBrief(b: D): D {
  const selected = new Set(allChapterKeys(b));
  return {
    ...b,
    chapters: [...new Set<string>(b.chapters)].filter(k => chapterKeys.includes(k)),
    report_length:
      b.mode === "compiled" ? "standard" : b.report_length || "standard",
    report_words:
      b.mode === "compiled" || b.report_length !== "custom"
        ? null
        : b.report_words,
    questions: [],
    chapter_words:
      b.mode === "compiled"
        ? {}
        : Object.fromEntries(
            Object.entries(b.chapter_words || {}).filter(([k]) =>
              selected.has(k),
            ),
          ),
    section_questions: Object.fromEntries(
      Object.entries(b.section_questions || {})
        .filter(([k, v]) => selected.has(k) && String(v).trim())
        .map(([k, v]) => [k, String(v).trim()]),
    ),
  };
}
export const statuses: D = {
  ready: "待确认计划",
  queued: "等待执行",
  running: "研究中",
  pausing: "等待暂停",
  paused: "已暂停",
  interrupted: "已中断",
  failed: "未完成",
  completed: "结果已保存",
  needs_attention: "研究待处理",
};
export const active = (r: D) =>
  ["queued", "running", "pausing", "paused"].includes(r.status);
export function parseRoute(hash: string): Route {
  const [raw = "", id, context, role] = hash.replace(/^#\/?/, "").split("/");
  const page =
    ({ work: "workspace", sources: "documents" } as D)[raw] || raw || "home";
  if (
    ![
      "home",
      "library",
      "documents",
      "assistant",
      "quality",
      "clarify",
      "workspace",
      "report",
    ].includes(page)
  )
    return { page: "missing" };
  if (["workspace", "report"].includes(page) && !id) return { page: "missing" };
  if (page === "clarify" && !id) return { page: "clarify", id: "new" };
  if (page === "home" && isCampusRoom(id) && /^[0-9a-f]{32}$/.test(context || "")) {
    return { page, id, officeProjectId: context };
  }
  if (page === "assistant" && id === "chat" && isOfficeRole(context)) return { page, id, officeRole: context };
  if (page === "assistant" && id === "digital" && /^[0-9a-f]{32}$/.test(context || "")) {
    const officeRole = isOfficeRole(role) ? role : undefined;
    return { page, id, officeProjectId: context, ...(officeRole ? { officeRole } : {}) };
  }
  if (page === "report" && context === "export") return { page, id, reportView: "export" };
  return { page, ...(id ? { id } : {}) };
}
export function go(path: string) {
  location.hash = "/" + path.replace(/^#?\/?/, "");
}
export function destination(r: D) {
  return (
    (r.status === "ready"
      ? "clarify/"
      : (r.status === "completed" && r.report_ready === true) || r.report_state === "evidence"
        ? "report/"
        : "workspace/") + r.id
  );
}
export function blankBrief(caps: D | null, industry = "", question = ""): D {
  return {
    industry,
    region: "中国",
    period: "2020—2030",
    purpose: "行业全景",
    questions: question.trim() ? [question.trim()] : [],
    section_questions: question.trim() ? { scope: question.trim() } : {},
    custom_sections: [],
    chapters: [...(caps?.presets?.["行业全景"] || goalPresets["行业全景"])],
    source_ids: [],
    collect_public: true,
    report_length: "standard",
    report_words: null,
    chapter_words: {},
    mode: caps?.ai_available ? "ai" : "compiled",
  };
}
export function getDraft(): D | null {
  try {
    return JSON.parse(localStorage.getItem("industry.studio.brief") || "null");
  } catch {
    return null;
  }
}
export function saveDraft(b: D) {
  localStorage.setItem("industry.studio.brief", JSON.stringify(b));
}
export function stages(r: D) {
  const selected = allChapterKeys(r.brief);
  const anyStarted = Object.keys(r.nodes).length > 0;
  const specialistsDone = selected.every(
    (k) =>
      r.sections[k]?.status === "analyzed" &&
      !r.sections[k]?.editorial?.method_dominant,
  );
  const done = r.report_ready === true,
    working = ["queued", "running", "pausing"].includes(r.status);
  const collecting = r.source_collection?.status === "running";
  const sourceReady =
    r.sources.length > 0 &&
    !["pending", "running", "uncertain"].includes(r.source_collection?.status);
  return [
    {
      title: "资料准备",
      done: sourceReady,
      running: working && collecting,
      detail: collecting
        ? "正在准备公开资料"
        : sourceReady
          ? `${r.sources.length} 份来源已保存`
          : r.outcome === "sources_missing"
            ? "暂未取得可分析来源"
            : r.brief.collect_public
              ? "确认执行后自动准备"
              : "尚未附带资料",
    },
    {
      title: "专项调研",
      done: specialistsDone,
      running: working && sourceReady && !specialistsDone,
      detail: specialistsDone
        ? "所选章节已完成"
        : r.status === "paused"
          ? "已暂停"
          : anyStarted
            ? working
              ? r.completion_control?.phase === "revising"
                ? `第${r.completion_control.round}轮修改中`
                : "按章研究中"
              : `${selected.filter((k) => r.sections[k]?.status === "analyzed").length}/${selected.length}章完成，仍需修改`
            : "等待开始",
    },
    {
      title: "证据复核",
      done:
        done &&
        (r.review_status === "model_reviewed" || r.brief.mode === "compiled"),
      running: working && r.completion_control?.phase === "reviewing",
      detail:
        r.brief.mode === "compiled"
          ? "编排版不调用复核模型"
          : done && r.review_status === "model_reviewed"
            ? "全部章节审核通过"
            : r.completion_control?.phase === "revising"
              ? "审核退回，正在修改"
              : r.review_status === "model_reviewed"
                ? "部分章节待修改"
                : r.review_status === "failed"
                  ? "复核未完成"
                  : "核对结论与依据",
    },
    {
      title: "报告编排",
      done: done || r.report_state === "evidence",
      running: false,
      detail: done ? "完整报告已就绪" : r.report_state === "evidence" ? "报告已生成 · 部分待核实" : "整理通过复核的内容",
    },
  ];
}
